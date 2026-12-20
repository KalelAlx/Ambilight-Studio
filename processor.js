// Reblock Chrome's floating-point audio into 10 ms, 48 kHz stereo PCM.
class Stereo extends AudioWorkletProcessor {
 constructor(){super();this.block=new Int16Array(962);this.i=2}
 process([channels]){
  const [left,right=left]=channels
  if(!left)return true
  for(let n=0;n<left.length;n++){
   this.block[this.i++]=Math.max(-32767,Math.min(32767,left[n]*32767))
   this.block[this.i++]=Math.max(-32767,Math.min(32767,right[n]*32767))
   if(this.i===962){
    this.port.postMessage(this.block.buffer,[this.block.buffer])
    this.block=new Int16Array(962);this.i=2
   }
  }
  return true
 }
}
registerProcessor('studio-stereo',Stereo)
