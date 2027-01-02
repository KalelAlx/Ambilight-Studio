function values(){
 var d={Zones:saved.Zones};
 fields.forEach(function(f){
  if(f.key==='Zones')return;
  if(f.key==='UiView'){d.UiView=el('view').value;return;}
  var input=inputs[f.key].main;
  d[f.key]=f.type==='toggle'?input.checked:f.options||f.type==='color'||f.type==='ipv4'?input.value:Number(input.value);
 });
 // One selector in the panel, two fields for older controllers and helpers.
 if(d.ZonesMode&&d.ZonesMode!=='match'){d.Zones=Number(d.ZonesMode);d.ZonesMode='custom';}
 return d;}
