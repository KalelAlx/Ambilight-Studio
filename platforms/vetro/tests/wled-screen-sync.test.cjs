'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname,'..');

test('WLED helper payload verification rejects source mismatch', () => {
    const {verifyPayload} = require('../scripts/build-wled-screen-sync-helper.cjs');
    const rebuilt = Buffer.from('Colour.dll fixture');
    assert.throws(() => verifyPayload(rebuilt, Buffer.from('different').toString('base64')), /SHA-256 mismatch/);
});

test('WLED source has no WLED Freqwave mode and uses runtime files', () => {
    const files = ['index.js','settings.js','Colour.cs','controls.json','panel.html'].map(name => fs.readFileSync(path.join(root,name.endsWith('.cs')?'helpers':'plugins','wled-screen-sync',name),'utf8'));
    const joined = files.join('\n');
    assert(!/Freqwave|Lighting.?===?.?['"]audio|WLED audio sync/.test(joined));
    assert(!/\/tmp\/ambilight-studio-(rate|preview)/.test(joined));
    assert(joined.includes('runtimeDir'));
    assert(joined.includes('screen-audio'));
});

test('WLED helper has platform and 32-bit native guards', () => {
    const colour = fs.readFileSync(path.join(root,'helpers/wled-screen-sync/Colour.cs'),'utf8');
    const plane = fs.readFileSync(path.join(root,'helpers/wled-screen-sync/VideoPlaneCapture.cs'),'utf8');
    assert.match(colour,/--check-platform/);
    assert.match(colour,/IntPtr\.Size!=4/);
    assert.match(plane,/IntPtr\.Size != 4/);
});

const http = require('node:http');
const events = require('node:events');
const os = require('node:os');
const controller = require('../plugins/wled-screen-sync/controller');

test('controller deadlines, oversized bodies and interrupted responses complete once', async t => {
    const srv=http.createServer((req,res)=>{
        if(req.url==='/large')res.end(Buffer.alloc(65537));
        else if(req.url==='/partial'){res.write('part'); setImmediate(()=>res.destroy());}
    });
    await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
    t.after(()=>srv.close());
    for(const path of ['/large','/partial','/silent']){
        let calls=0;
        const error=await new Promise(resolve=>controller('127.0.0.1',path,150,null,e=>{
            calls++;resolve(e);
        },srv.address().port));
        assert(error instanceof Error);
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(calls,1);
    }
});

function harness(t, initial) {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-check-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    let data={...initial}, failRestore=false, rejectPowerOn, rejectInfo;
    const writes=[], commands=[], requests=[], power=new Map();
    t.mock.method(http,'request',(opts,onResponse)=>{
        const req=new events.EventEmitter();
        req.setTimeout=req.destroy=()=>{};
        req.end=body=>queueMicrotask(()=>{
            requests.push(opts);
            if(opts.path==='/json/state' && power.get(opts.host)==='timeout'){
                req.emit('error',Error('timeout'));return;
            }
            const res=new events.EventEmitter();
            res.statusCode=200;
            let result=opts.port===8001?{device:{PowerState:power.get('tv')||'on'}}:opts.path==='/json/info'
                ? {brand:'Vendor',vid:opts.host===rejectInfo?undefined:2412,ver:'0.15.0',leds:{count:538}}
                : opts.path==='/json/cfg'?{private:'omit',hw:{led:{ins:[{type:22,len:538,order:1,pin:[5]}]}}}
                : {on:power.get(opts.host)??true,bri:60,seg:[{id:0,fx:77}]};
            if(body){
                const patch=JSON.parse(body); writes.push(patch);
                if(failRestore && patch.on===false)res.statusCode=503;
                const accepted=res.statusCode===200 && !(patch.on===true && opts.host===rejectPowerOn);
                if(accepted && typeof patch.on==='boolean')power.set(opts.host,patch.on);
                result={success:accepted};
            }
            const finish=()=>{onResponse(res);res.emit('data',Buffer.from(JSON.stringify(result)));res.emit('end');};
            if(opts.path==='/json/state'&&typeof power.get(opts.host)==='function'){
                result.on=true;power.get(opts.host)(finish);
            }else finish();
        });
        return req;
    });
    return {ctx:{dir,config:{get:()=>structuredClone(data),set:v=>{data=structuredClone(v);}},
        execute:async cmd=>{commands.push(cmd);return {exit_code:0,stdout:cmd.includes('MainPID')?'stopped':'inactive'};}},
        writes,commands,requests,power,fail:v=>{failRestore=v;},
        rejectPowerOn:host=>{rejectPowerOn=host;},rejectInfo:host=>{rejectInfo=host;}};
}

test('legacy off snapshot survives lost stop and retries failed restore without powering on',async t=>{
    const h=harness(t,{Wled:'192.168.2.1',savedWledStates:{'192.168.2.1':{on:false}}}), create=require('../plugins/wled-screen-sync/settings');
    const instance=()=>create(h.ctx,()=>({}),()=>{});
    await instance().start();
    assert.deepEqual(h.ctx.config.get().savedWledStates,{'192.168.2.1':{on:false}});
    const restart=instance();await restart.start();
    h.fail(true);await assert.rejects(restart.stop(),/503/);
    assert.deepEqual(h.ctx.config.get().savedWledStates,{'192.168.2.1':{on:false}});
    h.fail(false);await restart.stop();
    assert.deepEqual(h.ctx.config.get().savedWledStates,{});
    assert.deepEqual(h.writes,[{on:false},{on:false}]);
});

test('a launch acknowledgement does not reset the five-start crash budget',async t=>{
    const h=harness(t,{Wled:'192.168.2.1',Lighting:'tv-audio'});
    const timers=new Map();
    t.mock.method(global,'setInterval',(fn,ms)=>{timers.set(ms,fn);return ms;});
    t.mock.method(global,'clearInterval',ms=>timers.delete(ms));
    let now=50000;
    t.mock.method(Date,'now',()=>now);
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    await shard.start();
    for(let i=0;i<20;i++){now+=65000;await timers.get(5000)();timers.get(2000)();}
    assert.equal(h.commands.filter(cmd=>cmd.includes('systemd-run')).length,5);
    assert.equal(shard.status().state,'failed');
    assert(!h.commands.some(cmd=>cmd.startsWith('busctl') || cmd.startsWith('systemctl stop')));
    await shard.stop();
});

test('WLED validation failure keeps capture stopped and Start validates again before launch',async t=>{
    const address='192.168.2.1', h=harness(t,{Wled:address});
    h.rejectInfo(address);
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    t.after(()=>shard.stop());
    await shard.start();
    assert.equal(shard.status().state,'validation-backoff');
    assert.match(shard.status().stdout,/Retrying in 5 seconds/);
    assert(!h.commands.some(command=>command.includes('systemd-run')));
    assert(!fs.existsSync(path.join(h.ctx.dir,'runtime','capture-heartbeat')));

    let checks=h.requests.filter(request=>request.path==='/json/info').length;
    const refused=await routeCall(shard.route,'POST','capture-action',{action:'start'});
    assert.equal(refused.body.ok,false);
    assert(h.requests.filter(request=>request.path==='/json/info').length>checks);
    assert(!h.commands.some(command=>command.includes('systemd-run')));

    h.rejectInfo(null);
    checks=h.requests.filter(request=>request.path==='/json/info').length;
    const started=await routeCall(shard.route,'POST','capture-action',{action:'start'});
    assert.equal(started.body.ok,true);
    assert(h.requests.filter(request=>request.path==='/json/info').length>checks);
    assert(h.commands.some(command=>command.includes('systemd-run')));
});

test('cold boot validation retries with backoff before enabling capture',async t=>{
    const address='192.168.2.1', h=harness(t,{Wled:address});
    const timers=new Map();
    t.mock.method(global,'setInterval',(fn,ms)=>{timers.set(ms,fn);return ms;});
    t.mock.method(global,'clearInterval',ms=>timers.delete(ms));
    let now=50000;
    t.mock.method(Date,'now',()=>now);
    h.rejectInfo(address);
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    t.after(()=>shard.stop());
    await shard.start();
    const count=()=>h.requests.filter(request=>request.path==='/json/info').length;
    const initial=count();
    await timers.get(5000)();
    assert.equal(count(),initial);
    now+=5000;
    await timers.get(5000)();
    assert.equal(count(),initial+1);
    assert.match(shard.status().stdout,/Retrying in 10 seconds/);
    assert(!h.commands.some(command=>command.includes('systemd-run')));
    assert(!fs.existsSync(path.join(h.ctx.dir,'runtime','capture-heartbeat')));
    h.rejectInfo(null);
    now+=10000;
    await timers.get(5000)();
    assert.equal(count(),initial+2);
    assert(h.commands.some(command=>command.includes('systemd-run')));
});

test('loopback target does not start the helper or poll HDR',async t=>{
    const h=harness(t,{Wled:'127.0.0.1'});
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    await shard.start();await shard.stop();
    assert(!h.commands.some(cmd=>cmd.includes('systemd-run')||cmd.startsWith('busctl')));
    assert.equal(h.writes.length,0);
});

function routeCall(fn, method, sub, payload) {
    return new Promise(resolve => {
        const req = new events.EventEmitter();
        req.method = method;
        req.destroy = () => {};
        let code = 200, out = '';
        const res = {
            writeHead(c) { code = c; },
            end(data) { out = data ? data.toString() : ''; resolve({code, body: out ? JSON.parse(out) : null}); }
        };
        fn(req, res, sub);
        if (payload !== undefined) {
            req.emit('data', Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)));
            req.emit('end');
        }
    });
}

