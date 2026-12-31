// @ui components/wled-link.js
 var result=node('div',parent),results=node('div',parent);
 test.id='testConnection';
 result.id='connectionResult';result.setAttribute('role','status');
 test.type='button';
 input.addEventListener('input',function(){result.textContent='';});
 test.onclick=function(){
  if(pending||test.disabled)return;
  if(!input.checkValidity()){input.reportValidity();return;}
  var address=input.value;
  test.disabled=true;result.textContent='Checking '+address+'…';
  guidePost('wled-probe',{address:address}).then(function(info){
   result.textContent=input.value===address?'Connected · '+describeOutputs(info):'';
  }).catch(function(error){
   result.textContent=input.value===address?error.message:'';
// @if desktop
  }).then(function(){test.disabled=false;live();});
// @else
  }).then(function(){test.disabled=false;});
// @end
 };
 search.type='button'; results.setAttribute('aria-live','polite');
 function connect(device){
  var detected;
  if(pending)return;
  var before=saved,draft=values();
  pending=true;input.value=device.address;search.disabled=true;
  el('groups').style.pointerEvents='none';el('defaults').disabled=true;change();
  results.textContent='Connecting to '+device.address+'…';
  request('wled-probe',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({address:device.address})}).then(function(info){
   detected=describeOutputs(info);
   return request('settings',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({Wled:device.address})});
  }).then(function(data){
   saved=data.values;
// @if desktop
   var next={Segments:before.Wled===saved.Wled?parts:saved.Segments};fields.forEach(function(f){
// @else
   var next={};fields.forEach(function(f){
// @end
    var layout=f.group==='Strip';
    next[f.key]=f.key!=='Wled'&&!(layout&&before.Wled!==saved.Wled)&&draft[f.key]!==before[f.key]?draft[f.key]:saved[f.key];
   });
// @if desktop
   fill(next);results.textContent='Connected · '+detected+' · '+saved.Leds+' LEDs mapped';
// @else
   fill(next);results.textContent='Connected · '+detected;
// @end
  }).catch(function(e){input.value=before.Wled;results.textContent=e.message;}).then(function(){
   pending=false;search.disabled=false;el('groups').style.pointerEvents='';el('defaults').disabled=false;change();
  });
 }
 search.onclick=function(){
  search.disabled=true;results.textContent='Searching the local network…';
  request('discover',{method:'POST'}).then(function(data){
   results.textContent=data.devices.length?'':'No controllers advertised. Enter an IPv4 address manually.';
   data.devices.forEach(function(device){
    var pick=node('button',results,device.name+' · '+device.address);pick.type='button';
    pick.onclick=function(){
     result.textContent='';
     if(guiding){input.value=device.address;change();results.textContent='Selected '+device.name;return;}
     connect(device);
    };
   });
  }).catch(function(error){results.textContent=error.message;}).then(function(){search.disabled=false;});
 };
}
el('defaults').onclick=function(){
 closePhoto();
 endPattern();stopEdges();
 if(!guiding&&(activeGroup==='Strip'||activeGroup==='Connections')){
  var draft=values();
// @if desktop
  if(activeGroup==='Strip')draft.Segments=saved.Segments;
// @end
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
// @if desktop
 const issue=v.Wled===saved.Wled||layoutChanged()?segmentError(parts,v):'';
 if(issue){activeGroup='Strip';sceneOpen=true;setView();el('msg').textContent=issue;return;}
 if(layoutChanged())patch.Segments=parts;
// @end
 for(var j=0;j<fields.length;j++){
  var f=fields[j],item=inputs[f.key];
  if(item&&!item.visible&&!item.main.checkValidity())continue;
  if(item&&!item.main.checkValidity()){
// @if desktop
   if(document.body.classList.contains('simpleView')&&!document.body.classList.contains('quickOpen'))el('moreControls').click();
// @end
   el('msg').textContent='Check '+f.label+' in '+f.group;
// @if desktop
   if(f.group==='Strip')sceneOpen=f.key==='MonitorInches';
// @end
   activeGroup=f.group;setView();item.main.reportValidity();
   return;
  }
  if(f.key!=='UiView'&&v[f.key]!==saved[f.key])patch[f.key]=v[f.key];
 }
 pending=true;el('apply').disabled=true;el('groups').style.pointerEvents='none';el('defaults').disabled=true;
// @if desktop
 request('settings',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(patch)}).then(function(d){pending=false;liveSequence++;saved=d.values;fill(saved);el('msg').textContent=patch.Wled?'Connected · '+saved.Leds+' LEDs mapped · Check Strip → Wiring':'Settings saved';}).catch(function(e){pending=false;change();el('msg').textContent=e.message;}).then(function(){el('groups').style.pointerEvents='';el('defaults').disabled=false;});};
// @else
 request('settings',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(patch)}).then(function(d){pending=false;liveSequence++;saved=d.values;fill(saved);el('msg').textContent='Settings saved';}).catch(function(e){pending=false;change();el('msg').textContent=e.message;}).then(function(){el('groups').style.pointerEvents='';el('defaults').disabled=false;});};
// @end
var lastRecovery="",captureBusy=false, liveSequence=0;
// @if desktop
el('tryOutput').onclick=async function(){
 this.disabled=true;
 try{await guidePost('capture-action',{action:'try-output'});live();}
 catch(error){el('captureMsg').textContent=error.message;}
 finally{this.disabled=false;}
};
// @end
