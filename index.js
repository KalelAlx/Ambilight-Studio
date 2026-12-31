'use strict'
const fs=require('fs'),path=require('path'),{spawn}=require('child_process')
const {lightingPlan}=require('./desk')
const windows=process.platform==='win32'
const runtimeDir=path.resolve('runtime'),calibration=path.join(runtimeDir,'calibration')
fs.mkdirSync(runtimeDir,{recursive:true,mode:0o700})
const read=file=>{try{return fs.readFileSync(path.join(runtimeDir,file),'utf8')}catch{return ''}}
const events=file=>read(file).trim().split('\n').filter(Boolean)
const settings=()=>fs.existsSync('config.json')?JSON.parse(fs.readFileSync('config.json')):{}
const ctx={dir:process.cwd(),config:{get:settings,set(v){
  fs.writeFileSync('config.tmp',JSON.stringify(v),{mode:0o600})
  fs.renameSync('config.tmp','config.json')
}}}
// Native launchers send one base64-encoded JSON array per topology change.
// Keep the legacy width,height,hz format for older hosts and test sources.
function inventory(value){
 if(!value)return null
 if(value.includes(',')){
  const [w,h,hz,hdr]=value.split(',')
  return +w&&+h?[{width:+w,height:+h,hz:Math.round(hz),hdr:hdr||'unsupported',primary:true,name:'Primary',id:'legacy'}]:null
 }
 try{
  const items=JSON.parse(Buffer.from(value,'base64').toString())
  return Array.isArray(items)&&items.every(d=>/^[a-z0-9-]+$/i.test(d.id)&&d.width>0&&d.height>0)?items:null
 }catch{return null}
}
let hdrFailed=false,displays=inventory(process.argv[3])
let preferred='primary'
try{preferred=fs.readFileSync('display.id','utf8').trim()||'primary'}catch{}
function selectedDisplay(){
 if(!displays)return null
 if(preferred==='primary')return displays.find(d=>d.primary)||displays[0]||null
 return displays.find(d=>d.id===preferred)||null
}
let display=selectedDisplay()
function missingScreen(v){return displays!==null&&!display&&!browser&&lightingPlan(v).picture}
function refreshDisplay(){
 const next=selectedDisplay()
 if(JSON.stringify(next)===JSON.stringify(display))return
 display=next;hdrFailed=false
 const v=settingsRoute.values()
 if(!browser&&enabled&&lightingPlan(v).picture)restartSource(v)
}
require('readline').createInterface({input:process.stdin}).on('line',line=>{
 const next=inventory(line)
 if(next){displays=next;refreshDisplay()}
})
let state='waiting',message='',enabled=true,job,checking=false,retry=0
const shouldRun=()=>!!job?.output
const buttons=require('./ha-buttons')(captureAction,null,path.join(runtimeDir,'mqtt-cleanup.json'),{
 read:()=>settingsRoute.values(),write:p=>settingsRoute.remote(p)
})
const settingsRoute=require('./settings')(ctx,()=>({state,stdout:job?read('rate.txt')||'Starting capture':message,
 powerStatus,canTryOutput:!!job&&!job.off&&!job.output&&misses>0&&settingsRoute.values().Sync,unconfirmed:!!job?.manual,source:browser?'chrome':'mac',display,displays,preferred,sharedSize:browser?.sourceSize,maxFPS:settingsRoute.maxFPS(),controls:{...buttons.values(),SendHz:settingsRoute.values().SendHz},mqtt:buttons.status(),hdrFallback:!!job?.fallback}), (v,old)=>{
 buttons.enable(v.HaButtons===true)
 buttons.publishState(v)
 if(!v.Sync||v.Wled!==old.Wled)fs.rmSync(calibration,{force:true})
 if(browser?.readyState===1)browser.send(JSON.stringify(edgeConfig(v)))
 if(key(v)!==key(old)){hdrFailed=false;restartSource(v)}
})
let browser=null,misses=0,generation=0,powerStatus='',updateStatusTag='',updateStatusCurrent='',updatePhase=''
function record(text){
 const file='supervisor.log'
 const lines=events(file).slice(-63)
 lines.push(new Date().toISOString()+' '+text)
 fs.writeFileSync(path.join(runtimeDir,file),lines.join('\n')+'\n')
}
function edgeConfig(v){
 const {mask,audio}=lightingPlan(v)
 // Send the logical crop width. Only the NV12 buffers round up to even dimensions.
 const band=v.SampleMode==='extension'?14:Math.max(1,v.Depth)
 return {scale:v.CaptureScale,fps:v.SendHz,band,mask,audio}
}
function wantsHDR(v){
 return !browser && lightingPlan(v).picture && (display?.hdr==='edr'||display?.hdr==='sdr') &&
  (v.Hdr==='on'||(v.Hdr==='auto'&&display.hdr==='edr'))
}
function key(v){return [wantsHDR(v)?[v.Reference,v.HdrCurve].join('-'):'sdr',edgeConfig(v).mask,edgeConfig(v).band,v.Wled,lightingPlan(v).mode,v.CaptureScale,v.SendHz].join('/')}
const viewers=new Set(),stripViewers=new Set()
function updatePreviewRate(v=settingsRoute.values()){
 const stripFile=path.join(runtimeDir,'strip-fps')
 if(!job||!stripViewers.size)fs.rmSync(stripFile,{force:true})
 else fs.writeFileSync(stripFile,String(v.SendHz),{mode:0o600})
 const file=path.join(runtimeDir,'preview-fps')
 if(!job||!viewers.size||!job.edges.mask)fs.rmSync(file,{force:true})
 else fs.writeFileSync(file,String(v.SendHz),{mode:0o600})
}
function sendPreview(line,clients){
 for(const res of clients){
  if(!res.destroyed&&(!res.writableNeedDrain||line==='null'))res.write('data: '+line+'\n\n')
 }
}
function closeSource(){
 sendPreview('null',viewers)
 sendPreview('null',stripViewers)
 const last=job
 job=null
 if(last){clearTimeout(last.hdrTimer);last.capture?.kill();last.engine.kill()}
 for(const f of ['strip-fps','preview-fps','preview.b64','rate.txt','calibration'])fs.rmSync(path.join(runtimeDir,f),{force:true})
}
function stop(){
 generation++
 closeSource()
 misses=0;powerStatus=''
 for(const f of ['output-target','capture-heartbeat'])fs.rmSync(path.join(runtimeDir,f),{force:true})
 state='stopped';message='Capture stopped'
}
function restartSource(v){
 retry=0
 if(!enabled||!job||job.config.Wled!==v.Wled||missingScreen(v)){
  stop();void check();return
 }
 // Power belongs to the controller, not the capture process. Keep the
 // current UDP gate and let any outstanding on/off response finish.
 const {output,manual,off}=job
 closeSource()
 startPreview(v,{output,manual,off})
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
 client.send(JSON.stringify(edgeConfig(prefs)))
 client.on('close',()=>{
  if(browser!==client)return
  browser=null;enabled=false;stop()
  record('Chrome sharing ended')
 })
 enabled=true;restartSource(prefs)
 return data=>{
  if(browser!==client)return
  if(data.readUInt16LE(0)&&(!job||data.readUInt16LE(4)!==job.edges.band||data.readUInt16LE(6)!==job.edges.mask))return
  if(!job||job.capture||job.engine.stdin.writableLength>=(data.readUInt16LE(0)?800000:56000000))return
  if(data.readUInt16LE(0)===0?!job.audio:!job.edges.mask)return
  job.engine.stdin.write(data)
 }
}
async function captureAction(action){
 if(action==='try-output'){
  if(!job||job.off||job.output||!misses||!settingsRoute.values().Sync)throw Error('The controller state changed. Check its status.')
  fs.writeFileSync(path.join(runtimeDir,'output-target'),job.config.Wled)
  job.output=true;job.manual=true;state='running'
  powerStatus='Sending directly · WLED power unconfirmed'
  record('Manual output requested while WLED status was unavailable')
  return {ok:true,state}
 }
 if(!['start','stop','restart','mac'].includes(action))throw Error('Unknown action')
 hdrFailed=false
 enabled=action!=='stop'
 if(!enabled||action==='mac')releaseBrowser()
 if(action==='mac'&&job){restartSource(settingsRoute.values());return {ok:true,state}}
 stop();retry=0
 await check()
 return {ok:true,state}
}
function heartbeat(){
 fs.writeFileSync(path.join(runtimeDir,'capture-heartbeat'),'1')
}
function startPreview(v,power){
  heartbeat()
  const engineFile=path.join(__dirname,fs.existsSync(path.join(__dirname,'scripts/ui.cjs'))?'.cache/dev':'',windows?'studio-engine.exe':'studio-engine')
  const engine=spawn(engineFile,['--status-dir',runtimeDir,'--target',v.Wled],{windowsHide:true,stdio:['pipe','pipe','pipe']})
  const edges=edgeConfig(v)
  const hdr=wantsHDR(v)&&!hdrFailed
  const capture=browser?null:spawn(process.argv[2],['--capture',lightingPlan(v).mode,String(edges.audio?Math.max(1,v.AudioBlend):0),String(v.CaptureScale),String(v.SendHz),String(edges.band),String(edges.mask),hdr?"hdr":"sdr",String(v.Reference),v.HdrCurve],{env:{...process.env,...(display&&display.id!=='legacy'&&lightingPlan(v).picture?{STUDIO_DISPLAY:display.id}:{})},stdio:['ignore',windows?'pipe':engine.stdin,'pipe']})
  if(windows&&capture)capture.stdout.pipe(engine.stdin)
  job={capture,engine,fallback:hdrFailed&&wantsHDR(v),output:false,...power,config:v,edges,audio:edges.audio}
  updatePreviewRate(v)
  require('readline').createInterface({input:engine.stdout}).on('line',line=>{
   if(job?.engine!==engine)return
   if(line.startsWith('!'))record(line.slice(1))
   else if(line.startsWith('S{'))sendPreview(line.slice(1),stripViewers)
   else if(viewers.size&&line.startsWith('{')){job.thumbnail=line;sendPreview(line,viewers)}
  })
  if(!power){state='preview';powerStatus='Checking WLED at '+v.Wled+' · Preview only'}
  let diagnostic=''
  function failed(reason){
   if(job?.engine!==engine)return
   if(hdr&&!/declined TCC|permission denied|not authorized/i.test(diagnostic+reason)){
    hdrFailed=true
    record('HDR unavailable, switching to SDR. '+(diagnostic.trim()||reason).replace(/\s+/g,' '))
    restartSource(settingsRoute.values());return
   }
   stop();state='failed';message=diagnostic.trim()||reason
   record(message.replace(/\s+/g,' '))
   retry=/declined TCC|permission denied|not authorized/i.test(message)?Infinity:Date.now()+1500
  }
  if(hdr)job.hdrTimer=setTimeout(()=>{
   if(job?.engine===engine&&!read('rate.txt').includes('HDR EDR'))failed('No HDR edges received')
  },10000)
  for(const p of [capture,engine].filter(Boolean)){
   const name=p===engine?'Lighting engine':windows?'Windows capture':'Mac capture'
   p.stderr.on('data',d=>diagnostic=(diagnostic+d).slice(-600))
   p.on('error',e=>failed(e.message))
   p.on('exit',(code,signal)=>failed(name+' stopped ('+(signal||code)+')'))
  }
  engine.stdin.on('error',e=>failed(e.message))
  if(browser?.readyState===1)browser.send(JSON.stringify(edgeConfig(v)))
}
async function check(){
 if(checking||!enabled||Date.now()<retry)return
 const v=settingsRoute.values()
 if(missingScreen(v)){state='display-missing';message='Selected display disconnected. Reconnect it or choose a display in Capture.';return}
 if(!require('./target')(v.Wled)){state='waiting';return}
 checking=true
 const epoch=generation
 try {
  // The source and preview are local. A WLED response gates UDP only.
  if(!job)startPreview(v)
  const started=performance.now()
  const power=await settingsRoute.readPower()
  if(epoch!==generation||!job)return
  const latency=Math.round(performance.now()-started)
  settingsRoute.recordPower(power,latency)
  if(power.on===false){
   if(job.output)record('WLED reported power off · Local capture continues')
   fs.rmSync(path.join(runtimeDir,'output-target'),{force:true})
   fs.rmSync(calibration,{force:true})
   job.off=true;job.output=false;job.manual=false
   misses=0;state='preview';powerStatus='WLED is off · Preview only'
   return
  }
  if(power.on!==true){
   misses++
   const action=job.manual?'Sending directly · Power unconfirmed':job.output?'Output continues':'Preview only · Retrying automatically'
   powerStatus='WLED '+v.Wled+' unavailable · '+power.reason+' · '+misses+' missed · '+action
   if(misses===1)record('WLED status check failed after '+latency+' ms ('+power.reason+'). '+action)
   return
  }
  if(misses)record('WLED responded after '+misses+' missed power check(s). '+(job.output?'Output continued.':'Output enabled.'))
  misses=0
  if(!job.output){
   fs.writeFileSync(path.join(runtimeDir,'output-target'),v.Wled)
   job.output=true
  }
  state='running'
  job.off=false;job.manual=false
  powerStatus='WLED power confirmed · HTTP '+latency+' ms'
 }finally{
  checking=false
  if(epoch!==generation&&enabled&&!job&&state==='stopped')void check()
 }
}
function referenceWindow(res){if(!display)return json(res,{error:'Display unavailable'},409);console.log('chart '+display.id);json(res,{ok:true,reference:true})}
    function json(res,value,code) {
        res.writeHead(code || 200,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify(value));
        return true;
    }
    function readUpdateStatus(){
        try{
            var status=JSON.parse(fs.readFileSync(path.join(runtimeDir,'update-status.json'),'utf8'));
            updatePhase=status.phase||'ready';
            updateStatusTag=typeof status.tag==='string'?status.tag:'';
            updateStatusCurrent=typeof status.current==='string'?status.current:'';
        }catch(_){updateStatusTag='';updateStatusCurrent='';}
    }
    function route(req,res,sub) {
        if(sub.startsWith('native-display/')&&req.method==='POST'){
            const id=sub.slice('native-display/'.length)
            if(id!=='primary'&&!displays?.some(d=>d.id===id))return json(res,{error:'Display disconnected'},409)
            try{
                fs.writeFileSync('display.tmp',id,{mode:0o600})
                fs.renameSync('display.tmp','display.id')
            }catch{return json(res,{error:'Unable to save display selection'},500)}
            preferred=id
            refreshDisplay()
            return json(res,{ok:true})
        }
        if(sub==='update-install' && req.method==='POST'){
            readUpdateStatus();
            if(!updateStatusTag||updatePhase==='installing'||req.headers['x-studio-version']!==updateStatusTag)
                return json(res,{error:'Update unavailable or already installing'},409);
            try{
                const tmp=path.join(runtimeDir,'update-install.tmp');
                fs.writeFileSync(tmp,updateStatusTag,{mode:0o600});
                fs.renameSync(tmp,path.join(runtimeDir,'update-install.request'));
            }catch{return json(res,{error:'Could not queue update'},500)}
            json(res,{ok:true,tag:updateStatusTag});
            return true;
        }
        if(sub==='update-status' && req.method==='GET'){
            readUpdateStatus();
            json(res,{supported:!windows,phase:updatePhase,tag:updateStatusTag,current:updateStatusCurrent,available:!!updateStatusTag,url:updateStatusTag?'https://github.com/KalelAlx/Ambilight-Studio/releases/tag/'+encodeURIComponent(updateStatusTag):null});
            return true;
        }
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
            var buf=Buffer.isBuffer(chunk)?chunk:Buffer.from(String(chunk),'utf8');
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
                        if(!shouldRun())throw Error('Connect and turn on WLED before calibration');
                        if(settings().Sync===false)throw Error('Enable Sync output before calibration');
                        var gainMax=data.step===8?150:225;
                        var limits=[10,gainMax,gainMax,gainMax,250,200], draft=data.values;
                        if(data.step===9||data.step===10)draft=[100,100,100,100,100];
                        if(data.step===7)limits.push(1000,2);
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
 if((sub==='edge-preview'||sub==='strip-preview')&&req.method==='GET'){
  const clients=sub==='edge-preview'?viewers:stripViewers
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
  res.write('data: '+((clients===viewers&&job?.thumbnail)||'null')+'\n\n')
  clients.add(res)
  if(clients.size===1)updatePreviewRate()
  res.on('close',()=>{
   clients.delete(res)
   if(!clients.size){
    if(job&&clients===viewers)job.thumbnail=null
    updatePreviewRate()
   }
  })
  return
 }
 if(sub==='favicon.png'){
  const icon=fs.existsSync(path.join(__dirname,sub))?sub:'assets/favicon.png'
  res.writeHead(200,{'Content-Type':'image/png'})
  return res.end(fs.readFileSync(path.join(__dirname,icon)))
 }
 if(sub==='desk.js'&&fs.existsSync(path.join(__dirname,'scripts/ui.cjs'))){
  res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'})
  return res.end(require('./scripts/ui.cjs')(sub))
 }
 if(['chrome.js','processor.js','desk.js'].includes(sub)){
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
