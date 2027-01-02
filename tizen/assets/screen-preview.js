var screenPreviewToggle=el("screenPreviewToggle");
var screenPreviewOn=false;
try{screenPreviewOn=localStorage.getItem('ambilight.screenPreview')==='1';}catch(e){}
var screenCanvas=null,screenCtx=null,screenImgData=null,screenFrameReady=false,screenTimer=0,screenFetching=false;
function wantsScreenPreview(){
 return serverIsRoot&&screenPreviewOn&&!document.hidden&&needsPreview()&&!guiding&&showsOutput()&&saved.Lighting!=='tv-audio'&&!(activeGroup==='Color'&&step);
}
function stopScreenPreview(){
 if(screenTimer){clearTimeout(screenTimer);screenTimer=0;}
 screenFrameReady=false;
}
function currentPreviewRes(){
 if(screenPreviewOn&&screenFrameReady&&screenCanvas)return screenCanvas.width+'×'+screenCanvas.height;
 if(liveFrameSize&&liveFrameSize[0]>0&&liveFrameSize[1]>0)return liveFrameSize[0]+'×'+liveFrameSize[1];
 return '';
}
function syncScreenToggleUi(){
 var canShow=serverIsRoot&&!guiding&&showsOutput()&&saved.Lighting!=='tv-audio'&&!(activeGroup==='Color'&&step);
 screenPreviewToggle.hidden=!canShow;
 screenPreviewToggle.setAttribute('aria-pressed',String(screenPreviewOn));
 var res=currentPreviewRes();
 var lbl=screenPreviewToggle.querySelector('span');
 if(lbl)lbl.textContent=screenPreviewOn&&res?'Screen · '+res:'Screen';
 screenPreviewToggle.title=screenPreviewOn?'Hide live screen preview'+(res?' ('+res+')':''):'Show live screen preview'+(res?' ('+res+')':'');
 if(wantsScreenPreview()){if(!screenTimer&&!screenFetching)pollScreenFrame();}
 else stopScreenPreview();
}
function pollScreenFrame(){
 if(!wantsScreenPreview()){stopScreenPreview();return;}
 if(screenFetching)return;
 screenFetching=true;
 fetch('screen-frame',{cache:'no-store'}).then(function(res){
  if(res.status===200)return res.arrayBuffer();
  return null;
 }).then(function(buf){
  screenFetching=false;
  if(!wantsScreenPreview()){stopScreenPreview();return;}
  var delay=250;
  if(buf&&buf.byteLength>=4){
   var dv=new DataView(buf);
   var w=dv.getUint16(0,true),h=dv.getUint16(2,true);
   if(w>0&&h>0&&buf.byteLength>=4+w*h*3){
    if(!screenCanvas||screenCanvas.width!==w||screenCanvas.height!==h){
     screenCanvas=document.createElement('canvas');
     screenCanvas.width=w;screenCanvas.height=h;
     screenCtx=screenCanvas.getContext('2d');
     screenImgData=screenCtx.createImageData(w,h);
    }
    var src=new Uint8Array(buf,4,w*h*3),dst=screenImgData.data;
    for(var s=0,d=0;s<src.length;s+=3,d+=4){
     dst[d]=src[s];dst[d+1]=src[s+1];dst[d+2]=src[s+2];dst[d+3]=255;
    }
    screenCtx.putImageData(screenImgData,0,0);
    screenFrameReady=true;
    delay=w*h>250000?100:w*h>60000?65:50;
    updatePreviewRate();
    guideArt();
   }
  }
  screenTimer=setTimeout(pollScreenFrame,delay);
 }).catch(function(){
  screenFetching=false;
  if(wantsScreenPreview())screenTimer=setTimeout(pollScreenFrame,500);
  else stopScreenPreview();
 });
}
screenPreviewToggle.onclick=function(){
 screenPreviewOn=!screenPreviewOn;
 try{localStorage.setItem('ambilight.screenPreview',screenPreviewOn?'1':'0');}catch(e){}
 syncScreenToggleUi();
 guideArt();
};
document.addEventListener('visibilitychange',function(){syncScreenToggleUi();guideArt();});

