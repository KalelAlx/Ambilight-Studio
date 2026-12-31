function previewSlot(index,total){
 var next=Math.ceil(index*48/total);
 if(next>=48)return 47;
 if(!next)return 0;
 var before=Math.floor((next-1)*total/48),after=Math.floor(next*total/48);
 return index-before<=after-index?next-1:next;
}
// LED intensities need a display curve on a dark UI. Scale the triplet
// together before spatial falloff so hue, black and the soft boundary survive.
function displayStripColors(rgb){
 for(var i=0;i<rgb.length;i+=3){
  var peak=Math.max(rgb[i],rgb[i+1],rgb[i+2]);
  if(!peak||peak===255)continue;
  var gain=255*Math.pow(peak/255,1/2.2)/peak;
  for(var k=i;k<i+3;k++)rgb[k]=Math.round(rgb[k]*gain);
 }
}
// Convert LED drive levels into display colors. Saved white is the visual
// reference while the user edits direct gains. Never modify the helper frame.
function relativeToWhite(rgb,white){
 var red=white.Red?100/white.Red:0, green=white.Green?100/white.Green:0, blue=white.Blue?100/white.Blue:0;
 for(var i=0;i<rgb.length;i+=3){
  var r=rgb[i]*red,g=rgb[i+1]*green,b=rgb[i+2]*blue;
  var scale=255/Math.max(255,r,g,b);
  rgb[i]=Math.round(r*scale);rgb[i+1]=Math.round(g*scale);rgb[i+2]=Math.round(b*scale);
 }
 return rgb;
}
// @if desktop
// The display, wall light and LED tape all share this rectangle. One design
// unit is the same distance in both directions, regardless of aspect ratio.
var glowMargin=12;
function monitorBounds(size){
 var scale=Math.min(320/size.width,240/size.height);
 var w=size.width*scale,h=size.height*scale;
 return {x:200-w/2,y:40,w:w,h:h,bottom:40+h,canvasHeight:Math.ceil(h+102)};
}
function createWallLight(bounds){
// @else
function createWallLight(){
// @end
 var layer=document.createElement('canvas');
// @if desktop
 var left=bounds.x-4,right=400-left,top=bounds.y-4,bottom=bounds.bottom+4;
 var spanX=right-left,spanY=bottom-top;
 var margin=glowMargin,wallWidth=400+2*margin,wallHeight=bounds.canvasHeight+2*margin;
 layer.width=Math.ceil(wallWidth*.45);layer.height=Math.ceil(wallHeight*.45);
// @else
 layer.width=120;layer.height=82;
// @end
 var ctx=layer.getContext('2d'),image=ctx.createImageData(layer.width,layer.height);
// @if desktop
 var pixels=[],sources=[],weights=[],ends=[],offsets=new Int32Array(48);
// @else
 var pixels=[],sources=[],weights=[],ends=[],offsets=new Int32Array(48);
// @end
 var lastFrame,lastLayout,lastLive,lastWhite;
 var lengths=[16,8,16,8];
 for(var y=0;y<layer.height;y++)for(var x=0;x<layer.width;x++){
// @if desktop
  var px=(x+.5)*wallWidth/layer.width-margin,py=(y+.5)*wallHeight/layer.height-margin;
  if(px>left+5&&px<right-5&&py>top+5&&py<bottom-5)continue;
// @else
  var px=(x+.5)*400/layer.width,py=(y+.5)*274/layer.height;
  if(px>44&&px<356&&py>40&&py<214)continue;
// @end
  // Fade around the bezel, including rounded corners, before the canvas boundary.
// @if desktop
  var gapX=Math.max(left-px,px-right,0),gapY=Math.max(top-py,py-bottom,0);
// @else
  var gapX=Math.max(38-px,px-362,0),gapY=Math.max(34-py,py-220,0);
// @end
  var distance=Math.sqrt(gapX*gapX+gapY*gapY);
// @if desktop
  // Color depends on the nearby LEDs. Brightness depends only on distance
  // to the bezel so short ultrawide edges cannot accumulate a longer halo.
  if(distance>=46)continue;
  var fade=Math.min(1,(46-distance)/18);
  fade=fade*fade*(3-2*fade)*(.62*Math.exp(-distance*distance/168)+.33*Math.exp(-distance*distance/850));
// @else
  if(distance>=32)continue;
  var fade=Math.min(1,(32-distance)/22);
  fade=fade*fade*(3-2*fade);
// @end
  var first=sources.length,sum=0;
  for(var side=0;side<4;side++){
   var n=lengths[side];
   for(var j=0;j<n;j++){
    var t=(j+.5)/n;
// @if desktop
    var dx=px-[left+spanX*t,right,right-spanX*t,left][side];
    var dy=py-[top,top+spanY*t,bottom,bottom-spanY*t][side];
// @else
    var dx=px-[38+324*t,362,362-324*t,38][side];
    var dy=py-[34,34+186*t,220,220-186*t][side];
// @end
    if(side%2){var tmp=dx;dx=dy;dy=tmp;}
// @if desktop
    if(Math.abs(dx)>78||Math.abs(dy)>48)continue;
// @else
    if(Math.abs(dx)>66||Math.abs(dy)>36)continue;
// @end
    var w=.34*Math.exp(-dx*dx/610-dy*dy/130)+.13*Math.exp(-dx*dx/1150-dy*dy/570);
// @if desktop
    w*=(side%2?spanY:spanX)/n;
    if(w<.001)continue;
// @else
    if(w<.002)continue;
// @end
    sources.push([0,16,24,40][side]+j);weights.push(w);sum+=w;
   }
  }
  if(sum){
// @if desktop
   for(var k=first;k<weights.length;k++)weights[k]*=fade/sum;
// @else
   for(var k=first;k<weights.length;k++)weights[k]*=fade/Math.max(1,sum/.93);
// @end
   pixels.push(4*(y*layer.width+x));ends.push(sources.length);
  }
 }
 var ids=new Uint8Array(sources),mix=new Float32Array(weights),rgb=new Uint8Array(144);
 return function(c,frame,v,live){
  if(!frame)return;
  var counts=[v.TopCount,v.RightCount,v.BottomCount,v.LeftCount];
// @if desktop
  var exact=live&&objectFrame.length===3*counts.reduce((a,b)=>a+b,0)&&objectFrame.length>0;
  if(exact)frame=objectFrame;
  var layout=counts.concat([exact,v.StartCorner,v.Direction,v.Offset,v.CornerGap,JSON.stringify(v.Segments)]).join('/');
// @else
  var layout=counts.concat([v.StartCorner,v.Direction,v.Offset,v.CornerGap]).join('/');
// @end
  if(layout!==lastLayout){
   var total=counts.reduce(function(a,b){return a+b;},0);
   if(!total)return;
   var corner=['top-left','top-right','bottom-right','bottom-left'].indexOf(v.StartCorner);
   var start=counts.slice(0,corner).reduce(function(a,b){return a+b;},0)+v.Offset;
   var base=0,pos=0;
   counts.forEach(function(count,side){
    var n=lengths[side];
    for(var j=0;j<n;j++){
     var gap=v.CornerGap||0,local=Math.floor((j+.5)*(count+2*gap)/n-gap);
     var logical=base+local;
     var index=v.Direction==='reverse'?start-1-logical:logical-start;
// @if desktop
     var assigned=v.Segments?.some(s=>s.edge===sides[side]&&(side>=2?count-local:local+1)>=s.start&&(side>=2?count-local:local+1)<s.start+s.count);
     var led=(index%total+total)%total;
     offsets[pos++]=!assigned&&local>=0&&local<count?3*(exact?led:previewSlot(led,total)):-1;
// @else
     offsets[pos++]=local>=0&&local<count?3*previewSlot((index%total+total)%total,total):255;
// @end
    }
    base+=count;
   });
   lastLayout=layout;lastFrame=null;
  }
  var whiteKey=live?[saved.Red,saved.Green,saved.Blue].join('/'):'';
  if(lastFrame!==frame||lastLive!==live||lastWhite!==whiteKey){
   lastWhite=whiteKey;
   for(var channel=0;channel<144;channel++){
    var offset=offsets[Math.floor(channel/3)];
// @if desktop
    rgb[channel]=offset<0?0:frame.charCodeAt(offset+channel%3);
// @else
    rgb[channel]=offset===255?0:frame.charCodeAt(offset+channel%3);
// @end
   }
   if(live)displayStripColors(relativeToWhite(rgb,saved));
   lastLive=live;
   var data=image.data,k=0;
   for(var i=0;i<pixels.length;i++){
    var r=0,g=0,b=0;
    for(;k<ends[i];k++){
     var p=3*ids[k],w=mix[k];
     r+=rgb[p]*w;g+=rgb[p+1]*w;b+=rgb[p+2]*w;
    }
    var a=Math.max(r,g,b),out=pixels[i],scale=a?255/a:0;
    data[out]=r*scale;data[out+1]=g*scale;data[out+2]=b*scale;data[out+3]=a;
   }
   ctx.putImageData(image,0,0);lastFrame=frame;
  }
// @if desktop
  c.save();c.imageSmoothingEnabled=true;c.drawImage(layer,-margin,-margin,wallWidth,wallHeight);c.restore();
  return rgb;
// @else
  c.save();c.imageSmoothingEnabled=true;c.drawImage(layer,0,0,400,274);c.restore();
// @end
 };
}
// Mirror Tuning.Correct for the draft preview without sending settings to WLED.
