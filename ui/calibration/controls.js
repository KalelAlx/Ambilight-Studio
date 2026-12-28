// Protocol and wire order alone cannot tell us the actual LED spectrum.
var stripModels={
 choose:'Select your strip…',ws2811:'WS2811 · RGB strip',pixel:'WS2811 · 8 mm pixel string',
 ws2812b:'WS2812B · RGB strip',ws2813:'WS2813 · RGB strip',ws2815:'WS2815 · RGB strip',
 sk6812:'SK6812 · RGBW',generic:'Generic RGB · neutral'
};
function stripPreset(model){
 if(model==='choose'||!Object.prototype.hasOwnProperty.call(stripModels,model))return {note:'Select the strip you installed. Presets are starting estimates.'};
 if(model==='sk6812'||model==='generic')return {rgb:[100,100,100],note:model==='sk6812'?'Neutral RGB. WLED handles the white channel.':'Neutral RGB. No model correction.'};
 if(model==='pixel')return {rgb:[100,88,55],note:'FastLED 8 mm pixel preset. Use only for through-hole pixel strings.'};
 return {rgb:[100,69,94],note:'FastLED 5050 preset. This is an estimate.'};
}
var calMethod='Manual';
function setMethod(method){
 calMethod=method;
 var active=!!step;
 el('calMethods').hidden=!active;
 el('presetCal').hidden=!active||method!=='Presets';
 el('photoCal').hidden=!active||method!=='Camera';
 el('manualActions').hidden=el('patternSelect').hidden=el('calNote').hidden=!active||method!=='Manual';
 Array.prototype.forEach.call(el('calMethods').querySelectorAll('[data-method]'),function(b){
  b.setAttribute('aria-pressed',String(b.dataset.method===method));
 });
 el('groups').classList.toggle('assisted',active&&method!=='Manual');
}
function addMethods(section){
 var bar=node('div',section);bar.id='calMethods';bar.hidden=true;
 var auto=node('div',section);auto.id='presetCal';auto.hidden=true;
 var label=node('label',auto,'Strip model');label.htmlFor='stripModel';
 var model=node('select',auto);model.id='stripModel';
 Object.keys(stripModels).forEach(function(k){node('option',model,stripModels[k]).value=k;});
 var note=node('small',auto),preview=node('button',auto,'Preview on strip');
 preview.type='button';preview.id='presetPreview';
 function recommend(){
  var p=stripPreset(model.value);
  note.textContent=p.note+(p.rgb?' R / G / B · '+p.rgb.join(' / ')+'%. Gamma stays unchanged.':'');
  preview.disabled=!p.rgb;
 }
 model.onchange=recommend;
 preview.onclick=function(){
  var p=stripPreset(model.value);
  if(!p.rgb||pending)return;
  var v=values();
  ['Red','Green','Blue'].forEach(function(c,i){v[c]=p.rgb[i];});
  fill(v);showPattern(1);
 };
 ['Camera','Presets','Manual'].forEach(function(method){
  var b=node('button',bar,method);b.type='button';b.dataset.method=method;
  b.onclick=function(){
   if(pending||method===calMethod)return;
   if(method==='Manual'){showPattern(1);return;}
   clearTimeout(expiry);clearTimeout(updatePattern);closePhoto();sendPattern(0);
   step=1;focusCalibration();setMethod(method);
   if(method==='Camera')el('photoCal').open=true;
   else recommend();
  };
 });
 var cancel=node('button',auto,'Cancel');cancel.type='button';
 cancel.onclick=function(){if(guiding)showPattern(1);else el('calCancel').click();};
}
function addCalibration(section){
 addMethods(section);
 var bar=node('div',section);bar.className='actions';bar.id='manualActions';bar.hidden=true;
 function button(id,label,fn){
  var b=node('button',bar,label);b.type='button';b.id=id;b.onclick=fn;b.hidden=true;
 }
 el('calStart').onclick=function(){showPattern(1);};
 button('calBack','Back',function(){showPattern(step-1);});
 button('calNext','Next',function(){if(step===lastStep())endPattern();else showPattern(step+1);});
 button('calCancel','Cancel',function(){endPattern();fill(beforeCalibration);el('calNote').textContent='Calibration cancelled.';});
 var picker=node('select',section);picker.id='patternSelect';picker.hidden=true;
 picker.setAttribute('aria-label','Calibration target');
 picker.onchange=function(){showPattern(Number(picker.value));};
 var note=node('small',section,'Check white and individual channels with the same RGB gains. Each target lasts 15 seconds.');
 addPhoto(section);
 note.id='calNote';note.setAttribute('role','status');
}

// Each reading covers 250 ms. Target a typical loud passage at 65% of
// the helper's exponential meter, leaving room for stronger transients.
