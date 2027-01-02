(function(){
 var q=window.location&&window.location.search||'';
 var isTvApp=Boolean(window.tizen)||/[?&]tv=1(?:&|$)/.test(q);
 if(!isTvApp)return;
 document.documentElement.dataset.tvApp='1';
 try{
  if(window.tizen&&tizen.tvinputdevice&&tizen.tvinputdevice.registerKeyBatch){
   tizen.tvinputdevice.registerKeyBatch(['ColorF0Red','ColorF1Green','ColorF2Yellow','ColorF3Blue']);
  }
 }catch(_){}

 var FOCUSABLE='button,a[href],input:not([type=hidden]):not([type=file]),select,textarea,[tabindex]:not([tabindex="-1"])';
 var editingRange=null;

 function isVisible(node){
  if(!node||node.disabled||node.hidden)return false;
  if(node.closest&&node.closest('[hidden],.upd-local'))return false;
  var style=window.getComputedStyle(node);
  if(style.display==='none'||style.visibility==='hidden'||style.pointerEvents==='none')return false;
  var rect=node.getBoundingClientRect();
  return rect.width>2&&rect.height>2;
 }

 function scopeRoot(){
  var dlg=el('updateDialog');
  if(dlg&&dlg.open)return dlg;
  return document.body;
 }

 function focusables(){
  var list=scopeRoot().querySelectorAll(FOCUSABLE);
  var out=[];
  for(var i=0;i<list.length;i++){if(isVisible(list[i]))out.push(list[i]);}
  return out;
 }

 function ensureFocus(){
  var active=document.activeElement;
  var list=focusables();
  if(!list.length)return null;
  if(active&&list.indexOf(active)>=0)return active;
  list[0].focus();
  return list[0];
 }

 function clearEditing(){
  if(!editingRange)return;
  editingRange.removeAttribute('data-tv-editing');
  editingRange=null;
 }

 function moveFocus(dir){
  var list=focusables();
  if(!list.length)return;
  var cur=document.activeElement;
  if(!cur||list.indexOf(cur)<0){list[0].focus();return;}
  var cr=cur.getBoundingClientRect();
  var cx=cr.left+cr.width/2,cy=cr.top+cr.height/2;
  var best=null,bestScore=Infinity;
  for(var i=0;i<list.length;i++){
   var cand=list[i];
   if(cand===cur)continue;
   var r=cand.getBoundingClientRect();
   var x=r.left+r.width/2,y=r.top+r.height/2;
   var dx=x-cx,dy=y-cy;
   var primary=0,ortho=0;
   if(dir==='left'){if(dx>=-4)continue;primary=-dx;ortho=Math.abs(dy);}
   else if(dir==='right'){if(dx<=4)continue;primary=dx;ortho=Math.abs(dy);}
   else if(dir==='up'){if(dy>=-4)continue;primary=-dy;ortho=Math.abs(dx);}
   else if(dir==='down'){if(dy<=4)continue;primary=dy;ortho=Math.abs(dx);}
   var score=primary+ortho*2.4;
   if(score<bestScore){bestScore=score;best=cand;}
  }
  if(best){
   best.focus();
   if(best.scrollIntoView)best.scrollIntoView({block:'nearest',inline:'nearest',behavior:'smooth'});
  }
 }

 function stepRange(input,delta){
  var step=parseFloat(input.step)||1;
  var min=input.min!==''?parseFloat(input.min):0;
  var max=input.max!==''?parseFloat(input.max):100;
  var cur=parseFloat(input.value);
  if(isNaN(cur))cur=min;
  var next=Math.max(min,Math.min(max,cur+step*delta));
  if(next===cur)return;
  input.value=String(next);
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('change',{bubbles:true}));
 }

 function handleBack(){
  if(editingRange){clearEditing();return;}
  var dlg=el('updateDialog');
  if(dlg&&dlg.open){dlg.close();ensureFocus();return;}
  if(document.fullscreenElement&&document.exitFullscreen){
   document.exitFullscreen().catch(function(){});
   return;
  }
  try{
   if(window.tizen&&tizen.application&&tizen.application.getCurrentApplication){
    tizen.application.getCurrentApplication().exit();
    return;
   }
  }catch(_){}
  if(window.history.length>1)window.history.back();
 }

 document.addEventListener('keydown',function(e){
  var code=e.keyCode||e.which;
  var active=document.activeElement;
  if(code===10009||code===27||e.key==='Escape'){
   e.preventDefault();
   handleBack();
   return;
  }
  if(editingRange){
   if(code===37||code===39){
    e.preventDefault();
    stepRange(editingRange,code===39?1:-1);
    return;
   }
   if(code===13||code===38||code===40){
    e.preventDefault();
    clearEditing();
    if(code===38)moveFocus('up');
    else if(code===40)moveFocus('down');
    return;
   }
  }
  if(active&&active.tagName==='INPUT'&&active.type==='text'||active&&active.tagName==='TEXTAREA'){
   if(code===38){e.preventDefault();moveFocus('up');}
   else if(code===40){e.preventDefault();moveFocus('down');}
   return;
  }
  if(code===37){e.preventDefault();moveFocus('left');}
  else if(code===38){e.preventDefault();moveFocus('up');}
  else if(code===39){e.preventDefault();moveFocus('right');}
  else if(code===40){e.preventDefault();moveFocus('down');}
  else if(code===13){
   if(!active||active===document.body){e.preventDefault();ensureFocus();return;}
   if(active.tagName==='INPUT'&&active.type==='range'){
    e.preventDefault();
    editingRange=active;
    active.setAttribute('data-tv-editing','1');
    return;
   }
   if(active.tagName==='INPUT'&&active.type==='checkbox'){
    e.preventDefault();
    active.click();
    return;
   }
  }
 },true);

 document.addEventListener('focusout',function(e){
  if(editingRange&&e.target===editingRange)clearEditing();
 });

 window.addEventListener('load',function(){setTimeout(ensureFocus,350);});
})();
