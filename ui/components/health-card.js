var controllerHealth;
function addHealth(section){
 const card=node('div',section);card.id='connectionHealth';
 const title=node('div',card);title.className='healthTitle';
 node('strong',title,'Connection health');
 node('span',title).id='healthState';
 const readings=node('div',card);readings.id='healthReadings';
 const plot=node('canvas',readings);plot.id='healthPlot';plot.width=1000;plot.height=100;
 const legend=node('div',readings);legend.className='healthTitle';
 node('span',legend,'Wi-Fi history').id='healthSignal';
 node('span',legend).id='healthWindow';
 const grid=node('div',readings);grid.className='healthGrid';
 for(const label of ['HTTP response','Jitter','Interruptions','Uptime','Free heap','WLED FPS']){
  const cell=node('div',grid);node('span',cell,label);node('strong',cell,'—');
 }
 node('div',card).id='healthAdvice';
 node('div',readings).id='healthSummary';
}
function healthDuration(seconds){
 if(seconds==null)return '—';
 if(seconds<60)return seconds+'s';
 if(seconds<3600)return Math.floor(seconds/60)+'m '+seconds%60+'s';
 if(seconds<86400)return Math.floor(seconds/3600)+'h '+Math.floor(seconds/60)%60+'m';
 return Math.floor(seconds/86400)+'d '+Math.floor(seconds/3600)%24+'h';
}
