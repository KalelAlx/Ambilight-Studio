function renderGuide(v){
 guidePages=pagesFor(v);
 var item=guidePage();
 activeGroup=item.groups[0]||'Lighting';
 el('guideCount').textContent='Step '+(page+1)+' of '+guidePages.length;
 el('guideProgress').max=guidePages.length;el('guideProgress').value=page+1;
 el('guideTitle').textContent=item.title;
 el('guideHelp').textContent=item.groups[0]==='Lighting'&&v.Lighting==='tv-audio'?'Set the brightness, then choose how the lights respond to sound.':item.help;
 document.body.classList.toggle('mapping',!!item.check);
// @if desktop
 el('designer').hidden=true;
// @end
 el('edgeMap').hidden=!item.check;
 var host=item.check?el('edgeMap'):el('walk');
 if(el('visual').parentNode!==host)host.appendChild(el('visual'));
 el('visual').hidden=false;
 var summary=el('guideReview');
 summary.hidden=!item.review;
 if(item.review){
  summary.textContent='';
  function entry(name,value){
   var row=node('div',summary);
   node('span',row,name);node('strong',row,value);
  }
  entry('Controller',v.Wled+' · '+v.Protocol.toUpperCase());
  entry('Wiring',inputs.Direction.field.options[v.Direction]);
  entry('Lighting',inputs.Lighting.field.options[v.Lighting]);
  entry('Brightness',v.Brightness+'%');
// @if desktop
  if(sourcesFor(v).picture)entry('Capture',sourceMode==='chrome'?'Chrome share':'Mac display');
// @else
  if(v.Lighting!=='tv-audio')entry('Capture',inputs.Source.field.options[v.Source]);
// @end
  if(audioActive(v))entry('Audio sensitivity',v.AudioSensitivity+'%');
 }
 guideArt();
 document.querySelector('.capture').hidden=!needsCapture||page===0;
// @if desktop
 document.querySelector('.metrics').hidden=!item.review&&item.groups[0]!=='Mac audio';
// @else
 document.querySelector('.metrics').hidden=!item.review&&item.groups[0]!=='TV audio';
// @end
}
function guidePost(path,body){
 return request(path,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(body)});
}
function toggleGuide(on){
 guiding=on;
 if(on){
  el('walk').appendChild(el('visual'));
  el('stripSection').appendChild(el('edgeMap'));
 }
 document.body.classList.toggle('setup',on);
 if(!on){
  document.body.classList.remove('mapping');
  el('edgeMap').hidden=true;
  el('guideReview').hidden=true;
  el('guideReview').textContent='';
  el('guideHelp').textContent='';
  el('captureMsg').textContent='';
 }
 el('guide').hidden=el('guideActions').hidden=!on;
 el('setup').hidden=el('apply').hidden=document.querySelector('.view-switch').hidden=on;
 document.querySelector('.capture').hidden=false;
}
function beginGuide(){
 if(pending)return;
 endPattern();stopEdges();resumeColor=1;el('edgeCalibrate').hidden=true;page=0;toggleGuide(true);fill(saved);
 el('guideTitle').focus();
}
var edgeColors={Top:'#ff5259',Right:'#48ed8a',Bottom:'#498aff',Left:'#ffda47'};
// @if desktop
function drawTape(c,v,bounds){
 var x0=bounds.x,x1=400-bounds.x,y0=bounds.y,y1=bounds.bottom;
 function orient(i){
  c.save();c.translate([x0,x1,x1,x0][i],[y0,y0,y1,y1][i]);c.rotate(i*Math.PI/2);
 }
// @else
function drawTape(c,v){
// @end
 var sides=['Top','Right','Bottom','Left'],total=0,start=0;
 var corner=['top-left','top-right','bottom-right','bottom-left'].indexOf(v.StartCorner);
 var gap=Math.max(0,Math.min(100,v.CornerGap||0));
 var counts=sides.map(function(k,i){
  var n=Math.max(0,Math.min(4096,Math.floor(v[k+'Count']||0)));
  if(i<corner)start+=n;
  total+=n;return n;
 });
 var reverse=v.Direction==='reverse',pos=((start+v.Offset-(reverse?1:0))%total+total)%total;
 var marker;
 sides.forEach(function(k,i){
// @if desktop
  var n=counts[i],length=i%2?y1-y0:x1-x0;
// @else
  var n=counts[i],length=i%2?192:330;
// @end
  if(!n)return;
  var inset=6+(length-12)*gap/(n+2*gap),span=length-2*inset;
  var pitch=span/n;
// @if desktop
  orient(i);
// @else
  c.save();c.translate([35,365,365,35][i],[31,31,223,223][i]);c.rotate(i*Math.PI/2);
// @end
  c.translate(inset,0);
// @if desktop
  c.fillStyle='#07081266';c.fillRect(-2,-8,span+4,16);
  c.fillStyle='#171925';c.fillRect(0,-6.5,span,13);
  c.fillStyle='#3b3c4e';c.fillRect(0,-5.5,span,11);
  c.fillStyle='#11121e';c.fillRect(0,-4.25,span,8.5);
  // Keep one emitter per physical LED. Dense strips share a continuous colored base.
// @else
  c.fillStyle='#171825';c.fillRect(0,-6,span,12);
  c.fillStyle='#66667b';c.fillRect(0,-5,span,10);
  c.fillStyle='#272837';c.fillRect(0,-4,span,8);
  // Keep one emitter per physical LED. Dense strips share a single halo.
// @end
  if(pitch<8){
   var ink=v[k]?edgeColors[k]:'#625f72';
   if(v[k]){
// @if desktop
    c.globalAlpha=.48;
// @else
    c.shadowColor=ink;c.shadowBlur=12;c.globalAlpha=.48;
// @end
    c.fillStyle=ink;c.fillRect(0,-3,span,6);
// @if desktop
    c.globalAlpha=1;
// @else
    c.shadowBlur=0;c.globalAlpha=1;
// @end
   }
   for(var led=0;led<n;led++){
    var center=(led+.5)*pitch;
    c.fillStyle=ink;c.fillRect(center-pitch*.36,-3,pitch*.72,6);
    if(v[k]){
     c.fillStyle='#ffffffa0';c.fillRect(center-pitch*.22,-1,pitch*.44,2);
    }
   }
   c.restore();
  }else{
// @if desktop
   var stride=pitch;
// @else
   c.scale(Math.min(1,pitch/11),1);
   var stride=Math.max(11,pitch);
// @end
   for(var j=0;j<n;j++){
// @if desktop
    c.save();c.translate((j+.5)*stride,0);
    var emitter=Math.min(1,pitch/11);c.scale(emitter,emitter);
// @else
    var x=(j+.5)*stride;
// @end
    c.fillStyle='#ba895e';
// @if desktop
    for(var a=-3;a<=3;a+=3)c.fillRect(-5.3,a-.7,1.4,1.4);
    c.fillStyle='#cdcad7';c.fillRect(-3.5,-3.5,7,7);
// @else
    for(var a=-3;a<=3;a+=3)c.fillRect(x-5.3,a-.7,1.4,1.4);
    c.fillStyle='#cdcad7';c.fillRect(x-3.5,-3.5,7,7);
// @end
    c.fillStyle=v[k]?edgeColors[k]:'#494757';
// @if desktop
    c.beginPath();c.arc(0,0,3,0,Math.PI*2);c.fill();
    if(v[k]){c.fillStyle='#ffffffa0';c.fillRect(-1,-1,2,2);}
    c.restore();
// @else
    if(v[k]){c.shadowColor=edgeColors[k];c.shadowBlur=13;}
    c.beginPath();c.arc(x,0,3,0,Math.PI*2);c.fill();c.shadowBlur=0;
    if(v[k]){c.fillStyle='#ffffffa0';c.fillRect(x-1,-1,2,2);}
// @end
   }
   c.restore();
  }
  if(!marker&&pos<n)marker=[i,inset+span*(pos+.5)/n];
  pos-=n;
 });
 if(marker){
  var i=marker[0];
// @if desktop
  orient(i);
// @else
  c.save();c.translate([35,365,365,35][i],[31,31,223,223][i]);c.rotate(i*Math.PI/2);
// @end
  c.translate(marker[1],0);if(reverse)c.rotate(Math.PI);
  c.fillStyle='white';c.strokeStyle='#141320';c.lineWidth=1.6;
// @if desktop
  c.beginPath();c.arc(0,0,6,0,Math.PI*2);c.fill();c.stroke();
  c.beginPath();c.moveTo(8,-8);c.lineTo(24,0);c.lineTo(8,8);c.closePath();c.fill();c.stroke();
  c.beginPath();c.arc(0,0,2,0,Math.PI*2);c.fillStyle='#8ce5ea';c.fill();c.restore();
// @else
  c.beginPath();c.arc(0,0,5,0,Math.PI*2);c.fill();c.stroke();
  c.beginPath();c.moveTo(7,-7);c.lineTo(21,0);c.lineTo(7,7);c.closePath();c.fill();c.stroke();c.restore();
// @end
 }
 return total+' / '+(guiding?controllerCount:saved.Leds)+' LEDs · Arrow marks LED 1';
}
var edgeUpdate,edgeRevision=0,edgeProbe=false;
el('edgeCalibrate').onclick=function(){
 if(edgeTesting||edgeProbe){stopEdges();return;}
 if(guiding||pending||activeGroup!=='Strip')return;
 var revision=++edgeRevision;
 edgeProbe=true;
 el('edgeCalibrate').textContent='Cancel';
 el('edgeStatus').textContent='Checking controller…';
 guidePost('wled-probe',{address:saved.Wled}).then(function(info){
  if(revision!==edgeRevision)return;
  edgeProbe=false;controllerCount=info.leds;edgeTesting=true;
  el('edgeCalibrate').textContent='Stop test';
  el('edgeStatus').textContent='Starting edge test…';
  queueEdges();
 }).catch(function(error){
  if(revision!==edgeRevision)return;
  stopEdges();el('edgeStatus').textContent=error.message;
 });
};
function queueEdges(){
 clearTimeout(edgeUpdate);clearTimeout(edgeExpiry);
 var revision=++edgeRevision;
 edgeUpdate=setTimeout(function(){
  if(!edgeTesting||revision!==edgeRevision)return;
  var v=values(),keys=['Top','Right','Bottom','Left'],mask=0;
  var counts=keys.map(function(k,i){if(v[k])mask|=1<<i;return v[k+'Count'];});
  var total=counts.reduce(function(sum,n){return sum+n;},0);
  if(total<1||total>Math.min(4096,controllerCount)||!keys.some(function(k,i){return v[k]&&counts[i]>0;})||
     !keys.concat(['Offset']).every(function(k){return inputs[k==='Offset'?k:k+'Count'].main.checkValidity();})){
   sendPattern(0);el('edgeStatus').textContent='Check the counts and enable at least one installed LED to preview.';
   return;
  }
  var corner=['top-left','top-right','bottom-right','bottom-left'].indexOf(v.StartCorner);
  var layout=counts.concat([mask,corner,v.Direction==='reverse'?1:0,v.Offset]);
  patternQueue=patternQueue.then(function(){
   if(!edgeTesting||revision!==edgeRevision)return;
   return guidePost('calibrate',{step:8,values:[100,100,100,100,100],layout:layout});
  }).then(function(){
   if(revision!==edgeRevision)return;
   if(!guiding)guideArt();
   el('edgeStatus').textContent=guiding?'Live edge test · stops when you leave this step':'Top red · Right green · Bottom blue · Left yellow';
   if(guiding)document.querySelector('.capture').hidden=true;
   edgeExpiry=setTimeout(queueEdges,6000);
  }).catch(function(e){
   if(revision!==edgeRevision)return;
   if(!guiding){stopEdges();el('edgeStatus').textContent=e.message;return;}
   el('edgeStatus').textContent=e.message;
   document.querySelector('.capture').hidden=false;
   edgeExpiry=setTimeout(queueEdges,6000);
  });
 },150);
}
function stopEdges(){
 edgeProbe=false;el('edgeCalibrate').textContent='Calibrate';
 edgeRevision++;clearTimeout(edgeUpdate);
 clearTimeout(edgeExpiry);
 if(edgeTesting){edgeTesting=false;sendPattern(0);if(!guiding&&activeGroup==='Strip')guideArt();}
 el('edgeStatus').textContent='';
}
function leaveStep(){
 cameraAdjustments={};
 closePhoto();
 endPattern();stopEdges();
}
function moveGuide(direction){
 leaveStep();page+=direction;resumeColor=1;fill(saved);startPreview();
 el('guideTitle').focus();
 window.scrollTo(0,0);
}
function closeGuide(){
 leaveStep();toggleGuide(false);el('calNote').textContent='Each strip test lasts 15 seconds.';activeGroup='Lighting';fill(saved);window.scrollTo(0,0);
}
el('setup').onclick=beginGuide;
el('guideBack').onclick=function(){if(!pending&&page)moveGuide(-1);};
function startEdges(){
 if(!guiding||!guidePage().check||document.hidden||pending||edgeTesting)return;
 edgeTesting=true;el('edgeStatus').textContent='Starting edge test…';
 queueEdges();
}
window.addEventListener('pagehide',function(){closePhoto();suspendPreview();});
window.addEventListener('pageshow',startPreview);
document.addEventListener('visibilitychange',function(){if(document.hidden)suspendPreview();else startPreview();});
function advanceGuide(exit){
 if(pending)return;
 var item=guidePage(),v=values(),patch={},done=exit||item.review;
 if(done)patch.SetupDone=true;
 else {
  for(var key in inputs){
   var input=inputs[key];
   if(!input.visible&&!(cameraAdjustments[key]&&item.groups[0]==='Color'))continue;
   if(!input.main.checkValidity()){input.main.reportValidity();return;}
   if(v[key]!==saved[key])patch[key]=v[key];
  }
// @if desktop
  if(page===0&&(!v.Wled||v.Wled==='127.0.0.1')){el('msg').textContent='Choose a WLED controller first.';return;}
// @else
  if(page===0&&!v.Wled){el('msg').textContent='Choose a WLED controller first.';return;}
// @end
  if(page===1){
   var count=0,lit=0;
   ['Top','Right','Bottom','Left'].forEach(function(k){count+=v[k+'Count'];if(v[k])lit+=v[k+'Count'];});
   if(!lit||count>controllerCount||count>4096){el('msg').textContent='Enable at least one installed LED and keep the total within the controller count.';return;}
  }
 }
 suspendPreview();pending=true;el('groups').style.pointerEvents='none';renderGuide(v);
 var probe=!done&&page===0?guidePost('wled-probe',{address:v.Wled}).then(function(info){
  controllerCount=info.leds;el('connectionResult').textContent=describeOutputs(info);
 }):Promise.resolve();
 probe.then(function(){
  return Object.keys(patch).length?guidePost('settings',patch):{values:saved};
 }).then(function(data){
  saved=data.values;pending=false;
  if(done)closeGuide();else moveGuide(1);
 }).catch(function(e){pending=false;renderGuide(v);startPreview();el('msg').textContent=e.message;})
 .then(function(){el('groups').style.pointerEvents='';});
}
el('guideNext').onclick=function(){advanceGuide(false);};
el('exitGuide').onclick=function(){advanceGuide(true);};
