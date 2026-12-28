function wledSettingsUrl(address){
 if(typeof address!=='string')return '';
 var parts=address.split('.');
 if(parts.length!==4||!parts.every(function(p){return /^(0|[1-9][0-9]{0,2})$/.test(p)&&Number(p)<=255;}))return '';
 var a=Number(parts[0]),b=Number(parts[1]);
 if(!(a===10||a===172&&b>=16&&b<=31||a===192&&b===168))return '';
 return 'http://'+address+'/settings';
}
function updateWledLink(address){
 var link=el('openWled'),url=wledSettingsUrl(address);
 if(url)link.href=url;else link.removeAttribute('href');
 link.setAttribute('aria-disabled',String(!url));
 link.title=url||'Enter a private IPv4 controller address first';
}
function addDiscovery(parent,input){
 var search=node('button',parent,'Find WLED'),test=node('button',parent,'Test connection');
 var link=node('a',parent,'Open WLED settings ↗');
 link.id='openWled';link.target='_blank';link.rel='noopener noreferrer';
 link.setAttribute('aria-label','Open WLED settings in a new tab');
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
  }).then(function(){test.disabled=false;});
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
   var next={};fields.forEach(function(f){
    var layout=/^(Top|Right|Bottom|Left)Count$/.test(f.key);
    next[f.key]=f.key!=='Wled'&&!(layout&&before.Wled!==saved.Wled)&&draft[f.key]!==before[f.key]?draft[f.key]:saved[f.key];
   });
   fill(next);results.textContent='Connected · '+detected;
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
  if(activeGroup==='Strip')draft.Segments=saved.Segments;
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
 const issue=segmentError(parts,v);
 if(issue){activeGroup='Strip';sceneOpen=true;setView();el('msg').textContent=issue;return;}
 if(layoutChanged())patch.Segments=parts;
 for(var j=0;j<fields.length;j++){
  var f=fields[j],item=inputs[f.key];
  if(item&&!item.visible&&!item.main.checkValidity())continue;
  if(item&&!item.main.checkValidity()){
   if(document.body.classList.contains('simpleView')&&!document.body.classList.contains('quickOpen'))el('moreControls').click();
   el('msg').textContent='Check '+f.label+' in '+f.group;
   if(f.group==='Strip')sceneOpen=f.key==='MonitorInches';
   activeGroup=f.group;setView();item.main.reportValidity();
   return;
  }
  if(f.key!=='UiView'&&v[f.key]!==saved[f.key])patch[f.key]=v[f.key];
 }
 pending=true;el('apply').disabled=true;el('groups').style.pointerEvents='none';el('defaults').disabled=true;
 request('settings',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(patch)}).then(function(d){pending=false;liveSequence++;saved=d.values;fill(saved);el('msg').textContent='Settings saved';}).catch(function(e){pending=false;change();el('msg').textContent=e.message;}).then(function(){el('groups').style.pointerEvents='';el('defaults').disabled=false;});};
var lastRecovery="",captureBusy=false, liveSequence=0;
el('tryOutput').onclick=async function(){
 this.disabled=true;
 try{await guidePost('capture-action',{action:'try-output'});live();}
 catch(error){el('captureMsg').textContent=error.message;}
 finally{this.disabled=false;}
};
