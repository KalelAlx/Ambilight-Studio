// @ui shared/connections/connections.js
function prepareSegments(v,patch){
 const issue=v.Wled===saved.Wled||layoutChanged()?segmentError(parts,v):'';
 if(issue){activeGroup='Strip';sceneOpen=true;setView();el('msg').textContent=issue;return false;}
 if(layoutChanged())patch.Segments=parts;
 return true;
}
// @ui shared/settings/apply-settings.js
var lastRecovery="",captureBusy=false, liveSequence=0;
el('tryOutput').onclick=async function(){
 this.disabled=true;
 try{await guidePost('capture-action',{action:'try-output'});live();}
 catch(error){el('captureMsg').textContent=error.message;}
 finally{this.disabled=false;}
};
