var edgeSession=null,edgeImage=null;
function previewRgb(v,r,g,b,primary){
 var hi=Math.max(r,g,b),lo=Math.min(r,g,b);
 if(hi<=v.Black)return [0,0,0];
 var y=(54*r+183*g+19*b)/256,amount=primary?1:v.Saturation/100;
 if(amount>1&&hi>lo)amount=Math.min(amount,(255-y)/(hi-y),y/(y-lo));
 function channel(value,gain){
  var sample=Math.round(y+(value-y)*amount);
  return 255*Math.pow(sample/255,v.Gamma/100)*v.Brightness*gain/10000;
 }
 var gains=[v.Red,v.Green,v.Blue];
 var rgb=[channel(r,gains[0]),channel(g,gains[1]),channel(b,gains[2])];
 var peak=Math.max.apply(null,rgb);
 var scale=peak>220&&Math.max.apply(null,gains)>100?(255-1225/(peak-185))/peak:1;
 return relativeToWhite(rgb.map(function(x){return x*scale;}),saved);
}
// @if desktop
function referenceGray(nits,reference,curve){
 var light=nits/Math.max(1,reference),knee=curve==='detail'?.4:curve==='clip'?1:.75;
 var x=light<=knee?light:1-(1-knee)*(1-knee)/(light+1-2*knee);
 return Math.round(255*(x<=.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-.055));
// @else
function referenceGray(nits,reference){
 var light=nits/Math.max(1,reference);
 return Math.round(255*Math.pow(light<=.8?light:1-.04/(light-.6),1/2.4));
// @end
}
// The example starts as RGB artwork. Convert to limited-range video samples
// before applying the same four-read rules as Colour.AggregateSamples.
function previewYuv(rgb){
 var r=rgb[0],g=rgb[1],b=rgb[2];
 return [16+Math.round(.183*r+.614*g+.062*b),128+Math.round(-.101*r-.339*g+.44*b),128+Math.round(.44*r-.399*g-.041*b)];
}
function chooseSample(list,method,native){
 function score(a){
  if(method==='highlight')return native?a[0]:54*a[0]+183*a[1]+19*a[2];
  return native?(a[1]-128)*(a[1]-128)+(a[2]-128)*(a[2]-128):Math.max.apply(null,a)-Math.min.apply(null,a);
 }
 return list.reduce(function(a,b){return score(b)>score(a)?b:a;});
}
function zoneSum(list,method){
 var pick=method==='inner'?list[3]:method==='accent'||method==='highlight'?chooseSample(list,method,true):null;
 if(pick)return pick.map(function(x){return 4*x;});
 var sum=[0,0,0];
 list.forEach(function(a){for(var k=0;k<3;k++)sum[k]+=a[k];});
 if(method==='average'){
  for(var i=0;i<4;i++){
   var odd=list[i],u=4*odd[1]-sum[1],v=4*odd[2]-sum[2];
   if(u*u+v*v<9*32*32)continue;
   var a=list[(i+1)%4],b=list[(i+2)%4],c=list[(i+3)%4];
   if(Math.max(a[1],b[1],c[1])-Math.min(a[1],b[1],c[1])>12||
      Math.max(a[2],b[2],c[2])-Math.min(a[2],b[2],c[2])>12)continue;
   return sum.map(function(x,k){return Math.floor((4*(x-odd[k])+1)/3);});
  }
 }
 if(method!=='weighted'&&method!=='median')return sum;
 return sum.map(function(x,k){
  var a=list[0][k],b=list[1][k],c=list[2][k],d=list[3][k];
  if(method==='weighted')return 4*Math.floor((4*a+3*b+2*c+d+5)/10);
  return 4*Math.floor((x-Math.min(a,b,c,d)-Math.max(a,b,c,d)+1)/2);
 });
}
// Match EdgeProjection in the helper, using the illustrative frame.
function projectEdge(rows,pos,v){
 var length=rows[0].length,d=v.ExtensionDistance,best=Infinity,shift=0,base=0;
 function clamp(i){return Math.max(0,Math.min(length-1,i));}
 function diff(a,b){return Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])+Math.abs(a[2]-b[2]);}
 if(d)for(var s=-6;s<=6;s+=2){
  var cost=6*Math.abs(s);
  for(var j=-d-4;j<=d+4;j+=2){
   var x=pos+j;
   if(x<0||x>=length)continue;
   cost+=diff(rows[0][x],rows[1][clamp(x+s)])+diff(rows[0][x],rows[2][clamp(x+2*s)]);
  }
  if(!s)base=cost;
  if(cost<best){best=cost;shift=s;}
 }
 var confidence=base<48?0:Math.min(1,2*(base-best)/base);
 var center=clamp(pos+Math.round(shift*d*confidence/6)),a=rows[0][center];
 function signal(p){return p[0]-16+Math.abs(p[1]-128)+Math.abs(p[2]-128);}
 if(v.Footprint&&signal(a)>24){
  var limit=2*v.Footprint+7,left=limit,right=limit;
  for(var i=1;i<limit;i++){
   if(left===limit&&signal(rows[0][clamp(center-i)])<=14)left=i;
   if(right===limit&&signal(rows[0][clamp(center+i)])<=14)right=i;
  }
  var trim=Math.min(v.Footprint,Math.floor((left+right-7)/2));
  if(Math.min(left,right)<=trim&&center>=3&&center<length-3)return {center:center,shift:shift*confidence,sum:[64,512,512]};
 }
 var radius=Math.round(v.LightDiffusion*.18),sum=[0,0,0],total=0;
 for(var k=-radius;k<=radius;k++){
  var b=rows[0][clamp(center+k)];
  var weight=(radius+1-Math.abs(k))*(1-v.EdgeDefinition*.01*Math.min(1,diff(a,b)/96));
  for(var c=0;c<3;c++)sum[c]+=weight*b[c];
  total+=weight;
 }
 return {center:center,shift:shift*confidence,sum:sum.map(function(value){return 4*Math.round(value/total);})};
}
function zoneRgb(sum){
 var l=298*(sum[0]-64),u=sum[1]-512,v=sum[2]-512;
 return [l+459*v,l-55*u-136*v,l+541*u].map(function(x){return Math.max(0,Math.min(255,(x+512)>>10));});
}
function samplerEdge(spots,n,blend){
 var result=[];
 for(var i=0;i<n;i++){
  var pos=blend?Math.max(0,Math.min(spots.length-1,(i+.5)*spots.length/n-.5)):Math.floor(i*spots.length/n);
  var j=Math.floor(pos),t=pos-j;
  if(!t){result.push(spots[j]);continue;}
  result.push(spots[j].map(function(x,k){
   var value=x*(1-t)+spots[j+1][k]*t,low=Math.floor(value);
   return value-low===.5&&low%2===0?low:Math.round(value);
  }));
 }
 return result;
}
function edgeColor(colors,method,sampler){
 if(method==='side')return [0,1,2].map(function(k){
  return Math.round(colors.reduce(function(sum,rgb){return sum+rgb[k];},0)/colors.length);
 });
 if(sampler&&(method==='accent'||method==='highlight'))return chooseSample(colors,method,false);
 return null;
}
var zoneLayout='';
// @if desktop
function closeEdges(){
 if(edgeSession){
  edgeSession.close();
  cancelAnimationFrame(edgeSession.paint);
 }
 edgeSession=edgeImage=null;
}
function edgePreviewRects(frame,bounds){
 var {x,y,w,h}=bounds;
 var d=frame.band*w/frame.width;
 return [[x,y,w,d],[x+w-d,y,d,h],[x,y+h-d,w,d],[x,y,d,h]];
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
   if(!frame){edgeImage=null;guideArt();return;}
   var same=edgeImage&&frame.width===edgeImage.width&&frame.height===edgeImage.height&&
    frame.band===edgeImage.band&&frame.edges.every(function(data,i){return !!data===!!edgeImage.edges[i];});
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
 if(edgeSession)closeEdges();
 else streamEdges();
 guideArt();
};
document.addEventListener('visibilitychange',function(){
 if(document.hidden&&edgeSession){closeEdges();guideArt();}
});
// @end
el('zoneIndex').oninput=function(){guideArt();};
el('zoneInspect').ontoggle=function(){if(activeGroup==='Capture')guideArt();};
