 function liveZoneScreen(){
  caption='Live capture zones';
  box(X,Y,W,H,'#07080e');
  if(!hasZones){
   detail=saved.Sync===false?'Sync output paused':zoneAudioOnly?'Audio only · No picture samples':'Waiting for live samples…';
   return;
  }
  var n=sampleFrame.length/3,slider=el('zoneIndex');
  var layout='live/'+sampleSpots+'/'+n;
  if(zoneLayout!==layout){
   slider.max=String(n);slider.value=String(Math.min(n,Number(slider.value)));zoneLayout=layout;
  }
  var dx=sampleSpots?0:W*(zoneInsets.columns||0),dy=sampleSpots?0:H*(zoneInsets.rows||0);
  var w=W-2*dx,h=H-2*dy;
  drawSampleFrame(c,X+dx,Y+dy,w,h);
  detail=n+(sampleSpots?' TV samples':' zones')+' · Applied settings · Blended center';
  if(!el('zoneInspect').open)return;
  var z=Number(slider.value)-1,pt=sampleMap.points[z];
  var side=pt[1]===0?'Top':pt[0]===64?'Right':pt[1]===36?'Bottom':'Left';
  var rgb=sampleMap.rgb.subarray(3*z,3*z+3),fill='rgb('+rgb.join(',')+')';
  var px=X+dx+w*pt[0]/64,py=Y+dy+h*pt[1]/36;
  dot(px,py,5,'#080912');dot(px,py,4,'white');dot(px,py,2.7,fill);
  el('zoneReadout').textContent='Zone '+(z+1)+' of '+n+' · '+side+' · RGB '+rgb.join(' ');
  el('zoneSwatch').style.backgroundColor=fill;
  el('zoneHint').textContent='Live sample before LED color adjustments. Use Example to preview unsaved changes.';
 }
