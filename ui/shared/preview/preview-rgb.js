function previewRgb(v,r,g,b,primary){
 var hi=Math.max(r,g,b),lo=Math.min(r,g,b);
 if(hi<=v.Black)return [0,0,0];
 var y=(54*r+183*g+19*b)/256,amount=primary?1:v.Saturation/100;
 if(amount>1&&hi>lo)amount=Math.min(amount,(255-y)/(hi-y),y/(y-lo));
 function channel(value,gain){
  var sample=Math.round(y+(value-y)*amount);
  return 255*Math.pow(sample/255,v.Gamma/100)*v.Brightness*gain/10000;
 }
 var gains=[v.Red,v.Green,v.Blue];
 var rgb=[channel(r,gains[0]),channel(g,gains[1]),channel(b,gains[2])];
 var peak=Math.max.apply(null,rgb);
 var scale=peak>220&&Math.max.apply(null,gains)>100?(255-1225/(peak-185))/peak:1;
 return relativeToWhite(rgb.map(function(x){return x*scale;}),saved);
}
