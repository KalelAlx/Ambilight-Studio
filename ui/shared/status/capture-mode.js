 var regions=text.match(/(\d+) regions/);
 var inactive={stopped:'Capture stopped',starting:'Starting capture',waiting:'No controller',failed:'Capture failed',checking:'Checking capture',stopping:'Stopping capture',backoff:'Retrying capture','validation-backoff':'Checking controller','stop-failed':'Stop failed'};
 var mode=inactive[data.state];
 if(!mode){
  if(/output suspended|waiting for picture|trying full-picture recovery/.test(text))mode='Waiting for picture';
  else if(/audio sync active/.test(text))mode=capabilities.audioGroup;
  else if(/(?:TV|display) sampled RGB/.test(text))mode=capabilities.screenLabel+' sampler';
  else if(/Hybrid active/.test(text))mode='Hybrid';
  else if(/video plane/.test(text))mode='Full picture';
  else mode='Waiting for capture';
 }
 captureMode=mode;
 activeZones=regions&&['Full picture','Hybrid',capabilities.screenLabel+' sampler'].indexOf(mode)>=0?Number(regions[1]):0;
