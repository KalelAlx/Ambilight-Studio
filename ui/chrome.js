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
// Chrome supplies the selected surface. Only crop rectangles enter JS pixel buffers.
function edgePacket(frame,contexts,w,h,band,mask,crop=[]){
 const valid=crop[2]===w&&crop[3]===h&&Number.isInteger(crop[0])&&Number.isInteger(crop[1])&&crop[0]>=0&&crop[1]>=0&&crop[0]<=w*.46&&crop[1]<=h*.46
 const [x,y]=valid?crop:[0,0],extra=x||y?4:0
 const span=[w,h,w,h].reduce((sum,n,i)=>sum+((mask>>i)&1)*n,0)
 const packed=band+(band&1)
 const packet=new Uint8Array(8+extra+span*packed*3/2)
 new Uint16Array(packet.buffer,0,4).set([w,h,band,mask|(extra?0x4000:0)])
 if(extra)new Uint16Array(packet.buffer,8,2).set([x,y])
 let offset=8+extra
 for(let i=0;i<4;i++){
  if(!(mask&(1<<i)))continue
  const ctx=contexts[i],cw=i%2?packed:w,ch=i%2?h:packed
  if(ctx.canvas.width!==cw||ctx.canvas.height!==ch){ctx.canvas.width=cw;ctx.canvas.height=ch}
  const sw=i%2?band*frame.displayWidth/w:frame.displayWidth,sh=i%2?frame.displayHeight:band*frame.displayHeight/h
  const dx=x*frame.displayWidth/w,dy=y*frame.displayHeight/h
  ctx.drawImage(frame,i===1?frame.displayWidth-sw-dx:i===3?dx:0,i===2?frame.displayHeight-sh-dy:i===0?dy:0,sw,sh,0,0,cw,ch)
  const bytes=new Uint8Array(packFrame(ctx.getImageData(0,0,cw,ch).data,cw,ch),4)
  packet.set(bytes,offset);offset+=bytes.length
 }
 return packet.buffer
}
if(typeof module!=='undefined')module.exports={packFrame,edgePacket}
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
    'Keep this tab open.'+(!current.audio||current.media.getAudioTracks().length?'':' Share again with tab audio for audio segments.'):
    'Sharing from another Studio tab. Keep that tab open.'
  else if(!current&&/^(Keep this|Sharing from)/.test(note.textContent))note.textContent=''
 })
 mac.onclick=async()=>{
  try{await guidePost('capture-action',{action:'mac'});end(current);note.textContent='';live()}
  catch(e){note.textContent=e.message}
 }
 async function pump(s){
  const contexts=[0,1,2,3].map(()=>new OffscreenCanvas(2,2).getContext('2d',{willReadFrequently:true}))
  let last=-Infinity
  while(!s.closed){
   const {done,value:frame}=await s.reader.read()
   if(done)break
   try{
    if(!s.mask||s.ws.readyState!==1||s.ws.bufferedAmount>800000||(frame.timestamp>=last&&frame.timestamp-last<950000/s.fps))continue
    last=frame.timestamp
    const source={width:frame.displayWidth,height:frame.displayHeight}
    if(s.width!==source.width||s.height!==source.height){
     s.width=source.width;s.height=source.height
     s.ws.send(JSON.stringify(source))
    }
    const {width:w,height:h}=scaledSize(source,s.scale)
    if(w>8192||h>8192||w*h>8192*4320)throw Error('Choose a smaller capture resolution and apply it before sharing.')
    const buffer=edgePacket(frame,contexts,w,h,s.band,s.mask,s.crop)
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
  const fps=saved.SendHz||60
  try{
   const media=await navigator.mediaDevices.getDisplayMedia({
    video:{frameRate:{ideal:fps,max:fps},width:{ideal:8192},height:{ideal:4320}},audio:lightingPlan(saved).audio&&{suppressLocalAudioPlayback:false},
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
     if(s.audio&&s.ws?.readyState===1&&s.ws.bufferedAmount<56000000)s.ws.send(data)
    }
    context.createMediaStreamSource(media).connect(node).connect(context.destination)
   }
   if(s.closed)return
   const url=new URL('share',location.href);url.protocol='ws:'
   const ws=s.ws=new WebSocket(url)
   ws.onmessage=({data})=>{
    const config=JSON.parse(data)
    if(config.audio&&!media.getAudioTracks().length)note.textContent='Share again with audio to activate audio segments.'
    s.crop=config.crop
    s.scale=config.scale
    s.band=config.band;s.mask=config.mask;s.audio=config.audio
    track.enabled=!!s.mask
    for(const audio of media.getAudioTracks())audio.enabled=s.audio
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
