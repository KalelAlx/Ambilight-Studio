const pillPreview=location.hash==='#pill';
if(pillPreview)document.documentElement.classList.add('pillPreview');
// The desktop host owns the panel, even after this browser tab closes.
el('openPill').onclick=async function(){
 if(this.disabled||guiding)return;
 this.disabled=true;
 try{await guidePost('simple-pill',{});}
 catch(e){el('msg').textContent='Could not open the desktop pill. '+e.message;}
 finally{this.disabled=false;}
};
