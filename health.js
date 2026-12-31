'use strict'
// Keep a bounded, per-controller history. Never retain Wi-Fi identifiers or config.
module.exports=function health(address){
 const samples=[]
 let device={},previousUptime=null
 function number(value,min=0,max=Number.MAX_SAFE_INTEGER){
  return Number.isFinite(value)&&value>=min&&value<=max?value:null
 }
 function record(ms,info,ok,now=Date.now()){
  const point={at:now,ms:ok?Math.round(ms):null,rssi:null}
  if(ok&&info){
   point.rssi=number(info.wifi?.rssi,-120,-1)
   const uptime=number(info.uptime)
   if(uptime!==null){
    if(previousUptime!==null&&uptime<previousUptime)point.restart=true
    previousUptime=uptime
   }
   device={at:now,rssi:point.rssi,signal:number(info.wifi?.signal,0,100),
    uptime,heap:number(info.freeheap),fps:number(info.leds?.fps)}
  }
  samples.push(point)
  if(samples.length>60)samples.shift()
 }
 function snapshot(now=Date.now()){
  let misses=0,gaps=0,restarts=0,delta=0,pairs=0
  samples.forEach((p,i)=>{
   const prev=samples[i-1]
   if(p.restart)restarts++
   if(p.ms===null){
    misses++
    if(!prev||prev.ms!==null)gaps++
   }else if(prev&&prev.ms!==null&&p.at-prev.at<10000){
    delta+=Math.abs(p.ms-prev.ms);pairs++
   }
  })
  const last=samples.at(-1)
  return {address,device,samples,misses,gaps,restarts,jitter:pairs?Math.round(delta/pairs):null,
   age:last?Math.floor((now-last.at)/1000):null,deviceAge:device.at?Math.floor((now-device.at)/1000):null}
 }
 return {record,snapshot}
}
