function placeOutputInfo(){
 var host=guiding&&guidePage().check?el('edgeMap'):el('visual');
 var panel=el('outputInfoPanel');
 if(panel.parentNode!==host)host.appendChild(panel);
 panel.hidden=guiding&&!guidePage().review&&!needsCapture&&!el('captureMsg').textContent;
}
