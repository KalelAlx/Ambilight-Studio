function placeOutputInfo(){
 var host=guiding&&guidePage().check?el('edgeMap'):el('visual');
 var panel=el('outputInfoPanel');
 if(panel.parentNode!==host)host.appendChild(panel);
 panel.hidden=guiding&&!guidePage().review&&!needsCapture&&!el('captureMsg').textContent;
}
// @if desktop
function displayTheme(name){
 var root=document.documentElement;
 root.dataset.palette=name;
 el('themeList').querySelectorAll('button').forEach(function(button){
  button.setAttribute('aria-pressed',String(button.dataset.palette===name));
// @else
// @ui components/icons.js
// @ui components/health.js
var expandPreview=el("expandPreview");
// @ui components/fullscreen.js
icon(el('signalTitle'),'signal');
icon(el('apply'),'apply');
icon(el('restartCapture'),'restartCapture');
(function(){
 var picker=el('themePicker'),list=el('themeList'),themes=['studio','glacier','ember','graphite','titanium','sandstone'];
 function choose(name){
  document.documentElement.dataset.palette=name;
  Array.prototype.forEach.call(list.children,function(b){b.setAttribute('aria-pressed',String(b.dataset.palette===name));});
 }
 themes.forEach(function(name){
  var b=node('button',list,name.charAt(0).toUpperCase()+name.slice(1));
  b.type='button';b.dataset.palette=name;
  b.onclick=function(){choose(name);picker.open=false;try{localStorage.setItem('ambilight.theme',name);}catch(e){}};
// @end
 });
// @if desktop
 var style=getComputedStyle(root);
 readPreviewTheme(style);
 if(fields.length)guideArt();
 document.querySelector('meta[name="theme-color"]').content=style.getPropertyValue('--base').trim();
 var icon=document.createElement('canvas'),ctx=icon.getContext('2d');
 icon.width=icon.height=64;
 var fill=ctx.createLinearGradient(0,0,64,64);
 ['--aqua','--lavender','--coral'].forEach(function(key,i){fill.addColorStop([0,.52,1][i],style.getPropertyValue(key).trim());});
 ctx.fillStyle=fill;ctx.beginPath();ctx.roundRect(0,0,64,64,18);ctx.fill();
 document.querySelector('link[rel=icon]').href=icon.toDataURL();
}
function setupThemes(data){
 var picker=el('themePicker'),list=el('themeList'),summary=picker.querySelector('summary');
 var options=data.fields.find(function(f){return f.key==='Theme';}).options;
 function close(){picker.open=false;summary.focus();}
 Object.keys(options).forEach(function(name){
  var button=node('button',list,options[name]);
  button.type='button';button.dataset.palette=name;
  button.onclick=async function(){
   if(list.inert)return;
   var previous=document.documentElement.dataset.palette;
   if(previous===name){close();return;}
   el('themeError').textContent='';
   list.inert=true;
   displayTheme(name);
   try{
    await guidePost('settings',{Theme:name});
    saved.Theme=name;
    if(picker.open)close();
   }catch(error){
    displayTheme(previous);
    el('themeError').textContent=error.message;
   }finally{list.inert=false;}
  };
 });
 displayTheme(data.values.Theme);
 picker.hidden=false;
 picker.addEventListener('keydown',function(e){if(e.key==='Escape'&&picker.open){e.preventDefault();close();}});
 document.addEventListener('pointerdown',function(e){if(!picker.contains(e.target))picker.open=false;});
 document.addEventListener('focusin',function(e){if(!picker.contains(e.target))picker.open=false;});
}
// @else
 var theme;
 try{theme=localStorage.getItem('ambilight.theme');}catch(e){}
 choose(themes.indexOf(theme)>=0?theme:'studio');
 document.addEventListener('click',function(e){if(!picker.contains(e.target))picker.open=false;});
 picker.onkeydown=function(e){if(e.key==='Escape')picker.open=false;};
})();
el('signalState').onclick=function(){
 if(!fields.length||guiding||pending)return;
 if(document.fullscreenElement===el('visual'))document.exitFullscreen();
 activeGroup='Connections';
 if(el('view').value==='simple')el('view').value='advanced';
 setView();
 el('connectionHealth').scrollIntoView({block:'nearest'});
};
// @end
