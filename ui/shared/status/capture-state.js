function captureState(state){
 var toggle=el('captureToggle');
 var stopped=['stopped','failed','validation-backoff','waiting'].indexOf(state)>=0;
 toggle.dataset.action=stopped?'start':'stop';
 toggle.textContent=state==='stopping'?'Stopping…':state==='unknown'?'Checking…':stopped?'Start':'Stop';
 toggle.disabled=captureBusy||state==='stopping'||state==='unknown'||state==='waiting';
 el('restartCapture').disabled=toggle.disabled||stopped;
}