test('wled-probe and settings accept only private WLED targets and preserve explicit side counts', async t => {
    const h = harness(t, {Wled: '127.0.0.1'});
    const create = require('../plugins/wled-screen-sync/settings');
    const route = create(h.ctx, () => ({state: 'active'}), () => {});
    for (const bad of ['127.0.0.1', '0.0.0.0', '169.254.1.1', '224.0.0.1', '255.255.255.255', '192.0.2.1', '172.32.0.1', '192.168.1.01']) {
        const res = await routeCall(route, 'POST', 'wled-probe', {address: bad});
        assert.equal(res.code, 400);
    }
    assert.equal(route.values().Wled,'');
    assert.equal((await routeCall(route,'POST','settings',{Wled:'127.0.0.1'})).code,400);
    const badSetting = await routeCall(route, 'POST', 'settings', {Wled: '192.0.2.1'});
    assert.equal(badSetting.code, 400);
    assert.equal(h.requests.length, 0);
    h.rejectInfo('10.0.0.1');
    assert.equal((await routeCall(route, 'POST', 'settings', {Wled: '10.0.0.1'})).code, 400);
    assert.equal((await routeCall(route, 'POST', 'wled-probe', {address: '10.0.0.1'})).code, 400);
    assert(h.requests.every(request=>request.path==='/json/info'));
    assert.equal(h.writes.length, 0);
    const custom = await routeCall(route, 'POST', 'settings', {
        Wled: '192.168.2.50', TopCount: 50, RightCount: 10, BottomCount: 0, LeftCount: 10
    });
    assert.equal(custom.code, 200);
    assert.equal(custom.body.values.TopCount, 50);
    assert.equal(custom.body.values.BottomCount, 0);
    assert.equal(custom.body.values.Leds, 70);
});

test('unreachable prior WLED controller does not lock out target switching and stale preview is cleared', async t => {
    const h = harness(t, {Wled: '192.168.2.1', savedWledStates: {'192.168.2.1': {on: false}}});
    h.fail(true);
    const create = require('../plugins/wled-screen-sync/settings');
    let liveState = {state: 'stopped'};
    const route = create(h.ctx, () => liveState, () => {});
    const sw = await routeCall(route, 'POST', 'settings', {Wled: ''});
    assert.equal(sw.code, 200);
    assert.equal(h.ctx.config.get().Wled, '');
    assert.deepEqual(h.ctx.config.get().savedWledStates, {'192.168.2.1': {on: false}});

    fs.mkdirSync(path.join(h.ctx.dir, 'runtime'), {recursive: true});
    const previewPath = path.join(h.ctx.dir, 'runtime', 'preview.b64');
    fs.writeFileSync(previewPath, Buffer.alloc(144, 0xaa).toString('base64'));
    const stoppedPrev = await routeCall(route, 'GET', 'preview');
    assert.equal(stoppedPrev.body.rgb, '');
    liveState = {state: 'active'};
    const rgb=Buffer.alloc(144,0xaa).toString('base64');
    fs.writeFileSync(previewPath,rgb+'\n8,92,255');
    assert.deepEqual((await routeCall(route,'GET','preview')).body,{rgb,bands:[8,92,255]});
    fs.writeFileSync(previewPath,'\n0,0,25');
    assert.deepEqual((await routeCall(route,'GET','preview')).body,{rgb:'',bands:[0,0,25]});
    fs.writeFileSync(previewPath,rgb+'\n999,0,25');
    assert.equal((await routeCall(route,'GET','preview')).body.bands,null);
    fs.writeFileSync(previewPath,'\n8,92,255\n123456789012345678,87,42');
    assert.deepEqual((await routeCall(route,'GET','preview')).body.meter,{id:'123456789012345678',rms:87,rise:42});
    const oldTime = new Date(Date.now() - 10000);
    fs.utimesSync(previewPath, oldTime, oldTime);
    const stalePrev = await routeCall(route, 'GET', 'preview');
    assert.equal(stalePrev.body.rgb, '');
});

test('brightness changes never write controller state', async t => {
    const address='192.168.2.1';
    const h=harness(t,{Wled:address});
    h.power.set(address,true);
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    await route.start();
    const result=await routeCall(route,'POST','settings',{Brightness:40});
    assert.equal(result.code,200);
    assert.equal(h.ctx.config.get().Brightness,40);
    await route.stop();
    assert.deepEqual(h.writes,[]);
});

test('a rejected replacement leaves both controllers untouched', async t => {
    const previous='192.168.2.1', next='192.168.2.2';
    const h=harness(t,{Wled:previous});
    h.rejectInfo(next);h.power.set(previous,true);h.power.set(next,false);
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    await route.start();
    const result=await routeCall(route,'POST','settings',{Wled:next});
    assert.equal(result.code,400);
    assert.equal(h.ctx.config.get().Wled,previous);
    assert.equal(h.power.get(previous),true);
    assert.equal(h.power.get(next),false);
    assert.deepEqual(h.writes,[]);
});

test('capture stop and restart failures revoke the heartbeat and report failure', async t => {
    const h=harness(t,{Wled:'192.168.2.1',Lighting:'tv-audio'});
    let timedOut=false,blocked=false;
    h.ctx.execute=async cmd=>{
        h.commands.push(cmd);
        if(cmd.includes('MainPID'))return {exit_code:blocked?1:0,timed_out:timedOut,stdout:blocked?'':'stopped'};
        return {exit_code:0,stdout:'active'};
    };
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    t.after(()=>shard.stop());
    await shard.start();
    const heartbeat=path.join(h.ctx.dir,'runtime','capture-heartbeat');
    assert(fs.existsSync(heartbeat));
    blocked=true;
    const restart=await routeCall(shard.route,'POST','capture-action',{action:'restart'});
    assert.equal(restart.code,500);
    assert.equal(shard.status().state,'stop-failed');
    assert(!fs.existsSync(heartbeat));
    assert(!h.commands.some(command=>command.includes('systemd-run')));
    assert.equal((await routeCall(shard.route,'POST','capture-action',{action:'start'})).code,500);
    assert(!fs.existsSync(heartbeat));
    blocked=false;
    assert.equal((await routeCall(shard.route,'POST','capture-action',{action:'start'})).body.ok,true);
    assert(fs.existsSync(heartbeat));
    timedOut=true;
    const stop=await routeCall(shard.route,'POST','capture-action',{action:'stop'});
    assert.equal(stop.code,500);
    assert.match(stop.body.error,/timed out/);
    assert(!fs.existsSync(heartbeat));
});

test('picture settings and redundant Start keep the existing capture owner',async t=>{
    const h=harness(t,{Wled:'192.168.2.1',Lighting:'screen'});
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    t.after(()=>shard.stop());
    await shard.start();
    const count=h.commands.length;
    for(const patch of [{Smooth:12},{Source:'sampler'},{Source:'hybrid'},{SamplerSpeed:'adaptive'}]){
        assert.equal((await routeCall(shard.route,'POST','settings',patch)).code,200);
    }
    await routeCall(shard.route,'POST','capture-action',{action:'start'});
    assert.equal(h.commands.length,count);
    assert(!h.commands.some(c=>c.includes('systemctl stop')));
});

test('Ambilight MQTT discovery, command filtering, reconnect and cleanup',async t=>{
    const clients=[],actions=[],cfg={enabled:true,host:'broker',clientId:'tv1',topicPrefix:'living',password:'example',tls:true};
    let refresh;
    t.mock.method(global,'setInterval',fn=>{refresh=fn;return 1;});
    t.mock.method(global,'clearInterval',()=>{});
    class Client extends events.EventEmitter {
        constructor(opts){super();clients.push(this);this.opts=opts;this.sent=[];}
        connect(){this.emit('connect');}
        subscribe(topic){this.topic=topic;this.emit('subscribed',{topic,accepted:true});}
        publish(topic,value,opts){this.sent.push({topic,value,opts});}
        close(){this.closed=true;}
    }
    const bridge=require('../plugins/wled-screen-sync/ha-buttons')(a=>{actions.push(a);return {ok:true};},()=>({read:()=>cfg,Client}));
    const msg=(c,a,opts)=>c.emit('message',{topic:c.topic,payload:Buffer.from(a),...opts});
    bridge.enable(true);
    const c=clients[0];
    assert.notEqual(c.opts.clientId,cfg.clientId);
    assert.equal(c.opts.tls,true);
    assert.equal(c.topic,'living/tv1/ambilight/set');
    assert.deepEqual(c.sent.slice(0,3).map(x=>JSON.parse(x.value).payload_press),['start','stop','restart']);
    assert(c.sent.every(x=>x.opts.retain));
    assert(!JSON.stringify(c.sent).includes(cfg.password));
    msg(c,'stop',{retained:true});msg(c,'start',{duplicate:true});msg(c,'restart',{topic:'other'});msg(c,'unsupported');
    assert.deepEqual(actions,[]);
    let now=100000;
    t.mock.method(Date,'now',()=>now);
    for(const a of ['stop','start','restart']){
        msg(c,a);msg(c,a);
        await new Promise(resolve=>setImmediate(resolve));now+=1000;
    }
    assert.deepEqual(actions,['stop','start','restart']);
    c.emit('close');refresh();
    assert.equal(clients.length,2);
    msg(c,'stop');
    bridge.stop();
    const next=clients[1];
    assert(next.closed && next.sent.slice(-3).every(x=>x.value===''));
    msg(next,'start');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(actions.length,3);
});

