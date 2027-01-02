function deviceStatus(data){
  if(updateAccessStatus(data)&&fields.length)setView();
}
function deviceReadings(data,text){
  el('monitorMode').textContent=captureMode;
  el('monitorZones').textContent=activeZones||'—';
  var rate=text.match(/changed ([0-9.]+)\/s/)||text.match(/capture ([0-9.]+)\/s/);
  el('monitorRate').textContent=rate&&activeZones?rate[1]:'—';
  el('monitorTarget').textContent=(liveTargetHz||saved.SendHz||60)+' Hz';
}
function refreshStatusPreview(previousCapture){
  if(showsOutput()||activeGroup==='TV audio'||(activeGroup==='Capture'&&previousCapture!==previewSignature()))guideArt();
}
function deviceMessage(data,text){
  var samplerFailure=text.match(/TV color sampler (?:failed|unavailable): [^,]+/);
  var issue=['power-wait','backoff','stop-failed','restore-pending','failed','validation-backoff'].indexOf(data.state)>=0;
  el('status').textContent=issue?(text||'Capture unavailable'):data.state==='stopped'?'Capture stopped':data.state==='waiting'?'Choose a WLED controller':data.state==='starting'?'Capture starting':data.state==='checking'||data.state==='stopping'?(text||'Checking capture…'):
   data.controls&&data.controls.Sync===false?'Sync output paused':samplerFailure?samplerFailure[0]+' · output suspended':
   /audio input (refused|waiting|reconnecting)/.test(text)?'TV audio input unavailable':
   activeZones&&/HDR display RGB/.test(text)?'HDR · Display RGB':activeZones&&/HDR10 PQ/.test(text)?'HDR10 · BT.2020':activeZones&&/SDR BT.709/.test(text)?'SDR · BT.709':'';
}
function deviceUnavailable(){
  controllerHealth=null;
  el('signalState').textContent='TV unavailable';el('signalState').dataset.level='bad';el('signalState').dataset.on='false';
  if(el('healthState')){
   el('healthState').textContent='TV unavailable';el('connectionHealth').dataset.level='bad';
   el('healthReadings').hidden=true;el('healthAdvice').textContent='Cannot read WLED status from Ambilight TV.';
  }
  ['monitorMode','monitorZones','monitorRate'].forEach(function(id){el(id).textContent='—';});
  captureState('unknown');activeZones=0;captureMode='Status unavailable';guideArt();needsCapture=true;el('status').textContent='Capture status unavailable';placeOutputInfo();
}
