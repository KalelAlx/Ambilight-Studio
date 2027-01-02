el('defaults').onclick=function(){
 closePhoto();
 endPattern();stopEdges();
 if(!guiding&&(activeGroup==='Strip'||activeGroup==='Connections')){
  var draft=values();
  if(capabilities.segments&&activeGroup==='Strip')draft.Segments=saved.Segments;
  fields.forEach(function(f){if(f.group===activeGroup&&f.key!=='HaButtons')draft[f.key]=saved[f.key];});
  el('connectionResult').textContent='';
  fill(draft);return;
 }
 if(activeGroup==='Lighting'||el('view').value==='simple')customProfile=false;
 var d=values(), simple=d.UiView==='simple';
 fields.forEach(function(f){
  if(!inputs[f.key]||f.group==='Connections'||f.group==='Strip')return;
  if(simple?inputs[f.key].visible:f.group===activeGroup)d[f.key]=f.default;
 });
 fill(d);
};
el('form').onsubmit=function(e){e.preventDefault();el(guiding?'guideNext':'apply').click();};
el('apply').onclick=function(){
 closePhoto();
 endPattern();stopEdges();
 if(pending)return;
 var v=values(),patch={};
 if(capabilities.segments&&!prepareSegments(v,patch))return;
 for(var j=0;j<fields.length;j++){
  var f=fields[j],item=inputs[f.key];
  if(item&&!item.visible&&!item.main.checkValidity())continue;
  if(item&&!item.main.checkValidity()){
   if(document.body.classList.contains('simpleView')&&!document.body.classList.contains('quickOpen'))el('moreControls').click();
   el('msg').textContent='Check '+f.label+' in '+f.group;
   if(capabilities.segments&&f.group==='Strip')sceneOpen=f.key==='MonitorInches';
   activeGroup=f.group;setView();item.main.reportValidity();
   return;
  }
  if(f.key!=='UiView'&&v[f.key]!==saved[f.key])patch[f.key]=v[f.key];
 }
 pending=true;el('apply').disabled=true;el('groups').style.pointerEvents='none';el('defaults').disabled=true;
 request('settings',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(patch)}).then(function(d){pending=false;liveSequence++;saved=d.values;fill(saved);el('msg').textContent=capabilities.segments&&patch.Wled?'Connected · '+saved.Leds+' LEDs mapped · Check Strip → Wiring':'Settings saved';}).catch(function(e){pending=false;change();el('msg').textContent=e.message;}).then(function(){el('groups').style.pointerEvents='';el('defaults').disabled=false;});};
