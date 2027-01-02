function photoEstimate(samples){
 function linear(x){x/=255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4);}
 var ambient=samples[0].map(linear);
 var light=samples.slice(1).map(function(s){
  if(Math.max.apply(null,s)>=248)throw Error('Highlights clipped. Lower camera exposure and retake.');
  return s.map(function(x,i){return linear(x)-ambient[i];});
 });
 var y=light.map(function(s){return .213*s[0]+.715*s[1]+.072*s[2];});
 if(y[0]<.004||y[2]<.055||y[1]<1.15*y[0]||y[2]<1.15*y[1])throw Error('Use a darker room and retake.');
 var slope=Math.log(y[2]/y[0])/Math.log(4);
 if(slope<.55||slope>2||Math.abs(Math.log(y[1]/y[0])-slope*Math.log(108/48))>.22)
  throw Error('Inconsistent exposure. Retake with HDR and night mode off.');
 var white=light[2];
 var gains=white.map(function(x,i){
  if(x<=.01||light[1][i]<=0||Math.abs(light[1][i]/y[1]-x/y[2])>.25)throw Error('Uneven color. Sample the same wall, away from corners and reflections.');
  // White balance comes from linear-light channel ratios. Brightness
  // falloff across the wall must not change the channel correction.
  return y[2]/x;
 });
 var scale=Math.min(100,150/Math.max.apply(null,gains));
 return {rgb:gains.map(function(g){return Math.round(scale*g);}),gamma:Math.min(250,Math.max(50,Math.round(220/slope)))};
}