test('settings show only the applicable picture, smoothing and audio controls', () => {
    const fields = require('../plugins/wled-screen-sync/controls.json');
    const html = fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const applies = require('node:vm').runInNewContext('('+html.slice(html.indexOf('function applies('),html.indexOf('function setView('))+')');
    const values = Object.fromEntries(fields.map(f=>[f.key,f.default]));
    for(const Lighting of ['screen','screen-audio','tv-audio']){
        for(const Source of ['auto','hybrid','sampler']){
            for(const Blend of [0,60]){
                const mode={...values,Lighting,Source,Blend};
                const shown=fields.filter(f=>applies(f,mode)).map(f=>f.key);
                assert.equal(shown.includes('Smooth'),Lighting!=='tv-audio');
                assert.equal(shown.includes('AudioSmoothing'),Lighting!=='screen');
                assert.equal(shown.includes('AudioSensitivity'),Lighting!=='screen');
                assert(!fields.some(f=>f.key==='AudioSampling'));
                assert.equal(shown.includes('Glow'),Lighting!=='tv-audio');
                const tint=fields.find(f=>f.key==='GlowColor');
                assert.equal(applies(tint,{...mode,Glow:0}),false);
                assert.equal(applies(tint,{...mode,Glow:12}),Lighting!=='tv-audio');
                assert.equal(shown.includes('ZonesMode'),Lighting!=='tv-audio'&&Source!=='sampler');
                assert.equal(shown.filter(k=>/Effect$|Reaction$/.test(k)).length,Lighting==='screen'?0:1);
            }
        }
    }
    function shown(key,patch){return applies(fields.find(f=>f.key===key),{...values,...patch});}
    assert(!shown('FrameInterpolation',{Smooth:0}));
    assert(!shown('EdgeDefinition',{SampleMode:'extension',LightDiffusion:0}));
    assert(!shown('InterpolateSampler',{Fallback:4}));
    assert(!shown('SampleMode',{Source:'sampler',Fallback:4}));
    assert(shown('SampleMode',{Source:'auto',Fallback:4}));
    assert(!shown('Zones',{ZonesMode:'custom'}));
    assert.deepEqual(fields.filter(f=>f.group==='TV audio'&&applies(f,{...values,Lighting:'screen-audio',AudioBlend:0})).map(f=>f.key),['AudioBlend']);
});

test('upgrades rhythm toggle preserving both active effects',async t=>{
    const h=harness(t,{RhythmFocus:true,AudioSampling:'music',MusicEffect:'beat',PictureMusicEffect:'bass'});
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    await route.start();
    const v=h.ctx.config.get();
    assert.deepEqual([v.AudioSampling,v.AudioReaction,v.PictureAudioReaction],[undefined,'beat','bass']);
    assert.equal(v.RhythmFocus,undefined);
});
for(const [label,old,expected] of [
    ['Zen',{Zen:true,ZenBlend:62,ZenFloor:15,ZenFade:950},[62,15,950,16]],
    ['whole strip',{Zen:false,ZenBlend:60,SampleMode:'whole'},[100,0,125,16]],
    ['median',{SampleMode:'median'},[0,0,125,16]],
    ['edge weighted',{SampleMode:'weighted'},[0,0,125,16]],
    ['outer edge',{SampleMode:'edge'},[0,0,125,0]]
])test('migrates '+label+' without changing controller settings',async t=>{
    const h=harness(t,{...old,HaButtons:true,Brightness:80,CaptureHz:30,CaptureResolution:'640x360'});
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    await route.start();
    const v=h.ctx.config.get();
    assert.deepEqual([v.Blend,v.Glow,v.Smooth,v.Depth],expected);
    assert.equal(v.HaButtons,true);
    assert.equal(v.Brightness,80);
    assert.equal(v.SampleMode,'average');
    for(const k of ['Zen','ZenBlend','ZenFade','ZenFloor','CaptureHz','CaptureResolution'])assert(!(k in v));
    await route.stop();
});

test('calibration validates temporary patterns and leaves saved gains alone',async t=>{
    const h=harness(t,{Wled:'192.168.2.1',Red:130});
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    t.after(()=>shard.stop());
    await shard.start();
    const file=path.join(h.ctx.dir,'runtime','calibration');
    const post=(step,values)=>routeCall(shard.route,'POST','calibrate',{step,values});
    assert.equal((await post(4,[226,100,100,100,100])).code,400);
    assert.equal((await post(7,[120,100,100,100,100])).code,400);
    assert(!fs.existsSync(file));
    assert.equal((await post(1,[225,100,100,100,100])).code,200);
    assert.equal((await post(1,[226,100,100,100,100])).code,400);
    const now=Date.now();
    assert.equal((await post(4,[120,100,100,100,100])).code,200);
    const [end,...pattern]=fs.readFileSync(file,'utf8').split(' ').map(Number);
    assert(end>=now+15000&&end<=Date.now()+15000);
    assert.deepEqual(pattern,[4,120,100,100,100,100]);
    assert.equal((await post(7,[120,100,100,100,100,99])).code,400);
    assert.equal((await post(7,[120,100,100,100,100,1001])).code,400);
    assert.equal((await post(7,[120,100,100,100,100,400])).code,200);
    const edges=layout=>routeCall(shard.route,'POST','calibrate',{step:8,values:[100,100,100,100,100],layout});
    assert.equal((await edges([4096,1,0,0,15,0,0,0])).code,400);
    assert.equal((await edges([50,20,50,20,0,0,0,0])).code,400);
    const draft=[50,20,50,20,15,3,1,5];
    assert.equal((await edges(draft)).code,200);
    assert.deepEqual(fs.readFileSync(file,'utf8').split(' ').slice(-8).map(Number),draft);
    assert.equal(h.ctx.config.get().Leds,538);
    assert.equal(h.ctx.config.get().Reference,203);
    assert.equal(h.ctx.config.get().Red,130);
    assert.equal((await post(9)).code,200);
    const [expires,...photo]=fs.readFileSync(file,'utf8').split(' ').map(Number);
    assert(expires>Date.now()+55000 && expires<=Date.now()+60000);
    assert.deepEqual(photo,[9,100,100,100,100,100]);
    assert.equal((await post(10)).code,200);
    assert.deepEqual(fs.readFileSync(file,'utf8').split(' ').slice(1).map(Number),[10,100,100,100,100,100]);
    assert.equal((await post(0)).code,200);
    assert(!fs.existsSync(file));
});

test('guided setup opens on a fresh install until dismissed and survives restart', async t=>{
    const h=harness(t,{});
    const create=()=>require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    const route=create();
    await route.start();
    assert.equal(h.ctx.config.get().SetupDone,false);
    assert.equal((await routeCall(route,'POST','settings',{SetupDone:'yes'})).code,400);
    await routeCall(route,'POST','settings',{Wled:'192.168.2.1'});
    assert.equal(h.ctx.config.get().SetupDone,false);
    await routeCall(route,'POST','settings',{SetupDone:true});
    assert.equal((await routeCall(create(),'GET','settings')).body.values.SetupDone,true);
    await route.stop();
});
test('upgrading a configured strip skips setup and preserves saved counts',async t=>{
    const h=harness(t,{Wled:'192.168.2.1',TopCount:85});
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    await route.start();
    assert.equal(h.ctx.config.get().SetupDone,true);
    assert.equal(h.ctx.config.get().TopCount,85);
    await route.stop();
});

test('offline MQTT removal retries the original broker and never accepts commands',async t=>{
    const cfg={host:'original',clientId:'tv',password:'private'},clients=[],actions=[];
    const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'mqtt-check-')),'pending');
    t.after(()=>fs.rmSync(path.dirname(file),{recursive:true,force:true}));
    let tick,online=true;
    t.mock.method(global,'setInterval',fn=>{tick=fn;return 1;});
    t.mock.method(global,'clearInterval',()=>{tick=null;});
    class Client extends events.EventEmitter{
        constructor(opts){super();this.opts=opts;this.sent=[];clients.push(this);}
        connect(){this.emit(online?'connect':'close');}
        subscribe(topic){this.emit('subscribed',{topic,accepted:true});}
        publish(topic,value,opts){this.sent.push({topic,value,opts});}
        close(){this.closed=true;}
    }
    const create=()=>require('../plugins/wled-screen-sync/ha-buttons')(a=>actions.push(a),()=>({read:()=>cfg,Client}),file);
    const bridge=create();
    bridge.enable(true);
    const first=clients[0];
    online=false;first.emit('close');tick();
    bridge.enable(false);
    assert.match(bridge.status(),/remove/);
    assert(!fs.readFileSync(file,'utf8').includes(cfg.password));
    cfg.host='replacement';online=true;tick();
    const cleanup=clients.at(-1);
    assert.equal(cleanup.opts.host,'original');
    assert.deepEqual(cleanup.sent.slice(1).map(p=>p.topic),first.sent.slice(0,3).map(p=>p.topic));
    assert(cleanup.sent.slice(1).every(p=>p.value===''&&p.opts.retain));
    assert.equal(cleanup.sent[0].value,'offline');
    assert(cleanup.closed&&!tick);
    cleanup.emit('message',{topic:'vetro/tv/ambilight/set',payload:Buffer.from('start')});
    assert.deepEqual(actions,[]);
    bridge.enable(true);
    online=false;clients.at(-1).emit('close');bridge.enable(false);await bridge.stop();
    const restored=create();online=true;restored.enable(false);
    assert.equal(clients.at(-1).sent.length,4);
    assert.equal(restored.status(),'Off');
    assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),[]);
    restored.stop();
});

