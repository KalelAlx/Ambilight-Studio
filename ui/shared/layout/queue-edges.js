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
