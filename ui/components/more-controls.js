  if(f.key==='Brightness'){
   var more=node('button',section,'More controls');more.type='button';more.id='moreControls';
   more.setAttribute('aria-expanded','false');
   more.onclick=function(){
    var open=document.body.classList.toggle('quickOpen');
    more.setAttribute('aria-expanded',String(open));
    more.textContent=open?'Fewer controls':'More controls';
   };
  }
