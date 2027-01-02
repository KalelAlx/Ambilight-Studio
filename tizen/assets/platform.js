var capabilities={segments:false,displayPicker:false,audioGroup:'TV audio',signalButton:true,
 hdrCurve:false,screenLabel:'TV',device:'TV',captureName:function(v){return inputs.Source.field.options[v.Source];}};
function sourcesFor(v){
 var combined=serverIsRoot&&v.Lighting==='screen-audio',solo=serverIsRoot&&v.Lighting==='tv-audio';
 return {mode:v.Lighting,combined:combined,solo:solo,picture:!solo,audio:solo||(combined&&v.AudioBlend>0)};
}
var fields=[], saved={}, inputs={}, pending=false, customProfile=false, syncBusy=false, syncEpoch=0;
var el=function(id){return document.getElementById(id)};
// @ui shared/components/request.js
// @ui shared/components/node.js
function audioActive(v){return sourcesFor(v).audio;}
// @ui shared/settings/values.js
function configureSources(v){
 if(inputs.Lighting){
  Array.prototype.forEach.call(inputs.Lighting.main.options,function(o){o.hidden=!serverIsRoot&&o.value!=='screen';});
  if(inputs.Lighting.cards)inputs.Lighting.cards.querySelectorAll('.mode-card').forEach(function(c){c.hidden=!serverIsRoot&&c.dataset.value!=='screen';});
 }
 if(inputs.Source){
  Array.prototype.forEach.call(inputs.Source.main.options,function(o){o.hidden=!serverIsRoot&&o.value!=='sampler';});
  if(inputs.Source.heading)inputs.Source.heading.textContent=serverIsRoot?'Full-picture capture':'Capture source';
 }
 return !serverIsRoot||v.Source==='sampler';
}
function configureOutput(){
 var targetHzVal=liveTargetHz||saved.SendHz||60;
 el('outputInfo').textContent=String(saved.Protocol||'').toUpperCase()+' · '+saved.Leds+' LEDs · '+targetHzVal+' Hz WLED';
 if(el('monitorTarget'))el('monitorTarget').textContent=targetHzVal+' Hz';
}
function availableSetting(f,v){
 if(!serverIsRoot&&f.access==='root')return false;
 if(f.key==='AutoScreenRecovery')return v.Lighting!=='tv-audio'&&v.Source!=='sampler'&&v.CaptureApi!=='video_main';
 if(f.key==='CaptureResolution')return v.Lighting!=='tv-audio'&&v.Source!=='sampler'&&v.CaptureApi!=='video_main';
}
