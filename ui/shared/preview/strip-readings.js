function receiveLevels(data){
 soundSample(data.meter);
 audioBands=audioActive(saved)?data.bands||null:null;
 bandTrail.push(audioBands,performance.now());
}
function showClipping(rgb){
  var peaks=[0,0,0],near=0;
  for(var j=0;j<rgb.length;j++)if(rgb.charCodeAt(j)===255)peaks[j%3]++;
  for(var k=0;k<144;k+=3)if(Math.max(rgb.charCodeAt(k),rgb.charCodeAt(k+1),rgb.charCodeAt(k+2))>=245)near++;
  el('clipping').textContent='Clipping check · samples at 255 out of 48 · Red '+peaks[0]+' · Green '+peaks[1]+' · Blue '+peaks[2]+' · Near maximum (245+) '+near+'/48';
}
function receiveStripColors(data){
 var rgb='';
 try{rgb=atob(data.rgb||'');}catch(e){}
 el('clipping').textContent='';
 stripFrame=rgb.length===144&&saved.Sync!==false?rgb:'';
 if(stripFrame)showClipping(stripFrame);
 else previewState=saved.Sync===false?'Sync output paused':'No recent strip output';
 return !!stripFrame;
}
