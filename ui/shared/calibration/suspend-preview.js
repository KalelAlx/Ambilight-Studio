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
