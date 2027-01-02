var zoneLayout='',liveZones=zoneDefault;
function wantsLiveZones(){return !guiding&&activeGroup==='Capture'&&liveZones;}
function setZoneSelection(live){
 liveZones=live;
 el('zoneLive').setAttribute('aria-pressed',String(live));
 el('zoneExample').setAttribute('aria-pressed',String(!live));
}
setZoneSelection(zoneDefault);
function chooseZoneView(live){
 setZoneSelection(live);
 zoneSourceChanged(live);
 guideArt();
}
el('zoneLive').onclick=function(){chooseZoneView(true);};
el('zoneExample').onclick=function(){chooseZoneView(false);};
el('zoneIndex').oninput=function(){guideArt();};
el('zoneInspect').ontoggle=function(){if(activeGroup==='Capture')guideArt();};
