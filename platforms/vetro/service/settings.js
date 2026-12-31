'use strict';
var fs = require('fs'), path = require('path'), request = require('./controller');
var fields = require('./controls.json'), isPrivateIpv4 = require('./target');
function integer(n){return typeof n==='number' && isFinite(n) && n===Math.floor(n);}
function valid(f, v) {
    if (f.type === 'toggle') return typeof v === 'boolean';
    if (f.type === 'color') return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    if (f.options) return typeof v === 'string' && Object.prototype.hasOwnProperty.call(f.options,v);
    if (f.type === 'ipv4') return v==='' || isPrivateIpv4(v);
    if (f.choices) return f.choices.indexOf(v) >= 0;
    return typeof v === 'number' && v === Math.floor(v) && v >= f.min && v <= f.max;
}
function readBody(req, limit, res, onBody, onTooLarge) {
    var chunks = [], size = 0, done = false;
    req.on('error', function() { done = true; });
    req.on('data', function(chunk) {
        if (done) return;
        var buf = Buffer.isBuffer(chunk) ? chunk : new Buffer(String(chunk), 'utf8');
        size += buf.length;
        if (size > limit) {
            done = true;
            onTooLarge();
            if (typeof req.destroy === 'function') req.destroy();
            return;
        }
        chunks.push(buf);
    });
    req.on('end', function() {
        if (done) return;
        done = true;
        onBody(Buffer.concat(chunks).toString('utf8'));
    });
}
module.exports = function(ctx, status, onModeChange) {
    function adjustCounts(values, total) {
        var ends=[0,172,269,441,538];
        values.Leds=total;
        ['Top','Right','Bottom','Left'].forEach(function(side,i){
            values[side+'Count']=Math.round(total*ends[i+1]/538)-Math.round(total*ends[i]/538);
        });
    }
    function load() {
        var old = ctx.config.get() || {}, values = {};
        fields.forEach(function(f){ values[f.key] = valid(f,old[f.key]) ? old[f.key] : f.default; });
        // Flatten legacy baseline and trim once. persist() writes only current fields.
        ['Red','Green','Blue'].forEach(function(c){
            var trim=old['Trim'+c];
            if(integer(trim)&&trim>=0&&trim<=150&&values[c]<=150)
                values[c]=Math.round(values[c]*trim/100);
        });
        // Older installs already have settings. Only a fresh config starts guided setup.
        if(typeof old.SetupDone!=='boolean')values.SetupDone=fields.some(function(f){
            return f.key!=='SetupDone'&&Object.prototype.hasOwnProperty.call(old,f.key);
        });
        // Upgrade the old optional Zen filter once. Inactive sliders were dormant.
        if(old.Zen===true){
            [['Blend','ZenBlend',60],['Glow','ZenFloor',12],['Smooth','ZenFade',850]].forEach(function(pair){
                var field=fields.filter(function(f){return f.key===pair[0];})[0];
                values[pair[0]]=valid(field,old[pair[1]])?old[pair[1]]:pair[2];
            });
        }
        if(old.SampleMode==='whole')values.Blend=100;
        if(old.SampleMode==='edge')values.Depth=0;
        // Collapse the former profile-specific effects into one per output mode.
        if(old.CustomDetector!==undefined || old.RhythmFocus!==undefined || old.MusicEffect!==undefined ||
            ['impact','rhythm','custom'].indexOf(old.AudioSampling)>=0){
            var profile=old.AudioSampling||'balanced';
            var key={impact:'ImpactEffect',rhythm:'RhythmEffect',balanced:'BalancedEffect',music:'MusicEffect'}[profile];
            if(key)['','Picture'].forEach(function(prefix){
                var target=prefix+'AudioReaction', choice=old[prefix+key];
                if(fields.some(function(f){return f.key===target && valid(f,choice);}))values[target]=choice;
            });
        }
        if (old.TopCount === undefined) adjustCounts(values,values.Leds);
        return values;
    }
    var discovery, current=load(), stopped=false, queue=Promise.resolve();
    var savedWledStates=(ctx.config.get()||{}).savedWledStates || {};
    // Keep wiring scoped to the controller. Calibration and capture stay global.
    var wiring=fields.filter(function(f){return f.group==='Strip';});
    var layouts=(ctx.config.get()||{}).controllerLayouts||{};
    function selectLayout(next,previous,patch,count){
        var saved=layouts[next.Wled];
        var fits=saved && saved.Leds<=count && saved.Leds>0 &&
            saved.Leds===saved.TopCount+saved.RightCount+saved.BottomCount+saved.LeftCount &&
            wiring.every(function(f){return valid(f,saved[f.key]);});
        if(fits)wiring.forEach(function(f){next[f.key]=saved[f.key];});
        else if(previous.Leds!==count){
            wiring.forEach(function(f){next[f.key]=f.default;});
            adjustCounts(next,Math.min(count,4096));
        }
        wiring.forEach(function(f){
            if(Object.prototype.hasOwnProperty.call(patch,f.key))next[f.key]=patch[f.key];
        });
        next.Leds=next.TopCount+next.RightCount+next.BottomCount+next.LeftCount;
        if(next.Leds<1 || next.Leds>4096 || next.Leds>count)
            throw Error('Check strip wiring. This controller reports '+count+' LEDs.');
    }
    function persist(values,previous){
        var data={};
        Object.keys(values).forEach(function(k){data[k]=values[k];});
        data.savedWledStates=savedWledStates;
        var profiles={};
        Object.keys(layouts).forEach(function(ip){
            if(isPrivateIpv4(ip) && ip!==values.Wled)profiles[ip]=layouts[ip];
        });
        if(previous && previous.Wled!==values.Wled && isPrivateIpv4(previous.Wled)){
            var layout={};
            wiring.forEach(function(f){layout[f.key]=previous[f.key];});
            profiles[previous.Wled]=layout;
        }
        data.controllerLayouts=profiles;
        ctx.config.set(data);
        layouts=profiles;
    }
    function serial(task){
        var work=queue.then(task);
        queue=work.catch(function(){});
        return work;
    }
    function wledRequest(address,endpoint,patch,timeout){
        return new Promise(function(resolve,reject){
            if(!isPrivateIpv4(address))return reject(Error('Enter a private IPv4 address for WLED'));
            request(address,endpoint,timeout||4000,patch===null?null:JSON.stringify(patch),function(error,code,body){
                if(error || code<200 || code>=300)return reject(error||Error('WLED HTTP '+code));
                try {resolve(JSON.parse(body));}catch(e){reject(e);}
            });
        });
    }
    // Keep telemetry in memory only. Never expose raw controller replies.
    var history=[], device={}, previousUptime=null, nextCheck=0, checking=false;
    function metric(n,min,max){
        return typeof n==='number' && isFinite(n) && n>=min && n<=max?n:null;
    }
    function record(address,start,info){
        if(address!==current.Wled || stopped)return;
        var now=Date.now(), point={at:now,ms:info?Math.max(0,now-start):null,rssi:null};
        if(info){
            var wifi=info.wifi||{}, uptime=metric(info.uptime,0,1e12);
            point.rssi=metric(wifi.rssi,-120,-1);
            if(uptime!==null && previousUptime!==null && uptime<previousUptime)point.restart=true;
            previousUptime=uptime;
            device={at:now,rssi:point.rssi,signal:metric(wifi.signal,0,100),uptime:uptime,
                heap:metric(info.freeheap,0,1e12),fps:metric(info.leds.fps,0,10000)};
        }
        history.push(point);
        if(history.length>60)history.shift();
    }
    function health(state){
        var now=Date.now(), address=current.Wled, last=history[history.length-1];
        // Share one rate-limited check across open panels. Never delay supervision.
        if(!stopped && !checking && isPrivateIpv4(address) && now>=nextCheck &&
            (!state || state==='active' || state==='running')){
            checking=true;
            nextCheck=now+4500;
            readInfo(address,2000).then(function(){checking=false;},function(){checking=false;});
        }
        var misses=0,gaps=0,restarts=0,delta=0,pairs=0;
        history.forEach(function(point,i){
            var prev=history[i-1];
            if(point.restart)restarts++;
            if(point.ms===null){
                misses++;
                if(!prev || prev.ms!==null)gaps++;
            }else if(prev && prev.ms!==null && point.at-prev.at<10000){
                delta+=Math.abs(point.ms-prev.ms);pairs++;
            }
        });
        return {address:address,samples:history,device:device,misses:misses,gaps:gaps,restarts:restarts,
            jitter:pairs?Math.round(delta/pairs):null,age:last?Math.floor((now-last.at)/1000):null,
            deviceAge:device.at?Math.floor((now-device.at)/1000):null};
    }
    function readInfo(address,timeout){
        var start=Date.now();
        return wledRequest(address,'/json/info',null,timeout).then(function(info){
            var count=info && info.leds && info.leds.count;
            // Vendor builds (GLEDOPTO, Athom, ...) change brand; vid is in every WLED build.
            if(!info || typeof info.brand!=='string' || typeof info.vid!=='number' || typeof info.ver!=='string' || !info.ver ||
                typeof count!=='number' || count!==Math.floor(count) || !isFinite(count) || count<1)
                throw Error('Invalid WLED response');
            record(address,start,info);
            return info;
        }).catch(function(error){
            record(address,start,null);
            throw error;
        });
    }
    function writePower(address,on){
        return wledRequest(address,'/json/state',{on:on}).then(function(result){
            if(!result || result.success!==true)throw Error('WLED did not accept the power change');
        });
    }
    function restoreWled(address){
        var snapshot=savedWledStates[address];
        if(!isPrivateIpv4(address) || !snapshot || snapshot.on!==false)return Promise.resolve();
        return readInfo(address).then(function(){return writePower(address,snapshot.on);}).then(function(){
            delete savedWledStates[address];
            try {persist(current);}catch(e){savedWledStates[address]=snapshot;throw e;}
        });
    }
    function enterWled(address){
        return isPrivateIpv4(address)?readInfo(address):Promise.resolve();
    }
    // Power belongs to the user. Even realtime UDP can light up an off strip.
    function powerReady(running){
        var address=current.Wled;
        if(!isPrivateIpv4(address))return Promise.resolve('');
        return new Promise(function(resolve){
            request('127.0.0.1','/api/v2/',1200,null,function(error,code,body){
                var state;
                try{if(!error && code===200)state=JSON.parse(body).device.PowerState;}catch(e){}
                resolve(state);
            },8001);
        }).then(function(state){
            if(state!=='on')return state?'TV in standby':'TV power unavailable';
            return wledRequest(address,'/json/state',null,running?1200:4000).then(function(value){
                return value && value.on===true?'':value && value.on===false?'WLED off':'WLED power unavailable';
            },function(){return 'WLED power unavailable';});
        });
    }
    function json(res,value,code) {
        res.writeHead(code || 200,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify(value));
    }
    var route=function(req,res,sub) {
        if (sub === 'ui' && req.method === 'GET') {
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
            res.end(fs.readFileSync(path.join(__dirname,'panel.html')));return true;
        }
        if (sub === 'settings' && req.method === 'GET') {
            json(res,{fields:fields,values:load(),version:require("./manifest.json").version});return true;
        }
        if (sub === 'discover' && req.method === 'POST') {
            if (!discovery) discovery = require('./discover')().then(function(devices) {
                discovery = null;
                return devices;
            }, function(error) { discovery = null; throw error; });
            discovery.then(function(devices) { json(res,{devices:devices}); },
                function(error) { json(res,{error:error.message},503); });
            return true;
        }
        if (sub === 'preview' && req.method === 'GET') {
            try {
                var liveState = status ? status(true) : null;
                if (liveState && ['stopping','stopped','stop-failed','waiting','failed'].indexOf(liveState.state)>=0) {
                    json(res,{rgb:''});return true;
                }
                var preview=path.join(ctx.dir,'runtime','preview.b64');
                var rgb='',bands=null,meter;
                if (fs.existsSync(preview)) {
                    var st = fs.statSync(preview);
                    var age = Date.now() - st.mtime.getTime();
                    if (age <= 3000) {
                        var parts=fs.readFileSync(preview,'utf8').split('\n');
                        rgb=parts[0].trim();
                        if(age<=1000 && parts[1] && /^\d{1,3},\d{1,3},\d{1,3}$/.test(parts[1])){
                            var levels=parts[1].split(',').map(Number);
                            if(levels.every(function(n){return n<=255;}))bands=levels;
                            if(bands && parts[2] && /^\d{1,20},\d{1,4},\d{1,3}$/.test(parts[2])){
                                var m=parts[2].split(',');
                                if(+m[1]<=1000&&+m[2]<=100)meter={id:m[0],rms:+m[1],rise:+m[2]};
                            }
                        }
                    }
                }
                json(res,{rgb:/^[A-Za-z0-9+/]{192}$/.test(rgb) ? rgb : '',bands:bands,meter:meter});
            } catch(e){json(res,{error:'Preview unavailable'},503);}
            return true;
        }
        if (sub === 'live' && req.method === 'GET') { var report=status();report.health=health(report.state);json(res,report);return true; }
        if (sub === 'wled-probe' && req.method === 'POST') {
            readBody(req, 4096, res, function(probeBody) {
                try {
                    var address=JSON.parse(probeBody).address;
                    readInfo(address).then(function(info){
                        var result={address:address,name:typeof info.name==='string'?info.name:'WLED',leds:info.leds.count,version:info.ver,
                            rgbw:typeof info.leds.rgbw==='boolean'?info.leds.rgbw:null,outputs:[]};
                        // Never forward the controller configuration (network settings, etc.).
                        wledRequest(address,'/json/cfg',null).then(function(cfg){
                            var buses=cfg && cfg.hw && cfg.hw.led && cfg.hw.led.ins;
                            if(Array.isArray(buses))buses.slice(0,32).forEach(function(b){
                                if(b && integer(b.type) && integer(b.len) && b.len>0)
                                    result.outputs.push({type:b.type,count:b.len,order:integer(b.order)?b.order:null});
                            });
                        }).catch(function(){}).then(function(){json(res,result);});
                    },function(error){json(res,{error:error.message},400);});
                } catch(error) { json(res,{error:error.message},400); }
            }, function() { json(res,{error:'Probe payload too large'},413); });
            return true;
        }
        if (sub !== 'settings' || req.method !== 'POST') return false;
        readBody(req, 4096, res, function(body) {
            update(body).then(function(next){json(res,{values:next});}).catch(function(error){json(res,{error:error.message},400);});
        }, function() { json(res,{error:'Settings payload too large'},413); });
        return true;
    };
    function update(body,remote){
        return serial(function(){
            if(stopped)throw Error('Shard stopped');
            if(remote&&!load().HaButtons)throw Error('MQTT controls disabled');
            var patch=JSON.parse(body);
            if (!patch || Array.isArray(patch) || typeof patch!=='object')throw Error('Invalid settings');
            var next=load(), previous=current;
            Object.keys(patch).forEach(function(k){
                var field=fields.filter(function(item){return item.key===k;})[0];
                if(k==='Wled' && !valid(field,patch[k]))throw Error('Enter a private IPv4 address or clear the field to disconnect');
                if(!field || !valid(field,patch[k]))throw Error('Invalid setting: '+k);
                next[k]=patch[k];
            });
            next.Leds=next.TopCount+next.RightCount+next.BottomCount+next.LeftCount;
            var switching=next.Wled!==previous.Wled;
            return (switching?enterWled(next.Wled):Promise.resolve()).then(function(info){
                if(stopped)throw Error('Shard stopped');
                if(info)selectLayout(next,previous,patch,info.leds.count);
                if(next.Leds<1 || next.Leds>4096)throw Error('The four sides must total 1 to 4096 LEDs.');
                persist(next,previous);
                current=next;
                if(switching){history=[];device={};previousUptime=null;nextCheck=0;}
            }).catch(function(error){
                if(!switching)throw error;
                // A timed-out write may have reached the replacement. Its saved power state stays durable.
                return restoreWled(next.Wled).catch(function(){}).then(function(){throw error;});
            }).then(function(){
                if(onModeChange)return onModeChange(next,previous);
            }).then(function(){
                // Let the configured output switch before restoring the previous controller.
                if(switching)return restoreWled(previous.Wled).catch(function(){});
            }).then(function(){
                return next;
            });
        });
    }
    route.remote=function(patch){return update(JSON.stringify(patch),true);};
    route.values=load;
    route.powerReady=powerReady;
    route.start=function(){
        stopped=false;
        return serial(function(){
            persist(current);
            return Object.keys(savedWledStates).reduce(function(chain,address){
                return address===current.Wled?chain:chain.then(function(){return restoreWled(address).catch(function(){});});
            },Promise.resolve()).then(function(){if(!stopped)return enterWled(current.Wled);});
        });
    };
    route.pause=function(){stopped=true;};
    route.stop=function(){
        stopped=true;
        return serial(function(){return restoreWled(current.Wled);});
    };
    return route;
};
