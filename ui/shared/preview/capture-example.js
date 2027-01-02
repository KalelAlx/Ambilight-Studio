 function captureExample(v,source){
  var density=source.density;
  var model=captureLayout(v,saved.Leds,captureInfo.hdr);
  var sampler=model.sampler,hybrid=model.hybrid,hdr=model.hdr,zones=model.zones,probes=model.probes;
  var count=sampler?probes:zones,selector=el('zoneIndex');
  var layout=[sampler,hybrid,count].join('/');
  if(layout!==zoneLayout){
   selector.max=String(count+(hybrid?4:0));selector.value='1';zoneLayout=layout;
  }
  var inspecting=!guiding&&el('zoneInspect').open;
  var selected=Number(selector.value)-1,focus=[],selectedEdge=0,selectedColor;
  var probeSelected=hybrid&&selected>=count;
  var dims=source.size;
  var pw=dims.width,ph=dims.height;
  var cropX=v.Bars?captureInfo.columns||0:0;
  var cropY=v.Bars?captureInfo.rows||0:0;
  var left=Math.round(pw*Math.min(source.cropLimit,cropX)),top=Math.round(ph*Math.min(source.cropLimit,cropY));
  var dx=W*(sampler?cropX:left/pw),dy=H*(sampler?cropY:top/ph);
  var w=W-2*dx,h=H-2*dy;
  var artKey=[W,H,density,hdr].join('/');
  if(!captureArt||captureArt.key!==artKey)captureArt=paintScene();
  var art=captureArt.canvas,pixels=captureArt.pixels;
  function paintScene(){
   // Keep the demonstration colors stable across UI themes. Zone probes
   // and black-bar detection use the very same pixels as the illustration.
   var art=document.createElement('canvas');
   art.width=Math.ceil(W*density);art.height=Math.ceil(H*density);
   var g=art.getContext('2d');g.scale(density,density);
   glassFolds(g,W,H,['#4bfde2','#3982eb','#855aff','#ff89ab',hdr?'#fff2be':'#ffb477']);
   return {canvas:art,key:artKey,pixels:g.getImageData(0,0,art.width,art.height).data};
  }
  var frame='',nativeColors=[],markers=[],edges=[];
  var lengths=[172,97,172,97],starts=[0,172,269,441],mode=v.SampleMode;
  function xy(side,t,d){return [[w*t,d],[w-d,h*t],[w*(1-t),h-d],[d,h*(1-t)]][side];}
  function sample(point){
   var pt=[dx+point[0],dy+point[1]];
   var p=4*(Math.min(art.height-1,Math.floor(pt[1]*density))*art.width+Math.min(art.width-1,Math.floor(pt[0]*density)));
   return [pixels[p],pixels[p+1],pixels[p+2]];
  }
  // Mirror Colour.cs: integer plane coordinates, then four inward reads per zone.
  var depth=Math.max(0,Math.min(48,v.Depth)),width=pw-2*left,height=ph-2*top;
  var edgeRows=[],extension=mode==='extension'&&!sampler;
  function edgePoint(side,i,d){
   var x=[i,width-1-d,width-1-i,d][side],y=[d,i,height-1-d,height-1-i][side];
   return [(x+.5)*W/pw,(y+.5)*H/ph];
  }
  if(!sampler)for(var z=0;z<zones;z++){
   var id=Math.floor(z*538/zones),edge=id<172?0:id<269?1:id<441?2:3;
   var along=Math.floor((id-starts[edge]+.5)*(edge%2?height:width)/lengths[edge]);
   if(extension){
    var length=edge%2?height:width;
    if(!edgeRows[edge])edgeRows[edge]=[1,7,13].map(function(distance){
     var row=[];
     for(var i=0;i<length;i++)row.push(previewYuv(sample(edgePoint(edge,i,distance))));
     return row;
    });
    var projected=projectEdge(edgeRows[edge],along,v);
    nativeColors.push(zoneRgb(projected.sum));
    if(inspecting&&z===selected){
     selectedEdge=edge;
     focus.push(edgePoint(edge,projected.center,1));
     focus.push(edgePoint(edge,Math.max(0,Math.min(length-1,projected.center+2*projected.shift)),13));
    }
    continue;
   }
   var reads=[];
   for(var k=0;k<4;k++){
    var d=source.depth(k,depth,edge%2?left:top,edge%2?pw/960:ph/540);
    var x=[along,width-1-d,width-1-along,d][edge];
    var y=[d,along,height-1-d,height-1-along][edge];
    var point=[(x+.5)*W/pw,(y+.5)*H/ph];
    if(inspecting&&z===selected&&(mode!=='inner'||k===3)){
     selectedEdge=edge;
     focus.push(point);
    }
    reads.push(previewYuv(sample(point)));
   }
   nativeColors.push(zoneRgb(zoneSum(reads,mode)));
  }
  [16,8,16,8].forEach(function(size,side){
   var colors=[],spots=probes===16?(side%2?[.15,.5,.85]:[.1,.3,.5,.7,.9]):probes===8?(side%2?[.15,.85]:[.3,.7]):[.5];
   if(probes)spots.forEach(function(t){
    var pt=xy(side,t,.02*(side%2?w:h));
    if(inspecting&&(sampler||probeSelected)&&markers.length===(probeSelected?selected-count:selected)){
     selectedEdge=side;focus.push(pt);selectedColor=sample(pt);
    }
    markers.push(pt);
    if(sampler)colors.push(sample(pt));
   });
   if(!sampler)for(var j=0;j<lengths[side];j++){
    colors.push(nativeColors[Math.floor((starts[side]+j)*zones/538)]);
   }
   if(sampler)colors=samplerEdge(colors,lengths[side],v.InterpolateSampler);
   var uniform=edgeColor(colors,mode,sampler);
   if(inspecting&&!probeSelected&&selectedEdge===side&&focus.length)selectedColor=uniform||(sampler?selectedColor:nativeColors[selected]);
   edges.push(uniform?[uniform]:colors);
   for(var i=0;i<size;i++){
    // Integrate the complete edge into the lower-resolution glow. No zone is skipped.
    var start=i*colors.length/size,end=(i+1)*colors.length/size,ink=[0,0,0];
    for(var slot=Math.floor(start);slot<end;slot++){
     var weight=(Math.min(slot+1,end)-Math.max(slot,start))/(end-start);
     for(var channel=0;channel<3;channel++)ink[channel]+=(uniform||colors[slot])[channel]*weight;
    }
    frame+=String.fromCharCode.apply(null,ink.map(Math.round));
   }
  });
  if(inspecting&&selectedColor){
   var edgeName=['Top','Right','Bottom','Left'][selectedEdge];
   el('zoneReadout').textContent=(probeSelected?'Probe '+(selected-count+1)+' of 4':'Zone '+(selected+1)+' of '+count)+' · '+edgeName+' · RGB '+selectedColor.join(' ');
   el('zoneSwatch').style.backgroundColor='rgb('+selectedColor.join(',')+')';
   el('zoneHint').textContent=probeSelected?'Hybrid motion reference · Illustrated color':sampler?(mode==='side'||mode==='accent'||mode==='highlight'?'Selected edge color':'Sample before blending'):
    (mode==='side'?'Edge average':'Zone color')+' · '+(extension?'Projected edge':mode==='inner'||depth===0?'One position':'Four reads')+' · '+pw+' × '+ph;
  }
  return {frame:frame,draw:function(){
   c.translate(X,Y);c.drawImage(art,0,0,art.width/density,art.height/density);
   // Only shade margins actually detected on the display. Never shrink the artwork.
   if(dx||dy){
    c.beginPath();c.rect(0,0,W,H);c.rect(dx,dy,w,h);
    c.fillStyle='#0b081b99';c.fill('evenodd');
   }
   c.translate(dx,dy);
   c.beginPath();c.rect(0,0,w,h);c.clip();
   if(!sampler){
    // Show the footprint up to the deepest of the four native reads.
    var u=source.reach(extension,depth,left,pw/960)*W/pw;
    var b=source.reach(extension,depth,top,ph/540)*H/ph;
    if(mode!=='inner'){
     c.beginPath();c.rect(0,0,w,h);c.rect(u,b,w-2*u,h-2*b);
     c.fillStyle='#bdedff32';c.fill('evenodd');
    }
    c.lineWidth=1;c.strokeStyle=mode==='inner'?'#e0fbffdf':'#e0fbff91';
    c.strokeRect(u,b,w-2*u,h-2*b);
   }
   // A continuous rim shows the same selected colors that feed the wall glow.
   edges.forEach(function(colors,side){
    var from=xy(side,0,0),to=xy(side,1,0);
    var rim=c.createLinearGradient(from[0],from[1],to[0],to[1]);
    // Keep hard transitions where the helper repeats one measured color.
    for(var i=0;i<colors.length;){
     var start=i,ink=colors[i++];
     while(i<colors.length&&colors[i]===ink)i++;
     var css='rgb('+ink.join(',')+')';
     rim.addColorStop(start/colors.length,css);
     rim.addColorStop(i/colors.length,css);
    }
    c.beginPath();c.moveTo(from[0],from[1]);c.lineTo(to[0],to[1]);
    c.lineWidth=4;c.strokeStyle=rim;c.stroke();
   });
   // Separate actual output runs at every zone boundary, even for equal colors.
   c.lineWidth=.5;c.strokeStyle='#100d2299';c.beginPath();
   for(var e=0;e<4;e++){
    var len=lengths[e],n=sampler?(probes===16?(e%2?3:5):probes/4):0;
    for(var j=1;j<len;j++){
     var split=sampler?Math.floor(j*n/len)!==Math.floor((j-1)*n/len):
      Math.floor((starts[e]+j)*zones/538)!==Math.floor((starts[e]+j-1)*zones/538);
     if(!split)continue;
     var outer=xy(e,j/len,0),inside=xy(e,j/len,2);
     c.moveTo(outer[0],outer[1]);c.lineTo(inside[0],inside[1]);
    }
   }
   c.stroke();
   var order=v.InterleaveSampler||hybrid?(probes===16?[2,10,6,14,0,8,4,12,5,13,1,9,7,15,3,11]:probes===8?[0,4,2,6,1,5,3,7]:[0,2,1,3]):null;
   markers.forEach(function(pt,i){
    var x=pt[0],y=pt[1];
    var first=(order?order.indexOf(i):i)<2;
    dot(x,y,first?6:5,'#ffffff32');
    dot(x,y,first?4.5:3.5,'#ffffffeb');
    var px=4*(Math.floor(density*(dy+y))*art.width+Math.floor(density*(dx+x)));
    dot(x,y,first?3:2.2,'rgb('+pixels[px]+','+pixels[px+1]+','+pixels[px+2]+')');
   });
   if(inspecting&&focus.length){
    var p=focus[0],q=focus[focus.length-1];
    c.lineCap='round';
    c.beginPath();c.moveTo(p[0],p[1]);c.lineTo(q[0],q[1]);
    c.strokeStyle='#110d20';c.lineWidth=6;c.stroke();
    c.strokeStyle='#fff';c.lineWidth=3;c.stroke();
    dot(q[0],q[1],3,'#fff');dot(q[0],q[1],1.8,'#271c39');
   }
  },caption:sampler?source.sampler:hybrid?'Hybrid':'Full picture',
  detail:(sampler?probes+' zones · '+(v.InterleaveSampler?'Interleaved':'Clockwise')+' · '+(v.InterpolateSampler&&probes>4?'Blended':'Discrete')+' · '+inputs.SamplerSpeed.field.options[v.SamplerSpeed]:
    zones+' zones · '+(extension?v.ExtensionDistance+' px extension':v.Depth+' px')+' · '+(hdr?source.hdr:v.Hdr==='auto'&&captureInfo.hdr===null?source.follow:'SDR')+(hybrid?' · 4 probes':'')+source.extra)+
    ' · '+(sampler?(probes===4?'One zone per side':mode==='accent'?'Most colorful per side':mode==='highlight'?'Brightest per side':mode==='side'?'One color per side':'Per zone'):inputs.SampleMode.main.selectedOptions[0].textContent)+' · '+(v.Bars?'Automatic black bar detection':'Black bar detection off')};
 }
