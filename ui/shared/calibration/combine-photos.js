function combinePhotos(results){
 var usable=results.filter(function(p){
  return Math.max.apply(null,p.rgb)/Math.max(1,Math.min.apply(null,p.rgb))<=4;
 });
 if(!usable.length)throw Error('Strong color cast. Pause on a dark screen and retake without flash.');
 function median(a){
  a.sort(function(x,y){return x-y;});
  return Math.round((a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2);
 }
 function center(list){return [0,1,2].map(function(i){return median(list.map(function(p){return p.rgb[i];}));});}
 var mid=center(usable);
 var agreed=usable.filter(function(p){return p.rgb.every(function(v,i){return Math.abs(v-mid[i])<=8;});});
 if(agreed.length<=usable.length/2)
  throw Error('Photos disagree. Select one result to preview.');
 var gammas=agreed.map(function(p){return p.gamma;});
 var stable=gammas.indexOf(null)<0&&Math.max.apply(null,gammas)-Math.min.apply(null,gammas)<=20;
 var result={rgb:center(agreed),gamma:stable?median(gammas):null,used:agreed.length};
 ['brightness','saturation'].forEach(function(key){
  var a=agreed.map(function(p){return p[key];}).filter(function(n){return typeof n==='number'&&isFinite(n);});
  if(a.length>agreed.length/2&&Math.max.apply(null,a)-Math.min.apply(null,a)<=20)result[key]=median(a);
 });
 return result;
}
