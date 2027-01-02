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
