function projectEdge(rows,pos,v){
 var length=rows[0].length,d=v.ExtensionDistance,best=Infinity,shift=0,base=0;
 function clamp(i){return Math.max(0,Math.min(length-1,i));}
 function diff(a,b){return Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])+Math.abs(a[2]-b[2]);}
 if(d)for(var s=-6;s<=6;s+=2){
  var cost=6*Math.abs(s);
  for(var j=-d-4;j<=d+4;j+=2){
   var x=pos+j;
   if(x<0||x>=length)continue;
   cost+=diff(rows[0][x],rows[1][clamp(x+s)])+diff(rows[0][x],rows[2][clamp(x+2*s)]);
  }
  if(!s)base=cost;
  if(cost<best){best=cost;shift=s;}
 }
 var confidence=base<48?0:Math.min(1,2*(base-best)/base);
 var center=clamp(pos+Math.round(shift*d*confidence/6)),a=rows[0][center];
 function signal(p){return p[0]-16+Math.abs(p[1]-128)+Math.abs(p[2]-128);}
 if(v.Footprint&&signal(a)>24){
  var limit=2*v.Footprint+7,left=limit,right=limit;
  for(var i=1;i<limit;i++){
   if(left===limit&&signal(rows[0][clamp(center-i)])<=14)left=i;
   if(right===limit&&signal(rows[0][clamp(center+i)])<=14)right=i;
  }
  var trim=Math.min(v.Footprint,Math.floor((left+right-7)/2));
  if(Math.min(left,right)<=trim&&center>=3&&center<length-3)return {center:center,shift:shift*confidence,sum:[64,512,512]};
 }
 var radius=Math.round(v.LightDiffusion*.18),sum=[0,0,0],total=0;
 for(var k=-radius;k<=radius;k++){
  var b=rows[0][clamp(center+k)];
  var weight=(radius+1-Math.abs(k))*(1-v.EdgeDefinition*.01*Math.min(1,diff(a,b)/96));
  for(var c=0;c<3;c++)sum[c]+=weight*b[c];
  total+=weight;
 }
 return {center:center,shift:shift*confidence,sum:sum.map(function(value){return 4*Math.round(value/total);})};
}
function zoneRgb(sum){
 var l=298*(sum[0]-64),u=sum[1]-512,v=sum[2]-512;
 return [l+459*v,l-55*u-136*v,l+541*u].map(function(x){return Math.max(0,Math.min(255,(x+512)>>10));});
}
function samplerEdge(spots,n,blend){
 var result=[];
 for(var i=0;i<n;i++){
  var pos=blend?Math.max(0,Math.min(spots.length-1,(i+.5)*spots.length/n-.5)):Math.floor(i*spots.length/n);
  var j=Math.floor(pos),t=pos-j;
  if(!t){result.push(spots[j]);continue;}
  result.push(spots[j].map(function(x,k){
   var value=x*(1-t)+spots[j+1][k]*t,low=Math.floor(value);
   return value-low===.5&&low%2===0?low:Math.round(value);
  }));
 }
 return result;
}
function edgeColor(colors,method,sampler){
 if(method==='side')return [0,1,2].map(function(k){
  return Math.round(colors.reduce(function(sum,rgb){return sum+rgb[k];},0)/colors.length);
 });
 if(sampler&&(method==='accent'||method==='highlight'))return chooseSample(colors,method,false);
 return null;
}
