function soundSettings(samples,v){
 var audible=samples.filter(function(m){return m.rms>=13;});
 if(samples.length<20)throw Error('Too few fresh audio readings. Check capture and try again.');
 if(samples.every(function(m){return m.rms===0;}))throw Error('The Mac audio feed is silent. Play audio on your Mac.');
 if(audible.length<8)throw Error('Too little audible playback. Try a longer stretch of dialogue or music.');
 function percentile(a,q){a.sort(function(x,y){return x-y;});return a[Math.floor((a.length-1)*q)];}
 var levels=audible.map(function(m){return m.rms;});
 var loud=percentile(levels,.8);
 var spread=1-percentile(levels,.2)/loud;
 var attacks=audible.filter(function(m){return m.rise>=35;}).length/audible.length;
 var gaps=1-audible.length/samples.length;
 var motion=Math.min(1,.55*spread+.30*attacks+.35*gaps);
 var result={AudioSensitivity:Math.max(25,Math.min(300,Math.round(-Math.log(.35)*12500/loud))),
  AudioSmoothing:Math.round(120+245*motion)};
 if(sourcesFor(v).combined)result.AudioBlend=Math.round(65-32*motion);
 return result;
}
var soundRun=null;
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
function addSound(section){
 var box=node('div',section);box.id='soundCal';
 var start=node('button',box,'Calibrate sound');start.type='button';start.id='soundStart';
 var note=node('small',box,'Play a typical scene or song for 10 seconds to tune sensitivity, smoothing and combined intensity.');note.id='soundNote';note.setAttribute('role','status');
 var bar=node('progress',box);bar.id='soundProgress';bar.max=10000;bar.hidden=true;
 var use=node('button',box,'Use calibration');use.type='button';use.hidden=true;
 var suggestion;
 start.onclick=function(){
  if(soundRun){endSound();return;}
  use.hidden=true;
  if(values().Lighting!==saved.Lighting||!audioActive(saved)){
   note.textContent='Apply Mac audio or raise combined audio intensity and save first.';return;
  }
  var run={samples:[],seen:{},since:Date.now()};
  soundRun=run;start.textContent='Cancel';bar.value=0;bar.hidden=false;
  note.textContent='Listening to Mac audio…';
  run.timer=setInterval(function(){
   if(soundRun!==run)return;
   bar.value=Date.now()-run.since;
   if(bar.value<bar.max){
    if(run.samples.length>=8)note.textContent=run.samples.some(function(m){return m.rms>0;})?'Mac audio detected · Measuring…':'No signal in the Mac audio feed yet…';
    return;
   }
   try{
    suggestion=soundSettings(run.samples,values());
    endSound('Suggested sensitivity '+suggestion.AudioSensitivity+'% · smoothing '+suggestion.AudioSmoothing+' ms'+
     (suggestion.AudioBlend!==undefined?' · intensity '+suggestion.AudioBlend+'%':''));
    use.hidden=false;
   }catch(e){endSound(e.message);}
  },200);
 };
 use.onclick=function(){
  var v=values();
  if(v.Lighting!==saved.Lighting||!audioActive(v)||(suggestion.AudioBlend!==undefined)!==sourcesFor(v).combined){
   use.hidden=true;note.textContent='Calibrate again for this mode.';return;
  }
  Object.keys(suggestion).forEach(function(k){v[k]=suggestion[k];});
  use.hidden=true;fill(v);
  note.textContent=guiding?'Choose Next to save.':'Apply settings to save. Reset section to discard.';
 };
}

var headings={ZonesMode:'Full picture',Hdr:'High dynamic range',Fallback:'display color sampler',Red:'RGB gains',Top:'Edges and LED counts',Protocol:'Streaming',HaButtons:'Home Assistant'};
