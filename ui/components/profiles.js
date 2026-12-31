var profiles={
 Standard:{Smooth:125,Blend:0,Glow:0},
 Gaming:{Smooth:40,Blend:0,Glow:0},
 Cinema:{Smooth:300,Blend:32,Glow:4},
 Zen:{Smooth:850,Blend:60,Glow:12}
};
function addProfiles(section){
 var row=node('div',section);row.className='row';row.id='profileRow';
 var left=node('div',row);
 node('label',left,'Lighting profile').htmlFor='profile';
 node('small',left,'Choose Custom to adjust blending, minimum glow and smoothing.');
 var select=node('select',node('div',row));select.id='profile';
 Object.keys(profiles).forEach(function(name){node('option',select,name).value=name;});
 var custom=node('option',select,'Custom');custom.value='Custom';
 select.onchange=function(){
  customProfile=select.value==='Custom';
  if(customProfile){change();return;}
  var preset=profiles[select.value];
  Object.keys(preset).forEach(function(key){
   inputs[key].main.value=inputs[key].range.value=preset[key];
  });
  change();
 };
}
var step=0, expiry, updatePattern, beforeCalibration, patternQueue=Promise.resolve();
