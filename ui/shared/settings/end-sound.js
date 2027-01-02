function endSound(message){
 if(!soundRun)return;
 clearInterval(soundRun.timer);soundRun=null;
 el('soundProgress').hidden=true;el('soundStart').textContent='Calibrate sound';
 el('soundNote').textContent=message||'Play a typical scene or song for 10 seconds to tune sensitivity, smoothing and combined intensity.';
}
function soundSample(m){
 if(!soundRun||!m||soundRun.seen[m.id])return;
 soundRun.seen[m.id]=true;soundRun.samples.push(m);
}
