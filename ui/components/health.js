// @ui components/health-card.js
function renderHealth(address){
 const card=el('connectionHealth');
 if(!card||activeGroup!=='Connections'||guiding)return;
 const h=controllerHealth,valid=!!wledSettingsUrl(address),same=valid&&h?.address===address;
 const samples=same?h.samples:[],last=samples.at(-1);
 const state=el('healthState'),advice=el('healthAdvice');
 el('healthReadings').hidden=!last;
 if(!last){
  state.title='';state.textContent='Waiting';card.dataset.level='idle';
  advice.textContent=!valid?'Enter a private controller address to start monitoring.':
   address!==saved.Wled?'Apply this address to start a new history.':'Waiting for WLED. Start capture or choose Test connection.';
  return;
 }
 const d=h.device,stale=h.age>=10,miss=last.ms===null;
 const weak=d.rssi!==null&&d.rssi<=-67,slow=last.ms>150||h.jitter>75;
 const old=h.deviceAge!=null&&h.deviceAge>=10;
 const weakNow=weak&&!old;
 state.textContent=stale?'Paused':miss?'No reply':weakNow?'Weak Wi-Fi':slow?'High delay':h.misses?'Recovered':'Responding';
 if(h.network?.label)state.textContent+=' · '+h.network.label;
 state.title=h.network?h.network.name+' · '+h.network.ip:'';
 card.dataset.level=stale?'idle':miss?'bad':weakNow||slow?'warn':'ok';
// @ui components/health-readings.js
}
