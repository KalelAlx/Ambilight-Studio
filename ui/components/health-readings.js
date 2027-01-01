 const readings=[miss||stale?'—':last.ms+' ms',h.jitter==null?'—':h.jitter+' ms',h.gaps,
  healthDuration(d.uptime),d.heap==null?'—':Math.round(d.heap/1024)+' KiB',d.fps==null?'—':d.fps];
 card.querySelectorAll('.healthGrid strong').forEach((n,i)=>n.textContent=readings[i]);
 const quality=d.rssi==null?'':d.rssi>=-50?'Excellent':d.rssi>=-60?'Good':d.rssi>-67?'Fair':d.rssi>=-75?'Weak':'Poor';
 el('healthSignal').textContent='Wi-Fi · '+(d.rssi!=null?d.rssi+' dBm · '+quality:d.signal!=null?d.signal+'%':'Unavailable');
 if(h.network?.label==='Ethernet')el('healthSignal').textContent='Ethernet · '+h.network.ip;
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
 else if(h.network?.label==='Ethernet'&&!stale&&!miss&&(slow||h.misses))tips.push('Check the Ethernet cable and switch.');
 else if(!stale&&!miss&&(slow||h.misses))tips.push('Check for 2.4 GHz congestion and try Disable WiFi sleep in WLED settings.');
 advice.textContent=tips.join(' ')||'HTTP checks are responding. Jitter measures the average change between consecutive response times.';
