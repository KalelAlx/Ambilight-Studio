function captureState(state){
 var toggle=el('captureToggle');
 var stopped=['stopped','failed','validation-backoff','waiting'].indexOf(state)>=0;
 toggle.dataset.action=stopped?'start':'stop';
 toggle.textContent=state==='stopping'?'Stopping…':state==='unknown'?'Checking…':stopped?'Start':'Stop';
 toggle.disabled=captureBusy||state==='stopping'||state==='unknown'||state==='waiting';
 el('restartCapture').disabled=toggle.disabled||stopped;
}
document.querySelectorAll('[data-action]').forEach(function(button){button.onclick=function(){
 if(captureBusy||button.disabled||pending)return;
 var action=button.dataset.action;
 captureBusy=true;liveSequence++;
 suspendPreview();
 el('captureToggle').disabled=el('restartCapture').disabled=true;
 el('captureToggle').textContent=action==='stop'?'Stopping…':action==='start'?'Starting…':'Restarting…';
 el('captureMsg').textContent='';
// @if desktop
 el('status').dataset.format='false';el('status').textContent=el('captureToggle').textContent;
// @else
 el('status').textContent=el('captureToggle').textContent;
// @end
 guidePost('capture-action',{action:action}).then(function(result){
  if(!result.ok)throw Error('Capture action did not complete. Check capture diagnostics.');
  captureBusy=false;
  captureState(result.state);
  if(action!=='stop')startPreview();
  live();
 }).catch(function(e){
  captureBusy=false;
  el('captureMsg').textContent=e.message;placeOutputInfo();
  live();
 });
};});
function metric(text,pattern,id){var match=text.match(pattern);el(id).textContent=match?match[1]:'—';}
function updateSync(on){
 saved.Sync=on;
 if(!on){
  stripFrame='';previewState='Sync output paused';
  if(showsOutput())guideArt();
  el('clipping').textContent='';
 }
 var button=el('syncOutput');
 button.textContent=on?'Pause output':'Resume output';
 button.disabled=syncBusy;
}
el('syncOutput').onclick=function(){
 if(syncBusy||pending)return;
 suspendPreview();
 syncBusy=true;syncEpoch++;
 var button=el('syncOutput');
 button.disabled=true;
 el('captureMsg').textContent='';
 guidePost('settings',{Sync:!saved.Sync}).then(function(data){
  syncBusy=false;updateSync(data.values.Sync);if(saved.Sync)startPreview();
  live();
 }).catch(function(error){
  syncBusy=false;updateSync(saved.Sync);startPreview();el('captureMsg').textContent=error.message;placeOutputInfo();
 });
};
el('historyLog').ontoggle=function(){
 if(this.open)request('interruptions').then(function(d){
  el('events').textContent=d.events.join('\n')||'No events yet';
 },function(){el('events').textContent='History unavailable';});
};
// @if desktop
var updateNotice=el('updateNotice'),updateAction=el('updateAction'),updateBusy=false,updatePoll,offeredTag;
var updateSequence=0;
function scheduleUpdateNotice(delay){
 clearTimeout(updatePoll);
 if(!document.hidden)updatePoll=setTimeout(checkUpdateNotice,delay);
}
function updateButton(label,tooltip,disabled){
 updateBusy=disabled;
 updateAction.disabled=disabled;
 updateAction.dataset.tooltip=tooltip;
 updateAction.setAttribute('aria-label',label);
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
// @end
function live(){
 if(captureBusy)return;
 var epoch=syncEpoch,sequence=++liveSequence;
 request('live').then(function(data){
  if(epoch!==syncEpoch||syncBusy||sequence!==liveSequence)return;
// @if desktop
  controllerHealth=data.health;
  if(el('Wled'))renderHealth(el('Wled').value);
  window.dispatchEvent(new CustomEvent('studio-source',{detail:data}));
  previewOnly=data.state==='preview';
  el('directHelp').hidden=!data.canTryOutput;
// @else
  controllerHealth=data.health;if(el('Wled'))renderHealth(el('Wled').value);
// @end
  captureState(data.state);
  if(data.gameBusy)el('restartCapture').disabled=true;
  var recover=el('gameRecover');
  if(recover){
   recover.disabled=!!data.gameBusy||el('restartCapture').disabled;
   recover.textContent=data.gameBusy?'Recovering…':'Restore native capture';
  }
  if(data.gameRecovery!==lastRecovery){
   lastRecovery=data.gameRecovery;
   el('captureMsg').textContent=lastRecovery||'';
   placeOutputInfo();
  }
  if(fields.length&&data.controls&&typeof data.controls.Sync==='boolean'&&saved.Sync!==data.controls.Sync)updateSync(data.controls.Sync);
  var text=data.stdout||'';
  var previousCapture=previewSignature();
// @if desktop
  captureSummary(data,text);refreshSignal(data);
// @else
  captureSummary(data,text);
  el('monitorMode').textContent=captureMode;
  el('monitorZones').textContent=activeZones||'—';
  var scan=text.match(/capture ([0-9.]+)\/s/);
  capturePreviewFps=scan&&activeZones?Number(scan[1]):0;
  el('monitorRate').textContent=scan&&activeZones?scan[1]:'—';
// @end
  // Merge broker changes without overwriting edits currently being made.
  if(fields.length&&data.controls&&!pending&&!step&&!guiding){
   var draft=values(),updated=false;
   Object.keys(data.controls).forEach(function(k){
    if(!inputs[k]||saved[k]===data.controls[k])return;
    if(draft[k]===saved[k])draft[k]=data.controls[k];
    saved[k]=data.controls[k];updated=true;
   });
   if(updated)fill(draft);
  }

// @if desktop
  el('diagnostics').textContent=(text||'Waiting for capture…')+(data.powerStatus?'\n'+data.powerStatus:'')+(saved.HaButtons||data.mqtt==='Waiting to remove MQTT buttons'?'\nHome Assistant MQTT · '+(data.mqtt||'Checking'):'');
// @else
  el('diagnostics').textContent=(text||'Waiting for capture…')+(saved.HaButtons||data.mqtt==='Waiting to remove MQTT buttons'?'\nHome Assistant MQTT · '+(data.mqtt||'Checking'):'');
// @end
  metric(text,/(\d+) regions/,'zones');metric(text,/capture ([\d.]+)\/s/,'fps');metric(text,/changed ([\d.]+)\/s/,'changes');
  var audio=text.match(/audio level (\d+)/)||text.match(/audio rms (\d+)/)||text.match(/audio (\d+)/);
  if(audio)el('audioLevel').textContent=audio[1]+'/255';
  else if(audioActive(saved))el('audioLevel').textContent='Listening';
  else el('audioLevel').textContent='—';
  var bands=text.match(/audio bands (\d+)\/(\d+)\/(\d+)/);

// @if desktop
  needsCapture=previewOnly||data.state==='stop-failed'||data.state==='backoff'||data.state==='stopped'||data.state==='failed'||data.state==='validation-backoff'||saved.Sync===false;
// @else
  needsCapture=data.state==='stop-failed'||data.state==='backoff'||data.state==='stopped'||data.state==='failed'||data.state==='validation-backoff'||saved.Sync===false;
// @end
  if(guiding){
   if(!guidePage().check)document.querySelector('.capture').hidden=!needsCapture||page===0;
  }
  if(fields.length)placeOutputInfo();
// @if desktop
  if(fields.length)guideArt();
// @else
  if(showsOutput()||activeGroup==='TV audio'||(activeGroup==='Capture'&&previousCapture!==previewSignature()))guideArt();
// @end
  el('audioBands').textContent=bands?bands[1]+' / '+bands[2]+' / '+bands[3]:'—';
  if(bands){el('bassBar').style.width=Math.min(100,Number(bands[1])/2.55)+'%';el('midBar').style.width=Math.min(100,Number(bands[2])/2.55)+'%';el('trebleBar').style.width=Math.min(100,Number(bands[3])/2.55)+'%';}
  else{el('bassBar').style.width='0%';el('midBar').style.width='0%';el('trebleBar').style.width='0%';}
  var bytes=text.match(/audio bytes (\d+)/);
  if(bytes){var mb=Number(bytes[1])/1048576;el('audioBytes').textContent=(mb<1?'<1':mb.toFixed(1))+' MB';}
  else el('audioBytes').textContent='—';
// @if desktop
  var samplerFailure=text.match(/display color sampler (?:failed|unavailable): [^,]+/);
  var issue=['display-missing','power-wait','backoff','stop-failed','restore-pending','failed','validation-backoff'].indexOf(data.state)>=0;
  el('status').textContent=previewOnly||data.unconfirmed?data.powerStatus:issue?(text||'Capture unavailable'):data.state==='stopped'?'Capture stopped':data.state==='waiting'?'Choose a WLED controller':data.state==='starting'?'Capture starting':data.state==='checking'||data.state==='stopping'?(text||'Checking capture…'):
// @else
  var samplerFailure=text.match(/TV color sampler (?:failed|unavailable): [^,]+/);
  var issue=['power-wait','backoff','stop-failed','restore-pending','failed','validation-backoff'].indexOf(data.state)>=0;
  el('status').textContent=issue?(text||'Capture unavailable'):data.state==='stopped'?'Capture stopped':data.state==='waiting'?'Choose a WLED controller':data.state==='starting'?'Capture starting':data.state==='checking'||data.state==='stopping'?(text||'Checking capture…'):
// @end
   data.controls&&data.controls.Sync===false?'Sync output paused':samplerFailure?samplerFailure[0]+' · output suspended':
// @if desktop
   /audio input (refused|waiting|reconnecting)/.test(text)?'Mac audio input unavailable':
   activeZones&&/HDR EDR/.test(text)?'HDR · Tone mapped':activeZones&&/SDR BT.709/.test(text)?'SDR · BT.709':'';
  el('status').dataset.format=String(['HDR · Tone mapped','SDR · BT.709'].includes(el('status').textContent));
// @else
   /audio input (refused|waiting|reconnecting)/.test(text)?'TV audio input unavailable':
   activeZones&&/HDR10 PQ/.test(text)?'HDR10 · BT.2020':activeZones&&/SDR BT.709/.test(text)?'SDR · BT.709':'';
// @end
 }).catch(function(){
  if(sequence!==liveSequence||epoch!==syncEpoch)return;
// @if desktop
  captureState('unknown');activeZones=0;captureMode='Status unavailable';guideArt();needsCapture=true;el('status').dataset.format='false';el('status').textContent='Capture status unavailable';placeOutputInfo();
// @else
  controllerHealth=null;
  el('signalState').textContent='TV unavailable';el('signalState').dataset.level='bad';el('signalState').dataset.on='false';
  if(el('healthState')){
   el('healthState').textContent='TV unavailable';el('connectionHealth').dataset.level='bad';
   el('healthReadings').hidden=true;el('healthAdvice').textContent='Cannot read WLED status from Vetro.';
  }
  ['monitorMode','monitorZones','monitorRate'].forEach(function(id){el(id).textContent='—';});
  captureState('unknown');activeZones=0;captureMode='Status unavailable';guideArt();needsCapture=true;el('status').textContent='Capture status unavailable';placeOutputInfo();
// @end
 });
}
// @if desktop
var objectFrame='',stripSession=null;
// @end
