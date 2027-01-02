function draw(data){
 if(pillPreview){data.values.UiView='simple';data.values.SetupDone=true;}
 setupThemes(data.fields.find(function(f){return f.key==='Theme';}).options,data.values.Theme,async function(name){
  await guidePost('settings',{Theme:name});
  saved.Theme=name;
 });
 el('version').textContent=data.version?'v'+data.version:'';
 var tvPanel=false,audioLabel='Live Mac audio';
 function prepareSetting(f,section){
  if(f.group==='Strip'&&!section.id){section.id='stripSection';setupDesigner(section);section.appendChild(el('edgeMap'));}
  if(f.key==='CaptureScale')section.appendChild(el('sourceControls'));
  if(f.key==='AudioSensitivity')addSound(section);
  if(f.key==='Saturation')addCalibration(section);
  if(f.key==='Blend')addProfiles(section);
  var heading=headings[f.key]?node('div',section,headings[f.key]):null;
  if(heading)heading.className='subhead';
  return heading;
 }
// @ui shared/settings/settings.js
 if(saved.SetupDone===false)beginGuide();
 if(!pillPreview&&saved.Wled!=='127.0.0.1'){
  var addr=saved.Wled;
  guidePost('wled-probe',{address:addr}).then(function(info){if(el('Wled').value===addr&&!el('connectionResult').textContent)el('connectionResult').textContent=describeOutputs(info);}).catch(function(){});
 }
}
var captureSetupStep={title:'Choose picture capture',groups:['Capture'],keys:['CaptureScale','SendHz','Bars','SampleMode','Depth'],help:'Choose the Mac display or share from Chrome. Select the resolution and frame rate for picture sync.'};
function showAudioSetup(v){return sourcesFor(v).audio;}
// @ui shared/layout/setup.js
var needsCapture=false,stripFrame='',audioBands=null;
var previewOnly=false,previewState='Waiting for output…',captureMode='Connecting…',activeZones=0;
// Only confirmed display signal changes affect Follow display. Runtime capture can
// fall back independently of the layout being edited.
var sourceMode='mac',displayInfo=null,sharedSize=null,actualFPS=null;
