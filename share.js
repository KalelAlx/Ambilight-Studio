// One browser producer per running Studio instance. All data stays on loopback.
const {WebSocketServer}=require('ws')
module.exports=function(server,address,accept){
 const ws=new WebSocketServer({noServer:true,maxPayload:4+8192*4320*3/2,perMessageDeflate:false})
 server.on('upgrade',(req,socket,head)=>{
  const {host,prefix}=address()
  if(req.headers.host!==host||req.headers.origin!=='http://'+host||req.url!==prefix+'share')return socket.destroy()
  ws.handleUpgrade(req,socket,head,client=>{
   let alive=true
   const timer=setInterval(()=>{
    if(!alive)return client.terminate()
    alive=false;client.ping()
   },5000)
   client.on('pong',()=>alive=true)
   client.on('close',()=>clearInterval(timer))
   client.on('error',()=>client.terminate())
   const consume=accept(client)
   client.on('message',(data,binary)=>{
    if(!binary&&data.length<=96){
     let size
     try{size=JSON.parse(data)}catch{return client.close(1003)}
     if(![size?.width,size?.height].every(n=>Number.isInteger(n)&&n>0&&n<=32768))return client.close(1003)
     client.sourceSize={width:size.width,height:size.height}
     return
    }
    if(!binary||data.length<4)return client.close(1003)
    const w=data.readUInt16LE(0),h=data.readUInt16LE(2)
    const valid=w===0?h===0&&data.length===1924:
      w>=128&&w<=8192&&h>=128&&h<=8192&&w*h<=8192*4320&&!((w|h)&1)&&data.length===4+w*h*3/2
    if(!valid)return client.close(1003)
    consume(data)
   })
  })
 })
}
