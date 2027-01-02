function guideArt(){
 if(!fields.length)return;
 fullscreenGradient();
 var group=guiding?guidePage().groups[0]:activeGroup;
 var canPreview=group==='Capture'&&!guiding;
 if(!canPreview&&edgeSession)closeEdges();
 if(el('liveControls'))el('liveControls').hidden=!canPreview;
 var zoneView=wantsLiveZones(),zoneAudioOnly=!sourcesFor(saved).picture;
 var hasZones=zoneView&&edgeImage&&sampleFrame&&!zoneAudioOnly&&saved.Sync!==false;
 var zoneInsets=edgeImage&&edgeImage.offset?{columns:edgeImage.offset[0]/edgeImage.width,rows:edgeImage.offset[1]/edgeImage.height}:captureInfo;
 el('zoneViews').hidden=!canPreview;
 el('zoneInspect').hidden=!canPreview||(zoneView?!hasZones:!!edgeSession);
 if(canPreview){
  el('liveEdges').textContent=edgeSession&&!zoneView?'Show illustration':'Show live edges';
  el('liveEdges').setAttribute('aria-pressed',String(!!edgeSession&&!zoneView));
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
// @ui shared/preview/canvas.js
 var screen=gradient([previewTheme.base,'#080912',previewTheme.base]);
 var lighting=group==='Lighting',capture=group==='Capture',audio=group==='Mac audio',color=group==='Color';
 // Sample the glass illustration once per settings change, never the display framebuffer.
 var scene=capture&&!edgeSession?captureExample(v,{
  density:density,size:scaledSize(sourceSize(),v.CaptureScale),cropLimit:1,
  sampler:'display sampler',hdr:'HDR',follow:'Follow display',extra:'',
  depth:function(k,d,inset){return Math.round(k*(Math.max(1,d-inset)-1)/3);},
  reach:function(extension,d,inset){return Math.max(1,(extension?14:Math.max(1,d))-inset);}
 }):null;
// @ui shared/preview/zone-screen.js
// @ui shared/preview/capture-example.js
// @ui shared/preview/audio-meters.js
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
// @ui shared/preview/illustration.js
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
   if(zoneView)liveZoneScreen();
   else if(edgeSession){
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
  var axes=cut[2]>1?{width:cut[2],height:cut[3]}:scaledSize(size,v.CaptureScale);
// @ui shared/preview/black-bars.js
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

