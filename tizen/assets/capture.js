var needsCapture=false,stripFrame='',audioBands=null,liveBars=null,liveFrameSize=null,liveTargetHz=0,previewFps=0;
var previewState='Waiting for output…',captureMode='Connecting…',activeZones=0;
// Only confirmed TV signal changes affect Follow TV. Runtime capture can
// fall back independently of the layout being edited.
var captureInfo={width:960,height:540,rows:null,columns:null,hdr:null},captureArt;
// @ui shared/preview/preview-signature.js
function captureHDR(v,activeHDR){return v.Hdr==='on'||(v.Hdr==='auto'&&activeHDR===true);}
// @ui shared/preview/capture-layout.js
function captureSummary(data,text){
 function inset(match){return match?Math.min(.34,parseFloat(match[1].replace(',','.'))/100):null;}
 var plane=text.match(/(\d+)x(\d+) video plane/);
 if(typeof data.tvHdr==='boolean')captureInfo.hdr=data.tvHdr;
 if(plane){captureInfo.width=+plane[1];captureInfo.height=+plane[2];}
 var rows=inset(text.match(/top\/bottom inset ([\d.,]+)\s*%/)),columns=inset(text.match(/side inset ([\d.,]+)\s*%/));
 if(rows!==null)captureInfo.rows=rows;
 if(columns!==null)captureInfo.columns=columns;
// @ui shared/status/capture-mode.js
}
// @ui shared/preview/shows-output.js
function needsPreview(){
 return fields.length&&!document.hidden&&(soundRun||showsOutput()||wantsLiveZones()||activeGroup==='TV audio'||
  (!el('diagnosticsPanel').hidden&&el('diagnosticsPanel').open));
}