test('MQTT Sync and tuning controls share saved state and never expose wiring or controller settings',async t=>{
    const h=harness(t,{Wled:'192.168.2.1',HaButtons:true});
    const clients=[];
    class Client extends events.EventEmitter{
        constructor(){super();clients.push(this);this.sent=[];}
        connect(){this.emit('connect');}
        subscribe(topic){this.topic=topic;this.emit('subscribed',{topic,accepted:true});}
        publish(topic,value,opts){this.sent.push({topic,value,opts});}
        close(){}
    }
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}),v=>bridge.publishState(v));
    const bridge=require('../plugins/wled-screen-sync/ha-buttons')(()=>assert.fail(),()=>({
        Client,read:()=>({host:'local',clientId:'tv1'})
    }),null,{read:route.values,write:route.remote});
    t.after(()=>bridge.stop());
    await route.start();bridge.enable(true);
    const c=clients[0],configs=c.sent.filter(x=>x.value && x.topic.endsWith('/config')).map(x=>JSON.parse(x.value));
    assert(c.sent.some(x=>x.topic.endsWith('/ambilight_audio_profile/config') && x.value==='' && x.opts.retain));
    assert.equal(configs.length,13);
    assert.equal(configs.find(x=>x.name==='Ambilight Sync').payload_off,'sync=OFF');
    const state=()=>JSON.parse(c.sent.filter(x=>x.topic.endsWith('/state')).at(-1).value);
    assert.equal(state().sync,'ON');
    const msg=(payload,opts)=>c.emit('message',{topic:c.topic,payload:Buffer.from(payload),...opts});
    for(const payload of ['sync=OFF','brightness=62.0','mode=Screen + TV audio','source=hybrid','smoothing=2000','audio_sensitivity=142','glow=5','blend=28','saturation=180','audio_intensity=65'])msg(payload);
    msg('sync=ON',{retained:true});msg('sync=ON',{duplicate:true});
    for(const invalid of ['brightness=101','brightness=1.5','Wled=192.168.2.2','sync=true','mode=bad','HaButtons=false'])msg(invalid);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(state(),{sync:'OFF',brightness:62,mode:'Screen + TV audio',source:'Hybrid (full picture + TV sampler)',smoothing:2000,audio_sensitivity:142,glow:5,blend:28,saturation:180,audio_intensity:65});
    assert.equal(h.ctx.config.get().Wled,'192.168.2.1');
    assert.equal(h.ctx.config.get().Sync,false);
    assert.equal(h.writes.length,0);
    await routeCall(route,'POST','settings',{Sync:true});
    assert.equal(state().sync,'ON');
    bridge.enable(false);
    assert.equal(c.sent.filter(x=>x.value===''&&x.opts.retain).length,16);
    await route.stop();
});

test('Screen Extension projects the illustrated stripe and hides incompatible controls',()=>{
    const html=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const project=Function(html.slice(html.indexOf('function projectEdge('),html.indexOf('function zoneRgb('))+';return projectEdge')();
    const rows=[0,6,12].map(d=>Array.from({length:96},(_,i)=>[Math.abs(i-48-d)<=3?210:16,128,128]));
    const v={Lighting:'screen',SampleMode:'extension',ExtensionDistance:12,LightDiffusion:0,EdgeDefinition:75};
    assert.equal(project(rows,36,v).sum[0],840);
    assert.equal(project(rows,42,v).sum[0],64);
    assert.equal(project(rows,36,{...v,Footprint:2}).sum[0],840);
    assert.equal(project(rows,33,{...v,Footprint:16}).sum[0],840);
    const wide=[Array.from({length:96},(_,i)=>[i>=30&&i<58?210:16,128,128])];
    assert.equal(project(wide,35,{...v,ExtensionDistance:0,Footprint:6}).sum[0],64);
    assert.equal(project(wide,36,{...v,ExtensionDistance:0,Footprint:6}).sum[0],840);
    const applies=Function(html.slice(html.indexOf('function applies('),html.indexOf('function setView('))+';return applies')();
    for(const Source of ['auto','hybrid','sampler']){
        const visible=require('../plugins/wled-screen-sync/controls.json').filter(f=>applies(f,{...v,Source,LightDiffusion:25})).map(f=>f.key);
        for(const key of ['ExtensionDistance','LightDiffusion','EdgeDefinition','Footprint'])assert.equal(visible.includes(key),Source!=='sampler');
        assert(!visible.includes('Depth'));
    }
});

test('Capture illustration uses native four-read rules and sampler per-edge selection', () => {
    const panel = fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const rules = panel.slice(panel.indexOf('function previewYuv('),panel.indexOf('var zoneLayout='));
    const {zoneSum, samplerEdge, edgeColor} = Function(rules+';return {zoneSum,samplerEdge,edgeColor}')();
    const reads = [[40,128,128],[60,128,128],[100,128,128],[200,170,128]];
    assert.deepEqual(zoneSum(reads,'average'),[267,512,512]);
    assert.deepEqual(zoneSum(reads,'side'),[400,554,512]);
    assert.deepEqual(zoneSum(reads,'median'),[320,512,512]);
    assert.deepEqual(zoneSum(reads,'weighted'),[296,528,512]);
    assert.deepEqual(zoneSum(reads,'inner'),[800,680,512]);
    const split = [[230,128,128],[80,80,140],[90,130,190],[60,128,128]];
    assert.deepEqual(zoneSum(split,'average'),[460,466,586]);
    assert.deepEqual(zoneSum(split,'accent'),[360,520,760]);
    assert.deepEqual(zoneSum(split,'highlight'),[920,512,512]);
    const spots = [[240,20,10],[210,210,210]];
    const mapped = samplerEdge(spots,3,true);
    assert.deepEqual(mapped,[spots[0],[225,115,110],spots[1]]);
    assert.deepEqual(samplerEdge(spots,3,false),[spots[0],spots[0],spots[1]]);
    assert.deepEqual(edgeColor(mapped,'side',true),[225,115,110]);
    assert.deepEqual(edgeColor(mapped,'highlight',true),spots[1]);
    assert.deepEqual(edgeColor(mapped,'accent',true),spots[0]);
    assert.equal(edgeColor(mapped,'accent',false),null);
    assert.equal(edgeColor(mapped,'median',true),null);
});

test('Capture preview keeps draft layout and confirmed HDR during fallback and retries', () => {
    const panel = fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const rules = panel.slice(panel.indexOf('var captureInfo='),panel.indexOf('function showsOutput('));
    const preview = Function(rules+';return function(v,data,text){captureSummary(data,text);return captureLayout(v,538,captureInfo.hdr);}')();
    const v={Source:'hybrid',Hdr:'auto',ZonesMode:'custom',Zones:64,Fallback:8};
    const expected={sampler:false,hybrid:true,hdr:true,zones:64,probes:4};
    assert.deepEqual(preview(v,{tvHdr:true},'960x540 video plane, 538 regions, SDR BT.709'),expected);
    assert.deepEqual(preview(v,{},'TV sampled RGB, 16 regions'),expected);
    assert.deepEqual(preview(v,{state:'starting'},''),expected);
    assert.equal(preview({...v,Hdr:'off'},{tvHdr:true},'HDR10 PQ').hdr,false);
    assert.equal(preview({...v,Hdr:'on'},{tvHdr:false},'SDR BT.709').hdr,true);
    assert.equal(preview(v,{tvHdr:false},'HDR10 PQ').hdr,false);
    assert.equal(preview({...v,Source:'sampler'},{tvHdr:true},'16 regions').probes,8);
    assert.equal(preview({...v,Source:'auto'},{},'TV sampled RGB, 16 regions').sampler,false);
});

