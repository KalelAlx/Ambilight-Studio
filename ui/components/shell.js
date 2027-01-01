var fields=[], saved={}, inputs={}, pending=false, customProfile=false, syncBusy=false, syncEpoch=0;
var el=function(id){return document.getElementById(id)};
function request(url,opts){return fetch(url,opts).then(function(r){return r.json().then(function(d){if(!r.ok)throw Error(d.error||'Request failed');return d;});});}
// @ui components/icons.js
icon(document.getElementById('signalTitle'),'signal');
var expandPreview=el('expandPreview');
var mount=el('mount'),mountDraft=null;
mount.onclick=async function(){
 if(mount.disabled||pending)return;
 mountDraft=mount.getAttribute('aria-pressed')==='true'?'floating':'stand';
 mount.disabled=true;guideArt();
 try{
  await guidePost('settings',{MonitorMount:mountDraft});
  saved.MonitorMount=mountDraft;
 }catch(error){el('msg').textContent='Could not save monitor position. '+error.message;}
 finally{mount.disabled=false;mountDraft=null;guideArt();}
};
// @ui components/fullscreen.js
['apply','restartCapture'].forEach(function(id){icon(document.getElementById(id),id);});
function refreshSignal(data){
 var active=data.state==='running'&&saved.Sync!==false;
 var state=el('signalState');
 state.dataset.on=String(active);
 state.textContent=active?'Streaming':data.state==='preview'?'Preview':data.state==='running'?'Paused':({stopped:'Stopped',failed:'Offline',waiting:'Waiting',starting:'Starting'})[data.state]||'Standby';
 var link=data.network;
 if(active&&link?.label)state.textContent=(innerWidth<500?'':'Streaming · ')+link.label;
 if(active&&!link&&saved.NetworkInterface&&saved.NetworkInterface!=='auto'){
  state.textContent='No interface';state.dataset.on='false';
 }
 state.title=link?link.label+' · '+link.name+' · '+link.ip:'Connection health';
 var size=sourceSize(),picture=sourcesFor(saved).picture;
 el('signalSize').textContent=!picture?'Audio':displayInfo||sharedSize?size.width+'×'+size.height:'—';
 el('signalRate').textContent=picture&&actualFPS?Number(actualFPS).toFixed(1)+' fps':'—';
 el('signalCount').textContent=saved.Leds||'—';
}
function node(tag,parent,txt){var n=document.createElement(tag);parent.appendChild(n);if(txt!==undefined)n.textContent=txt;return n;}
