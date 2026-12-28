function placeOutputInfo(){
 var host=guiding&&guidePage().check?el('edgeMap'):el('visual');
 var panel=el('outputInfoPanel');
 if(panel.parentNode!==host)host.appendChild(panel);
 panel.hidden=guiding&&!guidePage().review&&!needsCapture&&!el('captureMsg').textContent;
}
function displayTheme(name){
 var root=document.documentElement;
 root.dataset.palette=name;
 el('themeList').querySelectorAll('button').forEach(function(button){
  button.setAttribute('aria-pressed',String(button.dataset.palette===name));
 });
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