test('MQTT disable before socket close retains cleanup until a broker response', t=>{
    const clients=[],dir=fs.mkdtempSync(path.join(os.tmpdir(),'ambilight-mqtt-'));
    const file=path.join(dir,'pending');
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    let tick;
    t.mock.method(global,'setInterval',fn=>{tick=fn;return 1;});
    t.mock.method(global,'clearInterval',()=>{tick=null;});
    class Client extends events.EventEmitter {
        constructor(){super();this.sent=[];clients.push(this);}
        connect(){this.emit('connect');}
        subscribe(topic){this.topic=topic;if(this===clients[0])this.ack();}
        ack(){this.emit('subscribed',{topic:this.topic,accepted:true});}
        publish(topic,value){this.sent.push({topic,value});}
        close(){this.closed=true;}
    }
    const bridge=require('../plugins/wled-screen-sync/ha-buttons')(()=>assert.fail(),
        ()=>({Client,read:()=>({host:'broker',clientId:'tv'})}),file);
    const pending=()=>JSON.parse(fs.readFileSync(file,'utf8')).length;
    bridge.enable(true);
    bridge.enable(false);
    assert.equal(pending(),1);
    assert.equal(clients.length,2);
    clients[0].emit('close');
    clients[1].emit('close');
    tick();
    clients[1].ack();
    assert.equal(pending(),1);
    assert.deepEqual(clients[2].sent,clients[1].sent);
    assert.equal(clients[2].sent.filter(m=>m.value==='').length,3);
    clients[2].ack();
    assert.equal(pending(),0);
    assert.equal(tick,null);
    bridge.stop();
});

test('preview uses exact sampled LEDs on short strips and nearest samples on long strips',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const slot=Function(panel.slice(panel.indexOf('function previewSlot('),panel.indexOf('function createWallLight('))+';return previewSlot')();
    for(const n of [...Array.from({length:48},(_,i)=>i+1),49,97,538,4096]){
        const samples=Array.from({length:48},(_,i)=>Math.floor(i*n/48));
        for(let i=0;i<n;i++){
            const index=slot(i,n);
            assert.equal(Math.abs(samples[index]-i),Math.min(...samples.map(x=>Math.abs(x-i))));
        }
    }
    assert.equal(Math.floor(slot(4,5)*5/48),4);
});

test('a new controller after Stop restores Start without resuming capture',async t=>{
    const h=harness(t,{Wled:'192.168.2.1'});
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    t.after(()=>shard.stop());
    await shard.start();
    const post=(path,body)=>routeCall(shard.route,'POST',path,body);
    assert.equal((await post('capture-action',{action:'stop'})).body.state,'stopped');
    assert.equal((await post('settings',{Wled:''})).code,200);
    assert.equal(shard.status().state,'waiting');
    assert.equal((await post('settings',{Wled:'192.168.2.2'})).code,200);
    assert.equal((await routeCall(shard.route,'GET','live')).body.state,'stopped');
    const heartbeat=path.join(h.ctx.dir,'runtime','capture-heartbeat');
    assert(!fs.existsSync(heartbeat));
    assert.equal((await post('capture-action',{action:'start'})).body.ok,true);
    assert(fs.existsSync(heartbeat));
});

test('delayed MQTT cleanup through another broker address restores active discovery, state and availability',t=>{
    const cfg={host:'192.168.1.10',clientId:'tv'},retained=new Map();
    const values=Object.fromEntries(require('../plugins/wled-screen-sync/controls.json').map(f=>[f.key,f.default]));
    let tick,recovered=false,ack;
    t.mock.method(global,'setInterval',fn=>{tick=fn;return 1;});
    t.mock.method(global,'clearInterval',()=>{});
    class Client extends events.EventEmitter{
        constructor(options){super();this.clean=options.clientId.startsWith('clean-');}
        connect(){this.emit(this.clean&&!recovered?'close':'connect');}
        subscribe(topic){
            const confirm=()=>this.emit('subscribed',{topic,accepted:true});
            if(this.clean)ack=confirm;else confirm();
        }
        publish(topic,value,opts){
            assert(opts.retain);
            if(value==='')retained.delete(topic);else retained.set(topic,value);
        }
        close(){}
    }
    const bridge=require('../plugins/wled-screen-sync/ha-buttons')(()=>assert.fail(),
        ()=>({Client,read:()=>cfg}),null,{read:()=>values});
    t.after(()=>bridge.stop());
    bridge.enable(true);
    cfg.host='broker.local';tick();
    values.Brightness=42;bridge.publishState(values);
    const active=new Map(retained);
    assert.equal(active.size,15);
    assert.equal(JSON.parse(active.get('vetro/tv/ambilight/state')).brightness,42);
    recovered=true;tick();
    assert.deepEqual([...retained.values()],['offline']);
    ack();
    assert.deepEqual(retained,active);
});

test('live strip display lifts dim colors without lighting black or changing hue',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const display=Function(panel.slice(panel.indexOf('function displayStripColors('),panel.indexOf('function createWallLight('))+';return displayStripColors')();
    const rgb=Uint8Array.from([0,0,0,6,5,10,255,0,48,14,14,14]);
    display(rgb);
    assert.deepEqual(Array.from(rgb.slice(0,3)),[0,0,0]);
    assert(rgb[5]>50 && Math.abs(rgb[3]/rgb[5]-.6)<.02 && Math.abs(rgb[4]/rgb[5]-.5)<.02);
    assert.deepEqual(Array.from(rgb.slice(6,9)),[255,0,48]);
    assert(rgb[9]>rgb[5] && rgb[9]===rgb[10] && rgb[10]===rgb[11]);
});

test('legacy gains become direct RGB values exactly once',async t=>{
    const h=harness(t,{Red:90,Green:105,Blue:150,TrimRed:110,TrimGreen:80,TrimBlue:150});
    const create=()=>require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    const route=create();
    await route.start();
    const v=create().values();
    assert.deepEqual([v.Red,v.Green,v.Blue],[99,84,225]);
    assert(!('TrimRed' in h.ctx.config.get()));
});

test('saved white is neutral in both the illustration and live glow while edits stay visible',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const funcs=(a,b)=>panel.slice(panel.indexOf(a),panel.indexOf(b));
    const saved={Red:132,Green:99,Blue:62,Gamma:100,Brightness:100,Saturation:100,Black:0};
    const {previewRgb,relativeToWhite}=Function('saved',funcs('function relativeToWhite(','function createWallLight(')+funcs('function previewRgb(','function referenceGray(')+';return {previewRgb,relativeToWhite}')(saved);
    assert.deepEqual(previewRgb(saved,100,100,100),[100,100,100]);
    assert.deepEqual(previewRgb({...saved,Red:99},100,100,100),[75,100,100]);
    assert.deepEqual(Array.from(relativeToWhite(Uint8Array.of(132,99,62,0,0,0),saved)),[100,100,100,0,0,0]);
    assert.deepEqual(relativeToWhite([0,99,62],{...saved,Red:0}),[0,100,100]);
    assert.deepEqual(relativeToWhite([132,99,248],saved),[64,64,255]);
});

test('WLED probe returns only output metadata from cfg',async t=>{
    const h=harness(t,{});
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({}));
    const {body}=await routeCall(route,'POST','wled-probe',{address:'192.168.1.7'});
    assert.deepEqual(body.outputs,[{type:22,count:538,order:1}]);
    assert(!JSON.stringify(body).includes('omit'));
    assert.equal(h.writes.length,0);
});
test('photo estimator recovers neutral and weak red and rejects unusable photos',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const estimate=Function(panel.slice(panel.indexOf('function photoEstimate('),panel.indexOf('var photoActive='))+';return photoEstimate')();
    function frame(red){
        return [0,48,108,192].map(n=>[red,1,1].map(x=>Math.round(255*(1.055*Math.pow(.01+n*x/255,1/2.4)-.055))));
    }
    const neutral=estimate(frame(1)),warm=estimate(frame(.7));
    assert.deepEqual(neutral.rgb,[100,100,100]);
    assert(Math.abs(neutral.gamma-220)<5);
    assert(warm.rgb[0]>warm.rgb[1] && warm.rgb[0]<=150);
    assert.throws(()=>estimate(frame(1).reverse()));
    assert.throws(()=>estimate([...frame(1).slice(0,3),[255,255,255]]));
});

test('photo detects tilted or mirrored wall bands without manual points and rejects blank scenes',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const detect=Function(panel.slice(panel.indexOf('function photoEstimate('),panel.indexOf('var photoActive='))+';return detectPhoto')();
    const w=300,h=100,data=new Uint8ClampedArray(w*h*4);
    assert.throws(()=>detect(data,w,h),/Pattern not found/);
    for(const reverse of [true,false]){
        data.fill(0);
        for(let x=30;x<270;x++){
            const level=[48,192,0,108][Math.floor(((reverse?299-x:x)-30)/60)];
            for(let y=20;y<42;y++)for(let c=0;c<3;c++){
                data[4*((y+Math.round(x*.035))*w+x)+c]=255*(1.055*Math.pow(.01+level*(c?1:.7)/255,1/2.4)-.055);
            }
        }
        const result=detect(data,w,h);
        assert(result.rgb[0]>result.rgb[1]&&Math.abs(result.gamma-220)<8);
    }
});

test('camera ignores clipped rows when other rows agree on white balance',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const detect=Function(panel.slice(panel.indexOf('function photoEstimate('),panel.indexOf('var photoActive='))+';return detectPhoto')();
    const w=200,h=60,data=new Uint8ClampedArray(w*h*4);
    const bands=[[116,127,159],[180,201,237],[92,106,130],[153,160,198]];
    function draw(rows){
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            const i=Math.floor(x/50);
            data.set(i===1&&y>=rows?[198,223,255]:bands[i],4*(y*w+x));
        }
    }
    draw(0);assert.throws(()=>detect(data,w,h),/Too bright/);
    draw(22);const result=detect(data,w,h);
    assert(result.rgb[0]>result.rgb[1]&&result.rgb[1]>result.rgb[2]);
});

