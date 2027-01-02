var edgeSession=null,edgeImage=null;
// @ui shared/preview/preview-rgb.js
function referenceGray(nits,reference,curve){
 var light=nits/Math.max(1,reference),knee=curve==='detail'?.4:curve==='clip'?1:.75;
 var x=light<=knee?light:1-(1-knee)*(1-knee)/(light+1-2*knee);
 return Math.round(255*(x<=.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-.055));
}
// The example starts as RGB artwork. Convert to limited-range video samples
// before applying the same four-read rules as Colour.AggregateSamples.
// @ui shared/preview/preview-yuv.js
// Match EdgeProjection in the helper, using the illustrative frame.
// @ui shared/preview/project-edge.js
// @ui shared/preview/zone-map.js
var zoneDefault=false;
function zoneSourceChanged(live){
 closeEdges(true);
 if(live)streamEdges();
}
// @ui shared/preview/zone-controls.js

function closeEdges(keepSelection){
 if(edgeSession){
  edgeSession.close();
  cancelAnimationFrame(edgeSession.paint);
 }
 edgeSession=edgeImage=null;
 sampleFrame='';
 if(!keepSelection)setZoneSelection(false);
}
function edgePreviewRects(frame,bounds){
 var {x,y,w,h}=bounds;
 var d=frame.band*w/frame.width;
 var [left,top]=frame.offset||[0,0],dx=left*w/frame.width,dy=top*h/frame.height;
 return [[x,y+dy,w,d],[x+w-d-dx,y,d,h],[x,y+h-d-dy,w,d],[x+dx,y,d,h]];
}
function decodeEdge(data,i,frame){
 if(!data)return null;
 var width=i%2?frame.thumbBand:frame.thumbWidth,height=i%2?frame.thumbHeight:frame.thumbBand;
 var canvas=edgeImage&&edgeImage.edges[i];
 if(!canvas||canvas.width!==width||canvas.height!==height){
  canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  canvas.pixels=canvas.getContext('2d').createImageData(width,height);
 }
 var image=canvas.pixels,rgb=atob(data);
 for(var j=0,k=0;j<rgb.length;){
  image.data[k++]=rgb.charCodeAt(j++);image.data[k++]=rgb.charCodeAt(j++);
  image.data[k++]=rgb.charCodeAt(j++);image.data[k++]=255;
 }
 canvas.getContext('2d').putImageData(image,0,0);return canvas;
}
function paintEdges(ctx,bounds){
 var rects=edgePreviewRects(edgeImage,bounds);
 edgeImage.edges.forEach(function(strip,i){if(strip)ctx.drawImage(strip,...rects[i]);});
}
function streamEdges(){
 var session=edgeSession=new EventSource('edge-preview');
 session.onmessage=function(event){
  if(session!==edgeSession)return;
  session.latest=event.data;
  if(session.paint)return;
  session.paint=requestAnimationFrame(function(){
   session.paint=0;
   if(session!==edgeSession)return;
   var frame=JSON.parse(session.latest);
   if(liveZones){
    receiveZoneSamples(frame||{});
    edgeImage=frame;
    guideArt();
    return;
   }
   if(!frame){edgeImage=null;guideArt();return;}
   var same=edgeImage&&frame.width===edgeImage.width&&frame.height===edgeImage.height&&
    String(frame.offset)===String(edgeImage.offset)&&frame.band===edgeImage.band&&frame.edges.every(function(data,i){return !!data===!!edgeImage.edges[i];});
   frame.edges=frame.edges.map(function(data,i){return decodeEdge(data,i,frame);});
   edgeImage=frame;
   // The monitor and caption only need a redraw when the geometry changes.
   session.count=(session.count||0)+1;
   if(same)paintEdges(el('guideArt').getContext('2d'),monitorBounds(frame));
   else guideArt();
  });
 };
 session.onerror=function(){
  if(session===edgeSession){cancelAnimationFrame(session.paint);session.paint=0;edgeImage=null;guideArt();}
 };
}
el('liveEdges').onclick=function(){
 var open=!edgeSession||liveZones;
 closeEdges();
 if(open)streamEdges();
 guideArt();
};
document.addEventListener('visibilitychange',function(){
 if(document.hidden&&edgeSession){closeEdges();guideArt();}
});
