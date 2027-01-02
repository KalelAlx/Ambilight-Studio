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
