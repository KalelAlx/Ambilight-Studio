function relativeToWhite(rgb,white){
 var red=white.Red?100/white.Red:0, green=white.Green?100/white.Green:0, blue=white.Blue?100/white.Blue:0;
 for(var i=0;i<rgb.length;i+=3){
  var r=rgb[i]*red,g=rgb[i+1]*green,b=rgb[i+2]*blue;
  var scale=255/Math.max(255,r,g,b);
  rgb[i]=Math.round(r*scale);rgb[i+1]=Math.round(g*scale);rgb[i+2]=Math.round(b*scale);
 }
 return rgb;
}
