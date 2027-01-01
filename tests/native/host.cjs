// Exercise the Rust supervisor with an isolated profile, local HTTP fixture
// and deterministic cropped NV12 input. Never pass an output IP to the engine.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const http=require('node:http'),assert=require('node:assert/strict')
const {spawn}=require('node:child_process'),{once}=require('node:events')
const {setTimeout:pause}=require('node:timers/promises'),WS=require('ws')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-rust-'))
let wired=true,other=false,power=true,count=495,host,socket
const controller=http.createServer((req,res)=>{
 if(req.url==='/settings/leds')return res.end('<input name="FR" max="40">')
 const wireless=req.headers['x-test-controller']==='192.168.1.21'
 if(req.url==='/json/info'){
  if(!wired&&!wireless)return res.writeHead(503).end()
  return res.end(JSON.stringify({brand:'WLED',mac:wireless&&other?'def':'aabbccdde001',ver:'16',leds:{count}}))
 }
 if(req.url==='/json/cfg')return res.end('{"wifi":"secret","hw":{"led":{"ins":[{"type":22,"len":80}]}}}')
 if(power===null)return res.writeHead(503).end()
 if(!wired&&!wireless)return res.writeHead(503).end()
 res.end(JSON.stringify({state:{on:power},info:{mac:wireless&&other?'def':'aabbccdde001',uptime:92,wifi:wireless?{rssi:-55}:{rssi:0,bssid:'',ap:false}}}))
})
async function until(check){
 for(let i=0;i<100;i++){if(await check())return;await pause(60)}
 throw Error('Timed out waiting for '+check)
}
async function test(){
 controller.listen(0,'127.0.0.1');await once(controller,'listening')
 for(const f of ['test-host','controls.json','manifest.json','panel.html','desk.js','chrome.js','processor.js','favicon.png'])
  fs.copyFileSync('.cache/dev/'+f,dir+'/'+f)
 const write=(name,text)=>fs.writeFileSync(dir+'/'+name,text,{mode:0o700})
 write('studio-engine','#!/bin/sh\necho $$ >> engines\nexec "$STUDIO_TEST_ENGINE" --status-dir runtime\n')
 write('capture',`#!/usr/bin/env python3
import os,struct,sys,time

d,m=map(int,sys.argv[6:8])
frame=struct.pack('<4H',320,180,d,m)+bytes([128])*(sum(x for i,x in enumerate([320,180,320,180]) if m&(1<<i))*(d+d%2)*3//2)
if not m: frame=bytes(1924)
while True:
 if os.path.exists('exit-helper'):
  os.unlink('exit-helper');sys.exit(1)
 sys.stdout.buffer.write(frame);sys.stdout.flush();time.sleep(.025)
`)
 host=spawn(dir+'/test-host',['--ignored','--exact','service::fixture','--nocapture'],{cwd:dir,stdio:['pipe','pipe','inherit'],env:{...process.env,STUDIO_TEST_HELPER:dir+'/capture',STUDIO_TEST_ENGINE:path.resolve('.cache/dev/studio-engine'),STUDIO_TEST_PORT:controller.address().port}})
 let log='';host.stdout.on('data',chunk=>log+=chunk)
 await until(()=>log.match(/http:\/\/127\.0\.0\.1:\d+\/\w+\/ui/))
 const base=log.match(/http:\/\/127\.0\.0\.1:\d+\/\w+\//)[0]
 const call=async(name,v)=>{const r=await fetch(base+name,v?{method:'POST',body:JSON.stringify(v)}:{});const x=await r.json();assert(r.ok,JSON.stringify(x));return x}
 const live=()=>call('live')
 assert.equal((await fetch(base+'live',{headers:{origin:'https://example.org'}})).status,403)
 assert.equal((await call('settings')).values.SetupDone,false)
 const a='192.168.1.20',b='192.168.1.21'
 write('test-neighbours','? ('+a+') at aa:bb:cc:dd:e0:4 on en0\n? ('+b+') at aa:bb:cc:dd:e0:1 on en0')
 const preset=require('../../ui/desk').deskPreset({BottomCount:224})
 await call('settings',{Wled:b,Leds:495,BottomCount:224,TopCount:173,LeftCount:49,RightCount:49,Segments:preset,Depth:14,SampleMode:'average'})
 const gate=dir+'/runtime/output-target'
 await until(async()=>{const v=await live();return v.state==='running'&&v.maxFPS===40&&v.stdout.includes('320x180')})
 await until(async()=>(await live()).health.dual&&fs.existsSync(gate)&&fs.readFileSync(gate,'utf8')===a)
 const controllerInfo=await call('wled-probe',{address:a});assert.equal(controllerInfo.outputs[0].count,80);assert(!JSON.stringify(controllerInfo).includes('secret'))
 await call('calibrate',{step:8,values:[100,100,100,100,100]})
 assert(fs.existsSync(dir+'/runtime/calibration'))
 await call('calibrate',{step:0})
 const lines=name=>fs.readFileSync(dir+'/'+name,'utf8').trim().split('\n')
 const sessions=lines('engines').length
 for(let i=0;i<10;i++){
  for(const Lighting of ['screen','screen-audio','tv-audio']){
   await call('settings',{Lighting})
   assert.equal(fs.readFileSync(gate,'utf8'),a)
   assert.equal((await live()).state,'running')
   await pause(40)
  }
 }
 await until(async()=>(await live()).stdout.includes('audio input receiving'))
 await call('settings',{Lighting:'screen'})
 await until(async()=>(await live()).stdout.includes('320x180'))
 assert.equal(lines('engines').length,sessions)
 await call('settings',{Sync:false})
 await call('settings',{Lighting:'tv-audio'})
 assert.equal((await live()).controls.Sync,false)
 await call('settings',{Sync:true,Lighting:'screen'})
 write('exit-helper','1')
 await until(async()=>lines('engines').length>sessions&&(await live()).state==='running'&&fs.existsSync(gate))
 console.log('30 mode changes retained one engine, pause and helper failure recovery passed')
 // The test engine has no authorized destination. Inspect supervisor route
 // selection without directing a single LED packet to the LAN.
 const route=()=>fs.existsSync(gate)&&fs.readFileSync(gate,'utf8')
 assert.equal((await call('settings')).values.NetworkInterface,'auto')
 await call('settings',{NetworkInterface:'wifi'})
 await until(()=>route()===b)
 await call('settings',{NetworkInterface:'auto'})
 await until(()=>route()===a)
 assert.equal((await live()).health.network.label,'Ethernet')
 wired=false
 await until(()=>route()===b)
 assert.equal((await live()).health.network.label,'Wi-Fi')
 assert.equal((await live()).health.dual,false)
 other=true
 await until(()=>!route())
 other=false
 await until(()=>route()===b)
 wired=true
 await until(()=>route()===a)
 await until(async()=>(await live()).health.dual)
 fs.unlinkSync(dir+'/test-neighbours')
 await call('settings',{Wled:a})
 await until(()=>route()===a)
 assert.equal((await live()).health.dual,false)
 console.log('ESP32 fallback, identity mismatch and Ethernet recovery passed')
 power=null
 await until(async()=>(await live()).health.misses>0)
 assert(fs.existsSync(gate))
 await call('settings',{SampleMode:'extension',SendHz:30})
 assert(fs.existsSync(gate))
 power=false
 await until(async()=>!fs.existsSync(gate)&&(await live()).state==='preview')
 count=80
 const small=(await call('settings',{Wled:'192.168.1.22'})).values
 assert.equal(small.BottomCount,26);assert.deepEqual(small.Segments,[])
 count=495
 assert.deepEqual((await call('settings',{Wled:b})).values.Segments,preset)
 socket=new WS(base.replace('http:','ws:')+'share',{origin:new URL(base).origin})
 const [first]=await once(socket,'message')
 assert.equal(JSON.parse(first).mask,15)
 socket.send(JSON.stringify({width:5120,height:1440}))
 await until(async()=>(await live()).sharedSize?.width===5120)
 const frame=Buffer.alloc(8+1000*14*3/2,128)
 ;[320,180,14,15].forEach((x,i)=>frame.writeUInt16LE(x,i*2))
 // The engine requests movement. Only a frame acknowledging that geometry
 // can move the live preview, and full-width content must restore it.
 let crop
 socket.on('message',data=>{crop=JSON.parse(data).crop})
 const barred=Buffer.from(frame)
 for(const base of [8,8+500*21]){
  for(let y=0;y<14;y++){
   barred.fill(16,base+y*320,base+y*320+80)
   barred.fill(16,base+y*320+240,base+y*320+320)
  }
 }
 for(const start of [8+320*21,8+820*21])barred.fill(16,start,start+180*14)
 const pulse=setInterval(()=>socket.send(barred),40)
 try{await until(()=>crop?.[0]===80)}finally{clearInterval(pulse)}
 assert.deepEqual(crop,[80,0,320,180])
 const moved=Buffer.concat([barred.subarray(0,8),Buffer.from([80,0,0,0]),barred.subarray(8)])
 moved[7]=64
 for(const start of [12+320*21,12+820*21])moved.fill(128,start,start+180*14)
 const ack=setInterval(()=>socket.send(moved),40)
 try{await until(async()=>(await live()).stdout.includes('strip offset 80 px'))}finally{clearInterval(ack)}
 frame.copy(moved,12,8)
 const restore=setInterval(()=>socket.send(moved),40)
 try{await until(()=>crop?.[0]===0)}finally{clearInterval(restore)}
 const abort=new AbortController()
 const preview=await fetch(base+'edge-preview',{signal:abort.signal})
 const reader=preview.body.getReader()
 const interval=setInterval(()=>socket.send(frame),35)
 const timer=setTimeout(()=>abort.abort(),4500)
 try{
  let text=''
  while(!text.includes('"width":320')){const {value,done}=await reader.read();assert(!done);text+=Buffer.from(value).toString()}
 }finally{clearTimeout(timer);clearInterval(interval);abort.abort()}
 socket.close();await until(async()=>(await live()).state==='stopped')
 const exit=once(host,'exit');host.stdin.end();assert.equal((await exit)[0],0)
 console.log('Rust host profile, power, mode changes, calibration, Chrome streaming and shutdown passed')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
 socket?.terminate();host?.stdin.end();controller.close();fs.rmSync(dir,{recursive:true,force:true})
})
