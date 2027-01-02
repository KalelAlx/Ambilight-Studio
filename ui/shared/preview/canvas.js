 function box(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h);}
 function gradient(colors){
  var g=c.createLinearGradient(X,Y,X+W,B);
  colors.forEach(function(color,i){g.addColorStop(i/(colors.length-1),color);});return g;
 }
 function label(text,x,y,points,color,maxWidth){
  c.save();c.textAlign='center';c.textBaseline='middle';c.fillStyle=color||'#f8f5ff';
  var limit=maxWidth||W-14;
  c.font='600 '+points+'px system-ui';
  var measured=c.measureText(text).width;
  if(measured>limit)c.font='600 '+(points*limit/measured)+'px system-ui';
  c.fillText(text,x,y);c.restore();
 }
 function dot(x,y,r,color){c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill();}
 function plate(x,y,w,h,r,fill,stroke){
  c.beginPath();
  if(c.roundRect)c.roundRect(x,y,w,h,r);
  else c.rect(x,y,w,h);
  c.fillStyle=fill;c.fill();
  if(stroke){c.lineWidth=.7;c.strokeStyle=stroke;c.stroke();}
 }
