expandPreview.hidden=!document.fullscreenEnabled;
expandPreview.onclick=async function(){
 try{
  if(document.fullscreenElement===el('visual'))await document.exitFullscreen();
  else await el('visual').requestFullscreen();
 }catch(error){el('captureMsg').textContent=error.message;}
};
var fullscreenMotion=0,fullscreenSmoothed={bass:0,mid:0,treble:0,frame:0};
function fullscreenGradient(){
 var visual=el('visual'),style=getComputedStyle(document.documentElement);
 var base=style.getPropertyValue('--base').trim(),aqua=style.getPropertyValue('--aqua').trim();
 var lavender=style.getPropertyValue('--lavender').trim(),coral=style.getPropertyValue('--coral').trim();
 if(fullscreenMotion)cancelAnimationFrame(fullscreenMotion);
 fullscreenMotion=0;
 if(document.fullscreenElement!==visual)return;
 var reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
 function frame(time){
  if(document.fullscreenElement!==visual){fullscreenMotion=0;return;}
  var t=time/1000,modeNow=saved.Lighting||values().Lighting;
  var bands=audioBands||[0,0,0];
  var target={bass:Math.min(1,bands[0]/255),mid:Math.min(1,bands[1]/255),treble:Math.min(1,bands[2]/255),frame:0};
  if(stripFrame)for(var i=0;i<stripFrame.length;i+=3)target.frame=Math.max(target.frame,(stripFrame.charCodeAt(i)+stripFrame.charCodeAt(i+1)+stripFrame.charCodeAt(i+2))/765);
  Object.keys(target).forEach(function(key){fullscreenSmoothed[key]+=((target[key]-fullscreenSmoothed[key])*(reduced?.025:.075));});
  var s=fullscreenSmoothed;
  if(modeNow==='tv-audio'){
   visual.style.setProperty('--fullscreen-gradient','radial-gradient(ellipse 52% 70% at '+(48+13*Math.sin(t*.32))+'% '+(48+10*Math.cos(t*.38))+'%,'+coral+' 0%,transparent 68%),radial-gradient(ellipse 46% 64% at '+(74+9*Math.sin(t*.27))+'% '+(74+8*Math.cos(t*.31))+'%,'+lavender+' 0%,transparent 72%),radial-gradient(ellipse 38% 58% at '+(26+12*s.treble)+'% '+(78-20*s.bass)+'%,'+aqua+' 0%,transparent 66%),linear-gradient(145deg,'+base+' 0%,'+lavender+'22 52%,'+base+' 100%)');
  }else if(modeNow==='screen-audio'){
   visual.style.setProperty('--fullscreen-gradient','radial-gradient(ellipse 64% 72% at '+(18+34*Math.sin(t*.16)+10*s.mid)+'% '+(30+18*Math.cos(t*.19))+'%,'+aqua+' 0%,transparent 70%),radial-gradient(ellipse 58% 68% at '+(82+20*Math.cos(t*.14)+8*s.treble)+'% '+(72+16*Math.sin(t*.17))+'%,'+coral+' 0%,transparent 72%),radial-gradient(ellipse 48% 60% at '+(50+14*Math.sin(t*.21))+'% '+(68-18*s.bass)+'%,'+lavender+' 0%,transparent 68%),linear-gradient(145deg,'+base+' 0%,transparent 100%)');
  }else if(modeNow==='screen'){
   visual.style.setProperty('--fullscreen-gradient','radial-gradient(ellipse 66% 78% at '+(18+38*Math.sin(t*.13))+'% '+(28+22*Math.cos(t*.11))+'%,'+aqua+' 0%,transparent 72%),radial-gradient(ellipse 62% 74% at '+(78+24*Math.cos(t*.12))+'% '+(72+18*Math.sin(t*.15))+'%,'+coral+' 0%,transparent 74%),radial-gradient(ellipse 54% 68% at '+(50+20*Math.sin(t*.18))+'% '+(48+16*Math.cos(t*.13))+'%,'+lavender+' 0%,transparent 70%),linear-gradient(145deg,'+base+' 0%,transparent 100%)');
  }else{
   visual.style.setProperty('--fullscreen-gradient','radial-gradient(ellipse 70% 70% at 50% 50%,'+lavender+'22 0%,transparent 72%),linear-gradient(145deg,'+base+','+base+')');
  }
  fullscreenMotion=requestAnimationFrame(frame);
 }
 fullscreenMotion=requestAnimationFrame(frame);
}
document.addEventListener('fullscreenchange',function(){
 var active=document.fullscreenElement===el('visual');
 expandPreview.setAttribute('aria-pressed',String(active));
 expandPreview.title=active?'Exit fullscreen':'Fullscreen preview';
 if(active)expandPreview.focus({preventScroll:true});
 if(!active&&fullscreenMotion){cancelAnimationFrame(fullscreenMotion);fullscreenMotion=0;}
 fullscreenGradient();guideArt();
});
