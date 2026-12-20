const assert=require('node:assert/strict'),http=require('node:http'),{once}=require('node:events')
const WS=require('ws'),{packFrame:pack,edgePacket}=require('../chrome'),share=require('../share')
const {spawn}=require('node:child_process'),fs=require('fs'),path=require('path')
async function test(){
 const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync('/tmp/ambitest-')
 const cfg=Object.fromEntries(require('../controls.json').map(f=>[f.key,f.default]))
 Object.assign(cfg,{Wled:'192.168.1.20',Lighting:'screen-audio',AudioBlend:50})
 fs.writeFileSync(dir+'/config.json',JSON.stringify(cfg))
 fs.writeFileSync(dir+'/capture-heartbeat','1')
 const engine=spawn('dotnet',[root+'/bin/Release/net8.0/Engine.dll','--status-dir',dir],{cwd:dir,stdio:['pipe','ignore','inherit']})
 const server=http.createServer()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const host='127.0.0.1:'+server.address().port,prefix='/test/'
 const connect=()=>new WS('ws://'+host+prefix+'share',{origin:'http://'+host})
 let received=0
 share(server,()=>({host,prefix}),()=>data=>{received++;engine.stdin.write(data)})
 try{
  const invalid=connect()
  await once(invalid,'open')
  invalid.send(Buffer.alloc(12))
  assert.equal((await once(invalid,'close'))[0],1003)
  const socket=connect()
  await once(socket,'open')
  const large=Buffer.alloc(8+2*(5120+1440)*14*3/2,128)
  large.writeUInt16LE(5120);large.writeUInt16LE(1440,2);large.writeUInt16LE(14,4);large.writeUInt16LE(15,6)
  socket.send(JSON.stringify({width:5120,height:1440}))
  socket.send(large)
  const rgb=new Uint8Array(320*180*4)
  for(let i=0;i<rgb.length;i+=4)rgb[i]=255
  const bytes=new Uint8Array(pack(rgb,320,180))
  const crops=[]
  const ctx={canvas:{},drawImage(frame,...args){crops.push(args.slice(0,4))},
    getImageData(x,y,w,h){return {data:rgb.subarray(0,w*h*4)}}}
  const picture=edgePacket({displayWidth:640,displayHeight:360},[ctx,ctx,ctx,ctx],320,180,14,9)
  assert.deepEqual(crops,[[0,0,640,28],[0,0,28,360]])
  assert.equal(picture.byteLength,8+(320+180)*14*3/2)
  assert.deepEqual([bytes[4],bytes.at(-2),bytes.at(-1)],[63,102,240])
  const audio=new Int16Array(962)
  for(let i=2;i<audio.length;i++)audio[i]=12000*Math.sin(Math.floor(i/2)*Math.PI/24)
  for(let i=0;i<160;i++){
   if(i%4===0)socket.send(picture)
   socket.send(audio.buffer)
   await new Promise(r=>setTimeout(r,10))
  }
  socket.close()
  await once(socket,'close')
  assert.equal(received,201)
  const text=fs.readFileSync(dir+'/rate.txt','utf8')
  assert.match(text,/320x180 .*audio input receiving, audio rms [1-9]/)
  console.log(text)
 }finally{server.close();engine.kill();fs.rmSync(dir,{recursive:true,force:true})}
}
test().catch(e=>{console.error(e);process.exit(1)})
