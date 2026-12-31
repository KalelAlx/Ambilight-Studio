// @if desktop
function sourcesFor(v){return lightingPlan(v,v.Segments||parts);}
function audioActive(v){return sourcesFor(v).audio;}
// @else
function audioActive(v){return v.Lighting==='tv-audio'||(v.Lighting==='screen-audio'&&v.AudioBlend>0);}
// @end
function values(){
 var d={Zones:saved.Zones};
 fields.forEach(function(f){
  if(f.key==='Zones')return;
  if(f.key==='UiView'){d.UiView=el('view').value;return;}
  var input=inputs[f.key].main;
  d[f.key]=f.type==='toggle'?input.checked:f.options||f.type==='color'||f.type==='ipv4'?input.value:Number(input.value);
 });
 // One selector in the panel, two fields for older controllers and helpers.
 if(d.ZonesMode&&d.ZonesMode!=='match'){d.Zones=Number(d.ZonesMode);d.ZonesMode='custom';}
 return d;}
function change(){
 if(edgeTesting)queueEdges();
 if(step&&calMethod==='Manual')queuePattern();
 var v=values();
 setView(v);
// @if desktop
 var dirty=layoutChanged()||fields.some(function(f){return f.key!=='UiView'&&saved[f.key]!==v[f.key];});
// @else
 var dirty=fields.some(function(f){return f.key!=='UiView'&&saved[f.key]!==v[f.key];});
// @end
 el('apply').disabled=!dirty||pending;
 el('setup').disabled=pending||dirty;
 el('setup').title=dirty?'Apply changes before setup':'';
 el('msg').textContent=dirty?'Unsaved changes':'';
}
function fill(d){
// @if desktop
 if(d.Segments){parts=d.Segments.map(s=>({...s}));chosen=Math.max(0,Math.min(chosen,parts.length-1));renderParts();}
// @end
 el('view').value=d.UiView||'simple';
 fields.forEach(function(f){
  var i=inputs[f.key];
  if(!i)return;
  if(f.type==='toggle')i.main.checked=d[f.key];
  else i.main.value=f.key==='ZonesMode'&&d.ZonesMode==='custom'?d.Zones:d[f.key];
  if(i.range)i.range.value=d[f.key];
  if(i.cards)i.cards.querySelectorAll('.mode-card').forEach(function(c){
   var selected=c.dataset.value===i.main.value;
   c.setAttribute('aria-pressed',String(selected));c.classList.toggle('selected',selected);
  });
 });
 change();
}
var activeGroup='Lighting';
function applies(f,v){
// @if desktop

 if(['Source','Fallback','SamplerSpeed','InterleaveSampler','InterpolateSampler','AutoGameRecovery'].includes(f.key))return false;
 var plan=sourcesFor(v),picture=plan.picture,combined=plan.combined;
// @else
 var picture=v.Lighting!=='tv-audio', combined=v.Lighting==='screen-audio';
// @end
 if(f.key==='Zones')return false;
 if(f.key==='SampleMode'&&v.Source==='sampler'&&v.Fallback===4)return false;
 if(f.key==='FrameInterpolation')return picture&&v.Smooth>0;
 if(f.key==='EdgeDefinition'&&v.LightDiffusion===0)return false;
 if(f.key==='InterpolateSampler'&&v.Fallback===4)return false;
 if(f.key==='AutoGameRecovery')return picture&&v.Source!=='sampler';
 if(f.key==='GlowColor')return picture&&v.Glow>0;
 if(['Blend','Glow','Smooth'].indexOf(f.key)>=0)return picture;
// @if desktop
 if(f.group==='Mac audio'){
  if(!combined&&!plan.solo)return false;
// @else
 if(f.group==='TV audio'){
  if(v.Lighting==='screen')return false;
// @end
  if(f.key==='AudioBlend')return combined;
// @if desktop
  if(!plan.audio)return false;
  if(f.key==='AudioReaction')return plan.solo;
  if(f.key==='PictureAudioReaction')return combined&&v.AudioBlend>0;
// @else
  if(combined&&v.AudioBlend===0)return false;
  if(f.key==='AudioReaction')return !combined;
  if(f.key==='PictureAudioReaction')return combined;
// @end
  return true;
 }
// @if desktop
 if(f.key==='SendHz')return true;
 if(f.key==='HdrCurve')return picture&&v.Hdr!=='off';
 if(f.key==='CaptureScale')return picture;
// @end
 if(f.group==='Capture'&&!picture)return false;
 if(['ExtensionDistance','EdgeDefinition','LightDiffusion','Footprint'].indexOf(f.key)>=0)
  return picture&&v.Source!=='sampler'&&v.SampleMode==='extension';
 if(f.key==='Depth'&&v.SampleMode==='extension')return false;
 if(['Hdr','Reference','ZonesMode','Depth'].indexOf(f.key)>=0){
  if(!picture||v.Source==='sampler')return false;
  if(f.key==='Reference')return v.Hdr!=='off';
 }
 return picture||['Saturation','ImmediatePicture'].indexOf(f.key)<0;
}
// @if desktop
function paintRange(control){
 var progress=100*(control.valueAsNumber-Number(control.min))/(Number(control.max)-Number(control.min));
 control.style.setProperty('--fill',Number.isFinite(progress)?progress+'%':'0%');
}
// @end
function setView(v){
// @if desktop
 document.querySelectorAll('#groups input[type=range]').forEach(paintRange);
 el('controllerInfo').textContent=saved.Wled&&saved.Wled!=='127.0.0.1'?'WLED · '+saved.Wled:'WLED not configured';
// @else
 Object.keys(inputs).forEach(function(k){var r=inputs[k].range;if(r)r.style.setProperty("--fill",100*(r.value-r.min)/(r.max-r.min)+"%");});
 el('controllerInfo').textContent=saved.Wled?'WLED · '+saved.Wled:'WLED not configured';
// @end
 el('outputInfo').textContent=String(saved.Protocol||'').toUpperCase()+' · '+saved.Leds+' LEDs';
 v=v||values();
// @if samsung
 var simple=!guiding&&v.UiView==='simple',available={};
// @end
 updateWledLink(v.Wled);
// @if desktop
 renderHealth(v.Wled);
 var simple=!guiding&&v.UiView==='simple',available={};
// @else
 if(!simple&&document.body.classList.contains('quickOpen'))el('moreControls').click();
// @end
 document.querySelectorAll('[data-view]').forEach(function(button){
  button.setAttribute('aria-pressed',String(v.UiView===button.dataset.view));
 });
 if(guiding)renderGuide(v);
// @if desktop
 var basic=['CaptureScale','SendHz','Wled','AudioBlend','AudioSensitivity','AudioSmoothing'];
 const pinned=parts.filter(s=>s.source&&s.source!=='Follow main mode');
 const modeLabel=el('Lighting').closest('.row').querySelector('label');
 modeLabel.textContent=pinned.length?'Main mode · '+pinned.length+' fixed segment'+(pinned.length===1?'':'s'):'Output mode';
 modeLabel.title=pinned.map(s=>s.name+' · '+s.source).join(' / ');
 el('profileRow').hidden=!sourcesFor(v).picture;
// @else
 var basic=['Wled','AudioBlend','AudioSensitivity','AudioSmoothing'];
 el('profileRow').hidden=v.Lighting==='tv-audio';
// @end
 el('profile').value=customProfile?'Custom':Object.keys(profiles).filter(function(name){
  var preset=profiles[name];
  return Object.keys(preset).every(function(key){return v[key]===preset[key];});
 })[0]||'Custom';
// @if desktop
 var liveMode=sourcesFor(saved).mode;
// @else
 var liveMode=saved.Lighting;
// @end
 ['zones','fps','changes','audioLevel','audioBands','audioBytes'].forEach(function(id,i){
  el(id).parentNode.hidden=simple||(i<3?liveMode==='tv-audio':!audioActive(saved));
 });
 if(!guiding)document.querySelector('.metrics').hidden=simple;
 el('defaults').textContent=simple?'Reset lighting & audio':'Reset section';
 el('total').textContent=(v.TopCount+v.RightCount+v.BottomCount+v.LeftCount)+' LEDs · Include disabled edges in the count.';
 var sampler=v.Source==='sampler';
 var mode=inputs.SampleMode.main;
 var single=sampler&&v.Fallback===4;
 var depthSaved=v.SampleMode==='inner'||v.SampleMode==='extension';
 Array.prototype.forEach.call(mode.options,function(o){
  var depthOnly=o.value==='inner'||o.value==='extension';
  o.hidden=single?o.value!==v.SampleMode:sampler&&((depthOnly&&o.value!==v.SampleMode)||(depthSaved&&o.value==='average'));
  o.textContent=single||sampler&&(depthOnly||o.value==='average')?'Per zone':inputs.SampleMode.field.options[o.value];
 });
// @if desktop
 inputs.Fallback.heading.textContent=sampler?'display color sampler':v.Source==='hybrid'?'display sampler · Hybrid and fallback':'display sampler · fallback only';
// @else
 inputs.Fallback.heading.textContent=sampler?'TV color sampler':v.Source==='hybrid'?'TV sampler · Hybrid and fallback':'TV sampler · fallback only';
// @end
 inputs.Fallback.main.closest('.row').querySelector('label').textContent=sampler?'Sampler zones':'Fallback zones';
 inputs.SampleMode.main.closest('.row').querySelector('small').textContent=sampler?
  'Per zone preserves local colors. Accent, Highlight and One color per side produce a single color on each edge.':inputs.SampleMode.field.hint;
 if((simple||activeGroup!=='Color')&&el('photoCal').open)closePhoto();
 if(step&&(simple||activeGroup!=='Color'))endPattern();
 el('diagnosticsPanel').hidden=simple||guiding;
 el('tabs').style.display=simple||guiding?'none':'';
 fields.forEach(function(f){
  if(!inputs[f.key])return;
  var visible=applies(f,v)&&(!simple||f.group==='Lighting'||basic.indexOf(f.key)>=0||/Effect$|Reaction$/.test(f.key));
  if(guiding)visible=visible&&guidePage().groups.indexOf(f.group)>=0&&
    (!guidePage().keys||guidePage().keys.indexOf(f.key)>=0);
  var item=inputs[f.key];
  var tuning=['Blend','Glow','Smooth'].indexOf(f.key)>=0;
  item.main.closest('.row').hidden=!visible||(tuning&&el('profile').value!=='Custom');
  if(item.heading)item.heading.hidden=!visible||simple||(f.key==="Red"&&step!==0);
  item.visible=visible;
  if(visible)available[f.group]=true;
 });
// @if desktop
 var showSource=!guiding||guidePage().groups.indexOf('Capture')>=0;
 el('sourceControls').hidden=!showSource;
 if(showSource)available.Capture=true;
 updateDimensions(v);
// @end
 if(!guiding&&(simple||!available[activeGroup]))activeGroup='Lighting';
 el('defaults').hidden=guiding;
 if(!simple&&(activeGroup==='Strip'||activeGroup==='Connections'))el('defaults').textContent='Reset edits';
 Array.prototype.forEach.call(el('groups').children,function(section,i){
  var group=section.querySelector('h2').textContent,tab=el('tabs').children[i];
  section.hidden=!available[group]||(!guiding&&!simple&&activeGroup!==group);
  tab.style.display=available[group]?'':'none';
  tab.setAttribute('aria-pressed',String(activeGroup===group));
 });
 var soundBox=el('soundCal');
 soundBox.hidden=!inputs.AudioSensitivity.visible||simple;
 if(soundBox.hidden||soundBox.parentNode.hidden||v.Lighting!==saved.Lighting||!audioActive(saved))endSound();
 document.body.classList.toggle('simpleView',simple);
// @if desktop
 if(!simple){
  document.body.classList.remove('quickOpen');
  el('moreControls').setAttribute('aria-expanded','false');
  el('moreControls').textContent='More controls';
 }
// @else
 el('signalState').disabled=guiding;renderHealth(v.Wled);
// @end
 if(!guiding){
  var map=activeGroup==='Strip';
// @if desktop
  if(map)updateDesigner(v);
// @end
  document.body.classList.toggle('mapping',map);
  el('edgeMap').hidden=!map;
// @if desktop
  el('edgeCalibrate').hidden=!map||sceneActive();
// @else
  el('edgeCalibrate').hidden=!map;
// @end
  if(!map&&(edgeTesting||edgeProbe))stopEdges();
  el('visual').hidden=false;
  if(el('visual').parentNode!==el('walk'))el('walk').appendChild(el('visual'));
  if(map&&!edgeTesting&&!edgeProbe)el('edgeStatus').textContent='';
  if(map&&el('edgeMap').parentNode!==el('visual'))el('visual').insertBefore(el('edgeMap'),el('outputInfoPanel'));
  guideArt();
 }
 placeOutputInfo();
}
// A profile is derived from the sliders so it cannot drift from saved settings.
// @ui components/profiles.js
