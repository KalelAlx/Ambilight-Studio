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
