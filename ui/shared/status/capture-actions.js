// @ui shared/status/capture-state.js
document.querySelectorAll('[data-action]').forEach(function(button){button.onclick=function(){
 if(captureBusy||button.disabled||pending)return;
 var action=button.dataset.action;
 captureBusy=true;liveSequence++;
 suspendPreview();
 el('captureToggle').disabled=el('restartCapture').disabled=true;
 el('captureToggle').textContent=action==='stop'?'Stopping…':action==='start'?'Starting…':'Restarting…';
 el('captureMsg').textContent='';
 el('status').dataset.format='false';el('status').textContent=el('captureToggle').textContent;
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
// @ui shared/status/metric.js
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