test('strip presets require an explicit selection and use package estimates',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const preset=Function(panel.slice(panel.indexOf('var stripModels='),panel.indexOf('var calMethod='))+';return stripPreset')();
    assert.equal(preset('choose').rgb,undefined);
    assert.equal(preset('detected').rgb,undefined);
    assert.deepEqual(preset('ws2811').rgb,[100,69,94]);
    assert.deepEqual(preset('pixel').rgb,[100,88,55]);
    assert.deepEqual(preset('sk6812').rgb,[100,100,100]);
});
test('whole TV photo finds a small off-center halo in portrait or landscape',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const detect=Function(panel.slice(panel.indexOf('function photoEstimate('),panel.indexOf('var photoActive='))+';return detectPhoto')();
    for(const [w,h,vertical] of [[420,240,false],[230,420,false],[420,240,true]]){
        const data=new Uint8ClampedArray(w*h*4).fill(30);
        for(let x=0;x<120;x++)for(let y=0;y<10;y++){
            const level=[48,192,0,108][Math.floor(x/30)];
            const k=vertical?(50+x)*w+170+y:(90+y)*w+68+x;
            for(let c=0;c<3;c++)data[k*4+c]=255*(1.055*Math.pow(.01+level*(c?1:.7)/255,1/2.4)-.055);
        }
        const result=detect(data,w,h);
        assert(result.rgb[0]>result.rgb[1]);
    }
});

test('camera white gains stay stable when wall falloff changes the gamma estimate',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const estimate=Function(panel.slice(panel.indexOf('function photoEstimate('),panel.indexOf('var photoActive='))+';return photoEstimate')();
    function sample(slope){
        return [0,48,108,192].map(n=>[.75,1,1.15].map(g=>Math.round(255*(1.055*Math.pow(.01+.6*g*Math.pow(n/192,slope),1/2.4)-.055))));
    }
    const a=estimate(sample(.75)),b=estimate(sample(1.35));
    assert.notEqual(a.gamma,b.gamma);
    assert.deepEqual(a.rgb,b.rgb);
});

test('camera combines consistent photos, ignores extreme casts and declines conflicting estimates',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const combine=Function(panel.slice(panel.indexOf('function combinePhotos('),panel.indexOf('var photoActive='))+';return combinePhotos')();
    const shots=[[150,94,25],[127,98,69],[130,101,55]].map((rgb,i)=>({rgb,gamma:i?null:190}));
    const sample={rgb:[125,100,75],gamma:110,brightness:85,saturation:114};
    assert.deepEqual(combine([sample]),{...sample,used:1});
    assert.deepEqual(combine([sample,{...sample,brightness:89,saturation:108},shots[0]]),
        {...sample,brightness:87,saturation:111,used:2});
    assert.equal(combine([sample,{...sample,brightness:50}]).brightness,undefined);
    const expected={rgb:[129,100,62],gamma:null,used:2};
    assert.deepEqual(combine(shots,5),expected);
    assert.deepEqual(combine(shots.slice().reverse(),5),expected);
    assert.throws(()=>combine([shots[0]],1),/color cast/);
    assert.deepEqual(combine([shots[1]],3),{rgb:shots[1].rgb,gamma:null,used:1});
    assert.throws(()=>combine([shots[1],{rgb:[90,110,110],gamma:null}],2),/Photos disagree/);
});

test('TV reference compares center white to ambient-subtracted wall light and rejects missing markers',()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const match=Function(panel.slice(panel.indexOf('function tvMatch('),panel.indexOf('var photoActive='))+';return tvMatch')();
    const w=420,h=300,data=new Uint8ClampedArray(w*h*4);
    function box(x,y,bw,bh,rgb){
        for(let j=y;j<y+bh;j++)for(let i=x;i<x+bw;i++)data.set(rgb,4*(j*w+i));
    }
    assert.throws(()=>match(data,w,h),/four gray/);
    Array(4).fill([88,88,88]).forEach((rgb,i)=>{
        box(90+224*(i%2),88+108*Math.floor(i/2),16,16,rgb);
    });
    box(162,107,96,54,[160,160,160]);
    function wall(rgb){
        [48,192,0,108].forEach((n,i)=>box(50+80*i,25,80,55,rgb.map(c=>Math.round(n*c))));
    }
    wall([1,1,1]);
    assert.deepEqual(match(data,w,h).rgb,[100,100,100]);
    // Saturated wall light outside the TV must not shift the blue marker.
    box(180,235,80,20,[60,85,210]);
    assert.deepEqual(match(data,w,h).rgb,[100,100,100]);
    box(90,196,16,16,[0,0,0]);
    assert.throws(()=>match(data,w,h),/four gray/);
    box(90,196,16,16,[88,88,88]);
    wall([.8,1,1.15]);
    const result=match(data,w,h);
    assert(result.rgb[0]>125&&result.rgb[2]<85&&result.gamma===null);
    wall([1,1,1]);
    [48,108,192].forEach((n,i)=>box(172+i*32,98,12,12,[n,n,n]));
    let chart=match(data,w,h,80);
    assert.equal(chart.gamma,100);
    assert.equal(chart.brightness,80);
    assert.equal(chart.saturation,null);
    [[160,80,80],[80,160,80],[80,80,160],[80,160,160],[160,80,160],[160,160,80]].forEach((rgb,i)=>{
        box(i<3?124:284,114+30*(i%3),12,12,rgb);
        box(i<3?25:371,60+60*(i%3),24,50,rgb);
    });
    chart=match(data,w,h,80);
    assert.equal(chart.saturation,100);
    assert.deepEqual(chart.rgb,[100,100,100]);
    box(162,107,96,54,[255,255,255]);
    assert.throws(()=>match(data,w,h),/clipped/);
});

function standbyHarness(t,initial){
    const address='192.168.2.1',h=harness(t,initial||{Wled:address,Lighting:'tv-audio'});
    const timers=new Map();
    t.mock.method(global,'setInterval',(fn,ms)=>{timers.set(ms,fn);return ms;});
    t.mock.method(global,'clearInterval',ms=>timers.delete(ms));
    let now=Date.now(),running=false;
    t.mock.method(Date,'now',()=>now);
    h.ctx.execute=async cmd=>{
        h.commands.push(cmd);
        if(cmd.includes('MainPID')){running=false;return {exit_code:0,stdout:'stopped'};}
        if(cmd.includes('systemd-run')&&!cmd.includes('AmbilightReference'))running=true;
        return {exit_code:0,stdout:running?'active':'inactive'};
    };
    const shard=require('../plugins/wled-screen-sync')(h.ctx);
    t.after(()=>shard.stop());
    return {shard,h,address,timers,advance:ms=>{now+=ms;},
        launches:()=>h.commands.filter(cmd=>cmd.includes('systemd-run')&&!cmd.includes('AmbilightReference')).length};
}

test('guided setup starts capture on first controller save and accepts camera calibration',{timeout:3000},async t=>{
    const {shard,h,address,launches}=standbyHarness(t,{});
    await shard.start();
    assert.equal(shard.status().state,'waiting');
    assert.equal(h.ctx.config.get().SamplerSpeed,'adaptive');
    const post=(path,data)=>routeCall(shard.route,'POST',path,data);
    assert.equal((await post('settings',{Wled:address})).code,200);
    assert.equal(launches(),1);
    assert.equal(h.requests.filter(r=>r.path==='/json/info').length,1);
    assert.equal((await post('calibrate',{step:10,reference:true})).body.ok,true);
    await post('calibrate',{step:0});
    h.power.set('192.168.2.2',false);
    assert.equal((await post('settings',{Wled:'192.168.2.2'})).code,200);
    assert.equal(shard.status().state,'power-wait');
    assert.equal(launches(),1);
});

test('standby gap revalidates the controller and respects a manual stop',async t=>{
    const {shard,h,address,timers,advance,launches}=standbyHarness(t);
    await shard.start();
    const beat=timers.get(2000);
    advance(36000000);
    await beat();
    assert.equal(launches(),2);
    assert.equal(h.requests.filter(r=>r.path==='/json/info').length,2);
    h.rejectInfo(address);
    advance(36000000);
    await timers.get(5000)();
    assert.equal(shard.status().state,'validation-backoff');
    assert.equal(launches(),2);
    await routeCall(shard.route,'POST','capture-action',{action:'stop'});
    advance(36000000);
    await timers.get(2000)();
    await timers.get(5000)();
    assert.equal(shard.status().state,'stopped');
    const history=(await routeCall(shard.route,'GET','interruptions')).body.events;
    assert.ok(history.some(line=>line.includes('Supervision gap')));
    assert.ok(history.some(line=>line.includes('Capture requested stop')));
    assert.equal(launches(),2);
});

test('active service without helper reports drains and retries within the crash budget',async t=>{
    const {shard,timers,advance,launches}=standbyHarness(t);
    await shard.start();
    for(let i=0;i<24;i++){
        advance(5000);await timers.get(2000)();await timers.get(5000)();
    }
    assert.equal(launches(),5);
    assert.equal(shard.status().state,'failed');
});

