function displayPalette(rgb){
 var colors=[];
 for(var i=0;i<6;i++){
  var sum=[0,0,0];
  for(var j=0;j<8;j++){
   var slot=i===0?40+j:i===5?16+j:j<4?(i-1)*4+j:39-((i-1)*4+j-4);
   for(var k=0;k<3;k++)sum[k]+=rgb[slot*3+k];
  }
  colors.push('rgb('+sum.map(function(n){return Math.round(n/8);}).join(',')+')');
 }
 return colors;
}
var bandTrail=bandHistory(),previewTheme;
function readPreviewTheme(style){
 function value(key){return style.getPropertyValue('--'+key).trim();}
 previewTheme={accents:['aqua','lavender','coral'].map(value),base:value('base'),text:value('text'),muted:value('muted')};
}
// Layered glass folds are drawn in display coordinates. They illustrate
// the palette, without making a reconstruction of the excluded screen.
function glassFolds(ctx,w,h,colors){
 ctx.save();
 ctx.scale(w,h);
 var base=ctx.createLinearGradient(0,.2,1,.8);
 colors.forEach(function(color,i){base.addColorStop(i/(colors.length-1),color);});
 ctx.fillStyle=base;ctx.fillRect(0,0,1,1);
 var shade=ctx.createLinearGradient(0,0,0,1);
 shade.addColorStop(0,'#05071a99');shade.addColorStop(.45,'#09072122');shade.addColorStop(1,'#040419d9');
 ctx.fillStyle=shade;ctx.fillRect(0,0,1,1);
 function fold(y,a,b,d,e,end,thickness){
  ctx.beginPath();ctx.moveTo(-.02,y);
  ctx.bezierCurveTo(a,b,d,e,1.02,end);
  ctx.bezierCurveTo(d,e+thickness,a,b+thickness,-.02,y+thickness);ctx.closePath();
  var glass=ctx.createLinearGradient(.05,0,.94,1);
  ['#ffffff44','#0f0d4377','#10083060','#ffffff48','#ffffff09','#120d4077'].forEach(function(t,i){glass.addColorStop(i/5,t);});
  ctx.fillStyle=glass;ctx.fill();
  ctx.beginPath();ctx.moveTo(-.02,y);ctx.bezierCurveTo(a,b,d,e,1.02,end);
  ctx.strokeStyle='#ffffff14';ctx.lineWidth=3/h;ctx.stroke();
  ctx.strokeStyle='#ffffff84';ctx.lineWidth=.55/h;ctx.stroke();
 }
 fold(.1,.42,.05,.27,1.24,.61,.51);
 fold(.81,.47,1.19,.51,-.22,.12,.84);
 fold(.36,.32,1.12,.72,.61,.23,.45);
 fold(.91,.36,.98,.64,.22,.66,.57);
 ctx.restore();
}
