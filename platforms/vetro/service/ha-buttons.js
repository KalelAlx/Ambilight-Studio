'use strict';
// Vetro API v1 has no shard MQTT hook. Reuse the installed service modules,
// leaving Vetro's own connection, rules and client ID untouched.
function runtime(){
    var service='/opt/usr/apps/vetrotvapp/res/wgt/service/';
    var bridge=require(service+'mqtt-bridge.js');
    return {read:bridge.readConfig,Client:require(service+'mqtt.js').MqttClient};
}
module.exports=function(action,load,storage,settings){
    var client=null,timer=null,key=null,status='Off',ready=false,busy=false,last=0;
    var command='',availability='',discovery=[];
    var actions=['start','stop','restart'];
    // Restrict remote writes to lighting settings. Controller addresses, wiring,
    // credentials and feature enablement are deliberately absent.
    var controls=[
        ['sync','Sync','Sync'],['mode','Lighting','Lighting mode'],
        ['source','Source','Capture source'],['audio_sensitivity','AudioSensitivity','Audio sensitivity'],
        ['brightness','Brightness','Brightness'],['saturation','Saturation','Saturation'],
        ['smoothing','Smooth','Smoothing'],['blend','Blend','Color blending'],
        ['glow','Glow','Minimum glow'],['audio_intensity','AudioBlend','Audio intensity']
    ].map(function(item){
        var f=require('./controls.json').filter(function(field){return field.key===item[1];})[0];
        return {slug:item[0],field:f,label:item[2],type:f.options?'select':f.type==='toggle'?'switch':'number'};
    });
    var stateTopic='',lastState='';
    function values(v){
        var result={};
        if(!settings)return result;
        v=v||settings.read();
        controls.forEach(function(item){result[item.field.key]=v[item.field.key];});
        return result;
    }
    function publishState(v){
        if(!ready||!client||!settings)return;
        try{
            var current=values(v),state={};
            controls.forEach(function(item){
                var f=item.field,x=current[f.key];
                state[item.slug]=f.options?f.options[x]:item.type==='switch'?(x?'ON':'OFF'):x;
            });
            var body=JSON.stringify(state);
            if(body!==lastState){client.publish(stateTopic,body,{retain:true});lastState=body;}
        }catch(e){status='MQTT state publish failed';}
    }
    function configure(c,id,cfg){
        controls.forEach(function(item,i){
            var f=item.field,slug=item.slug;
            var entity={name:'Ambilight '+item.label,unique_id:id+'_ambilight_'+slug,
                command_topic:command,state_topic:stateTopic,value_template:'{{ value_json.'+slug+' }}',
                availability_topic:availability,retain:false,device:{identifiers:[id],name:cfg.deviceName||'Vetro'}};
            if(item.type==='switch'){
                entity.payload_on=slug+'=ON';entity.payload_off=slug+'=OFF';
                entity.state_on='ON';entity.state_off='OFF';
            }else{
                entity.command_template=slug+'={{ value }}';
                if(f.options)entity.options=Object.keys(f.options).map(function(k){return f.options[k];});
                else{entity.min=f.min;entity.max=f.max;entity.step=1;entity.unit_of_measurement=f.unit;}
            }
            c.publish(discovery[actions.length+i],JSON.stringify(entity),{retain:true});
        });
    }
    function setting(c,text){
        var split=text.indexOf('='),slug=text.slice(0,split),raw=text.slice(split+1);
        var item=controls.filter(function(x){return x.slug===slug;})[0];
        if(!item||!settings)return;
        var f=item.field,x;
        if(f.options){
            x=Object.keys(f.options).filter(function(k){return f.options[k]===raw||k===raw;})[0];
            if(!x)return;
        }else if(item.type==='switch'){
            if(raw!=='ON'&&raw!=='OFF')return;
            x=raw==='ON';
        }else{
            if(!/^\d+(?:\.0+)?$/.test(raw)||Number(raw)<f.min||Number(raw)>f.max)return;
            x=Number(raw);
        }
        var patch={};patch[f.key]=x;
        Promise.resolve().then(function(){
            if(c===client&&ready)return settings.write(patch);
        }).then(function(v){if(c===client&&v)publishState(v);},function(){
            if(c===client){status='Setting failed: '+slug;lastState='';publishState();}
        });
    }
    var enabled=false,loaded=false,owner=null,pending=Object.create(null);
    var fs=require('fs');
    function hash(value){return require('crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');}
    function restore(){
        if(loaded)return;
        loaded=true;
        if(!storage)return;
        try{
            JSON.parse(fs.readFileSync(storage,'utf8')).forEach(function(id){
                if(typeof id==='string'&&/^[a-f0-9]{64}$/.test(id))pending[id]={};
                else if(id&&typeof id.prefix==='string'&&/^[a-f0-9]{64}$/.test(id.broker)){
                    id.id=hash([id.broker,id.prefix]);
                    pending[id.id]=id;
                }
            });
        }catch(e){}
    }
    // Persist only the endpoint fingerprint and topic prefix, never connection options.
    function persist(){
        if(!storage)return;
        var ids=Object.keys(pending);
        if(owner&&ids.indexOf(owner.id)<0)ids.push(owner.id);
        try{
            fs.writeFileSync(storage+'.tmp',JSON.stringify(ids.map(function(id){
                var job=pending[id]||owner;
                return job.broker?{broker:job.broker,prefix:job.prefix}:id;
            })),{mode:384});
            fs.renameSync(storage+'.tmp',storage);
        }catch(e){}
    }
    function disconnect(c){if(c)try{c.close();}catch(e){}}
    function clearRecords(c,record){
        c.publish(record.availability,'offline',{retain:true});
        record.topics.forEach(function(t){c.publish(t,'',{retain:true});});
    }
    function close(){
        var old=client,live=ready;
        client=null;ready=false;key=null;
        if(owner){
            pending[owner.id]=owner;
            if(old&&live){
                // QoS 0 may still be buffered on a dead socket. Keep the record
                // until the cleanup connection receives a broker response.
                try{clearRecords(old,owner);}catch(e){}
            }
            owner=null;persist();
        }
        disconnect(old);
    }
    function cancel(id){
        var job=pending[id];
        if(!job)return;
        delete pending[id];disconnect(job.retry);persist();
    }
    function cleanup(liveJob,liveClient){
        Object.keys(pending).forEach(function(id){
            var job=pending[id];
            if(!job.options||job.retry)return;
            var c, opts={};
            function current(){return pending[id]===job&&job.retry===c;}
            function failed(){
                if(!current())return;
                job.retry=null;disconnect(c);
            }
            try{
                Object.keys(job.options).forEach(function(k){opts[k]=job.options[k];});
                opts.clientId='clean-'+id.slice(0,16);
                opts.will=null;
                c=job===liveJob?liveClient:new job.Client(opts);
                job.retry=c;
                c.on('error',failed);
                c.on('close',failed);
                var remove=function(){
                    if(!current())return;
                    try{
                        clearRecords(c,job);
                        // The client's publishes are QoS 0. Wait for a subsequent
                        // broker response before retiring this cleanup connection.
                        c.subscribe(job.command);
                    }catch(e){failed();}
                };
                c.on('subscribed',function(r){
                    if(!current()||r.topic!==job.command)return;
                    // Different hostnames can reach the same broker. A delayed
                    // tombstone may have erased the active TV's retained records.
                    if(ready && owner && owner.topics.some(function(topic){return job.topics.indexOf(topic)>=0;})){
                        try{owner.announce();}catch(e){failed();return;}
                    }
                    cancel(id);
                    if(!enabled&&!Object.keys(pending).length)idle();
                });
                if(c===liveClient)remove();
                else {c.on('connect',remove);c.connect();}
            }catch(e){job.retry=null;disconnect(c);}
        });
    }
    var finishStop=null;
    function idle(){
        clearInterval(timer);timer=null;status='Off';
        if(finishStop)finishStop();
    }
    function refresh(){
        sync();
        cleanup();
        if(!enabled&&!Object.keys(pending).length)idle();
    }
    function sync(){
        try {
            var api=(load||runtime)(),cfg=api.read();
            if(!cfg||cfg.enabled===false||!cfg.host){
                close();status='Waiting for Vetro MQTT';return;
            }
            if(!cfg.clientId){
                close();status='Save the MQTT connection in Vetro to create a device ID';return;
            }
            var id=encodeURIComponent(cfg.clientId).replace(/%/g,'_');
            var prefix=cfg.topicPrefix||'vetro',suffix='/'+id+'/ambilight',base=prefix+suffix;
            var next=require('crypto').createHash('sha256').update(JSON.stringify(cfg)).digest('hex');
            var broker=hash([cfg.host,cfg.port||(cfg.tls?8883:1883),!!cfg.tls,id]);
            var fingerprint=hash([broker,prefix]);
            var opts={
                host:cfg.host,port:cfg.port||(cfg.tls?8883:1883),tls:cfg.tls===true,ca:cfg.ca||undefined,
                username:cfg.username,password:cfg.password,clientId:'amb-'+require('crypto').createHash('sha256').update(id).digest('hex').slice(0,18),
                will:{topic:base+'/availability',payload:'offline',retain:true}
            };
            var topics=actions.map(function(a){return 'homeassistant/button/'+id+'/ambilight_'+a+'/config';});
            if(settings){
                controls.forEach(function(item){
                    topics.push('homeassistant/'+item.type+'/'+id+'/ambilight_'+item.slug+'/config');
                });
                topics.push(base+'/state');
                topics.push('homeassistant/select/'+id+'/ambilight_audio_profile/config');
            }
            var record={id:fingerprint,broker:broker,prefix:prefix,options:opts,Client:api.Client,availability:base+'/availability',command:base+'/set',topics:topics};
            // Older builds stored only the broker fingerprint.
            if(pending[broker]){delete pending[broker];pending[fingerprint]=record;persist();}
            Object.keys(pending).forEach(function(k){
                var job=pending[k];
                if(job.broker!==broker||job.retry)return;
                job.options=opts;job.Client=api.Client;
                if(!job.topics){
                    var old=job.prefix+suffix;
                    job.availability=old+'/availability';job.command=old+'/set';
                    job.topics=topics.map(function(t){return t===base+'/state'?old+'/state':t;});
                }
            });
            if(!enabled)return;
            if(client && next===key)return;
            // A reconnect to the same device must retain ownership even if
            // the next connection fails before its subscription is accepted.
            if(owner&&owner.id===fingerprint&&!client)owner=record;
            else close();
            key=next;status='Connecting';
            command=base+'/set';availability=base+'/availability';stateTopic=base+'/state';lastState='';
            if(pending[fingerprint]){
                owner=record;
                cancel(fingerprint);
            }
            discovery=topics;
            var c=new api.Client(opts);
            client=c;
            record.announce=function(){
                actions.forEach(function(a,i){
                    var button={name:'Ambilight '+a.charAt(0).toUpperCase()+a.slice(1),
                        unique_id:id+'_ambilight_'+a,command_topic:command,payload_press:a,retain:false,
                        availability_topic:availability,device:{identifiers:[id],name:cfg.deviceName||'Vetro'}};
                    c.publish(discovery[i],JSON.stringify(button),{retain:true});
                });
                if(settings){
                    // Remove retained discovery from versions with selectable detectors.
                    c.publish(discovery[discovery.length-1],'',{retain:true});
                    configure(c,id,cfg);
                }
                lastState='';publishState();
                c.publish(availability,'online',{retain:true});
            };
            c.on('connect',function(){if(client===c)c.subscribe(command);});
            c.on('subscribed',function(r){
                if(client!==c||r.topic!==command)return;
                if(!r.accepted){status='Broker refused the command subscription';return;}
                owner=record;persist();
                ready=true;status='Connected';
                record.announce();
            });
            c.on('message',function(m){
                if(c!==client||!ready||m.topic!==command||m.retained||m.duplicate||m.payload.length>100)return;
                var text=m.payload.toString('utf8').trim();
                if(text.indexOf('=')>0){setting(c,text);return;}
                if(busy)return;
                var a=text.toLowerCase();
                if(actions.indexOf(a)<0||Date.now()-last<500)return;
                last=Date.now();busy=true;
                Promise.resolve().then(function(){
                    if(c===client && ready)return action(a);
                }).then(function(result){
                    if(c===client && result)status=result.ok?'Connected · '+a+' accepted':'Command failed: '+a;
                },function(){if(c===client)status='Command failed: '+a;}).then(function(){busy=false;});
            });
            c.on('error',function(){if(c===client)status='MQTT connection error';});
            c.on('close',function(){
                if(c===client){ready=false;client=null;status='Reconnecting';}
            });
            c.connect();
        }catch(e){close();status='Vetro MQTT service unavailable';}
    }
    // Keep cleanup alive until SUBACK, but release every timer and socket
    // before the shard finishes stopping. Unconfirmed jobs stay on disk.
    function stop(){
        idle();
        enabled=false;
        // Detach command handlers before reusing the live socket for cleanup.
        var liveJob=ready&&owner,liveClient=client;
        if(liveJob)client=null;
        close();
        if(!Object.keys(pending).length)return Promise.resolve();
        return new Promise(function(resolve){
            var retry=setInterval(cleanup,500);
            var deadline=setTimeout(finish,3000);
            function finish(){
                finishStop=null;
                clearInterval(retry);clearTimeout(deadline);
                Object.keys(pending).forEach(function(id){
                    var c=pending[id].retry;
                    pending[id].retry=null;disconnect(c);
                });
                resolve();
            }
            finishStop=finish;
            cleanup(liveJob,liveClient);
        });
    }
    return {stop:stop,values:values,publishState:publishState,status:function(){
        return !enabled&&Object.keys(pending).length?'Waiting to remove MQTT buttons':status;
    },enable:function(on){
        if(finishStop)finishStop();
        restore();
        enabled=!!on;
        if(!enabled)close();
        if(!enabled&&!Object.keys(pending).length){idle();return;}
        if(!timer)timer=setInterval(refresh,10000);
        refresh();
    }};
};
