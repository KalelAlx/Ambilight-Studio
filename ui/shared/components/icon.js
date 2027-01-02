function icon(target,name){
 var path=glyphs[name]||(/audio/i.test(name)?glyphs.audio:null);
 if(!path)return;
 target.insertAdjacentHTML('afterbegin','<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>');
}
