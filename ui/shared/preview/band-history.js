function bandHistory(){
 var data=[new Uint8Array(40),new Uint8Array(40),new Uint8Array(40)],last=-1;
 return {data:data,push:function(bands,now){
  var tick=Math.floor(now/60);
  if(!bands||last<0||tick-last>=40||tick<last)data.forEach(function(row){row.fill(0);});
  else if(tick>last)data.forEach(function(row){row.copyWithin(0,tick-last);row.fill(0,40-(tick-last));});
  last=bands?tick:-1;
  if(bands)for(var i=0;i<3;i++)data[i][39]=Math.max(data[i][39],bands[i]);
 }};
}
