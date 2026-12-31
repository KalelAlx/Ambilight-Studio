// @if desktop
function hdrAvailable(v){return sourcesFor(v).picture&&v.Source!=='sampler'&&v.Hdr!=='off';}
// @else
function hdrAvailable(v){return v.Lighting!=='tv-audio'&&v.Source!=='sampler'&&v.Hdr!=='off';}
// @end
function calibrationSteps(){
 var v=values();
 return patches.filter(function(p){
  if(p[1]===7)return hdrAvailable(v);
// @if desktop
  if(p[1]===6)return sourcesFor(v).picture;
// @else
  if(p[1]===6)return v.Lighting!=='tv-audio';
// @end
  return true;
 });
}
function lastStep(){return calibrationSteps().length;}
// Keep the helper's existing pattern IDs independent of UI order.
var patches=[
// @if desktop
 ['White balance',4,'Adjust RGB by eye, use Camera for a display photo, or choose a strip from Presets.',['Red','Green','Blue']],
// @else
 ['White balance',4,'Adjust RGB by eye, use Camera for a TV photo, or choose a strip from Presets.',['Red','Green','Blue']],
// @end
 ['Red',1,'Only red should light up. Check for a swapped channel before adjusting red gain.',['Red'],'#ed3434'],
 ['Green',2,'Only green should light up. Compare its strength with the other primaries.',['Green'],'#21ca56'],
 ['Blue',3,'Only blue should light up. Adjust blue gain if it overwhelms the other channels.',['Blue'],'#355aff'],
 ['Gamma',5,'Look for six distinct bands from dim to bright. Lower gamma if the first bands disappear.',['Gamma']],
 ['Saturation',6,'Aim for a warm peach tone. Increase saturation if it looks washed out, or lower it if it looks too orange.',['Saturation'],'#e49768'],
 ['HDR reference white',7,'Compare the six HDR levels. Raise reference white if highlights merge, or lower it for brighter midtones.',['Reference']]
];
function sendPattern(n){
 var v=values(),id=n?calibrationSteps()[n-1][1]:0;
 var body={step:id,values:[v.Red,v.Green,v.Blue,v.Gamma,v.Saturation]};
// @if desktop
 if(body.step===7)body.values.push(v.Reference,['balanced','detail','clip'].indexOf(v.HdrCurve));
// @else
 if(body.step===7)body.values.push(v.Reference);
// @end
 patternQueue=patternQueue.then(function(){
  if(n&&(n!==step||document.hidden||calMethod!=='Manual'))return;
  return request('calibrate',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(body)});
 }).catch(function(e){el('calNote').textContent=e.message;});
}
// @ui calibration/sequence.js
function describeOutputs(info){
 var orders=['GRB','RGB','BRG','RBG','BGR','GBR'];
 var labels={22:'WS281x',24:'WS2811 400 kHz',30:'SK6812 RGBW'};
 var buses=(info.outputs||[]).map(function(b){
  return b.count+' × '+(labels[b.type]||'type '+b.type)+(b.order===null?'':' · '+(orders[b.order&15]||'custom order'));
 });
// @if desktop
 return [info.name,info.version?'WLED '+info.version:'',info.leds?info.leds+' pixels':'',info.rgbw===true?'RGBW':info.rgbw===false?'RGB':'',buses.join(' / ')].filter(Boolean).join(' · ');
// @else
 return [info.name,info.version?'WLED '+info.version:'',info.leds+' pixels',info.rgbw===true?'RGBW':info.rgbw===false?'RGB':'',buses.join(' / ')].filter(Boolean).join(' · ');
// @end
}
// Decode photographed sRGB to relative light, subtract ambient and fit the
// response of three known drive levels. Reject clipped or ambiguous exposures.
