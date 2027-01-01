function guideArt(){
 if(!fields.length)return;
 fullscreenGradient();
 var group=guiding?guidePage().groups[0]:activeGroup;
 var canPreview=group==='Capture'&&!guiding;
 if(!canPreview&&edgeSession)closeEdges();
 if(el('liveControls'))el('liveControls').hidden=!canPreview;
 el('zoneInspect').hidden=!canPreview||!!edgeSession;
 if(canPreview){
  el('liveEdges').textContent=edgeSession?'Show illustration':'Show live edges';
  el('liveEdges').setAttribute('aria-pressed',String(!!edgeSession));
  el('edgePrivacy').textContent=(sourceMode==='chrome'?
   'Chrome shares the selected surface. Only enabled edges are sent to Studio.':
   'macOS sends only enabled edges to Studio.')+' Black-bar detection uses only these strips. Narrow strips move to the detected picture boundary.';
 }
 el('calStart').hidden=guiding||group!=='Color'||!!step;
 var editing=sceneActive(),layout=editing?parts:activeGroup==='Lighting'&&!guiding?saved.Segments:null;
 var arranged=!!layout?.length;
 var desktop=arranged&&layout.some(s=>s.icon==='Desk');
 var mountMode=mountDraft||saved.MonitorMount||'auto';
 var deskLayout=group==='Strip'?parts.some(s=>s.icon==='Desk'):desktop;
 var withStand=mountMode==='auto'?!deskLayout:mountMode==='stand';
 mount.hidden=guiding||group!=='Strip';
 if(!mount.hidden&&mount.dataset.mode!==(withStand?'stand':'floating')){
  mount.dataset.mode=withStand?'stand':'floating';
  mount.setAttribute('aria-pressed',String(withStand));
  mount.querySelector('span').textContent=withStand?'With stand':'Floating';
  mount.title=withStand?'Switch to floating display':'Show monitor stand';
 }
 document.body.classList.toggle('arranging',editing);
 var art=el('guideArt');
 if(!editing&&art.onpointerdown){
  art.onpointerdown=art.onpointermove=art.onlostpointercapture=null;
  dragPart=null;
 }
 var review=showsOutput(),v=review&&!step?saved:values();
 function swatch(r,g,b,primary){return 'rgb('+previewRgb(v,r,g,b,primary).join(',')+')';}
 el('guideArt').setAttribute('aria-label','Setup illustration');
 var c=el('guideArt').getContext('2d'),caption='',detail='';
 var size=edgeImage||sourceSize(),bounds=monitorBounds(size);
 var X=bounds.x,Y=bounds.y,W=bounds.w,H=bounds.h,B=bounds.bottom,C=Y+H/2;
 var physical=arranged&&layout.some(s=>s.icon==='Desk'||s.icon==='Speaker')?sceneScale(v,layout,W,H):null;
 var zoom=physical?physical.zoom:1;
 var density=Math.max(3,Math.ceil(devicePixelRatio));
 var margin=arranged?80:glowMargin,upper=arranged?24:margin;
 var canvasWidth=400+2*margin,canvasHeight=desktop?Math.max(224,Math.ceil((H*zoom+98)/.84),physical.minHeight):arranged?Math.max(310,Math.ceil(H*zoom+160),physical?.minHeight||0):bounds.canvasHeight+2*margin;
 if(pillPreview)art.classList.toggle('monitorOnly',!desktop);
 if(pillPreview&&!desktop){
  // Reserve the full bezel and halo on every side before fitting the canvas.
  var halo=Y+glowMargin;
  margin=physical?80:glowMargin;
  upper=halo-Y;
  canvasWidth=400+2*margin;
  canvasHeight=Math.ceil(Math.max(H*zoom+2*halo,physical?.minHeight||0));
 }
 if(c.canvas.width!==canvasWidth*density||c.canvas.height!==canvasHeight*density)
  el('tvFrame').style.setProperty('--monitor-ratio',String(canvasWidth/canvasHeight));
 if(c.canvas.width!==canvasWidth*density)c.canvas.width=canvasWidth*density;
 if(c.canvas.height!==canvasHeight*density)c.canvas.height=canvasHeight*density;
 c.setTransform(density,0,0,density,margin*density,upper*density);
 c.clearRect(-margin,-upper,canvasWidth,canvasHeight);
 if(physical){
  c.save();
  c.translate(200,desktop?canvasHeight*.84-58-H*zoom:Y);
  c.scale(zoom,zoom);c.translate(-200,-Y);
 }
 el('calStart').style.top=el('edgeCalibrate').style.top=(100*(C+margin)/canvasHeight)+'%';
 function box(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h);}
 function gradient(colors){
  var g=c.createLinearGradient(X,Y,X+W,B);
  colors.forEach(function(color,i){g.addColorStop(i/(colors.length-1),color);});return g;
 }
 function label(text,x,y,points,color,maxWidth){
  c.save();c.textAlign='center';c.textBaseline='middle';c.fillStyle=color||'#f8f5ff';
  var limit=maxWidth||W-14;
  c.font='600 '+points+'px system-ui';
  var measured=c.measureText(text).width;
  if(measured>limit)c.font='600 '+(points*limit/measured)+'px system-ui';
  c.fillText(text,x,y);c.restore();
 }
 function dot(x,y,r,color){c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill();}
 var screen=gradient([previewTheme.base,'#080912',previewTheme.base]);
 var lighting=group==='Lighting',capture=group==='Capture',audio=group==='Mac audio',color=group==='Color';
 // Sample the glass illustration once per settings change, never the display framebuffer.
 var scene=capture&&!edgeSession?captureExample(v):null;
 function captureExample(v){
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
  var dims=scaledSize(sourceSize(),v.CaptureScale);
  var pw=dims.width,ph=dims.height;
  var cropX=v.Bars?captureInfo.columns||0:0;
  var cropY=v.Bars?captureInfo.rows||0:0;
  var left=Math.round(pw*cropX),top=Math.round(ph*cropY);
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
    var available=Math.max(1,depth-(edge%2?left:top));
    var d=Math.round(k*(available-1)/3);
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
    var reach=extension?14:Math.max(1,depth);
    var u=Math.max(1,reach-left)*W/pw,b=Math.max(1,reach-top)*H/ph;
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
  },caption:sampler?'display sampler':hybrid?'Hybrid':'Full picture',
  detail:(sampler?probes+' zones · '+(v.InterleaveSampler?'Interleaved':'Clockwise')+' · '+(v.InterpolateSampler&&probes>4?'Blended':'Discrete')+' · '+inputs.SamplerSpeed.field.options[v.SamplerSpeed]:
    zones+' zones · '+(extension?v.ExtensionDistance+' px extension':v.Depth+' px')+' · '+(hdr?'HDR':v.Hdr==='auto'&&captureInfo.hdr===null?'Follow display':'SDR')+(hybrid?' · 4 probes':''))+
    ' · '+(sampler?(probes===4?'One zone per side':mode==='accent'?'Most colorful per side':mode==='highlight'?'Brightest per side':mode==='side'?'One color per side':'Per zone'):inputs.SampleMode.main.selectedOptions[0].textContent)+' · '+(v.Bars?'Automatic black bar detection':'Black bar detection off')};
 }
 function plate(x,y,w,h,r,fill,stroke){
  c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=fill;c.fill();
  if(stroke){c.lineWidth=.7;c.strokeStyle=stroke;c.stroke();}
 }
 var showMeters=false;
 function meters(){
  showMeters=true;
  var stacked=W<225,pad=Math.min(10,H*.085,W*.06),gap=pad*.75;
  var width=stacked?W-pad*2:(W-2*pad-2*gap)/3;
  var height=stacked?(H-2*pad-2*gap)/3:H-pad*2;
  c.save();c.beginPath();c.rect(X,Y,W,H);c.clip();
  var levels=[];
  ['Bass','Mid','Treble'].forEach(function(name,i){
   var x=X+pad+(stacked?0:i*(width+gap)),y=Y+pad+(stacked?i*(height+gap):0);
   var accent=previewTheme.accents[i],series=bandTrail.data[i];
   var level=audioBands?audioBands[i]/255:0;
   var text=audioBands?Math.round(level*100)+'%':'—';
   levels.push(name+' '+text);
   var panel=c.createLinearGradient(x,y,x+width,y+height);
   panel.addColorStop(0,accent+'30');panel.addColorStop(.55,'#ffffff09');panel.addColorStop(1,accent+'16');
   plate(x,y,width,height,Math.min(10,height*.14),panel,accent+'50');
   var inset=Math.min(10,width*.085),head=y+Math.min(height*.2,17);
   var font=Math.min(12,width*.13,height*.18);
   dot(x+inset+2,head,2.25,accent);
   c.textAlign='left';c.textBaseline='middle';c.fillStyle=previewTheme.text;
   c.font='550 '+font+'px system-ui';c.fillText(name,x+inset+9,head,width*.44);
   c.textAlign='right';c.font='600 '+font+'px ui-monospace, monospace';c.fillStyle=accent;
   c.fillText(text,x+width-inset,head,width*.32);
   var bottom=y+height-inset-6,top=head+font,pitch=(width-2*inset)/series.length;
   var ink=c.createLinearGradient(0,top,0,bottom);
   ink.addColorStop(0,'#ffffff');ink.addColorStop(.32,accent);ink.addColorStop(1,accent+'55');
   for(var n=1;n<=3;n++)box(x+inset,bottom-(bottom-top)*n/3,width-inset*2,.5,'#ffffff17');
   for(var k=0;k<series.length;k++){
    var amplitude=Math.max(.8,series[k]/255*(bottom-top));
    box(x+inset+k*pitch,bottom-amplitude,pitch*.68,amplitude,ink);
   }
   var rail=width-inset*2;
   plate(x+inset,bottom+5,rail,2.6,1.3,'#ffffff19');
   if(level)plate(x+inset,bottom+5,level*rail,2.6,1.3,accent);
  });
  c.restore();
  el('guideArt').setAttribute('aria-label',audioBands?levels.join(', '):'Waiting for audio levels');
 }
 function screenIllustration(){
  var colors=mapped?displayPalette(mapped):previewTheme.accents;
  c.save();c.beginPath();c.rect(X,Y,W,H);c.clip();c.translate(X,Y);
  glassFolds(c,W,H,colors);
  c.restore();
  if(desktop){
   label(ratioText(size.width,size.height),200,C,12,'#ffffff',W-12);
   return;
  }
  var width=Math.min(W-16,152),height=Math.min(H-10,activeZones?53:32);
  plate(200-width/2,C-height/2,width,height,12,'#070815b8','#ffffff50');
  label(editing?ratioText(size.width,size.height):modeText,200,activeZones&&!editing?C-10:C,12,'#ffffff',width-12);
  if(activeZones&&!editing)label(zoneText,200,C+9,14,'#ffffff',width-12);
 }
 function illustratedScreen(){
  c.save();c.beginPath();c.rect(X,Y,W,H);c.clip();
  if(group==='Connections'){
   var lineY=C-9,space=Math.min(95,W*.31),chip=Math.min(72,space*.85);
   label('Mac',200-space,lineY,17,previewTheme.text,chip);
   label(v.Protocol.toUpperCase(),200,lineY-8,11,previewTheme.accents[1],space-4);
   for(var i=0;i<6;i++)dot(200+(i-2.5)*space/7,lineY+6,1.75,previewTheme.accents[0]);
   plate(200+space-chip/2,lineY-14,chip,28,8,'#ffffff0d',previewTheme.accents[1]+'88');
   label('WLED',200+space,lineY,13,null,chip-6);
   label(v.Wled||'WLED controller',200,C+20,13,previewTheme.text);
  }else if(color){
   var samples=[[216,54,72],[57,198,114],[60,110,226],[180,180,180],[185,118,80]];
   samples.forEach(function(rgb,i){box(X+W*i/5,Y,W/5+.3,H*.8,swatch.apply(null,rgb));});
   for(var shade=0;shade<158;shade++){
    var level=shade<60?Math.round(shade*.8):Math.round(49+(shade-60)*206/97);
    box(X+W*shade/158,Y+H*.8,W/158+.3,H*.2,swatch(level,level,level));
   }
   if(hdrAvailable(v))[25,50,100,203,400,1000].forEach(function(nits,i){
    var gray=referenceGray(nits,v.Reference,v.HdrCurve);
    box(X+W*i/6,Y,W/6+.3,H*.12,swatch(gray,gray,gray));
   });
  }else if(scene)scene.draw();
  c.restore();
 }
 var mapped,liveGlow=review||audio;
 if(!edgeSession&&(editing||group!=='Strip')&&(!liveGlow||stripFrame)){
  var geometry=W+'/'+H;
  if(!wallLight||wallLight.geometry!==geometry){
   wallLight=createWallLight(bounds);wallLight.geometry=geometry;
  }
  if(desktop&&!stripFrame){
   c.save();c.globalAlpha=.27;
  }
  if(liveGlow||editing&&stripFrame)mapped=wallLight(c,stripFrame,editing?{...v,Segments:parts}:saved,true);
  else {
   var palette=scene?[]:color?['ff6879','6de2aa','639dff','f3ad84']:[1,0,1,2].map(function(i){return previewTheme.accents[i].slice(1);});
   var example=scene?scene.frame:'';
   palette.forEach(function(hex,i){
    var rgb=parseInt(hex,16);
    if(color){
     var adjusted=previewRgb(v,rgb>>16,(rgb>>8)&255,rgb&255);
     rgb=adjusted[0]*65536+adjusted[1]*256+adjusted[2];
    }
    for(var j=0;j<(i%2?8:16);j++)example+=String.fromCharCode(rgb>>16,(rgb>>8)&255,rgb&255);
   });
   wallLight(c,example,{TopCount:16,RightCount:8,BottomCount:16,LeftCount:8,StartCorner:'top-left',Offset:0});
  }
  if(desktop&&!stripFrame)c.restore();
 }
 // Keep the bezel outside the sampled image, even at unusual aspect ratios.
 if(withStand&&!desktop){
  var base=Math.min(105,W*.55),metal=c.createLinearGradient(0,B,0,B+30);
  metal.addColorStop(0,'#141622');metal.addColorStop(.55,'#626477');metal.addColorStop(.9,'#c8cbd5');metal.addColorStop(1,'#4c5164');
  plate(188,B,24,25,2,metal,'#ffffff38');
  box(189,B+5,1,19,'#ffffff42');box(209,B+5,2,19,'#00000030');
  plate(200-base/2,B+23,base,4.8,2.4,metal,'#ffffff50');
  box(203-base/2,B+24,base-6,.65,'#ffffff9a');
 }
 var rim=c.createLinearGradient(X,Y,X+W,B);
 ['#f8f9ff','#797b8d','#292a36','#d2d6e4','#63697e'].forEach(function(col,i){rim.addColorStop(i/4,col);});
 plate(X-4,Y-4,W+8,H+9,5,desktop?'#101526':rim);
 plate(X-3.1,Y-3.1,W+6.2,H+7.2,4.3,'#07080e');
 box(X,Y,W,H,screen);
 plate(193,B+1.6,14,1.3,.65,'#ffffff36');
 dot(X+W-8,B+2.3,.83,stripFrame?previewTheme.accents[0]:'#90929c');
 if(review){
  var selected=lighting&&el('Lighting')?el('Lighting').value:saved.Lighting;
  var outputMode=lighting||!group;
  var zoneText=activeZones+' active zone'+(activeZones===1?'':'s');
  var modeText=captureMode+(activeZones&&audioActive(saved)?' + audio':'');
  var summary=modeText+(activeZones?' · '+zoneText:'');
  caption=previewOnly?'Local preview':stripFrame?'Live strip preview':'Strip preview';
  detail=stripFrame?'Live edges · illustrated screen':previewState;
  if(color&&step){
   var patch=calibrationSteps()[step-1];
   label(patch[0],200,Y+12,13);
   if(patch[4]||patch[1]===4){
    var testRgb=[[160,0,0],[0,160,0],[0,0,160],[160,160,160],null,[160,104,72]][patch[1]-1];
    box(X+12,Y+23,W-24,H-45,swatch(testRgb[0],testRgb[1],testRgb[2],patch[1]<=3));
   }else{
    var ticks=patch[1]===7?[25,50,100,203,400,1000]:[1,2,3,4,5,6];
    [64,96,128,160,200,248].forEach(function(y,i){
     if(patch[1]===7)y=referenceGray(ticks[i],v.Reference,v.HdrCurve);
     box(X+8+i*(W-16)/6,Y+22,(W-16)/6-2,H-56,swatch(y,y,y));
     label(String(ticks[i]),X+8+(i+.5)*(W-16)/6,B-25,10,'white',(W-16)/6-2);
    });
   }
   label(patch[1]===7?'Simulated HDR · nits':patch[1]===5?'Dim to bright':patch[1]===6?'Warm peach':patch[1]===4?'Neutral white':patch[0]+' channel only',200,B-10,11,'#dad4e8');
   caption=patch[0]+' · '+step+' of '+lastStep();
   detail=summary+' · '+(stripFrame?'Live strip':previewState);
  }else if(audio||(outputMode&&audioActive(saved)&&(selected==='tv-audio'||(selected==='screen-audio'&&Number(inputs.AudioBlend.main.value)>0)||!sourcesFor(saved).picture))){
   meters();
   detail=selected!==saved.Lighting?'Apply this mode to update audio capture':!audioBands?'Waiting for audio levels':stripFrame?(previewOnly?'Local audio and color preview':'Live audio levels and strip colors'):previewState;
  }else if(outputMode){
   screenIllustration();
   detail=stripFrame?(previewOnly?'Local colors · No frames sent to WLED':'Illustration from 48 live LED samples'):previewState;
  }
  if(outputMode&&saved.Segments?.some(s=>s.source&&s.source!=='Follow main mode'))caption=stripFrame?'Live segment preview':'Segment preview';
  if(!showMeters)el('guideArt').setAttribute('aria-label',summary+' · '+caption);
  if(showMeters&&selected==='screen-audio'&&audioBands&&stripFrame)detail=summary+' · '+detail;
 }else if(audio){
  meters();
  caption=!audioActive(v)?'Audio off':audioBands?'Live Mac audio':'Waiting for audio';
  detail=!audioActive(v)&&sourcesFor(v).combined&&!v.AudioBlend?'Raise audio intensity to enable accents.':
   audioBands?'2.4 s history · Current levels shown as percentages':'Play audio to see the band levels.';
 }else{
  if(editing){
   screenIllustration();
   caption=stripFrame?'Live layout':'Layout preview';
   detail=parts.length?'Select an object in the preview and drag to move it.':'Add an object to see it here.';
  }else if(group==='Strip'){
   detail=drawTape(c,v,bounds);
   caption='Strip layout';
  }else{
   if(edgeSession){
    box(X,Y,W,H,screen);
    caption='Live screen edges';
    detail='Start screen capture to see enabled edges.';
    if(edgeImage){
     paintEdges(c,bounds);
     detail=edgeImage.width+' × '+edgeImage.height+' · '+edgeImage.band+' px strips · To scale';
     if(saved.SampleMode!=='extension'&&Math.max(1,v.Depth)!==edgeImage.band)detail+=' · Apply to preview '+Math.max(1,v.Depth)+' px';
    }
    var pill=Math.min(154,W*.78);
    plate(200-pill/2,C-14,pill,28,14,'#ffffff0b',previewTheme.accents[0]+'50');
    var locked=edgeImage&&pill>120;
    if(locked){
     c.save();c.translate(145,C);c.strokeStyle=previewTheme.accents[0];c.lineWidth=1.35;
     c.beginPath();c.arc(0,-2,3.3,Math.PI,0);c.stroke();
     plate(-5,-2,10,8,2,previewTheme.accents[0]);dot(0,1.65,1,previewTheme.base);c.restore();
    }
    label(edgeImage?'Center excluded':!sourcesFor(saved).picture?'Audio only':'Waiting for capture',locked?210:200,C,12,previewTheme.text,pill-(locked?40:12));
   }else illustratedScreen();
   if(capture&&!edgeSession){
    caption=scene.caption+' preview';
    detail=scene.detail;
   }else if(edgeSession){
    el('guideArt').setAttribute('aria-label',caption);
   }else if(color){
    caption='Color preview';
    detail=hdrAvailable(v)?'HDR highlights above · Shadow detail below':'Shadow detail below';
   }else{
    caption='Controller connection';
    detail='Use the same network as your Mac.';
   }
  }
  if(!edgeSession)el('guideArt').setAttribute('aria-label',caption+' illustration');
 }
 if(capture&&!review&&!edgeSession)detail=pwLabel()+' · '+detail;
 var cut=edgeSession&&edgeImage&&edgeImage.offset?[...edgeImage.offset,edgeImage.width,edgeImage.height]:review?liveBars:[captureInfo.columns,captureInfo.rows,1,1];
 var cutX=cut&&cut[2]?cut[0]/cut[2]:0,cutY=cut&&cut[3]?cut[1]/cut[3]:0;
 if((review&&outputMode||capture)&&!step&&!editing&&sourcesFor(saved).picture&&(cutX||cutY)){
  var bx=W*cutX,by=H*cutY,edge=previewTheme.accents[0];
  var where=cutX&&cutY?'All sides':cutX?'Left + right':'Top + bottom';
  c.save();
  c.beginPath();c.rect(X,Y,W,H);c.clip();
  if(bx){box(X,Y,bx,H,'#03040be8');box(X+W-bx,Y,bx,H,'#03040be8');}
  if(by){box(X,Y,W,by,'#03040be8');box(X,B-by,W,by,'#03040be8');}
  c.strokeStyle=edge;c.lineWidth=1.25;
  c.beginPath();
  if(bx)for(var x of [X+bx,X+W-bx]){c.moveTo(x,Y+by);c.lineTo(x,B-by);}
  if(by)for(var y of [Y+by,B-by]){c.moveTo(X+bx,y);c.lineTo(X+W-bx,y);}
  c.stroke();
  var tagW=Math.min(W-6,136),tagY=Y+Math.min(13,H/4);
  plate(200-tagW/2,tagY-9,tagW,18,9,'#080b17f2',edge+'70');
  var pixels=cut[2]>1?Math.max(cut[0],cut[1]):Math.round(Math.max(cutX*scaledSize(size,v.CaptureScale).width,cutY*scaledSize(size,v.CaptureScale).height));
  if(bx&&by){
   var axes=cut[2]>1?{width:cut[2],height:cut[3]}:scaledSize(size,v.CaptureScale);
   pixels=Math.round(cutX*axes.width)+' px · ↕ '+Math.round(cutY*axes.height);
  }
  label((bx&&by?'↔ ':where+' · ')+pixels+' px',200,tagY,11,edge,tagW-10);
  c.restore();
  detail+=' · Black bars excluded · '+where+' · '+pixels+' px';
 }
 function pwLabel(){
  var target=scaledSize(size,v.CaptureScale);
  return target.width+' × '+target.height+' · '+ratioText(size.width,size.height)+' · '+v.SendHz+' fps target';
 }
 if(arranged){
  if(physical)c.restore();
  paintParts(c,v,layout,canvasHeight,editing,physical,desktop&&withStand);
  var names=layout.map(s=>s.name+(s.source&&s.source!=='Follow main mode'?' ('+s.source+')':'')).join(' · ');
  art.setAttribute('aria-label',caption+' · '+names);
  if(!editing)detail+=(stripFrame?' · ':' · Illustrated layout · ')+names;
 }
 el('guideArt').setAttribute('aria-description',size.width+' × '+size.height+' · '+ratioText(size.width,size.height)+(where?' · Black bars excluded · '+where+' · '+pixels+' px':''));
 el('artTitle').textContent=caption;el('artDetail').textContent=detail;
}

