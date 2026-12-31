'use strict';
var fs = require('fs'), path = require('path'), request = require('./controller');
var fields = require('./controls.json'), isPrivateIpv4 = require('./target');
function integer(n){return typeof n==='number' && isFinite(n) && n===Math.floor(n);}
const {segmentError,deskPreset}=require('./desk');
function valid(f, v) {
    if(f.key==='MonitorInches')return typeof v==='number'&&integer(v*10)&&v>=f.min&&v<=f.max;
    if(f.type==='segments')return !segmentError(v);
    if (f.type === 'toggle') return typeof v === 'boolean';
    if (f.type === 'color') return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    if (f.options) return typeof v === 'string' && Object.prototype.hasOwnProperty.call(f.options,v);
    if (f.type === 'ipv4') return typeof v === 'string' && /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(v);
    if (f.choices) return f.choices.indexOf(v) >= 0;
    return typeof v === 'number' && v === Math.floor(v) && v >= f.min && v <= f.max;
}
function readBody(req, limit, res, onBody, onTooLarge) {
    var chunks = [], size = 0, done = false;
    req.on('error', function() { done = true; });
    req.on('data', function(chunk) {
        if (done) return;
        var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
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
    // WLED exposes the configured limit in the LED settings form. leds.fps
    // in /json/info is a measurement and can drop to zero on a static scene.
    const rateField=fields.find(f=>f.key==='SendHz');
    const limits=new Map();
    const initial=ctx.config.get()||{};
    if(valid(rateField,initial.WledMaxFPS))limits.set(initial.Wled,initial.WledMaxFPS);
    const ceiling=address=>Math.min(60,limits.get(address)||60);
    let nextProbe=0;
    function probeLimit(address){
        if(Date.now()<nextProbe||!isPrivateIpv4(address))return;
        nextProbe=Date.now()+60000;
        request(address,'/settings/leds',4000,null,(error,code,text)=>{
            if(error||code!==200||current.Wled!==address)return;
            const field=(text.match(/<input\b[^>]*>/gi)||[]).find(tag=>/\sname\s*=\s*["']?FR["']?(?=\s|\/?>)/i.test(tag));
            const max=Number(field?.match(/\smax\s*=\s*["']?(\d+)/i)?.[1]);
            if(!valid(rateField,max))return;
            nextProbe=Infinity;
            serial(async()=>{
                if(stopped||current.Wled!==address)return;
                const previous=current;
                limits.set(address,max);
                current={...previous,SendHz:Math.min(previous.SendHz,max)};
                persist(current);
                if(previous.SendHz!==current.SendHz)await onModeChange(current,previous);
            }).catch(()=>{nextProbe=0;});
        });
    }
    function load() {
        var old = ctx.config.get() || {}, values = {};
        // Retain existing segment ranges from builds that included a wall style.
        if(Array.isArray(old.Segments))old={...old,Segments:old.Segments.map(s=>{
            if(!s||!Object.hasOwn(s,'wall'))return s;
            const {wall,...segment}=s;
            return segment;
        })};
        fields.forEach(function(f){ values[f.key] = valid(f,old[f.key]) ? old[f.key] : f.default; });
        // Preserve the former capture target without increasing the previous send rate.
        if(integer(old.CaptureFPS))values.SendHz=Math.min(values.SendHz,Math.max(5,old.CaptureFPS));
        values.SendHz=Math.min(values.SendHz,ceiling(values.Wled));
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
        if(old.DeskEnabled && !old.Segments?.length && old.DeskLeft+old.DeskRight<values.BottomCount)
            values.Segments=deskPreset({...old,BottomCount:values.BottomCount});
        return values;
    }
    var discovery, current=load(), stopped=false, queue=Promise.resolve();
    var savedWledStates=(ctx.config.get()||{}).savedWledStates || {};
    // Keep strip geometry separate from shared capture, color and connection settings.
    const stripFields=fields.filter(f=>f.group==='Strip');
    let layouts=new Map(Object.entries(initial.controllerLayouts||{}).filter(([ip,v])=>
        isPrivateIpv4(ip)&&v&&stripFields.every(f=>valid(f,v[f.key]))&&
        v.Leds===v.TopCount+v.RightCount+v.BottomCount+v.LeftCount&&!segmentError(v.Segments,v)));
    function selectLayout(next,previous,patch,count){
        const saved=layouts.get(next.Wled);
        const restored=saved&&saved.Leds<=count;
        // A replacement controller driving the same strip can reuse its exact wiring.
        if(restored){
            for(const f of stripFields)next[f.key]=saved[f.key];
        }else if(previous.Leds!==count){
            for(const f of stripFields){
                if(!['MonitorInches','MonitorMount'].includes(f.key))next[f.key]=f.default;
            }
            adjustCounts(next,Math.min(count,4096));
        }
        for(const f of stripFields)if(Object.hasOwn(patch,f.key))next[f.key]=patch[f.key];
        next.Leds=next.TopCount+next.RightCount+next.BottomCount+next.LeftCount;
        if(next.Leds>count)throw Error('The selected WLED controller reports only '+count+' LEDs. Check Strip → Wiring.');
    }
    function persist(values,previous){
        var data={};
        Object.keys(values).forEach(function(k){data[k]=values[k];});
        data.WledMaxFPS=limits.get(values.Wled);
        data.savedWledStates=savedWledStates;
        const switching=previous&&previous.Wled!==values.Wled;
        const profiles=new Map(layouts);
        if(switching&&isPrivateIpv4(previous.Wled)){
            profiles.set(previous.Wled,Object.fromEntries(stripFields.map(f=>[f.key,previous[f.key]])));
        }
        data.controllerLayouts=Object.fromEntries(profiles);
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
    function readInfo(address){
        return wledRequest(address,'/json/info',null).then(function(info){
            var count=info && info.leds && info.leds.count;
            if(!info || info.brand!=='WLED' || typeof info.ver!=='string' || !info.ver ||
                typeof count!=='number' || count!==Math.floor(count) || !isFinite(count) || count<1)
                throw Error('Invalid WLED response');
            return info;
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
    // A failed HTTP request cannot tell us whether the UDP receiver is active.
    const health=require('./health');
    let monitor=health(current.Wled),stateOnly=false;
    async function readPower(){
        const address=current.Wled,tracker=monitor,combined=!stateOnly;
        try {
            // WLED /json/si returns state and info together in one request.
            const value=await wledRequest(address,combined?'/json/si':'/json/state',null,4000);
            const state=combined?value?.state??value:value;
            if(combined&&tracker===monitor&&typeof value?.on==='boolean'&&!value.state)stateOnly=true;
            if(typeof state?.on==='boolean'){
                probeLimit(address);
                return {on:state.on,info:value?.info};
            }
            return {on:null,reason:'Missing power state'};
        }catch(error){
            if(tracker===monitor&&combined&&/^WLED HTTP (404|405|501)$/.test(error.message))stateOnly=true;
            return {on:null,reason:error.code||error.message};
        }
    }
    function json(res,value,code) {
        res.writeHead(code || 200,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify(value));
    }
    var route=function(req,res,sub) {
        if (sub === 'ui' && req.method === 'GET') {
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
            // Use the validated palette on first paint, even when the local port changes.
            const html=fs.existsSync(path.join(__dirname,'scripts/ui.cjs'))?require('./scripts/ui.cjs')('panel.html'):fs.readFileSync(path.join(__dirname,'panel.html'),'utf8');
            res.end(html.replace('data-palette="studio"','data-palette="'+current.Theme+'"'));return true;
        }
        if (sub === 'settings' && req.method === 'GET') {
            json(res,{fields:fields.map(f=>f===rateField?{...f,max:ceiling(current.Wled)}:f),values:load(),version:require("./manifest.json").version});return true;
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
        if (sub === 'live' && req.method === 'GET') { json(res,{...status(),health:monitor.snapshot()});return true; }
        if (sub === 'wled-probe' && req.method === 'POST') {
            readBody(req, 4096, res, function(probeBody) {
                try {
                    var address=JSON.parse(probeBody).address;
                    const started=performance.now(),tracker=monitor;
                    readInfo(address).then(function(info){
                        if(address===current.Wled&&tracker===monitor)monitor.record(performance.now()-started,info,true);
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
                    },function(error){
                        if(address===current.Wled&&tracker===monitor)monitor.record(0,null,false);
                        json(res,{error:error.message},400);
                    });
                } catch(error) { json(res,{error:error.message},400); }
            }, function() { json(res,{error:'Probe payload too large'},413); });
            return true;
        }
        if (sub !== 'settings' || req.method !== 'POST') return false;
        readBody(req, 32768, res, function(body) {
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
                if(!field || !valid(field,patch[k]))throw Error('Invalid setting: '+k);
                next[k]=patch[k];
            });
            if(next.Wled!=='127.0.0.1' && !isPrivateIpv4(next.Wled))throw Error('Enter a private IPv4 address for WLED');
            next.Leds=next.TopCount+next.RightCount+next.BottomCount+next.LeftCount;
            var switching=next.Wled!==previous.Wled;
            return (switching?enterWled(next.Wled):Promise.resolve()).then(function(info){
                if(stopped)throw Error('Shard stopped');
                if(info)selectLayout(next,previous,patch,info.leds.count);
                if(next.Leds<1 || next.Leds>4096)throw Error('The four sides must total 1 to 4096 LEDs.');
                const issue=segmentError(next.Segments,next);
                if(issue)throw Error(issue);
                next.SendHz=Math.min(next.SendHz,ceiling(next.Wled));
                persist(next,previous);
                if(switching){nextProbe=0;monitor=health(next.Wled);stateOnly=false;}
                current=next;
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
    route.maxFPS=()=>ceiling(current.Wled);
    route.values=load;
    route.readPower=readPower;
    route.recordPower=(power,ms)=>monitor.record(ms,power.info,typeof power.on==='boolean');
    route.start=function(){
        stopped=false;
        return serial(function(){
            persist(current);
            return Object.keys(savedWledStates).reduce(function(chain,address){
                return address===current.Wled?chain:chain.then(function(){return restoreWled(address).catch(function(){});});
            },Promise.resolve());
        });
    };
    route.pause=function(){stopped=true;};
    route.stop=function(){
        stopped=true;
        return serial(function(){return restoreWled(current.Wled);});
    };
    return route;
};
