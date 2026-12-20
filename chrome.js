// Convert sRGB canvas pixels to the same video-range BT.709 NV12 as the Mac helper.
function packFrame(rgb,w,h){
 const data=new Uint8ClampedArray(4+w*h*3/2)
 new Uint16Array(data.buffer,0,2).set([w,h])
 let uv=4+w*h
 for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
  let r=0,g=0,b=0
  for(let k=0;k<4;k++){
   const pos=(y+(k>>1))*w+x+(k&1),i=pos*4
   const R=rgb[i],G=rgb[i+1],B=rgb[i+2]
   data[4+pos]=16+.182586*R+.614231*G+.062007*B
   r+=R;g+=G;b+=B
  }
  data[uv++]=128+(-.100644*r-.338572*g+.439216*b)/4
  data[uv++]=128+(.439216*r-.398942*g-.040274*b)/4
 }
 return data.buffer
}
if(typeof module!=='undefined')module.exports=packFrame
else (()=>{
 const mac=document.querySelector('#nativeSource'),choose=document.querySelector('#shareSource')
 const note=document.querySelector('#sourceNote')
 let current=null
 function end(session){
  if(!session||session.closed)return
  session.closed=true
  session.media.getTracks().forEach(track=>track.stop())
  session.context?.close()
  session.reader?.cancel().catch(()=>{})
  session.ws?.close()
  if(current===session){current=null;live()}
 }
 window.addEventListener('pagehide',()=>end(current))
 window.addEventListener('studio-source',({detail})=>{
  const chrome=detail.source==='chrome'
  mac.setAttribute('aria-pressed',String(!chrome))
  choose.setAttribute('aria-pressed',String(chrome))
  choose.textContent=chrome?'Change Chrome share…':'Chrome share…'
  if(chrome)note.textContent=current?
    'Keep this tab open.'+(current.media.getAudioTracks().length?'':' No audio shared. Select a Chrome tab with audio for sound modes.'):
    'Sharing from another Studio tab. Keep that tab open.'
  else if(!current&&/^(Keep this|Sharing from)/.test(note.textContent))note.textContent=''
 })
 mac.onclick=async()=>{
  try{await guidePost('capture-action',{action:'mac'});end(current);note.textContent='';live()}
  catch(e){note.textContent=e.message}
 }
 async function packet(frame,canvas,ctx,w,h){
  // Avoid a full RGBA round trip for Chrome's planar screen frames.
  if(frame.displayWidth===w&&frame.displayHeight===h&&frame.visibleRect.width===w&&frame.visibleRect.height===h&&
    !frame.colorSpace.fullRange&&frame.colorSpace.matrix==='bt709'&&['NV12','I420'].includes(frame.format)){
   const size=w*h
   const packed=new Uint8Array(4+size*3/2)
   new Uint16Array(packed.buffer,0,2).set([w,h])
   if(frame.format==='NV12'){
    await frame.copyTo(packed.subarray(4),{layout:[{offset:0,stride:w},{offset:size,stride:w}]})
   }else{
    const planar=new Uint8Array(frame.allocationSize())
    const [y,u,v]=await frame.copyTo(planar)
    for(let i=0;i<h;i++)packed.set(planar.subarray(y.offset+i*y.stride,y.offset+i*y.stride+w),4+i*w)
    let j=size+4
    for(let i=0;i<h/2;i++)for(let k=0;k<w/2;k++){
     packed[j++]=planar[u.offset+i*u.stride+k]
     packed[j++]=planar[v.offset+i*v.stride+k]
    }
   }
   return packed.buffer
  }
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  ctx.drawImage(frame,0,0,w,h)
  return packFrame(ctx.getImageData(0,0,w,h).data,w,h)
 }
 async function pump(s){
  const canvas=new OffscreenCanvas(2,2),ctx=canvas.getContext('2d',{willReadFrequently:true})
  let last=-Infinity
  while(!s.closed){
   const {done,value:frame}=await s.reader.read()
   if(done)break
   try{
    if(s.ws.readyState!==1||s.ws.bufferedAmount>800000||(frame.timestamp>=last&&frame.timestamp-last<950000/s.fps))continue
    last=frame.timestamp
    const source={width:frame.displayWidth,height:frame.displayHeight}
    if(s.width!==source.width||s.height!==source.height){
     s.width=source.width;s.height=source.height
     s.ws.send(JSON.stringify(source))
    }
    const {width:w,height:h}=scaledSize(source,s.scale)
    if(w>8192||h>8192||w*h>8192*4320)throw Error('Choose a smaller capture resolution and apply it before sharing.')
    const buffer=await packet(frame,canvas,ctx,w,h)
    if(s.ws.readyState===1)s.ws.send(buffer)
   }finally{frame.close()}
  }
 }
 choose.onclick=async()=>{
  if(!navigator.mediaDevices?.getDisplayMedia||!window.MediaStreamTrackProcessor){
   note.textContent='Open this page in Google Chrome to share a tab, window or screen.';return
  }
  choose.disabled=true
  let s
  const fps=saved.CaptureFPS||60
  try{
   const media=await navigator.mediaDevices.getDisplayMedia({
    video:{frameRate:{ideal:fps,max:fps},width:{ideal:8192},height:{ideal:4320}},audio:{suppressLocalAudioPlayback:false},
    selfBrowserSurface:'exclude',surfaceSwitching:'include'
   })
   s={media,fps,scale:saved.CaptureScale||100}
   const [track]=media.getVideoTracks()
   track.onended=()=>end(s)
   s.reader=new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader()
   if(media.getAudioTracks().length){
    const context=s.context=new AudioContext({sampleRate:48000})
    await context.resume()
    await context.audioWorklet.addModule('processor.js')
    const node=new AudioWorkletNode(context,'studio-stereo')
    node.port.onmessage=({data})=>{
     if(s.ws?.readyState===1&&s.ws.bufferedAmount<56000000)s.ws.send(data)
    }
    context.createMediaStreamSource(media).connect(node).connect(context.destination)
   }
   if(s.closed)return
   const url=new URL('share',location.href);url.protocol='ws:'
   const ws=s.ws=new WebSocket(url)
   ws.onmessage=({data})=>{
    const config=JSON.parse(data)
    s.scale=config.scale
    if(s.fps!==config.fps){
     s.fps=config.fps
     track.applyConstraints({frameRate:{ideal:s.fps,max:s.fps},width:{ideal:8192},height:{ideal:4320}}).catch(()=>{note.textContent='Reshare to apply the new frame rate.'})
    }
   }
   ws.onopen=()=>{
    if(s.closed)return
    const prior=current;current=s;end(prior);live()
    pump(s).catch(e=>{if(!s.closed)note.textContent=e.message}).finally(()=>end(s))
   }
   ws.onclose=()=>end(s)
   ws.onerror=()=>{note.textContent='Could not connect. Reopen Studio from the menu bar.';end(s)}
  }catch(e){
   end(s)
   note.textContent=e.name==='NotAllowedError'?'Share canceled or blocked. Check Chrome’s screen recording permission.':e.message
  }finally{choose.disabled=false}
 }
})()
