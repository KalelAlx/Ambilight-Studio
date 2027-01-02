function metric(text,pattern,id){var match=text.match(pattern);el(id).textContent=match?match[1]:'—';}
function updateSync(on){
 saved.Sync=on;
 if(!on){
  stripFrame='';previewState='Sync output paused';
  if(showsOutput())guideArt();
  el('clipping').textContent='';
 }
 var button=el('syncOutput');
 button.textContent=on?'Pause output':'Resume output';
 button.disabled=syncBusy;
}
