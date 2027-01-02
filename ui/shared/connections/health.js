function renderHealth(address){
 const card=el('connectionHealth');
 if(!card)return;
 const visible=activeGroup==='Connections'&&!guiding;
 if(!visible&&!capabilities.signalButton)return;
 function updateSignal(){
  if(!capabilities.signalButton)return;
  const pill=el('signalState');
  pill.textContent=state.textContent;
  pill.dataset.level=card.dataset.level;
  pill.dataset.on=String(card.dataset.level==='ok');
 }
 const h=controllerHealth,valid=!!wledSettingsUrl(address),same=valid&&h&&h.address===address;
 const samples=same?h.samples:[],last=samples[samples.length-1];
 const state=el('healthState'),advice=el('healthAdvice');
 el('healthReadings').hidden=!last;
 if(!last){
  state.title='';state.textContent='Waiting';card.dataset.level='idle';
  advice.textContent=!valid?'Enter a private controller address to start monitoring.':
   address!==saved.Wled?'Apply this address to start a new history.':'Waiting for WLED. Start capture or choose Test connection.';
  updateSignal();return;
 }
 const d=h.device,stale=h.age>=10,miss=last.ms===null;
 const weak=d.rssi!==null&&d.rssi<=-67,slow=last.ms>150||h.jitter>75;
 const old=h.deviceAge!=null&&h.deviceAge>=10;
 const weakNow=weak&&!old;
 state.textContent=stale?'Paused':miss?'No reply':weakNow?'Weak Wi-Fi':slow?'High delay':h.misses?'Recovered':'Responding';
 if(h.network&&h.network.label)state.textContent+=' · '+h.network.label;
 state.title=h.network?h.network.name+' · '+h.network.ip:'';
 card.dataset.level=stale?'idle':miss?'bad':weakNow||slow?'warn':'ok';
 updateSignal();
 if(!visible)return;
 const readings=[miss||stale?'—':last.ms+' ms',h.jitter==null?'—':h.jitter+' ms',h.gaps,
  healthDuration(d.uptime),d.heap==null?'—':Math.round(d.heap/1024)+' KiB',d.fps==null?'—':d.fps];
 card.querySelectorAll('.healthGrid strong').forEach((n,i)=>n.textContent=readings[i]);
 const quality=d.rssi==null?'':d.rssi>=-50?'Excellent':d.rssi>=-60?'Good':d.rssi>-67?'Fair':d.rssi>=-75?'Weak':'Poor';
 el('healthSignal').textContent='Wi-Fi · '+(d.rssi!=null?d.rssi+' dBm · '+quality:d.signal!=null?d.signal+'%':'Unavailable');
 if(h.network&&h.network.label==='Ethernet')el('healthSignal').textContent='Ethernet · '+h.network.ip;
 el('healthWindow').textContent=samples.length===1?'First check':'Last '+healthDuration(Math.round((last.at-samples[0].at)/1000));
 const plot=el('healthPlot'),ctx=plot.getContext('2d'),style=getComputedStyle(card);
 const accent=style.getPropertyValue('--aqua').trim(),warn=style.getPropertyValue('--coral').trim();
 ctx.clearRect(0,0,1000,100);
 samples.forEach((p,i)=>{
  const x=1000-(samples.length-i)*1000/60+2;
  const height=p.rssi===null?6:Math.min(96,Math.max(8,(p.rssi+90)*1.85));
  ctx.fillStyle=p.ms===null?warn:p.rssi===null?'#ffffff36':p.rssi<=-67?warn:accent;
  ctx.fillRect(x,98-height,12,height);
 });
 plot.setAttribute('aria-label','Wi-Fi history, oldest to newest. '+h.misses+' missed HTTP checks.');
 el('healthSummary').textContent=h.misses+' of '+samples.length+' HTTP checks missed · '+h.restarts+' possible restart'+(h.restarts===1?'':'s')+
  (old?' · Device readings '+healthDuration(h.deviceAge)+' old':'');
 const tips=[];
 if(stale)tips.push('Monitoring paused. Start capture or use Test connection to refresh.');
 else if(miss)tips.push('Check controller power and network access. A missed HTTP reply alone does not confirm LED packet loss.');
 if(h.restarts)tips.push('Uptime dropped. If you did not restart WLED, check the controller power supply.');
 if(weakNow)tips.push('Try moving the antenna away from metal or closer to the router. Watch for a less negative dBm reading.');
 else if(h.network&&h.network.label==='Ethernet'&&!stale&&!miss&&(slow||h.misses))tips.push('Check the Ethernet cable and switch.');
 else if(!stale&&!miss&&(slow||h.misses))tips.push('Check for 2.4 GHz congestion and try Disable WiFi sleep in WLED settings.');
 advice.textContent=tips.join(' ')||'HTTP checks are responding. Jitter measures the average change between consecutive response times.';
}
