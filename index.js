'use strict'
const fs=require('fs'),path=require('path'),{spawn}=require('child_process')
const runtimeDir=path.resolve('runtime'),calibration=path.join(runtimeDir,'calibration')
fs.mkdirSync(runtimeDir,{recursive:true,mode:0o700})
const read=file=>{try{return fs.readFileSync(path.join(runtimeDir,file),'utf8')}catch{return ''}}
const events=file=>read(file).trim().split('\n').filter(Boolean)
const settings=()=>fs.existsSync('config.json')?JSON.parse(fs.readFileSync('config.json')):{}
const ctx={dir:process.cwd(),config:{get:settings,set(v){
  fs.writeFileSync('config.tmp',JSON.stringify(v),{mode:0o600})
  fs.renameSync('config.tmp','config.json')
}}}
function displayMode(value){
 const [width,height,hz]=String(value).split(',').map(Number)
 return width&&height?{width,height,hz:Math.round(hz)}:null
}
let display=displayMode(process.argv[3])
require('readline').createInterface({input:process.stdin}).on('line',line=>{
 const next=displayMode(line)
 if(!next||JSON.stringify(next)===JSON.stringify(display))return
 display=next
 if(job&&!browser){stop();retry=0;void check()}
})
let state='waiting',message='',enabled=true,job,checking=false,retry=0
const shouldRun=()=>!!job
const buttons=require('./ha-buttons')(captureAction,null,path.join(runtimeDir,'mqtt-cleanup.json'),{
 read:()=>settingsRoute.values(),write:p=>settingsRoute.remote(p)
})
const settingsRoute=require('./settings')(ctx,()=>({state,stdout:job?read('rate.txt')||'Starting capture':message,
 powerStatus,source:browser?'chrome':'mac',display,sharedSize:browser?.sourceSize,controls:buttons.values(),mqtt:buttons.status(),tvHdr:false}), (v,old)=>{
 buttons.enable(v.HaButtons===true)
 buttons.publishState(v)
 if(!v.Sync||v.Wled!==old.Wled)fs.rmSync(calibration,{force:true})
 if(browser?.readyState===1)browser.send(JSON.stringify({scale:v.CaptureScale,fps:v.CaptureFPS}))
 if(key(v)!==key(old)){stop();retry=0;void check()}
})
let browser=null,misses=0,generation=0,powerStatus=''
function record(text){
 const file='supervisor.log'
 const lines=events(file).slice(-63)
 lines.push(new Date().toISOString()+' '+text)
 fs.writeFileSync(path.join(runtimeDir,file),lines.join('\n')+'\n')
}
function key(v){return [v.Wled,v.Lighting,v.AudioBlend>0,v.CaptureScale,v.CaptureFPS].join('/')}
function stop(){
 generation++
 const last=job
 job=null;misses=0;powerStatus=''
 if(last){last.capture?.kill();last.engine.kill()}
 for(const f of ['capture-heartbeat','preview.b64','rate.txt','calibration'])fs.rmSync(path.join(runtimeDir,f),{force:true})
 state='stopped';message='Capture stopped'
}
function releaseBrowser(){
 const previous=browser
 browser=null
 previous?.close(1000)
}
function attach(client){
 releaseBrowser()
 browser=client
 const prefs=settingsRoute.values()
 client.send(JSON.stringify({scale:prefs.CaptureScale,fps:prefs.CaptureFPS}))
 client.on('close',()=>{
  if(browser!==client)return
  browser=null;enabled=false;stop()
  record('Chrome sharing ended')
 })
 enabled=true;stop();retry=0;void check()
 return data=>{
  if(browser!==client)return
  if(data.readUInt16LE(0)!==0)client.picture=data
  if(!job||job.capture||job.engine.stdin.writableLength>=(data.readUInt16LE(0)?800000:56000000))return
  const v=job.config
  if(data.readUInt16LE(0)===0?!job.audio:v.Lighting==='tv-audio')return
  job.engine.stdin.write(data)
 }
}
async function captureAction(action){
 if(!['start','stop','restart','mac'].includes(action))throw Error('Unknown action')
 enabled=action!=='stop'
 if(!enabled||action==='mac')releaseBrowser()
 stop();retry=0
 await check()
 return {ok:true,state}
}
function heartbeat(){
 fs.writeFileSync(path.join(runtimeDir,'capture-heartbeat'),'1')
}
async function check(){
 if(checking||!enabled||Date.now()<retry)return
 const v=settingsRoute.values()
 if(!require('./target')(v.Wled)){state='waiting';return}
 checking=true
 const epoch=generation
 try {
  if(!job&&state!=='power-wait')state='checking'
  const started=Date.now()
  const power=await settingsRoute.readPower()
  if(epoch!==generation)return
  const latency=Date.now()-started
  if(power.on===false){
   if(job)record('WLED reported power off · Output suspended')
   stop();state='power-wait';message='WLED off';return
  }
  if(power.on!==true){
   // Only an already-running job has confirmed power for this target.
   // Closing that job on HTTP timeouts also cuts off healthy DDP/DNRGB.
   if(!job){
    state='power-wait';message='Waiting for WLED power confirmation · '+power.reason
    return
   }
   misses++
   powerStatus='WLED status unavailable · '+power.reason+' · '+misses+' missed · Output continues'
   if(misses===1)record('WLED status check failed after '+latency+' ms ('+power.reason+'). Output continues.')
   return
  }
  if(misses)record('WLED responded after '+misses+' missed power check(s). Output continued.')
  misses=0
  powerStatus='WLED power confirmed · HTTP '+latency+' ms'
  if(job)return
  heartbeat()
  const engine=spawn(path.join(__dirname,'runtime/dotnet/dotnet'),[path.join(__dirname,'Engine.dll'),'--status-dir',runtimeDir,'--target',v.Wled],{stdio:['pipe','ignore','pipe']})
  // Pass the engine's input descriptor directly to ScreenCaptureKit. At
  // 5120x1440 a single NV12 frame is 11 MB, so avoid a JS copy per frame.
  const capture=browser?null:spawn(process.argv[2],['--capture',v.Lighting,String(v.AudioBlend),String(v.CaptureScale),String(v.CaptureFPS)],{stdio:['ignore',engine.stdin,'pipe']})
  job={capture,engine,config:v,audio:v.Lighting==='tv-audio'||(v.Lighting==='screen-audio'&&v.AudioBlend>0)}
  state='running'
  let diagnostic=''
  function failed(reason){
   if(job?.engine!==engine)return
   stop();state='failed';message=diagnostic.trim()||reason
   record(message.replace(/\s+/g,' '))
   retry=/declined TCC|permission denied|not authorized/i.test(message)?Infinity:Date.now()+1500
  }
  for(const p of [capture,engine].filter(Boolean)){
   const name=p===engine?'Lighting engine':'Mac capture'
   p.stderr.on('data',d=>diagnostic=(diagnostic+d).slice(-600))
   p.on('error',e=>failed(e.message))
   p.on('exit',(code,signal)=>failed(name+' stopped ('+(signal||code)+')'))
  }
  engine.stdin.on('error',e=>failed(e.message))
  if(browser?.readyState===1)browser.send(JSON.stringify({scale:v.CaptureScale,fps:v.CaptureFPS}))
  if(browser?.picture&&v.Lighting!=='tv-audio')engine.stdin.write(browser.picture)
 }finally{
  checking=false
  if(epoch!==generation&&enabled&&!job&&state==='stopped')void check()
 }
}
function referenceWindow(res){console.log('chart');json(res,{ok:true,reference:true})}
    function json(res,value,code) {
        res.writeHead(code || 200,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify(value));
    }
    function route(req,res,sub) {
        if(sub==='interruptions' && req.method==='GET'){
            json(res,{events:events('supervisor.log').concat(events('capture-lifecycle.txt')).sort().reverse()});
            return true;
        }
        if (sub === "ui") return settingsRoute(req,res,sub);
        if ((sub !== 'capture-action' && sub !== 'calibrate') || req.method !== 'POST') return settingsRoute(req,res,sub);
        var chunks=[],size=0,done=false;
        req.on('error',function(){done=true;});
        req.on('data',function(chunk){
            if(done)return;
            var buf=Buffer.isBuffer(chunk)?chunk:new Buffer(String(chunk),'utf8');
            size+=buf.length;
            if(size>128){
                done=true;
                json(res,{error:'Invalid capture action'},400);
                if(typeof req.destroy==='function')req.destroy();
                return;
            }
            chunks.push(buf);
        });
        req.on('end',function(){
            if(done)return;
            done=true;
            try {
                var body=Buffer.concat(chunks).toString('utf8');
                var data=JSON.parse(body);
                if(sub==='calibrate'){
                    if(data.step===0){
                        if(fs.existsSync(calibration))fs.unlinkSync(calibration);
                    }else{
                        if(!shouldRun())throw Error('Start capture before calibration');
                        if(settings().Sync===false)throw Error('Enable Sync output before calibration');
                        var gainMax=data.step===8?150:225;
                        var limits=[10,gainMax,gainMax,gainMax,250,200], draft=data.values;
                        if(data.step===9||data.step===10)draft=[100,100,100,100,100];
                        if(data.step===7)limits.push(1000);
                        if(!Array.isArray(draft)||draft.length!==limits.length-1 ||
                           ![data.step].concat(draft).every(function(n,i){
                               return typeof n==='number'&&n===Math.floor(n)&&n>=(i===0?1:i===4?50:i===6?100:0)&&n<=limits[i];
                           }))return json(res,{error:'Invalid calibration'},400);
                        if(data.layout!==undefined){
                            var layout=data.layout,max=[4096,4096,4096,4096,15,3,1,4095];
                            if(data.step!==8||!Array.isArray(layout)||layout.length!==8||
                               !layout.every(function(n,i){return typeof n==='number'&&n===Math.floor(n)&&n>=0&&n<=max[i];}))
                                return json(res,{error:'Invalid strip layout'},400);
                            var counts=layout.slice(0,4);
                            if(counts.reduce(function(sum,n){return sum+n;},0)>4096||
                               !counts.some(function(n,i){return n&&(layout[4]&(1<<i));}))
                                return json(res,{error:'Invalid edge counts'},400);
                            draft=draft.concat(layout);
                        }
                        var tmp=calibration+'.tmp';
                        try{
                            fs.writeFileSync(tmp,[Date.now()+(data.step>=9?60000:15000),data.step].concat(draft).join(' '),{flag:'wx',mode:384});
                            fs.renameSync(tmp,calibration);
                        }finally{try{fs.unlinkSync(tmp);}catch(e){}}
                    }
                    if(data.step>=9 && data.reference===true)return referenceWindow(res);
                    return json(res,{ok:true});
                }
                var action=data.action;
                captureAction(action).then(function(result){json(res,result);},function(e){json(res,{error:e.message},500);});
            } catch(e){json(res,{error:e.message},400);}
        });
        return true;
    }
