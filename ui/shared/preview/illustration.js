 function illustratedScreen(){
  c.save();c.beginPath();c.rect(X,Y,W,H);c.clip();
  if(group==='Connections'){
   var lineY=C-9,space=Math.min(95,W*.31),chip=Math.min(72,space*.85);
   label(capabilities.device,200-space,lineY,17,previewTheme.text,chip);
   label(v.Protocol.toUpperCase(),200,lineY-8,11,previewTheme.accents[1],space-4);
   for(var i=0;i<6;i++)dot(200+(i-2.5)*space/7,lineY+6,1.75,previewTheme.accents[0]);
   plate(200+space-chip/2,lineY-14,chip,28,8,'#ffffff0d',previewTheme.accents[1]+'88');
   label('WLED',200+space,lineY,13,null,chip-6);
   label(v.Wled||'WLED controller',200,C+20,13,previewTheme.text);
  }else if(color){
   var samples=[[216,54,72],[57,198,114],[60,110,226],[180,180,180],[185,118,80]];
   samples.forEach(function(rgb,i){box(X+W*i/5,Y,W/5+.3,H*.8,swatch.apply(null,rgb));});
   for(var shade=0;shade<158;shade++){
    var level=shade<60?Math.round(shade*.8):Math.round(49+(shade-60)*206/97);
    box(X+W*shade/158,Y+H*.8,W/158+.3,H*.2,swatch(level,level,level));
   }
   if(hdrAvailable(v))[25,50,100,203,400,1000].forEach(function(nits,i){
    var gray=referenceGray(nits,v.Reference,v.HdrCurve);
    box(X+W*i/6,Y,W/6+.3,H*.12,swatch(gray,gray,gray));
   });
  }else if(scene)scene.draw();
  c.restore();
 }
