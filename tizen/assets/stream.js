var previewSource=null,previewRaf=0,previewPending=null,previewStamps=[],sseBackoffUntil=0;
function updatePreviewRate(){
 var rateEl=el('previewRate');
 if(!rateEl)return;
 if(!stripFrame){rateEl.textContent='';return;}
 var parts=[];
 if(previewFps>0)parts.push(previewFps+' fps');
 var res=currentPreviewRes();
 if(res)parts.push(res);
 if(liveTargetHz>0)parts.push(liveTargetHz+' Hz WLED');
 rateEl.textContent=parts.length?'Live · '+parts.join(' · '):'';
}
// @ui shared/preview/strip-readings.js
function applyPreviewData(data){
 if(!data)return;
 receiveZoneSamples(data);
 receiveLevels(data);
 if(Array.isArray(data.bars)&&data.bars.length===4&&Array.isArray(data.frame)&&data.frame.length===2){
  liveBars=data.bars;liveFrameSize=data.frame;
  captureInfo.width=data.frame[0];captureInfo.height=data.frame[1];
  captureInfo.rows=Math.max(0,(data.frame[1]-data.bars[3])/(2*data.frame[1]));
  captureInfo.columns=Math.max(0,(data.frame[0]-data.bars[2])/(2*data.frame[0]));
 }
 if(typeof data.targetHz==='number'&&data.targetHz>0){liveTargetHz=data.targetHz;if(el('monitorTarget'))el('monitorTarget').textContent=liveTargetHz+' Hz';}
 if(!receiveStripColors(data)){
  previewFps=0;previewStamps=[];updatePreviewRate();
  return;
 }
 var now=Date.now();
 previewStamps.push(now);
 while(previewStamps.length&&now-previewStamps[0]>1000)previewStamps.shift();
 previewFps=previewStamps.length;
 previewState='48 samples · '+(liveTargetHz?liveTargetHz+' Hz WLED':'live');
 updatePreviewRate();
}
function schedulePreviewPaint(data){
 previewPending=data;
 if(previewRaf)return;
 previewRaf=requestAnimationFrame(function(){
  previewRaf=0;
  var next=previewPending;previewPending=null;
  applyPreviewData(next);
  if(showsOutput()||wantsLiveZones()||activeGroup==='TV audio')guideArt();
 });
}
function closePreviewStream(){
 if(previewSource){try{previewSource.close();}catch(e){}previewSource=null;}
 if(previewRaf){cancelAnimationFrame(previewRaf);previewRaf=0;}
 previewPending=null;
 bandTrail.push(null,0);
 stopScreenPreview();
}
function openPreviewStream(){
 if(previewSource||typeof EventSource!=='function'||Date.now()<sseBackoffUntil)return false;
 try{
  var es=new EventSource('strip-preview');
  previewSource=es;
  es.onmessage=function(ev){
   if(!needsPreview()){closePreviewStream();return;}
   try{schedulePreviewPaint(JSON.parse(ev.data));}catch(e){}
  };
  es.onerror=function(){
   closePreviewStream();
   sseBackoffUntil=Date.now()+4000;
  };
  return true;
 }catch(e){return false;}
}
function preview(){
 if(!needsPreview()){
  closePreviewStream();
  stripFrame='';sampleFrame='';audioBands=null;liveBars=null;previewFps=0;previewStamps=[];previewState='Waiting for output…';
  el('clipping').textContent='';updatePreviewRate();
  setTimeout(preview,300);
  return;
 }
 if(openPreviewStream()||previewSource){
  setTimeout(preview,500);
  return;
 }
 request('preview').then(function(data){
  applyPreviewData(data);
 }).catch(function(){el('clipping').textContent='';stripFrame='';audioBands=null;bandTrail.push(null,0);previewFps=0;previewStamps=[];previewState='Preview unavailable';updatePreviewRate();}).then(function(){
  if(showsOutput()||wantsLiveZones()||activeGroup==='TV audio')guideArt();
  var audioMode=audioActive(saved);
  setTimeout(preview,audioMode&&!document.hidden?250:1000);
 });
}
