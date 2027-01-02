expandPreview.hidden=!document.fullscreenEnabled;
expandPreview.onclick=async function(){
 try{
  if(document.fullscreenElement===el('visual'))await document.exitFullscreen();
  else await el('visual').requestFullscreen();
 }catch(error){el('captureMsg').textContent=error.message;}
};
var fullscreenMotion=0,fullscreenSmoothed={bass:0,mid:0,treble:0,frame:0};
// @ui shared/preview/fullscreen-gradient.js
document.addEventListener('fullscreenchange',function(){
 var active=document.fullscreenElement===el('visual');
 expandPreview.setAttribute('aria-pressed',String(active));
 expandPreview.title=active?'Exit fullscreen':'Fullscreen preview';
 if(active)expandPreview.focus({preventScroll:true});
 if(!active&&fullscreenMotion){cancelAnimationFrame(fullscreenMotion);fullscreenMotion=0;}
 fullscreenGradient();guideArt();
});
