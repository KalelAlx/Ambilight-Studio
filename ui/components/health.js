// @ui components/health-card.js
function renderHealth(address){
 const card=el('connectionHealth');
// @if desktop
 if(!card||activeGroup!=='Connections'||guiding)return;
 const h=controllerHealth,valid=!!wledSettingsUrl(address),same=valid&&h?.address===address;
 const samples=same?h.samples:[],last=samples.at(-1);
// @else
 if(!card)return;
 const h=controllerHealth,valid=!!address&&address!=='127.0.0.1',same=valid&&h&&h.address===address;
 const samples=same?h.samples:[],last=samples[samples.length-1];
// @end
 const state=el('healthState'),advice=el('healthAdvice');
// @if samsung
 const pill=el('signalState');
 function updatePill(){
  pill.textContent=state.textContent;
  pill.dataset.level=card.dataset.level;
  pill.dataset.on=String(card.dataset.level==='ok');
 }
// @end
 el('healthReadings').hidden=!last;
 if(!last){
  state.textContent='Waiting';card.dataset.level='idle';
  advice.textContent=!valid?'Enter a private controller address to start monitoring.':
   address!==saved.Wled?'Apply this address to start a new history.':'Waiting for WLED. Start capture or choose Test connection.';
// @if desktop
  return;
// @else
  updatePill();return;
// @end
 }
 const d=h.device,stale=h.age>=10,miss=last.ms===null;
 const weak=d.rssi!==null&&d.rssi<=-67,slow=last.ms>150||h.jitter>75;
 const old=h.deviceAge!=null&&h.deviceAge>=10;
 const weakNow=weak&&!old;
 state.textContent=stale?'Paused':miss?'No reply':weakNow?'Weak Wi-Fi':slow?'High delay':h.misses?'Recovered':'Responding';
 card.dataset.level=stale?'idle':miss?'bad':weakNow||slow?'warn':'ok';
// @if samsung
 updatePill();
 if(activeGroup!=='Connections'||guiding)return;
// @end
// @ui components/health-readings.js
}
// @if samsung

// @end
