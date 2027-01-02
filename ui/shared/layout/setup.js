var cameraAdjustments={}, guiding=false, page=0, guidePages=[], controllerCount=0, edgeTesting=false, edgeExpiry;
var setupSteps=[
 {title:'Connect your WLED controller',groups:['Connections'],keys:['Wled','Protocol'],help:'Find WLED or enter its address. Keep DDP unless you use DNRGB. Turn on WLED to start capture.'},
 {title:'Map your strip',groups:['Strip'],check:true,help:'Match the lights to the front view. The arrow marks LED 1 and strip direction. Count LEDs even on disabled edges.'},
 {title:'Choose your lighting',groups:['Lighting'],help:'Choose what drives the lights. Try Zen for softer transitions or Custom to tune the sliders.'},
 captureSetupStep,
 {title:'Tune the sound response',groups:[capabilities.audioGroup],help:'Play music or a video with sound. Choose a lighting effect and adjust sensitivity. In combined mode, raise audio intensity to make accents more visible.'},
 {title:'Calibrate the colors',groups:['Color'],help:'Choose Camera, Presets or Manual. Preview the colors on the strip before saving.'},
 {title:'Review your setup',groups:[],review:true,help:'Check your strip output. Go back to adjust a step or finish to return to settings.'}
];
function guidePage(){return guidePages[page];}
function pagesFor(v){
 return setupSteps.filter(function(item){
  return !(item.groups[0]==='Capture'&&!sourcesFor(v).picture||item.groups[0]===capabilities.audioGroup&&!showAudioSetup(v));
 });
}
