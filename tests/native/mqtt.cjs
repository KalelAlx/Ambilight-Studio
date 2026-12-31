// Loopback broker for retained discovery, remote controls and cleanup.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const net=require('node:net'),mqtt=require('mqtt-packet'),assert=require('node:assert/strict')
const {spawn}=require('node:child_process'),{once}=require('node:events')
const {setTimeout:pause}=require('node:timers/promises')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-mqtt-'))
const retained=new Map()
let host,send,base,peer
const broker=net.createServer(socket=>{
 socket.on('error',e=>{if(e.code!=='ECONNRESET')throw e})
 peer=socket
 send=p=>socket.write(mqtt.generate(p))
 const parser=mqtt.parser()
 socket.on('data',b=>parser.parse(b))
 parser.on('packet',p=>{
  if(process.env.DEBUG_MQTT)console.log(p.cmd,p.topic,p.messageId)
  if(p.cmd==='connect')setTimeout(()=>send({cmd:'connack',returnCode:0,sessionPresent:false}),650)
  if(p.cmd==='subscribe')send({cmd:'suback',granted:[0],messageId:p.messageId})
  if(p.cmd==='publish'){
   if(p.retain)retained.set(p.topic,p.payload.toString())
   if(p.qos===1)send({cmd:'puback',messageId:p.messageId})
  }
 })
})
async function until(fn){
 for(let i=0;i<70;i++){if(await fn())return;await pause(70)}
 throw Error('Timed out waiting for '+fn+' '+(await (await fetch(base+'live')).json()).mqtt)
}
async function run(){
 broker.listen(0,'127.0.0.1');await once(broker,'listening')
 fs.writeFileSync(dir+'/mqtt.json',JSON.stringify({host:'127.0.0.1',port:broker.address().port,clientId:'desk'}))
 host=spawn(path.resolve('.cache/dev/studio-host'),['--server','stub','320,180,60,unsupported'],{cwd:dir,stdio:['pipe','pipe','inherit']})
 const [url]=await once(host.stdout,'data')
 base=url.toString().trim().slice(0,-2)
 const settings=async patch=>(await (await fetch(base+'settings',patch?{method:'POST',body:JSON.stringify(patch)}:{})).json()).values
 await settings({HaButtons:true})
 const topic='vetro/desk/ambilight'
 await until(()=>retained.get(topic+'/availability')==='online')
 const discovery='homeassistant/switch/desk/ambilight_sync/config'
 assert.equal(JSON.parse(retained.get(discovery)).command_topic,topic+'/set')
 const cmd=(payload,retain=false)=>send({cmd:'publish',qos:0,topic:topic+'/set',payload,retain})
 cmd('brightness=9',true);cmd('sync=OFF')
 await until(async()=>(await settings()).Sync===false)
 assert.equal((await settings()).Brightness,100)
 cmd('brightness=42')
 await until(()=>JSON.parse(retained.get(topic+'/state')).brightness===42)
 await settings({HaButtons:false})
 await until(()=>retained.get(discovery)===''&&retained.get(topic+'/availability')==='offline')
 await until(()=>fs.readFileSync(dir+'/runtime/mqtt-cleanup.json','utf8')==='[]')
 console.log('Rust MQTT discovery, commands, retained command rejection and cleanup passed')
}
run().catch(e=>{process.exitCode=1;console.error(e)}).finally(async()=>{
 peer?.destroy();broker.close()
 if(host&&host.exitCode===null){host.stdin.end();await once(host,'exit')}
 fs.rmSync(dir,{recursive:true,force:true})
})
