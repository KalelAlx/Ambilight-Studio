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
