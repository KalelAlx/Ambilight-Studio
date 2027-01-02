// @ui shared/status/capture-actions.js
// @ui shared/status/update-badge.js
var updateNotice=el('updateNotice'),updateAction=el('updateAction'),updateBusy=false,updatePoll,offeredTag;
var updateSequence=0;
function scheduleUpdateNotice(delay){
 clearTimeout(updatePoll);
 if(!document.hidden)updatePoll=setTimeout(checkUpdateNotice,delay);
}
function updateButton(label,tooltip,disabled){
 updateBusy=disabled;
 updateAction.disabled=disabled;
 setUpdateBadge(updateAction,label,tooltip,disabled);
}
function updateProgress(){
 updateButton('Downloading and verifying update','Downloading and verifying…',true);
}
updateAction.onclick=function(){
 if(updateBusy||!offeredTag)return;
 ++updateSequence;
 clearTimeout(updatePoll);
 updateProgress();
 request('update-install',{method:'POST',headers:{'X-Studio-Version':offeredTag}}).then(function(){
  scheduleUpdateNotice(1500);
 }).catch(function(){
  updateButton('Retry update','Update failed · Retry',false);
  scheduleUpdateNotice(5000);
 });
};
async function checkUpdateNotice(){
 clearTimeout(updatePoll);
 if(document.hidden)return;
 var sequence=++updateSequence,delay=5000;
 try{
  // Only the native host contacts GitHub. This endpoint reads its local status.
  var data=await request('update-status',{signal:AbortSignal.timeout(5000)});
  if(sequence!==updateSequence)return;
  offeredTag=data.tag;
  updateNotice.hidden=!data.available;
  updateNotice.classList.toggle('visible',!!data.available);
  if(!data.available){
   updateBusy=false;
   if(data.phase==='checking')delay=750;
   if(data.supported===false)delay=0;
   return;
  }
  if(data.phase==='installing'){
   updateProgress();delay=1500;
  }else if(data.phase==='failed'){
   updateButton('Retry update','Update failed · Retry',false);
  }else{
   var current=data.current?'Current '+data.current+' · ':'';
   var label='Update to '+(data.tag||'new release');
   updateButton(label,current+label+' · Download, verify and restart',false);
  }
 }catch(_){
  // A temporary local connection failure should leave a known offer visible.
 }finally{
  if(delay&&sequence===updateSequence)scheduleUpdateNotice(delay);
 }
}
document.addEventListener('visibilitychange',checkUpdateNotice);
window.addEventListener('focus',checkUpdateNotice);
window.addEventListener('pageshow',checkUpdateNotice);
checkUpdateNotice();
function deviceStatus(data){
  window.dispatchEvent(new CustomEvent('studio-source',{detail:data}));
  previewOnly=data.state==='preview';
  el('directHelp').hidden=!data.canTryOutput;
}
function deviceReadings(data,text){
  refreshSignal(data);
}
function refreshStatusPreview(previousCapture){
  if(fields.length)guideArt();
}
function deviceMessage(data,text){
  var samplerFailure=text.match(/display color sampler (?:failed|unavailable): [^,]+/);
  var issue=['display-missing','power-wait','backoff','stop-failed','restore-pending','failed','validation-backoff'].indexOf(data.state)>=0;
  el('status').textContent=previewOnly||data.unconfirmed?data.powerStatus:issue?(text||'Capture unavailable'):data.state==='stopped'?'Capture stopped':data.state==='waiting'?'Choose a WLED controller':data.state==='starting'?'Capture starting':data.state==='checking'||data.state==='stopping'?(text||'Checking capture…'):
   data.controls&&data.controls.Sync===false?'Sync output paused':samplerFailure?samplerFailure[0]+' · output suspended':
   /audio input (refused|waiting|reconnecting)/.test(text)?'Mac audio input unavailable':
   activeZones&&/HDR EDR/.test(text)?'HDR · Tone mapped':activeZones&&/SDR BT.709/.test(text)?'SDR · BT.709':'';
  el('status').dataset.format=String(['HDR · Tone mapped','SDR · BT.709'].includes(el('status').textContent));
}
function deviceUnavailable(){
  captureState('unknown');activeZones=0;captureMode='Status unavailable';guideArt();needsCapture=true;el('status').dataset.format='false';el('status').textContent='Capture status unavailable';placeOutputInfo();
}
// @ui shared/status/live-status.js
var objectFrame='',stripSession=null;
