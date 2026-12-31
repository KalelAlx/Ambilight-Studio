function draw(data){
// @if desktop
 if(pillPreview){data.values.UiView='simple';data.values.SetupDone=true;}
 setupThemes(data);
// @end
 el('version').textContent=data.version?'v'+data.version:'';
 fields=data.fields.filter(function(f){return !f.hidden&&f.key!=='Sync';});saved=data.values;var sections={};
 fields.forEach(function(f){
  if(f.key==='UiView')return;
  if(f.key==='Zones')return;
  if(f.key==='ZonesMode'){
   var counts=fields.filter(function(x){return x.key==='Zones';})[0].choices;
   f.choices=['match'].concat(counts);
   counts.forEach(function(n){f.options[n]=n+' zones';});
  }
  var section=sections[f.group];if(!section){section=node('section',el('groups'));sections[f.group]=section;node('h2',section,f.group);
   var tab=node('button',el('tabs'),f.group);icon(tab,f.group);
   section.hidden=Object.keys(sections).length>1;
   tab.setAttribute('aria-pressed',String(!section.hidden));
   tab.onclick=function(){
    activeGroup=f.group;setView();
   };}
// @if desktop
  if(f.group==='Strip'&&!section.id){section.id='stripSection';setupDesigner(section);section.appendChild(el('edgeMap'));}
  if(f.key==='CaptureScale')section.appendChild(el('sourceControls'));
// @else
  if(f.group==='Strip'&&!section.id){section.id='stripSection';section.appendChild(el('edgeMap'));}
// @end
  if(f.key==='AudioSensitivity')addSound(section);
  if(f.key==='Saturation')addCalibration(section);
  if(f.key==='Blend')addProfiles(section);
  var heading=headings[f.key]?node('div',section,headings[f.key]):null;
  if(heading)heading.className='subhead';
  if(f.key==='Top')node('small',section).id='total';
  var row=node('div',section);row.className='row';var left=node('div',row),label=node('label',left,f.label);label.htmlFor=f.key;
  if(f.group==='Strip'&&/^(Top|Right|Bottom|Left)/.test(f.key)){
   if(/Count$/.test(f.key))row.classList.add('countRow');
   else {
    row.classList.add('edgeRow');
    var color=edgeColors[f.key];
    row.style.setProperty('--edge',color);
   }
  }
  if(f.hint)node('small',left,f.hint);
  if(f.key==='AutoGameRecovery'){
   var recover=node('button',left,'Restore native capture');
   recover.id='gameRecover';recover.type='button';
   recover.onclick=function(){
    recover.disabled=true;
    guidePost('capture-action',{action:'restore'}).then(live,function(e){
     recover.disabled=false;el('captureMsg').textContent=e.message;placeOutputInfo();
    });
   };
  }
  var right=node('div',row);right.className='inputs';var i={field:f,heading:heading};inputs[f.key]=i;
// @if desktop
  if(f.type==='count'){i.main=node('input',right);i.main.type='number';i.main.min=f.min;i.main.max=f.max;i.main.step=f.step||1;i.main.required=true;}
// @else
  if(f.type==='count'){i.main=node('input',right);i.main.type='number';i.main.min=f.min;i.main.max=f.max;i.main.required=true;}
// @end
  else if(f.type==='toggle'){i.main=node('input',right);i.main.type='checkbox';}
  else if(f.type==='color'){i.main=node('input',right);i.main.type='color';}
  else if(f.type==='ipv4'){i.main=node('input',right);i.main.type='text';i.main.inputMode='decimal';i.main.autocomplete='off';i.main.pattern='(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])(?:\\.(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}';i.main.required=true;}
  else if(f.options||f.choices){
   if(f.key==='Lighting'){
    row.className='row mode';i.main=node('select',right);i.main.style.display='none';
    var cards=node('div',right);cards.className='mode-cards';i.cards=cards;
    (f.choices||Object.keys(f.options)).forEach(function(k){
     var o=node('option',i.main,f.options?f.options[k]:k);o.value=k;
     var card=node('button',cards);card.type='button';card.className='mode-card';card.dataset.value=k;icon(card,k);
// @if desktop
     node('strong',card,f.options[k]);node('small',card,k==='screen'?'Picture colors':k==='screen-audio'?'Picture + live audio':'Live Mac audio');
// @else
     node('strong',card,f.options[k]);node('small',card,k==='screen'?'Picture colors':k==='screen-audio'?'Picture + live audio':'Live TV audio');
// @end
     card.onclick=function(){i.main.value=k;change();cards.querySelectorAll('.mode-card').forEach(function(c){c.setAttribute('aria-pressed',String(c.dataset.value===i.main.value));c.classList.toggle('selected',c.dataset.value===k);});};
    });
    cards.querySelectorAll('.mode-card').forEach(function(c){c.setAttribute('aria-pressed',String(c.dataset.value===i.main.value));c.classList.toggle('selected',c.dataset.value===saved.Lighting);});
   } else {
    i.main=node('select',right);(f.choices||Object.keys(f.options)).forEach(function(k){var o=node('option',i.main,f.options?f.options[k]:k);o.value=k;});
   }
  }
  else{i.range=node('input',right);i.range.type='range';i.range.setAttribute('aria-label',f.label);i.main=node('input',right);i.main.type='number';i.main.required=true;
   [i.range,i.main].forEach(function(n){n.min=f.min;n.max=f.max;n.step=1;});i.range.oninput=function(){i.main.value=i.range.value;change();};
   node('span',right,f.unit).className='unit';
  }
  i.main.id=f.key;
// @ui components/more-controls.js
  if(f.key==='Wled'){
// @if desktop
   addDiscovery(right,i.main);
   addHealth(section);
// @else
   i.main.required=false;i.main.placeholder='Private IPv4 address';
   addDiscovery(right,i.main);addHealth(section);
// @end
   i.main.oninput=change;
  } else {
   if(i.range)i.main.oninput=function(){i.range.value=i.main.value;change();};
   else if(f.type==='count')i.main.oninput=change;
   else i.main.onchange=change;
  }
 });
 document.querySelectorAll('[data-view]').forEach(function(button){
  button.disabled=false;
  button.onclick=function(){
   if(pending||guiding||el('view').value===button.dataset.view)return;
   var choice=button.dataset.view;
   el('view').value=choice;
   change();
   document.querySelectorAll('[data-view]').forEach(function(b){b.disabled=true;});
   guidePost('settings',{UiView:choice}).then(function(){
    saved.UiView=choice;
   }).catch(function(){
    el('msg').textContent='Could not save view preference.';
   }).then(function(){
    document.querySelectorAll('[data-view]').forEach(function(b){b.disabled=false;});
   });
  };
 });
 el('view').value=saved.UiView||'simple';
 // Paused Sync redraws the preview, which needs every input to exist first.
 fill(saved);updateSync(saved.Sync);el('defaults').disabled=false;
 if(saved.SetupDone===false)beginGuide();
// @if desktop
 if(!pillPreview&&saved.Wled!=='127.0.0.1'){
// @else
 if(saved.Wled){
// @end
  var addr=saved.Wled;
  guidePost('wled-probe',{address:addr}).then(function(info){if(el('Wled').value===addr&&!el('connectionResult').textContent)el('connectionResult').textContent=describeOutputs(info);}).catch(function(){});
 }
}
var cameraAdjustments={}, guiding=false, page=0, guidePages=[], controllerCount=0, edgeTesting=false, edgeExpiry;
var setupSteps=[
 {title:'Connect your WLED controller',groups:['Connections'],keys:['Wled','Protocol'],help:'Find WLED or enter its address. Keep DDP unless you use DNRGB. Turn on WLED to start capture.'},
 {title:'Map your strip',groups:['Strip'],check:true,help:'Match the lights to the front view. The arrow marks LED 1 and strip direction. Count LEDs even on disabled edges.'},
 {title:'Choose your lighting',groups:['Lighting'],help:'Choose what drives the lights. Try Zen for softer transitions or Custom to tune the sliders.'},
// @if desktop
 {title:'Choose picture capture',groups:['Capture'],keys:['CaptureScale','SendHz','Bars','SampleMode','Depth'],help:'Choose the Mac display or share from Chrome. Select the resolution and frame rate for picture sync.'},
 {title:'Tune the sound response',groups:['Mac audio'],help:'Play music or a video with sound. Choose a lighting effect and adjust sensitivity. In combined mode, raise audio intensity to make accents more visible.'},
// @else
 {title:'Choose picture capture',groups:['Capture'],keys:['Source','Bars','Hdr','Fallback'],help:'Start with full picture and fallback. Use the TV sampler if full picture is unavailable.'},
 {title:'Tune the sound response',groups:['TV audio'],help:'Play music or a video with sound. Choose a lighting effect and adjust sensitivity. In combined mode, raise audio intensity to make accents more visible.'},
// @end
 {title:'Calibrate the colors',groups:['Color'],help:'Choose Camera, Presets or Manual. Preview the colors on the strip before saving.'},
 {title:'Review your setup',groups:[],review:true,help:'Check your strip output. Go back to adjust a step or finish to return to settings.'}
];
function guidePage(){return guidePages[page];}
function pagesFor(v){
 return setupSteps.filter(function(item){
// @if desktop
  return !(item.groups[0]==='Capture'&&!sourcesFor(v).picture||item.groups[0]==='Mac audio'&&!sourcesFor(v).audio);
// @else
  return !(item.groups[0]==='Capture'&&v.Lighting==='tv-audio'||item.groups[0]==='TV audio'&&v.Lighting==='screen');
// @end
 });
}
var needsCapture=false,stripFrame='',audioBands=null;
// @if desktop
var previewOnly=false,previewState='Waiting for output…',captureMode='Connecting…',activeZones=0;
// Only confirmed display signal changes affect Follow display. Runtime capture can
// @else
var previewState='Waiting for output…',captureMode='Connecting…',activeZones=0;
// Only confirmed TV signal changes affect Follow TV. Runtime capture can
// @end
// fall back independently of the layout being edited.
// @if desktop
var sourceMode='mac',displayInfo=null,sharedSize=null,actualFPS=null;
// @end
