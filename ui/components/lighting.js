function sourcesFor(v){return lightingPlan(v,v.Segments||parts);}
function audioActive(v){return sourcesFor(v).audio;}
// @ui shared/settings/values.js
function configureSources(v){
 const pinned=parts.filter(s=>s.source&&s.source!=='Follow main mode');
 const modeLabel=el('Lighting').closest('.row').querySelector('label');
 modeLabel.textContent=pinned.length?'Main mode · '+pinned.length+' fixed segment'+(pinned.length===1?'':'s'):'Output mode';
 modeLabel.title=pinned.map(s=>s.name+' · '+s.source).join(' / ');
 return v.Source==='sampler';
}
function configureOutput(){
 el('outputInfo').textContent=String(saved.Protocol||'').toUpperCase()+' · '+saved.Leds+' LEDs';
}
function availableSetting(f,v){
 if(f.key==='NetworkInterface'||f.key==='SendHz')return true;
 if(['Source','Fallback','SamplerSpeed','InterleaveSampler','InterpolateSampler','AutoGameRecovery'].includes(f.key))return false;
 if(f.key==='HdrCurve')return sourcesFor(v).picture&&v.Hdr!=='off';
 if(f.key==='CaptureScale')return sourcesFor(v).picture;
}
function displayControls(v,available){
 var showSource=!guiding||guidePage().groups.indexOf('Capture')>=0;
 el('sourceControls').hidden=!showSource;
 if(showSource)available.Capture=true;
 updateDimensions(v);
}
// @ui shared/settings/lighting.js
// A profile is derived from the sliders so it cannot drift from saved settings.
// @ui shared/settings/profiles.js