test('identical fresh fallback reports keep capture alive, a frozen report recovers once',async t=>{
    const {shard,h,timers,advance,launches}=standbyHarness(t);
    await shard.start();
    const file=path.join(h.ctx.dir,'runtime','rate.txt');
    for(let i=0;i<9;i++){
        advance(5000);
        fs.writeFileSync(file,'vplane rc=-4, TV sampled RGB');
        fs.utimesSync(file,new Date(Date.now()),new Date(Date.now()));
        await timers.get(5000)();
    }
    assert.equal(launches(),1);
    assert.match(shard.status().stdout,/TV sampled RGB/);
    advance(20000);
    await timers.get(5000)();
    assert.equal(launches(),2);
    assert(!fs.existsSync(file));
});

test('live polling restores suspended timers once and Stop cancels a pending wake',async t=>{
    const {shard,timers,advance,launches}=standbyHarness(t);
    await shard.start();
    timers.clear();
    advance(3600000);
    await Promise.all(['live','live'].map(k=>routeCall(shard.route,'GET',k)));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(timers.size,2);
    assert.equal(launches(),2);
    advance(3600000);
    const waking=timers.get(5000)();
    await routeCall(shard.route,'POST','capture-action',{action:'stop'});
    await waking;
    assert.equal(launches(),2);
    assert.equal(shard.status().state,'stopped');
});

test('running capture keeps its heartbeat through prolonged WLED HTTP loss and honors confirmed off',async t=>{
    const {shard,h,address,timers,launches,advance}=standbyHarness(t);
    const beat=async value=>{
        h.power.set(address,value);
        advance(2000);
        await timers.get(2000)();
    };
    const active=()=>fs.existsSync(path.join(h.ctx.dir,'runtime','capture-heartbeat'));
    await shard.start();
    const stops=()=>h.commands.filter(cmd=>cmd.includes('MainPID')).length;
    const before=stops();
    for(let i=0;i<15;i++){
        await beat(i?'timeout':'unknown');
        assert.ok(active());
        if(i%3===2){
            const report=path.join(h.ctx.dir,'runtime','rate.txt');
            fs.writeFileSync(report,'TV audio sync active');
            fs.utimesSync(report,new Date(Date.now()),new Date(Date.now()));
            await timers.get(5000)();
        }
    }
    await beat(true);
    assert.equal(launches(),1);
    assert.equal(stops(),before);
    const log=(await routeCall(shard.route,'GET','interruptions')).body.events;
    assert.equal(log.filter(x=>x.includes('WLED power check missed')).length,1);
    assert.ok(log.some(x=>x.includes('15 missed checks')));
    await beat('timeout');
    await beat(false);
    assert.ok(!active());
    assert.equal(h.writes.length,0);
});

test('standby and manual WLED off suspend output without any power-on writes',async t=>{
    const {shard,h,address,timers,advance,launches}=standbyHarness(t);
    const heartbeat=path.join(h.ctx.dir,'runtime','capture-heartbeat');
    h.power.set(address,false);
    await shard.start();
    assert.equal(launches(),0);
    assert.equal(shard.status().state,'power-wait');
    h.power.set(address,true);
    advance(5000);await timers.get(5000)();
    assert.equal(launches(),1);
    h.power.set('tv','standby');
    await timers.get(2000)();
    assert(!fs.existsSync(heartbeat));
    advance(36000000);await timers.get(5000)();
    assert.equal(launches(),1);
    h.power.set('tv','on');
    advance(5000);await timers.get(5000)();
    assert.equal(launches(),2);
    h.power.set(address,false);
    await timers.get(2000)();
    assert(!fs.existsSync(heartbeat));
    await routeCall(shard.route,'POST','capture-action',{action:'stop'});
    h.power.set(address,true);
    advance(5000);await timers.get(5000)();
    assert.equal(launches(),2);
    assert.deepEqual(h.writes,[]);
});

test('sound calibration rejects silence and stale samples, preserves effects and limits gain',()=>{
    const html=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const tune=Function(html.slice(html.indexOf('function soundSettings('),html.indexOf('var soundRun='))+';return soundSettings')();
    const samples=rms=>Array.from({length:32},()=>({rms,rise:0}));
    const v={Lighting:'tv-audio'};
    assert.throws(()=>tune(samples(0),v));
    assert.throws(()=>tune(samples(85).slice(0,8),v));
    assert.deepEqual(tune(samples(85),v),{AudioSensitivity:154,AudioSmoothing:120});
    const combined={Lighting:'screen-audio'};
    const steady=tune(samples(85),combined);
    const dynamic=tune(samples(15).slice(0,16).concat(samples(85).slice(16).map(m=>({...m,rise:95}))),combined);
    assert(dynamic.AudioSmoothing>steady.AudioSmoothing && dynamic.AudioBlend<steady.AudioBlend);
    assert.deepEqual(Object.keys(dynamic).sort(),['AudioBlend','AudioSensitivity','AudioSmoothing']);
    assert.equal(tune(samples(14),v).AudioSensitivity,300);
    assert.equal(tune(samples(900),v).AudioSensitivity,25);
});

for(const codes of [[-2],[-4],[-2,-4]])test('Game Mode recovery is opt-in and runs once after three reports for '+codes,async t=>{
    const {shard,h,timers,advance,launches}=standbyHarness(t);
    const original=h.ctx.execute;
    let cycles=0;
    h.ctx.execute=async cmd=>{
        if(!cmd.includes('SetGameMode'))return original(cmd);
        cycles++;
        return {exit_code:0,stdout:'changed\nrestored\n'};
    };
    await shard.start();
    h.ctx.config.set({...h.ctx.config.get(),Lighting:'screen',Source:'auto',Sync:true});
    const file=path.join(h.ctx.dir,'runtime','rate.txt');
    let index=0;
    async function report(){
        advance(5000);
        fs.writeFileSync(file,'vplane rc='+codes[index++%codes.length]+' (not ready), TV sampled RGB');
        fs.utimesSync(file,new Date(Date.now()),new Date(Date.now()));
        await timers.get(5000)();
        for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));
    }
    for(let i=0;i<4;i++)await report();
    h.ctx.config.set({...h.ctx.config.get(),AutoGameRecovery:true});
    await report();await report();
    assert.equal(cycles,0);
    await report();
    assert.equal(cycles,1);
    for(let i=0;i<7;i++)await report();
    assert.equal(cycles,1);
    assert.equal(launches(),2);
});

for(const mode of ['changed\nrestored','unsupported','sampler','audio','restart'])test('Separate native recovery and restart '+mode,async t=>{
    const {shard,h,launches}=standbyHarness(t);
    const execute=h.ctx.execute;
    let cycles=0;
    h.ctx.execute=async cmd=>{
        if(!cmd.includes('SetGameMode'))return execute(cmd);
        cycles++;
        return {exit_code:mode==='unsupported'?1:0,stdout:mode};
    };
    await shard.start();
    h.ctx.config.set({...h.ctx.config.get(),Lighting:mode==='audio'?'tv-audio':'screen',Source:mode==='sampler'?'sampler':'auto',Sync:true,AutoGameRecovery:false});
    const r=await routeCall(shard.route,'POST','capture-action',{action:['audio','sampler','restart'].includes(mode)?'restart':'restore'});
    assert.ok(r.body.ok);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(cycles,['audio','sampler','restart'].includes(mode)?0:1);
    assert.equal(launches(),2);
});

test('Game Mode recovery never restarts after Stop or unconfirmed restoration',async t=>{
    const {shard,h,launches}=standbyHarness(t);
    const original=h.ctx.execute;
    let complete;
    h.ctx.execute=cmd=>cmd.includes('SetGameMode')?new Promise(resolve=>{complete=resolve;}):original(cmd);
    await shard.start();
    h.ctx.config.set({...h.ctx.config.get(),Lighting:'screen',Source:'auto',Sync:true});
    for(const stop of [false,true]){
        complete=null;
        await routeCall(shard.route,'POST','capture-action',{action:'restore'});
        for(let i=0;i<10&&!complete;i++)await new Promise(resolve=>setImmediate(resolve));
        if(stop)await routeCall(shard.route,'POST','capture-action',{action:'stop'});
        complete({exit_code:0,stdout:stop?'changed\nrestored':'changed\nrestore-failed'});
        await new Promise(resolve=>setImmediate(resolve));
        const live=await routeCall(shard.route,'GET','live');
        assert.match(live.body.gameRecovery,stop?/cancelled/:/could not be confirmed/);
        assert.equal(launches(),1);
    }
});

