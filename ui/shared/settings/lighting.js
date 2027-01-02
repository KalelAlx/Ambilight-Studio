function change(){
 if(edgeTesting)queueEdges();
 if(step&&calMethod==='Manual')queuePattern();
 var v=values();
 setView(v);
 var dirty=(capabilities.segments&&layoutChanged())||fields.some(function(f){return f.key!=='UiView'&&saved[f.key]!==v[f.key];});
 el('apply').disabled=!dirty||pending;
 el('setup').disabled=pending||dirty;
 el('setup').title=dirty?'Apply changes before setup':'';
 el('msg').textContent=dirty?'Unsaved changes':'';
}
function fill(d){
 if(capabilities.segments&&d.Segments){parts=d.Segments.map(s=>({...s}));chosen=Math.max(0,Math.min(chosen,parts.length-1));renderParts();}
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
 var platform=availableSetting(f,v);
 if(platform!==undefined)return platform;
 var plan=sourcesFor(v),picture=plan.picture,combined=plan.combined;
 if(f.key==='Zones')return false;
 if(f.key==='SampleMode'&&v.Source==='sampler'&&v.Fallback===4)return false;
 if(f.key==='FrameInterpolation')return picture&&v.Smooth>0;
 if(f.key==='EdgeDefinition'&&v.LightDiffusion===0)return false;
 if(f.key==='InterpolateSampler'&&v.Fallback===4)return false;
 if(f.key==='AutoGameRecovery')return picture&&v.Source!=='sampler';
 if(f.key==='GlowColor')return picture&&v.Glow>0;
 if(['Blend','Glow','Smooth'].indexOf(f.key)>=0)return picture;
 if(f.group===capabilities.audioGroup){
  if(!combined&&!plan.solo)return false;
  if(f.key==='AudioBlend')return combined;
  if(!plan.audio)return false;
  if(f.key==='AudioReaction')return plan.solo;
  if(f.key==='PictureAudioReaction')return combined&&v.AudioBlend>0;
  return true;
 }
 if(f.group==='Capture'&&!picture)return false;
 if(['ExtensionDistance','EdgeDefinition','LightDiffusion','Footprint'].indexOf(f.key)>=0)
  return picture&&v.Source!=='sampler'&&v.SampleMode==='extension';
 if(f.key==='Depth'&&v.SampleMode==='extension')return false;
 if(['CaptureApi','Hdr','Reference','ZonesMode','Depth'].indexOf(f.key)>=0){
  if(!picture||v.Source==='sampler')return false;
  if(f.key==='Reference')return v.Hdr!=='off';
 }
 return picture||['Saturation','ImmediatePicture'].indexOf(f.key)<0;
}
function paintRange(control){
 var progress=100*(control.valueAsNumber-Number(control.min))/(Number(control.max)-Number(control.min));
 control.style.setProperty('--fill',Number.isFinite(progress)?progress+'%':'0%');
}
function setView(v){
 document.querySelectorAll('#groups input[type=range]').forEach(paintRange);
 el('controllerInfo').textContent=saved.Wled&&saved.Wled!=='127.0.0.1'?'WLED · '+saved.Wled:'WLED not configured';
 configureOutput();
 v=v||values();
 updateWledLink(v.Wled);

 var simple=!guiding&&v.UiView==='simple',available={};
 document.querySelectorAll('[data-view]').forEach(function(button){
  button.setAttribute('aria-pressed',String(v.UiView===button.dataset.view));
 });
 if(guiding)renderGuide(v);
 var basic=['Wled','AudioBlend','AudioSensitivity','AudioSmoothing'];
 if(capabilities.displayPicker)basic.push('CaptureScale','SendHz');
 el('profileRow').hidden=!sourcesFor(v).picture;
 if(el('profileHead'))el('profileHead').hidden=el('profileRow').hidden||simple||guiding;
 el('profile').value=customProfile?'Custom':Object.keys(profiles).filter(function(name){
  var preset=profiles[name];
  return Object.keys(preset).every(function(key){return v[key]===preset[key];});
 })[0]||'Custom';
 var liveMode=sourcesFor(saved).mode;
 ['zones','fps','changes','audioLevel','audioBands','audioBytes'].forEach(function(id,i){
  el(id).parentNode.hidden=simple||(i<3?liveMode==='tv-audio':!audioActive(saved));
 });
 if(!guiding)document.querySelector('.metrics').hidden=simple;
 el('defaults').textContent=simple?'Reset lighting & audio':'Reset section';
 el('total').textContent=(v.TopCount+v.RightCount+v.BottomCount+v.LeftCount)+' LEDs · Include disabled edges in the count.';
 var sampler=configureSources(v);
 var mode=inputs.SampleMode.main;
 var single=sampler&&v.Fallback===4;
 var depthSaved=v.SampleMode==='inner'||v.SampleMode==='extension';
 Array.prototype.forEach.call(mode.options,function(o){
  var depthOnly=o.value==='inner'||o.value==='extension';
  o.hidden=single?o.value!==v.SampleMode:sampler&&((depthOnly&&o.value!==v.SampleMode)||(depthSaved&&o.value==='average'));
  o.textContent=single||sampler&&(depthOnly||o.value==='average')?'Per zone':inputs.SampleMode.field.options[o.value];
 });
 inputs.Fallback.heading.textContent=capabilities.screenLabel+(sampler?' color sampler':v.Source==='hybrid'?' sampler · Hybrid and fallback':' sampler · fallback only');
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
  if(item.heading)item.heading.hidden=item.main.closest('.row').hidden||simple||(f.key==="Red"&&step!==0);
  item.visible=visible;
  if(visible)available[f.group]=true;
 });
 if(capabilities.displayPicker)displayControls(v,available);
 if(!guiding&&(simple||!available[activeGroup]))activeGroup='Lighting';
 el('defaults').hidden=guiding;
 if(!simple&&(activeGroup==='Strip'||activeGroup==='Connections'))el('defaults').textContent='Reset edits';
 Array.prototype.forEach.call(el('groups').children,function(section,i){
  var group=section.dataset.group||section.querySelector('h2').textContent,tab=el('tabs').children[i];
  section.hidden=!available[group]||(!guiding&&!simple&&activeGroup!==group);
  tab.style.display=available[group]?'':'none';
  tab.setAttribute('aria-pressed',String(activeGroup===group));
 });
 var soundBox=el('soundCal');
 soundBox.hidden=!inputs.AudioSensitivity.visible||simple;
 if(soundBox.hidden||soundBox.parentNode.hidden||v.Lighting!==saved.Lighting||!audioActive(saved))endSound();
 document.body.classList.toggle('simpleView',simple);
 if(!simple){
  document.body.classList.remove('quickOpen');
  el('moreControls').setAttribute('aria-expanded','false');
  el('moreControls').textContent='More controls';
 }
 if(capabilities.signalButton)el('signalState').disabled=guiding;
 renderHealth(v.Wled);
 if(!guiding){
  var map=activeGroup==='Strip';
  if(map&&capabilities.segments)updateDesigner(v);
  document.body.classList.toggle('mapping',map);
  el('edgeMap').hidden=!map;
  el('edgeCalibrate').hidden=!map||(capabilities.segments&&sceneActive());
  if(!map&&(edgeTesting||edgeProbe))stopEdges();
  el('visual').hidden=false;
  if(el('visual').parentNode!==el('walk'))el('walk').appendChild(el('visual'));
  if(map&&!edgeTesting&&!edgeProbe)el('edgeStatus').textContent='';
  if(map&&el('edgeMap').parentNode!==el('visual'))el('visual').insertBefore(el('edgeMap'),el('outputInfoPanel'));
  guideArt();
 }
 placeOutputInfo();
}