const prefix='/'+require('crypto').randomBytes(24).toString('hex')+'/'
let host
const server=require('http').createServer((req,res)=>{
 if(req.headers.host!==host||!req.url.startsWith(prefix)||
    (req.headers.origin&&req.headers.origin!=='http://'+host))return res.writeHead(403).end()
 const sub=req.url.slice(prefix.length)
 if(sub==='favicon.png'){
  res.writeHead(200,{'Content-Type':'image/png'})
  return res.end(fs.readFileSync(path.join(__dirname,sub)))
 }
 if(['chrome.js','processor.js'].includes(sub)){
  res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'})
  return res.end(fs.readFileSync(path.join(__dirname,sub)))
 }
 if(!route(req,res,sub))res.writeHead(404).end()
})
require('./share')(server,()=>({host,prefix}),attach)
setInterval(()=>{if(job)heartbeat()},1000)
stop()
settingsRoute.start().catch(e=>{message=e.message}).then(()=>{
 buttons.enable(settings().HaButtons===true)
 server.listen(0,'127.0.0.1',()=>{
  host='127.0.0.1:'+server.address().port
  console.log('http://'+host+prefix+'ui')
  check();setInterval(check,2000)
 })
})
function quit(){enabled=false;stop();buttons.stop();process.exit()}
process.on('SIGTERM',quit)
process.stdin.on('end',quit).resume()