test('TV service modules stay within the ES5 runtime subset', () => {
    const dir = path.join(root,'plugins/wled-screen-sync');
    // Node 4 provides Promise and Buffer in addition to ES5.
    const allowed = {
        Object:['create','keys','prototype'], Array:['isArray'], Number:[], String:['fromCharCode'],
        Date:['now','parse','UTC'], JSON:['parse','stringify'], RegExp:[], Function:['prototype'],
        Math:['abs','floor','min','max','pow','round'], Promise:['resolve','reject','all','race'],
        Buffer:['byteLength','concat','isBuffer']
    };
    const modern = new Set(('find findIndex findLast findLastIndex includes startsWith endsWith repeat '+
        'padStart padEnd trimStart trimEnd flat flatMap fill copyWithin at replaceAll matchAll finally '+
        'toSorted toReversed toSpliced codePointAt normalize isWellFormed toWellFormed').split(' '));
    const modernGlobals = new Set('Map Set WeakMap WeakSet Symbol Reflect Proxy BigInt WeakRef globalThis'.split(' '));
    function visit(node, parent, owner) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'FunctionDeclaration' && parent.type !== 'Program')
            assert.ok(parent.type === 'BlockStatement' && /^(FunctionDeclaration|FunctionExpression)$/.test(owner.type),
                'Block-scoped function ' + node.id.name);
        if (node.type === 'MemberExpression') {
            const name = node.computed ? node.property.value : node.property.name;
            const builtin = node.object.name;
            if (Object.hasOwn(allowed,builtin))
                assert.ok(allowed[builtin].includes(name), 'Unsupported static API '+builtin+'.'+name);
            if (parent.type === 'CallExpression' && parent.callee === node)
                assert.ok(!modern.has(name),'Unsupported method '+name);
        }
        if (node.type === 'Identifier' && parent.type !== 'Property' &&
            !(parent.type === 'MemberExpression' && node === parent.property && !parent.computed))
            assert.ok(!modernGlobals.has(node.name),'Unsupported global '+node.name);
        for (const child of Object.values(node)) {
            if (Array.isArray(child)) child.forEach(item => visit(item,node,parent));
            else visit(child,node,parent);
        }
    }
    for (const example of ['Object.entries(x)','Array.from(x)','Number.isFinite(x)',"x['includes'](1)",'new Map()','Math.trunc(x)','Promise.allSettled(x)'])
        assert.throws(()=>visit(require('acorn').parse(example,{ecmaVersion:5})),/Unsupported/);
    for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.js')))
        visit(require('acorn').parse(fs.readFileSync(path.join(dir,file),'utf8'),{ecmaVersion:5}));
});

for (const action of ['start','restart']) test('switch during '+action+' ignores the old power response',{timeout:3000},async t=>{
    const {shard,h,address,launches}=standbyHarness(t);
    const post=(path,body)=>routeCall(shard.route,'POST',path,body);
    await shard.start();
    assert.match(h.commands.find(c=>c.includes('systemd-run')),/--target '192\.168\.2\.1'/);
    if(action==='start')await post('capture-action',{action:'stop'});
    const delayed=new Promise(resolve=>h.power.set(address,resolve));
    const pending=post('capture-action',{action});
    const release=await delayed;
    const Wled='192.168.2.9';
    h.power.set(Wled,false);
    assert.equal((await post('settings',{Wled})).code,200);
    release();
    await pending;
    assert.equal(launches(),1);
    assert.equal(shard.status().state,'power-wait');
    h.power.set(Wled,true);
    await post('capture-action',{action:'start'});
    assert.equal(launches(),2);
    assert.match(h.commands.filter(c=>c.includes('systemd-run')).at(-1),/--target '192\.168\.2\.9'/);
});

for(const restart of [false,true])test('MQTT removes original prefix after offline disable, restart='+restart,async t=>{
    const cfg={host:'broker',clientId:'tv',topicPrefix:'old',password:'private'};
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mqtt-prefix-')),file=path.join(dir,'pending');
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    let tick,online=true;
    const sent=[];
    t.mock.method(global,'setInterval',fn=>{tick=fn;return 1;});
    t.mock.method(global,'clearInterval',()=>{tick=null;});
    class Client extends events.EventEmitter{
        connect(){this.emit(online?'connect':'close');}
        subscribe(topic){this.emit('subscribed',{topic,accepted:true});}
        publish(topic,value){if(online)sent.push([topic,value]);}
        close(){}
    }
    const create=()=>require('../plugins/wled-screen-sync/ha-buttons')(()=>assert.fail(),
        ()=>({Client,read:()=>cfg}),file,{read:()=>({})});
    let bridge=create();
    bridge.enable(true);
    online=false;bridge.enable(false);sent.length=0;
    cfg.topicPrefix='new';
    if(restart){await bridge.stop();bridge=create();bridge.enable(false);}
    assert(!fs.readFileSync(file,'utf8').includes(cfg.password));
    online=true;tick();
    assert(sent.some(([topic,v])=>topic==='old/tv/ambilight/state'&&v===''));
    assert(sent.some(([topic,v])=>topic==='old/tv/ambilight/availability'&&v==='offline'));
    assert(!sent.some(([topic])=>topic.startsWith('new/')));
    assert.equal(bridge.status(),'Off');
    bridge.stop();
});

test('guided color saves accepted camera brightness without unrelated hidden edits',async()=>{
    const panel=fs.readFileSync(path.join(root,'plugins/wled-screen-sync/panel.html'),'utf8');
    const advance=panel.slice(panel.indexOf('function advanceGuide('),panel.indexOf('\n}',panel.indexOf('function advanceGuide('))+2);
    for(const accepted of [true,false]){
        let patch;
        const input={visible:false,main:{checkValidity:()=>true}};
        const context={pending:false,page:5,cameraAdjustments:accepted?{Brightness:true,Saturation:true}:{},guidePage:()=>({groups:['Color']}),
            values:()=>({Brightness:74,Saturation:93,Glow:17}),saved:{Brightness:80,Saturation:100,Glow:0},inputs:{Brightness:input,Saturation:input,Glow:input},
            guidePost:(path,data)=>{patch=data;return {values:data};},suspendPreview(){},renderGuide(){},moveGuide(){},el:()=>({style:{}})};
        require('node:vm').runInNewContext(advance+';advanceGuide(false)',context);
        await new Promise(resolve=>setImmediate(resolve));
        assert.deepEqual({...patch},accepted?{Brightness:74,Saturation:93}:{});
    }
});

test('shard stop retries dropped MQTT cleanup and waits for a broker reply',async t=>{
    const clients=[],timers=new Set();
    let tick;
    t.mock.method(global,'setInterval',(fn,ms)=>{if(ms===500)tick=fn;timers.add(fn);return fn;});
    t.mock.method(global,'clearInterval',fn=>timers.delete(fn));
    class Client extends events.EventEmitter{
        constructor(){super();this.sent=[];clients.push(this);}
        connect(){this.emit('connect');}
        subscribe(topic){this.topic=topic;if(!this.sent.length)this.ack();}
        ack(){this.emit('subscribed',{topic:this.topic,accepted:true});}
        publish(topic,value,opts){if(opts.retain&&value==='')this.sent.push(topic);}
        close(){this.closed=true;}
    }
    const bridge=require('../plugins/wled-screen-sync/ha-buttons')(()=>assert.fail(),
        ()=>({Client,read:()=>({host:'broker',clientId:'tv'})}));
    bridge.enable(true);
    let done=false;
    const stopped=bridge.stop().then(()=>{done=true;});
    assert.equal(clients.length,1);
    assert(!clients[0].closed);
    clients[0].emit('close');
    tick();
    await Promise.resolve();
    assert.equal(done,false);
    assert.deepEqual(clients[1].sent,clients[0].sent);
    assert.equal(clients[1].sent.length,3);
    clients[0].ack();
    assert.equal(clients[1].closed,undefined);
    clients[1].ack();
    await stopped;
    assert.equal(timers.size,0);
    assert(clients.every(c=>c.closed));
});

test('connection health bounds history, shares checks and clears on controller change',async t=>{
    const address='192.168.1.7',h=harness(t,{Wled:address});
    const route=require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({state:'active'}),()=>{});
    const live=async()=> (await routeCall(route,'GET','live')).body.health;
    await live();await live();
    assert.equal(h.requests.length,1);
    for(let i=0;i<61;i++)await routeCall(route,'POST','wled-probe',{address});
    h.rejectInfo(address);
    await routeCall(route,'POST','wled-probe',{address});
    await routeCall(route,'POST','wled-probe',{address});
    const summary=await live();
    assert.equal(summary.samples.length,60);
    assert.equal(summary.misses,2);
    assert.equal(summary.gaps,1);
    assert.equal(summary.samples.at(-1).ms,null);
    assert.equal(JSON.stringify(summary).includes('Vendor'),false);
    await routeCall(route,'POST','settings',{Wled:''});
    assert.deepEqual((await live()).samples,[]);
});

test('wiring survives controller changes and reload without rolling back lighting',async t=>{
 const a='192.168.1.11',b='192.168.1.12',h=harness(t,{Wled:a});
 const create=()=>require('../plugins/wled-screen-sync/settings')(h.ctx,()=>({state:'active'}),()=>{});
 let route=create();
 const save=async patch=>(await routeCall(route,'POST','settings',patch)).body.values;
 await save({Offset:23,TopCount:100,Left:false});
 const fresh=await save({Wled:b});
 assert.equal(fresh.Leds,538);assert.equal(fresh.Offset,0);
 await save({Offset:15,Brightness:67});
 route=create();
 const restored=await save({Wled:a});
 assert.equal(restored.Offset,23);assert.equal(restored.TopCount,100);assert.equal(restored.Left,false);
 assert.equal(restored.Brightness,67);
 assert.equal((await save({Wled:b})).Offset,15);
});
