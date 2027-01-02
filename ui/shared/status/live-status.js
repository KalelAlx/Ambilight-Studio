function live(){
 if(captureBusy)return;
 var epoch=syncEpoch,sequence=++liveSequence;
 request('live').then(function(data){
  if(epoch!==syncEpoch||syncBusy||sequence!==liveSequence)return;
  controllerHealth=data.health;
  if(el('Wled')){
   updateWledLink(el('Wled').value);
   renderHealth(el('Wled').value);
  }
  deviceStatus(data);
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
  captureSummary(data,text);deviceReadings(data,text);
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

  el('diagnostics').textContent=(text||'Waiting for capture…')+(data.powerStatus?'\n'+data.powerStatus:'')+(saved.HaButtons||data.mqtt==='Waiting to remove MQTT buttons'?'\nHome Assistant MQTT · '+(data.mqtt||'Checking'):'');
  metric(text,/(\d+) regions/,'zones');metric(text,/capture ([\d.]+)\/s/,'fps');metric(text,/changed ([\d.]+)\/s/,'changes');
  var audio=text.match(/audio level (\d+)/)||text.match(/audio rms (\d+)/)||text.match(/audio (\d+)/);
  if(audio)el('audioLevel').textContent=audio[1]+'/255';
  else if(audioActive(saved))el('audioLevel').textContent='Listening';
  else el('audioLevel').textContent='—';
  var bands=text.match(/audio bands (\d+)\/(\d+)\/(\d+)/);

  needsCapture=data.state==='preview'||data.state==='stop-failed'||data.state==='backoff'||data.state==='stopped'||data.state==='failed'||data.state==='validation-backoff'||saved.Sync===false;
  if(guiding){
   if(!guidePage().check)document.querySelector('.capture').hidden=!needsCapture||page===0;
  }
  if(fields.length)placeOutputInfo();
  refreshStatusPreview(previousCapture);
  el('audioBands').textContent=bands?bands[1]+' / '+bands[2]+' / '+bands[3]:'—';
  if(bands){el('bassBar').style.width=Math.min(100,Number(bands[1])/2.55)+'%';el('midBar').style.width=Math.min(100,Number(bands[2])/2.55)+'%';el('trebleBar').style.width=Math.min(100,Number(bands[3])/2.55)+'%';}
  else{el('bassBar').style.width='0%';el('midBar').style.width='0%';el('trebleBar').style.width='0%';}
  var bytes=text.match(/audio bytes (\d+)/);
  if(bytes){var mb=Number(bytes[1])/1048576;el('audioBytes').textContent=(mb<1?'<1':mb.toFixed(1))+' MB';}
  else el('audioBytes').textContent='—';
  deviceMessage(data,text);
 }).catch(function(){
  if(sequence!==liveSequence||epoch!==syncEpoch)return;
  deviceUnavailable();
 });
}
