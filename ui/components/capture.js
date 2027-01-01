function sourceSize(){
 return (sourceMode==='chrome'&&sharedSize)||displayInfo||{width:Math.round(screen.width*devicePixelRatio),height:Math.round(screen.height*devicePixelRatio)};
}
function ratioText(w,h){
 function gcd(a,b){return b?gcd(b,a%b):a;}
 var d=gcd(w,h);
 return w/d>100?(w/h).toFixed(2)+':1':w/d+':'+h/d;
}
function scaledSize(source,percent){
 function even(n){return Math.max(128,Math.round(n*percent/200)*2);}
 return {width:even(source.width),height:even(source.height)};
}
function updateDimensions(v){
 if(!inputs.CaptureScale)return;
 var rate=inputs.SendHz;
 if(rate){
  var limit=Number(rate.main.max);
  var tip=rate.main.closest('.row').querySelector('small');
  var message='Capture, live previews and WLED streaming · '+limit+' fps maximum.'+
   (v.SendHz>=80?' High rates are experimental. Reduce FPS if lighting stutters.':' Actual rates depend on the source and controller.');
  if(tip.textContent!==message)tip.textContent=message;
 }
 var size=sourceSize(),w=size.width,h=size.height;
 var description=w+' × '+h+' · '+ratioText(w,h);
 if(sourceMode==='mac'&&size.hz)description+=' · '+size.hz+' Hz';
 if(actualFPS!==null&&sourcesFor(v).picture)description+=' · '+actualFPS+' fps measured';
 if(sourcesFor(v).picture){
  var status=sourceMode==='chrome'?'Chrome · SDR':captureInfo.hdr?'HDR · Tone mapped':
   saved.Hdr==='off'?'SDR':size.hdr==='unsupported'?'SDR · HDR requires macOS 15':
   captureInfo.fallback?'SDR · HDR unavailable, restart capture to retry':
   saved.Hdr==='auto'&&size.hdr!=='edr'?'SDR · No display headroom':'Waiting for HDR frames';
  description+=' · '+status;
 }
 el('sourceLabel').textContent=sourceMode!=='chrome'&&!el('displayChoice').hidden&&!displayInfo?'Waiting for a connected display':description;
 for(var option of inputs.CaptureScale.main.options){
  var dims=scaledSize(size,+option.value);
  var line=(+option.value===100?'Native':option.value+'%')+' · '+dims.width+' × '+dims.height;
  if(option.textContent!==line)option.textContent=line;
 }
}
var captureInfo={width:0,height:0,rows:null,columns:null,hdr:null},captureArt;
function previewSignature(){
 return [captureInfo.width,captureInfo.height,captureInfo.rows,captureInfo.columns,captureInfo.hdr].join('/');
}
function captureLayout(v,leds,activeHDR){
 var sampler=v.Source==='sampler',hybrid=v.Source==='hybrid';
 return {sampler:sampler,hybrid:hybrid,
  hdr:!sampler&&activeHDR===true,
  zones:v.ZonesMode==='match'?Math.min(538,v.TopCount+v.RightCount+v.BottomCount+v.LeftCount||leds):v.Zones,
  probes:sampler?v.Fallback:hybrid?4:0};
}
var displayListKey='';
function listDisplays(data){
 var select=el('nativeDisplay'),choices=data.displays||[],preferred=data.preferred||'primary';
 el('displayChoice').hidden=data.source==='chrome'||!Array.isArray(data.displays);
 var key=JSON.stringify([choices,preferred]);
 if(key===displayListKey||select.disabled)return;
 displayListKey=key;
 select.replaceChildren(new Option('Follow primary display','primary'));
 choices.forEach(function(d,i){
  select.add(new Option((i+1)+' · '+d.name+' · '+d.width+' × '+d.height+(d.primary?' (primary)':''),d.id));
 });
 if(preferred!=='primary'&&!choices.some(function(d){return d.id===preferred;}))
  select.add(new Option('Disconnected display',preferred));
 select.value=preferred;
}
el('nativeDisplay').onchange=async function(){
 this.disabled=true;
 try{await guidePost('native-display/'+encodeURIComponent(this.value),{});el('sourceNote').textContent='';}
 catch(error){el('sourceNote').textContent=error.message;}
 finally{this.disabled=false;displayListKey='';live();}
};
function captureSummary(data,text){
 listDisplays(data);
 sourceMode=data.source||'mac';
 if(inputs.SendHz&&data.maxFPS){
  inputs.SendHz.main.max=inputs.SendHz.range.max=String(data.maxFPS);
  paintRange(inputs.SendHz.range);
 }
 displayInfo=data.displays?data.display:data.display||displayInfo;
 sharedSize=data.sharedSize||null;
 actualFPS=(text.match(/capture ([\d.]+)\/s/)||[])[1]||null;
 var maxInset=.46;
 function inset(match){return match?Math.min(maxInset,parseFloat(match[1].replace(',','.'))/100):null;}
 var plane=text.match(/(\d+)x(\d+) video plane/);
 captureInfo.hdr=/HDR EDR/.test(text);
 captureInfo.fallback=data.hdrFallback;
 if(fields.length)updateDimensions(values());
 if(plane){captureInfo.width=+plane[1];captureInfo.height=+plane[2];}
 var rows=inset(text.match(/top\/bottom inset ([\d.,]+)\s*%/)),columns=inset(text.match(/side inset ([\d.,]+)\s*%/));
 captureInfo.rows=plane?rows||0:0;
 captureInfo.columns=plane?columns||0:0;
 var regions=text.match(/(\d+) regions/);
 var inactive={stopped:'Capture stopped',starting:'Starting capture',waiting:'No controller',failed:'Capture failed',checking:'Checking capture',stopping:'Stopping capture',backoff:'Retrying capture','validation-backoff':'Checking controller','stop-failed':'Stop failed'};
 var mode=inactive[data.state];
 if(!mode){
  if(/output suspended|waiting for picture|trying full-picture recovery/.test(text))mode='Waiting for picture';
  else if(/Mac audio sync active/.test(text))mode='Mac audio';
  else if(/display sampled RGB/.test(text))mode='display sampler';
  else if(/Hybrid active/.test(text))mode='Hybrid';
  else if(/video plane/.test(text))mode='Full picture';
  else mode='Waiting for capture';
 }
 captureMode=mode;
 activeZones=regions&&['Full picture','Hybrid','display sampler'].indexOf(mode)>=0?Number(regions[1]):0;
}
function showsOutput(){
 return activeGroup==='Lighting'||(activeGroup==='Color'&&!!step);
}
function needsPreview(){
 return fields.length&&!document.hidden&&(soundRun||showsOutput()||sceneActive()||activeGroup==='Mac audio'||
  (!el('diagnosticsPanel').hidden&&el('diagnosticsPanel').open));
}
// Precompute the wall illumination once. Only the 48 source colors and
// weighted pixels outside the bezel change between preview snapshots.
var wallLight;
// SendDdp samples LED floor(slot * total / 48). Choose the nearest
// transmitted LED, including exact matches on strips shorter than 48.
