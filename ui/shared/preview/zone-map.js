var sampleFrame='',sampleSpots=false,sampleMap=null;
function buildSampleMap(n,spots){
 var counts=spots?(n===16?[5,3,5,3]:[n/4,n/4,n/4,n/4]):[172,97,172,97];
 var points=[],side=0,start=0;
 for(var z=0;z<n;z++){
  var id=spots?z:Math.floor(z*538/n);
  while(side<3&&id>=start+counts[side])start+=counts[side++];
  var t=(id-start+.5)/counts[side];
  points.push([[64*t,0],[64,36*t],[64*(1-t),36],[0,36*(1-t)]][side]);
 }
 // Cache radial weights. The farther inside the screen, the wider the blend.
 var canvas=document.createElement('canvas');
 canvas.width=64;canvas.height=36;
 var ctx=canvas.getContext('2d'),image=ctx.createImageData(64,36);
 var offsets=[0],indices=[],weights=[];
 for(var y=0;y<36;y++)for(var x=0;x<64;x++){
  var depth=Math.min(x,63-x,y,35-y)+.5;
  var radius=3+depth*2.6+160/n,sum=0;
  for(var i=0;i<n;i++){
   var dx=x+.5-points[i][0],dy=y+.5-points[i][1];
   var q=1-(dx*dx+dy*dy)/(radius*radius);
   if(q<=0)continue;
   var weight=q*q*q;
   indices.push(3*i);weights.push(weight);sum+=weight;
  }
  for(var j=offsets[offsets.length-1];j<weights.length;j++)weights[j]/=sum;
  offsets.push(weights.length);
  image.data[4*(y*64+x)+3]=255;
 }
 return {n:n,spots:spots,canvas:canvas,ctx:ctx,image:image,points:points,
  offsets:offsets,indices:new Uint16Array(indices),weights:new Float32Array(weights),rgb:new Uint8Array(n*3)};
}
function drawSampleFrame(c,x,y,w,h){
 var n=sampleFrame.length/3;
 if(!n)return;
 if(!sampleMap||sampleMap.n!==n||sampleMap.spots!==sampleSpots)sampleMap=buildSampleMap(n,sampleSpots);
 var m=sampleMap,rgb=m.rgb,data=m.image.data;
 for(var i=0;i<rgb.length;i++)rgb[i]=sampleFrame.charCodeAt(i);
 for(var p=0;p<64*36;p++){
  var r=0,g=0,b=0;
  for(var j=m.offsets[p];j<m.offsets[p+1];j++){
   var k=m.indices[j],a=m.weights[j];
   r+=rgb[k]*a;g+=rgb[k+1]*a;b+=rgb[k+2]*a;
  }
  data[4*p]=r;data[4*p+1]=g;data[4*p+2]=b;
 }
 m.ctx.putImageData(m.image,0,0);
 c.save();c.translate(x,y);c.imageSmoothingEnabled=true;
 c.drawImage(m.canvas,0,0,w,h);
 // Keep individual readings visible in a narrow rim without projecting them across the screen.
 for(var z=0;z<n;z++){
  var pt=m.points[z],sx=pt[0]*w/64,sy=pt[1]*h/36;
  c.fillStyle='rgb('+rgb[3*z]+','+rgb[3*z+1]+','+rgb[3*z+2]+')';
  c.fillRect(Math.min(w-1.5,Math.max(0,sx-.75)),Math.min(h-1.5,Math.max(0,sy-.75)),1.5,1.5);
 }
 c.restore();
}
function receiveZoneSamples(data){
 try{sampleFrame=atob(data.samples||'');}catch(e){sampleFrame='';}
 sampleSpots=!!data.sampler;
 if(sampleFrame.length%3||sampleFrame.length>538*3||(sampleSpots&&[12,24,48].indexOf(sampleFrame.length)<0))sampleFrame='';
}
