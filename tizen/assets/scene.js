function guideArt(){
 if(!fields.length)return;
 var group=guiding?guidePage().groups[0]:activeGroup;
 var zoneView=wantsLiveZones(),hasZones=zoneView&&stripFrame&&sampleFrame&&saved.Sync!==false&&saved.Lighting!=='tv-audio';
 el('zoneViews').hidden=group!=='Capture'||guiding;
 el('zoneInspect').hidden=group!=='Capture'||guiding||(zoneView&&!hasZones);
 el('calStart').hidden=guiding||group!=='Color'||!!step;
 var review=showsOutput(),v=review&&!step?saved:values();
 function swatch(r,g,b,primary){return 'rgb('+previewRgb(v,r,g,b,primary).join(',')+')';}
 el('guideArt').setAttribute('aria-label','Setup illustration');
 var c=el('guideArt').getContext('2d'),caption='',detail='';
 var margin=12,wallWidth=400+2*margin,wallHeight=274+2*margin;
 var density=Math.max(3,Math.ceil(window.devicePixelRatio||2));
 if(c.canvas.width!==wallWidth*density||c.canvas.height!==wallHeight*density){
  c.canvas.width=wallWidth*density;c.canvas.height=wallHeight*density;
 }
 c.setTransform(density,0,0,density,margin*density,margin*density);
 c.clearRect(-margin,-margin,wallWidth,wallHeight);
 var X=42,Y=38,W=316,H=178,B=216,C=127;
// @ui shared/preview/canvas.js
 var screen=gradient([previewTheme.base,'#080912',previewTheme.base]);
 var lighting=group==='Lighting',capture=group==='Capture',audio=group==='TV audio',color=group==='Color';
 // Sample the glass illustration once per settings change, never the TV framebuffer.
 var scene=capture&&!zoneView?captureExample(v,{
  density:2,size:{width:captureInfo.width||960,height:captureInfo.height||540},cropLimit:.25,
  sampler:'TV sampler',hdr:'HDR10',follow:'Follow TV',extra:' · '+v.Fallback+' fallback zones',
  depth:function(k,d,inset,scale){return 1+Math.round(k*d*scale/4);},
  reach:function(extension,d,inset,scale){return extension?13.5:1.5+Math.round(3*d*scale/4);}
 }):null;
 var zoneInsets=captureInfo,zoneAudioOnly=saved.Lighting==='tv-audio';
// @ui shared/preview/zone-screen.js
// @ui shared/preview/capture-example.js
// @ui shared/preview/audio-meters.js
// @ui shared/preview/illustration.js
 var mapped,liveGlow=review||audio||zoneView;
 if(group!=='Strip'&&(!liveGlow||stripFrame)){
  if(!wallLight)wallLight=createWallLight({x:X,y:Y,bottom:B,canvasHeight:274,margin:12});
  if(liveGlow)mapped=wallLight(c,stripFrame,saved,true);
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
 }
 var base=Math.min(105,W*.55),metal=c.createLinearGradient(0,B,0,B+30);
 metal.addColorStop(0,'#141622');metal.addColorStop(.55,'#626477');metal.addColorStop(.9,'#c8cbd5');metal.addColorStop(1,'#4c5164');
 plate(188,B,24,25,2,metal,'#ffffff38');
 box(189,B+5,1,19,'#ffffff42');box(209,B+5,2,19,'#00000030');
 plate(200-base/2,B+23,base,4.8,2.4,metal,'#ffffff50');
 box(203-base/2,B+24,base-6,.65,'#ffffff9a');
 var rim=c.createLinearGradient(X,Y,X+W,B);
 ['#f8f9ff','#797b8d','#292a36','#d2d6e4','#63697e'].forEach(function(col,i){rim.addColorStop(i/4,col);});
 plate(X-4,Y-4,W+8,H+9,5,rim);
 plate(X-3.1,Y-3.1,W+6.2,H+7.2,4.3,'#07080e');
 box(X,Y,W,H,review?'#07080e':screen);
 plate(193,B+1.6,14,1.3,.65,'#ffffff36');
 dot(X+W-8,B+2.3,.83,stripFrame?previewTheme.accents[0]:'#90929c');
 var outputMode=lighting||!group;
 if(review){
  var selected=lighting?el('Lighting').value:saved.Lighting;
  var zoneText=activeZones+' active zone'+(activeZones===1?'':'s');
  var modeText=captureMode+(activeZones&&saved.Lighting==='screen-audio'&&audioActive(saved)?' + audio':'');
  var summary=modeText+(activeZones?' · '+zoneText:'');
  caption=stripFrame?'Live strip preview':'Strip preview';
  detail=stripFrame?summary:previewState;
  var showScreen=outputMode&&saved.Lighting!=='tv-audio'&&screenPreviewOn&&screenFrameReady&&screenCanvas;
  if(color&&step){
   var patch=calibrationSteps()[step-1];
   label(patch[0],200,Y+12,13);
   if(patch[4]||patch[1]===4){
    var testRgb=[[160,0,0],[0,160,0],[0,0,160],[160,160,160],null,[160,104,72]][patch[1]-1];
    box(X+12,Y+23,W-24,H-45,swatch(testRgb[0],testRgb[1],testRgb[2],patch[1]<=3));
   }else{
    var ticks=patch[1]===7?[25,50,100,203,400,1000]:[1,2,3,4,5,6];
    [64,96,128,160,200,248].forEach(function(y,i){
     if(patch[1]===7)y=referenceGray(ticks[i],v.Reference);
     box(X+8+i*(W-16)/6,Y+22,(W-16)/6-2,H-56,swatch(y,y,y));
     label(String(ticks[i]),X+8+(i+.5)*(W-16)/6,B-25,10,'white',(W-16)/6-2);
    });
   }
   label(patch[1]===7?'Simulated HDR10 · nits':patch[1]===5?'Dim to bright':patch[1]===6?'Warm peach':patch[1]===4?'Neutral white':patch[0]+' channel only',200,B-10,11,'#dad4e8');
   caption=patch[0]+' · '+step+' of '+lastStep();
   detail=summary+' · '+(stripFrame?'Live strip':previewState);
  }else if(!showScreen&&(audio||(outputMode&&(selected==='tv-audio'||(selected==='screen-audio'&&Number(inputs.AudioBlend.main.value)>0))))){
   meters();
   detail=selected!==saved.Lighting?'Apply this mode to update audio capture':!audioBands?'Waiting for audio levels':stripFrame?'Live audio levels and strip colors':previewState;
   if(selected==='screen-audio'&&audioBands&&stripFrame)detail=summary+' · '+detail;
  }else if(outputMode){
   if(showScreen){
    c.save();
    c.imageSmoothingEnabled=true;
    c.drawImage(screenCanvas,X,Y,W,H);
    c.restore();
   }else{
    var colors=mapped?displayPalette(mapped):previewTheme.accents;
    c.save();c.beginPath();c.rect(X,Y,W,H);c.clip();c.translate(X,Y);
    glassFolds(c,W,H,colors);
    c.restore();
    var width=Math.min(W-16,152),height=Math.min(H-10,activeZones?53:32);
    plate(200-width/2,C-height/2,width,height,12,'#070815b8','#ffffff50');
    label(modeText,200,activeZones?C-10:C,12,'#ffffff',width-12);
    if(activeZones)label(zoneText,200,C+9,14,'#ffffff',width-12);
   }
   var hzText=(liveTargetHz||saved.SendHz||60)+' Hz WLED';
   var resText=currentPreviewRes();
   var sourceText=(showScreen?'Live screen · ':'')+(resText?resText+' · ':'');
   detail=stripFrame?sourceText+'48 strip samples · '+hzText:previewState;
  }
  if(!showMeters)el('guideArt').setAttribute('aria-label',summary+' · '+caption);
 }else if(audio){
  meters();
  caption=!audioActive(v)?'Audio off':audioBands?'Live TV audio':'Waiting for audio';
  detail=v.Lighting==='screen-audio'&&!v.AudioBlend?'Raise audio intensity to enable accents.':
   audioBands?'2.4 s history · Current levels shown as percentages':'Play audio to see the band levels.';
 }else{
  if(zoneView){
   liveZoneScreen();
  }else if(group==='Strip'){
   detail=drawTape(c,v,{x:35,y:31,bottom:223});
   caption='Strip layout';
  }else{
   illustratedScreen();
   if(capture){
    caption=scene.caption+' example';
    detail=scene.detail;
   }else if(color){
    caption='Color preview';
    detail=hdrAvailable(v)?'HDR highlights above · Shadow detail below':'Shadow detail below';
   }else{
    caption='Controller connection';
    detail='Use the same network as your TV.';
   }
  }
  el('guideArt').setAttribute('aria-label',zoneView?caption+' · '+detail:caption+' illustration');
 }
 var hasLiveBars=liveBars&&liveFrameSize&&liveFrameSize[0]>0&&liveFrameSize[1]>0&&
  (liveBars[0]>0||liveBars[1]>0||liveBars[2]<liveFrameSize[0]||liveBars[3]<liveFrameSize[1]);
 var cutX=review&&hasLiveBars?liveBars[0]/liveFrameSize[0]:capture&&v.Bars&&captureInfo.columns?captureInfo.columns:0;
 var cutY=review&&hasLiveBars?liveBars[1]/liveFrameSize[1]:capture&&v.Bars&&captureInfo.rows?captureInfo.rows:0;
 if(!review&&capture&&!zoneView&&!step&&saved.Lighting!=='tv-audio'&&(cutX||cutY)){
  var axes={width:liveFrameSize&&liveFrameSize[0]||captureInfo.width||960,height:liveFrameSize&&liveFrameSize[1]||captureInfo.height||540};
// @ui shared/preview/black-bars.js
 }
 syncScreenToggleUi();
 el('artTitle').textContent=caption;el('artDetail').textContent=detail;
}

