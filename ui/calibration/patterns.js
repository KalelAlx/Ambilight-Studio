function hdrAvailable(v){return sourcesFor(v).picture&&v.Source!=='sampler'&&v.Hdr!=='off';}
function calibrationSteps(){
 var v=values();
 return patches.filter(function(p){
  if(p[1]===7)return hdrAvailable(v);
  if(p[1]===6)return sourcesFor(v).picture;
  return true;
 });
}
function lastStep(){return calibrationSteps().length;}
// Keep the helper's existing pattern IDs independent of UI order.
var patches=[
 ['White balance',4,'Adjust RGB by eye, use Camera for a display photo, or choose a strip from Presets.',['Red','Green','Blue']],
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
 if(body.step===7)body.values.push(v.Reference,['balanced','detail','clip'].indexOf(v.HdrCurve));
 patternQueue=patternQueue.then(function(){
  if(n&&(n!==step||document.hidden||calMethod!=='Manual'))return;
  return request('calibrate',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(body)});
 }).catch(function(e){el('calNote').textContent=e.message;});
}
function queuePattern(){
 clearTimeout(updatePattern);
 updatePattern=setTimeout(function(){if(step)showPattern(step);},180);
}
function focusCalibration(){
 var targets=step?calibrationSteps()[step-1][3]:[];
 setMethod('Manual');
 inputs.Red.heading.hidden=guiding||step!==0;
 ['Red','Green','Blue','Gamma','Black','Saturation','Reference'].forEach(function(key){
  el(key).closest('.row').classList.toggle('inactiveGain',!!step&&targets.indexOf(key)<0);
 });
}
function showPattern(n){
 if(el("photoCal").open)closePhoto();
 clearTimeout(expiry);clearTimeout(updatePattern);
 if(!step){beforeCalibration=values();el('stripModel').value='choose';}
 step=n;
 var targets=calibrationSteps(),patch=targets[n-1];
 el('patternSelect').hidden=false;
 el('patternSelect').textContent='';
 targets.forEach(function(p,i){
  var option=node('option',el('patternSelect'),(i+1)+' · '+p[0]);
  option.value=String(i+1);
 });
 el('patternSelect').value=String(n);
 el('calNote').textContent=patch[2]+(guiding?'':' Test ends in 15 seconds.');
 el('calBack').textContent='Previous';
 el('calNext').textContent=n===targets.length?'Finish':guiding?'Next · '+targets[n][0]:'Next';
 el('calCancel').hidden=guiding;
 el('calNext').hidden=guiding&&n===lastStep();
 if(guiding&&n===lastStep())el('calNote').textContent+=' Save & continue to finish.';
 el('calBack').hidden=n===1;
 focusCalibration();guideArt();sendPattern(n);
 expiry=guiding?setTimeout(refreshCalibration,6000):setTimeout(endPattern,15000);
}
function refreshCalibration(){
 if(!step||!guiding||pending||document.hidden||activeGroup!=='Color'||calMethod!=='Manual')return;
 sendPattern(step);
 expiry=setTimeout(refreshCalibration,6000);
}
function startPreview(){
 if(!guiding||pending||document.hidden||el("photoCal").open)return;
 if(guidePage().check)startEdges();
 else if(activeGroup==='Color'&&!step)showPattern(Math.min(resumeColor,lastStep()));
}
var resumeColor=1;
function suspendPreview(){
 endSound();
 if(document.hidden&&el("photoCal").open)return;
 closePhoto();
 if(guiding&&step)resumeColor=step;
 endPattern();stopEdges();
}
function endPattern(){
 if(!step)return;
 closePhoto();step=0;focusCalibration();guideArt();clearTimeout(expiry);clearTimeout(updatePattern);sendPattern(0);
 ['calNext','calCancel','calBack'].forEach(function(id){el(id).hidden=true;});
 el('patternSelect').hidden=true;
 el('calNote').textContent=guiding?'Test ended. Save & continue to keep these settings.':'Test ended. Apply settings to save slider changes.';
}
function describeOutputs(info){
 var orders=['GRB','RGB','BRG','RBG','BGR','GBR'];
 var labels={22:'WS281x',24:'WS2811 400 kHz',30:'SK6812 RGBW'};
 var buses=(info.outputs||[]).map(function(b){
  return b.count+' × '+(labels[b.type]||'type '+b.type)+(b.order===null?'':' · '+(orders[b.order&15]||'custom order'));
 });
 return [info.name,info.version?'WLED '+info.version:'',info.leds?info.leds+' pixels':'',info.rgbw===true?'RGBW':info.rgbw===false?'RGB':'',buses.join(' / ')].filter(Boolean).join(' · ');
}
// Decode photographed sRGB to relative light, subtract ambient and fit the
// response of three known drive levels. Reject clipped or ambiguous exposures.
