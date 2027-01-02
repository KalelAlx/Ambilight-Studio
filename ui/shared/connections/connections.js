// @ui shared/connections/wled-settings-url.js
function activeControllerAddress(address){
 const h=controllerHealth;
 return h&&h.address===address&&h.network&&h.network.ip&&wledSettingsUrl(h.network.ip)?h.network.ip:address;
}
function updateWledLink(address){
 address=activeControllerAddress(address);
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
  var endpoint=activeControllerAddress(address);
  test.disabled=true;result.textContent='Checking '+endpoint+'…';
  guidePost('wled-probe',{address:endpoint}).then(function(info){
   result.textContent=input.value===address?'Connected · '+describeOutputs(info):'';
  }).catch(function(error){
   result.textContent=input.value===address?error.message:'';
  }).then(function(){test.disabled=false;live();});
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
   var next={};
   if(capabilities.segments)next.Segments=before.Wled===saved.Wled?parts:saved.Segments;
   fields.forEach(function(f){
    var layout=f.group==='Strip';
    next[f.key]=f.key!=='Wled'&&!(layout&&before.Wled!==saved.Wled)&&draft[f.key]!==before[f.key]?draft[f.key]:saved[f.key];
   });
   fill(next);results.textContent='Connected · '+detected+' · '+saved.Leds+' LEDs mapped';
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
