function previewYuv(rgb){
 var r=rgb[0],g=rgb[1],b=rgb[2];
 return [16+Math.round(.183*r+.614*g+.062*b),128+Math.round(-.101*r-.339*g+.44*b),128+Math.round(.44*r-.399*g-.041*b)];
}
function chooseSample(list,method,native){
 function score(a){
  if(method==='highlight')return native?a[0]:54*a[0]+183*a[1]+19*a[2];
  return native?(a[1]-128)*(a[1]-128)+(a[2]-128)*(a[2]-128):Math.max.apply(null,a)-Math.min.apply(null,a);
 }
 return list.reduce(function(a,b){return score(b)>score(a)?b:a;});
}
function zoneSum(list,method){
 var pick=method==='inner'?list[3]:method==='accent'||method==='highlight'?chooseSample(list,method,true):null;
 if(pick)return pick.map(function(x){return 4*x;});
 var sum=[0,0,0];
 list.forEach(function(a){for(var k=0;k<3;k++)sum[k]+=a[k];});
 if(method==='average'){
  for(var i=0;i<4;i++){
   var odd=list[i],u=4*odd[1]-sum[1],v=4*odd[2]-sum[2];
   if(u*u+v*v<9*32*32)continue;
   var a=list[(i+1)%4],b=list[(i+2)%4],c=list[(i+3)%4];
   if(Math.max(a[1],b[1],c[1])-Math.min(a[1],b[1],c[1])>12||
      Math.max(a[2],b[2],c[2])-Math.min(a[2],b[2],c[2])>12)continue;
   return sum.map(function(x,k){return Math.floor((4*(x-odd[k])+1)/3);});
  }
 }
 if(method!=='weighted'&&method!=='median')return sum;
 return sum.map(function(x,k){
  var a=list[0][k],b=list[1][k],c=list[2][k],d=list[3][k];
  if(method==='weighted')return 4*Math.floor((4*a+3*b+2*c+d+5)/10);
  return 4*Math.floor((x-Math.min(a,b,c,d)-Math.max(a,b,c,d)+1)/2);
 });
}
