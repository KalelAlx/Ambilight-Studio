(function(){
 var selected;
 try{selected=localStorage.getItem('ambilight.theme');}catch(e){}
 setupThemes({studio:'Studio',glacier:'Glacier',ember:'Ember',graphite:'Graphite',titanium:'Titanium',sandstone:'Sandstone'},selected,function(name){
  try{localStorage.setItem('ambilight.theme',name);}catch(e){}
 });
})();
el('signalState').onclick=function(){
 if(!fields.length||guiding||pending)return;
 if(document.fullscreenElement===el('visual'))document.exitFullscreen();
 activeGroup='Connections';
 if(el('view').value==='simple')el('view').value='advanced';
 setView();
 el('connectionHealth').scrollIntoView({block:'nearest'});
};
function draw(data){
 el('version').textContent=data.version?'v'+data.version:'';
 updateAccessStatus(data);
 var tvPanel=true,audioLabel='Live TV audio';
 function prepareSetting(f,section){
  if(f.group==='Strip'&&!section.id){section.id='stripSection';section.appendChild(el('edgeMap'));}
  var heading=headings[f.key]?node('div',section,headings[f.key]):null;
  if(heading)heading.className='subhead';
  if(f.key==='AudioSensitivity')addSound(section);
  if(f.key==='Saturation')addCalibration(section);
  if(f.key==='Blend'){var ph=node('div',section,'Look & motion');ph.className='subhead';ph.id='profileHead';addProfiles(section);}
  return heading;
 }
// @ui shared/settings/settings.js
 if(saved.SetupDone===false)beginGuide();
 if(saved.Wled){
  var addr=saved.Wled;
  guidePost('wled-probe',{address:addr}).then(function(info){if(el('Wled').value===addr&&!el('connectionResult').textContent)el('connectionResult').textContent=describeOutputs(info);}).catch(function(){});
 }
}
var captureSetupStep={title:'Choose picture capture',groups:['Capture'],keys:['Source','Bars','Hdr','Fallback'],help:'Start with full picture and fallback. Use the TV sampler if full picture is unavailable.'};
function showAudioSetup(v){return serverIsRoot&&v.Lighting!=='screen';}
