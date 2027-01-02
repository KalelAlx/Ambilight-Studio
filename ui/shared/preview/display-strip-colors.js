function displayStripColors(rgb){
 for(var i=0;i<rgb.length;i+=3){
  var peak=Math.max(rgb[i],rgb[i+1],rgb[i+2]);
  if(!peak||peak===255)continue;
  var gain=255*Math.pow(peak/255,1/2.2)/peak;
  for(var k=i;k<i+3;k++)rgb[k]=Math.round(rgb[k]*gain);
 }
}
