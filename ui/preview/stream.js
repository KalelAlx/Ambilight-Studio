// The TV preview is polled through Vetro. Limit requests to one in flight.
var capturePreviewFps=0;
function previewDelay(){
 if(document.hidden)return 1000;
 return capturePreviewFps>0?Math.max(16,Math.round(1000/Math.min(60,capturePreviewFps))):250;
}
var liveBars=null;
function receiveStrip(data){
 liveBars=data.bars||null;
  soundSample(data.meter);
  audioBands=audioActive(saved)?data.bands||null:null;
  bandTrail.push(audioBands,performance.now());
  var rgb=atob(data.rgb||'');
  objectFrame=atob(data.leds||'');
  el('clipping').textContent='';
  stripFrame=rgb.length===144&&saved.Sync!==false?rgb:'';
  if(!stripFrame){previewState=saved.Sync===false?'Sync output paused':'No recent strip output';return;}
  var peaks=[0,0,0],near=0;
  for(var j=0;j<rgb.length;j++)if(rgb.charCodeAt(j)===255)peaks[j%3]++;
  for(var k=0;k<144;k+=3)if(Math.max(rgb.charCodeAt(k),rgb.charCodeAt(k+1),rgb.charCodeAt(k+2))>=245)near++;
  el('clipping').textContent='Clipping check · samples at 255 out of 48 · Red '+peaks[0]+' · Green '+peaks[1]+' · Blue '+peaks[2]+' · Near maximum (245+) '+near+'/48';
  previewState='48 live strip samples';
}
function stopStrip(){
 liveBars=null;
 if(!stripSession)return;
 stripSession.close();cancelAnimationFrame(stripSession.paint);
 bandTrail.push(null,0);
 stripSession=null;stripFrame='';audioBands=null;previewState='Waiting for output…';
 el('clipping').textContent='';
}
function preview(){
 if(!needsPreview()){stopStrip();return;}
 if(stripSession)return;
 var session=stripSession=new EventSource('strip-preview');
 session.onmessage=function(event){
  if(session!==stripSession)return;
  session.latest=event.data;
  if(session.paint)return;
  session.paint=requestAnimationFrame(function(){
   session.paint=0;
   if(session!==stripSession||!needsPreview())return;
   var data=JSON.parse(session.latest);
   receiveStrip(data||{});
   if(document.hidden)return;
   if(showsOutput()||sceneActive()||activeGroup==='Mac audio'){
    guideArt();
    if(data&&(stripFrame||audioBands))session.count=(session.count||0)+1;
   }
  });
 };
 session.onerror=function(){
  if(session!==stripSession)return;
  cancelAnimationFrame(session.paint);session.paint=0;
  receiveStrip({});previewState='Reconnecting preview…';guideArt();
 };
}
function updateRate(){
 var session=edgeSession||((showsOutput()||sceneActive()||activeGroup==='Mac audio')&&stripSession);
 var label=el('previewRate');
 label.hidden=!session;
 if(!session)return;
 var now=performance.now();
 if(!session.since){session.since=now;session.count=0;label.textContent='Measuring preview…';return;}
 var elapsed=now-session.since;
 if(elapsed<1000)return;
 var fps=Math.round((session.count||0)*1000/elapsed);
 label.textContent='Preview · '+fps+' fps · '+saved.SendHz+' fps target';
 session.count=0;session.since=now;
}
window.addEventListener('pagehide',stopStrip);
document.addEventListener('visibilitychange',preview);
setInterval(function(){preview();updateRate();},200);
request('settings').then(draw).catch(function(e){el('msg').textContent=e.message;});live();setInterval(live,typeof pillPreview!=="undefined"&&pillPreview?1000:5000);
