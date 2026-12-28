var fields=[], saved={}, inputs={}, pending=false, customProfile=false, syncBusy=false, syncEpoch=0;
var el=function(id){return document.getElementById(id)};
function request(url,opts){return fetch(url,opts).then(function(r){return r.json().then(function(d){if(!r.ok)throw Error(d.error||'Request failed');return d;});});}
var glyphs={
 Desk:'M2 15h20M4 15v6m16-6v6M6 4h12v8H6ZM12 12v3',
 Lighting:'M9 18h6m-5 3h4M9 15c0-2-4-3-4-7a7 7 0 1 1 14 0c0 4-4 5-4 7Z',
 audio:'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
 Capture:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
 Color:'M12 3a9 9 0 1 0 0 18c4 0-2-6 4-6h2c6 0 3-12-6-12ZM7 11h.3M10 7.5h.3M15 8h.3M17 11h.3',
 Strip:'M3 7h18v10H3ZM7 11v2m5-2v2m5-2v2',
 Connections:'M7 7a3 3 0 1 0-6 0 3 3 0 1 0 6 0Zm16 0a3 3 0 1 0-6 0 3 3 0 1 0 6 0ZM15 18a3 3 0 1 0-6 0 3 3 0 1 0 6 0ZM6 9l4 6m8-6-4 6',
 screen:'M3 4h18v13H3Zm9 13v3m-4 0h8',
 'screen-audio':'M20 15v2H3V4h17v3m-8 10v3m-4 0h8m-5-10v2m4-4v6m4-5v4m4-3v2',
 apply:'m4 12 5 5L20 6',restartCapture:'M4 10a8 8 0 1 1 2 8M4 4v6h6',
 signal:'M2 12h5l3-8 4 16 3-8h5'
};
function icon(target,name){
 var path=glyphs[name]||(/audio/i.test(name)?glyphs.audio:null);
 if(!path)return;
 target.insertAdjacentHTML('afterbegin','<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>');
}
icon(document.getElementById('signalTitle'),'signal');
var expandPreview=el('expandPreview');
var mount=el('mount'),mountDraft=null;
mount.onclick=async function(){
 if(mount.disabled||pending)return;
 mountDraft=mount.getAttribute('aria-pressed')==='true'?'floating':'stand';
 mount.disabled=true;guideArt();
 try{
  await guidePost('settings',{MonitorMount:mountDraft});
  saved.MonitorMount=mountDraft;
 }catch(error){el('msg').textContent='Could not save monitor position. '+error.message;}
 finally{mount.disabled=false;mountDraft=null;guideArt();}
};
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
['apply','restartCapture'].forEach(function(id){icon(document.getElementById(id),id);});
function refreshSignal(data){
 var active=data.state==='running'&&saved.Sync!==false;
 var state=el('signalState');
 state.dataset.on=String(active);
 state.textContent=active?'Streaming':data.state==='preview'?'Preview':data.state==='running'?'Paused':({stopped:'Stopped',failed:'Offline',waiting:'Waiting',starting:'Starting'})[data.state]||'Standby';
 var size=sourceSize(),picture=sourcesFor(saved).picture;
 el('signalSize').textContent=!picture?'Audio':displayInfo||sharedSize?size.width+'×'+size.height:'—';
 el('signalRate').textContent=picture&&actualFPS?Number(actualFPS).toFixed(1)+' fps':'—';
 el('signalCount').textContent=saved.Leds||'—';
}
function node(tag,parent,txt){var n=document.createElement(tag);parent.appendChild(n);if(txt!==undefined)n.textContent=txt;return n;}
