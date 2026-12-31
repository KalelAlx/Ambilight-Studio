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
// Locate the dim / bright / off / medium signature along a horizontal edge.
// Require broad plateaus and independent scan lines with matching estimates.
function detectPhoto(data,w,h){
// @if desktop
 // A full display can sit anywhere in either phone orientation. Also check the
// @else
 // A full TV can sit anywhere in either phone orientation. Also check the
// @end
 // side lights if furniture hides the bottom or the upper wall is clipped.
 try{return scanBands(data,w,h);}catch(first){
  var rotated=new Uint8ClampedArray(data.length);
  for(var y=0;y<h;y++)for(var x=0;x<w;x++){
   var a=(y*w+x)*4,b=(x*h+y)*4;
   for(var c=0;c<3;c++)rotated[b+c]=data[a+c];
  }
  try{return scanBands(rotated,h,w);}catch(second){throw first;}
 }
}
function scanBands(data,w,h){
 var found=[],clippedRows=0;
 function median(a){a.sort(function(x,y){return x-y;});return Math.round((a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2);}
 for(var y=2;y<h-2;y+=Math.max(1,Math.floor(h/180))){
  var best=null,clipped=false;
  for(var skew=-3;skew<=3;skew++){
   var row=[];
   for(var x=0;x<w;x++){
    var yy=y+Math.round((x-w/2)*skew*.035);
    if(yy<1||yy>=h-1){row.push(null);continue;}
    var k=(yy*w+x)*4;
    row.push([0,1,2].map(function(c){return (data[k+c-w*4]+data[k+c]+data[k+c+w*4])/3;}));
   }
   for(var span=Math.max(44,w*.23);span<=w*1.15;span*=1.085){
    for(var left=-span*.08;left+span*.92<w;left+=Math.max(2,span*.04)){
     // Reject flat screen and room regions before measuring all 20 samples.
     var mid=left+span*.375,one=row[Math.round(mid)],two=row[Math.round(mid+span*.25)];
     if(!one||!two||Math.abs(one[0]-two[0]+2*(one[1]-two[1])+one[2]-two[2])<150)continue;
     var outerA=row[Math.round(left+span*.125)],outerB=row[Math.round(left+span*.875)];
     if(!outerA||!outerB)continue;
     var low=Math.min(one[1],two[1]),high=Math.max(one[1],two[1]);
     if(Math.min(outerA[1],outerB[1])<=low||Math.max(outerA[1],outerB[1])>=high)continue;
     var bands=[],noise=0;
     for(var i=0;i<4;i++){
      var center=left+(i+.5)*span/4,avg=[0,0,0],pts=[];
      for(var j=-2;j<=2;j++){
       var p=row[Math.round(center+j*span*.011)];
       if(!p)break;
       pts.push(p);
       for(var c=0;c<3;c++)avg[c]+=p[c]/5;
      }
      if(pts.length<5)break;
      for(var a=0;a<5;a++)for(var ch=0;ch<3;ch++)noise=Math.max(noise,Math.abs(pts[a][ch]-avg[ch]));
      bands.push(avg);
     }
     if(bands.length!==4)continue;
     for(var rev=0;rev<2;rev++){
      var b=rev?bands.slice().reverse():bands;
      var lum=b.map(function(p){return (p[0]+2*p[1]+p[2])/4;});
      var contrast=lum[1]-lum[2];
      if(contrast<48||lum[0]<lum[2]+10||lum[3]<lum[0]+6||lum[1]<lum[3]+6||noise>contrast*.16)continue;
      if(Math.max.apply(null,b[1])>=248){clipped=true;continue;}
      var score=contrast-3*noise+12*span/w;
      if(best&&best.score>=score)continue;
      try{best={left:left,span:span,y:y,score:score,value:photoEstimate([b[2],b[0],b[3],b[1]])};}catch(ignore){}
     }
    }
   }
  }
  if(best)found.push(best);
  else if(clipped)clippedRows++;
 }
 found.sort(function(a,b){return b.score-a.score;});
 // Require matching geometry on neighboring scan lines. This avoids pooling
 // isolated patches of screen content or lights elsewhere in a wide shot.
 var top=[],strength=0;
 found.forEach(function(seed){
  var group=found.filter(function(f){
   return Math.abs(f.y-seed.y)<Math.max(8,seed.span*.12)&&
    Math.abs(f.left-seed.left)<seed.span*.12&&Math.abs(f.span-seed.span)<seed.span*.13;
  }).slice(0,12);
  group=group.filter(function(f){return f.score>=group[0].score*.55;});
  var score=group.reduce(function(sum,f){return sum+f.score;},0);
  if(group.length>=3&&score>strength){top=group;strength=score;}
 });
// @if desktop
 if(top.length<3)throw Error(clippedRows>=3&&!found.length?'Too bright. Turn off flash and lower exposure.':'Pattern not found. Move closer and keep the display glow in view.');
// @else
 if(top.length<3)throw Error(clippedRows>=3&&!found.length?'Too bright. Turn off flash and lower exposure.':'Pattern not found. Move closer and keep the TV glow in view.');
// @end
 var rgb=[0,1,2].map(function(c){return median(top.map(function(f){return f.value.rgb[c];}));});
 var gamma=median(top.map(function(f){return f.value.gamma;}));
 var matches=top.filter(function(f){return rgb.every(function(v,c){return Math.abs(v-f.value.rgb[c])<12;});});
 if(matches.length<Math.max(3,top.length*.65))throw Error('The colors varied too much. Try again with less room light.');
 // Wall spill and camera tone mapping can distort brightness more than color.
 var reliable=gamma>50&&gamma<250&&matches.filter(function(f){
  return Math.abs(f.value.gamma-gamma)<30;
 }).length>=Math.max(3,top.length*.75);
 return {rgb:rgb,gamma:reliable?gamma:null};
}
// A phone can change white balance between shots. Only combine a majority
// of readable estimates that agree on every channel, regardless of file order.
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
// @if desktop
// Four gray squares define a bilinear map from display coordinates to photo pixels.
// @else
// Four gray squares define a bilinear map from TV coordinates to photo pixels.
// @end
function tvMatch(data,w,h,brightness){
 // Connected neutral patches on black. Use the wider center patch as the
 // scale and position reference so wall light cannot pull a marker sideways.
 var mask=new Uint8Array(w*h),queue=new Int32Array(w*h),patches=[];
 for(var k=0;k<mask.length;k++){
  var r=data[k*4],g=data[k*4+1],b=data[k*4+2],hi=Math.max(r,g,b);
  if(hi>=28&&Math.min(r,g,b)>=hi*.52)mask[k]=1;
 }
 function visit(n){if(mask[n]){mask[n]=0;queue[end++]=n;}}
 for(var start=0;start<mask.length;start++){
  if(!mask[start])continue;
  var end=0,left=w,right=0,top=h,bottom=0;
  visit(start);
  for(var j=0;j<end;j++){
   var n=queue[j],x=n%w,y=Math.floor(n/w);
   left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
   if(x)visit(n-1);
   if(x+1<w)visit(n+1);
   if(y)visit(n-w);
   if(y+1<h)visit(n+w);
  }
  var pw=right-left+1,ph=bottom-top+1;
  if(end>=12&&end>=pw*ph*.55)patches.push({x:(left+right)/2,y:(top+bottom)/2,w:pw,h:ph});
 }
 var points=[];
 patches.sort(function(a,b){return b.w-a.w;}).some(function(p){
  if(p.w<w*.07||p.w/p.h<1.3||p.w/p.h>2.3)return false;
  points=[];
  for(var i=0;i<4;i++){
   var tx=p.x+(i%2?1:-1)*p.w*7/6,ty=p.y+(i<2?-1:1)*p.h;
   var best=null,dist=p.w*.31;
   patches.forEach(function(q){
    if(q.w<p.w*.15||q.w>p.w*.45||q.h<q.w*.65||q.h>q.w*1.5)return;
    var d=Math.hypot(q.x-tx,q.y-ty);
    if(d<dist){dist=d;best=[q.x,q.y];}
   });
   if(!best)return false;
   points.push(best);
  }
  return true;
 });
 if(points.length!==4)throw Error('Include the center white patch, four gray squares and wall glow in one photo.');
 var width=points[1][0]-points[0][0],height=points[2][1]-points[0][1];
 if(height<25||Math.abs(points[3][0]-points[2][0]-width)>width*.18||
// @if desktop
    Math.abs(points[3][1]-points[1][1]-height)>height*.18)throw Error('Face the display directly and include all four squares.');
// @else
    Math.abs(points[3][1]-points[1][1]-height)>height*.18)throw Error('Face the TV directly and include all four squares.');
// @end
 function sample(u,v){
  u=(u-.15)/.7;v=(v-.2)/.6;
  function pos(c){return Math.round((1-v)*((1-u)*points[0][c]+u*points[1][c])+v*((1-u)*points[2][c]+u*points[3][c]));}
  var x=pos(0),y=pos(1);
  if(x<1||x>=w-1||y<1||y>=h-1)return null;
  var rgb=[0,0,0];
  for(var dy=-1;dy<=1;dy++)for(var dx=-1;dx<=1;dx++)
   for(var c=0;c<3;c++)rgb[c]+=data[((y+dy)*w+x+dx)*4+c]/9;
  if(Math.max.apply(null,rgb)>=248)return null;
  return rgb.map(function(n){n/=255;return n<=.04045?n/12.92:Math.pow((n+.055)/1.055,2.4);});
 }
 var white=sample(.5,.5),estimates=[];
 if(!white||Math.min.apply(null,white)<.025)throw Error('Center white is clipped or too dark. Tap the white square to set exposure.');
 function lum(p){return .213*p[0]+.715*p[1]+.072*p[2];}
 var gray=[.4,.5,.6].map(function(x){return sample(x,280/1080);});
 var chart=gray.every(function(p){return p&&lum(p)>.002;})&&lum(gray[0])<lum(gray[1])&&lum(gray[1])<lum(gray[2]);
 var tones=[],levels=[];
 for(var side=0;side<4;side++){
  if(chart&&side%2)continue;
  for(var offset=0.045;offset<=.16;offset+=.025){
   function wall(t){
    var v=side%2?offset*.5625:offset;
    if(side>=2)v+=1;else v=-v;
    return side%2?sample(v,t):sample(t,v);
   }
   var off=wall(.625),bright=wall(.375),dim=wall(.125),mid=wall(.875);
   if(!off||!bright||!dim||!mid)continue;
   function l(p){return .213*p[0]+.715*p[1]+.072*p[2];}
   if(l(bright)-l(off)<.035||l(mid)<=l(off)||l(dim)>=l(bright)||l(mid)>=l(bright))continue;
   var light=bright.map(function(n,c){return n-off[c];});
   if(Math.min.apply(null,light)<.012)continue;
   var gains=white.map(function(n,c){return 100*n*l(light)/(light[c]*l(white));});
   if(Math.max.apply(null,gains)>225||Math.min.apply(null,gains)<20)continue;
   estimates.push(gains);
   if(chart){
    // Compare relative slopes, so global phone exposure cancels out.
    var ratios=[dim,mid].map(function(p){return (lum(p)-lum(off))/lum(light);});
    var slopes=ratios.map(function(r,i){
     return Math.log(lum(gray[i])/lum(gray[2]))/Math.log(r);
    });
    if(ratios[0]>.012&&ratios[0]<ratios[1]&&ratios[1]<.9&&
       slopes.every(function(n){return n>=.5&&n<=2.5;})&&Math.abs(slopes[0]-slopes[1])<.35)
     tones.push(50*(slopes[0]+slopes[1]));
    if(offset<.1&&brightness>0)levels.push(brightness*Math.sqrt(lum(gray[2])/lum(light)));
   }
  }
 }
 function center(list){return [0,1,2].map(function(c){
  var a=list.map(function(p){return p[c];}).sort(function(a,b){return a-b;});
  return Math.round((a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2);
 });}
 var rgb=center(estimates);
 var agree=estimates.filter(function(p){return p.every(function(n,c){return Math.abs(n-rgb[c])<16;});});
 if(agree.length<Math.max(2,estimates.length*.5))throw Error('Wall light unclear. Include more wall and turn off flash.');
 var result={rgb:center(agree),gamma:null};
 if(!chart)return result;
 function stable(list,min,maxSpread,lo,hi){
  if(list.length<min)return null;
  list.sort(function(a,b){return a-b;});
  var mid=list[Math.floor(list.length/2)];
  if(list.filter(function(n){return Math.abs(n-mid)<=maxSpread;}).length<Math.max(min,list.length*.7))return null;
  return Math.round(Math.max(lo,Math.min(hi,mid)));
 }
 // Keep the one-shot gain correction conservative for camera tone mapping.
 result.rgb=result.rgb.map(function(n){return Math.round(100*Math.pow(n/100,.65));});
 result.gamma=stable(tones,2,18,50,250);
 result.brightness=stable(levels,2,15,Math.max(10,brightness-20),Math.min(100,brightness+20));
 var colors=[];
 function chroma(p,base,index){
  var v=p.map(function(n,c){return Math.sqrt(n/base[c]);});
  var k=index%3,a=v[k],b=(v[(k+1)%3]+v[(k+2)%3])/2;
  return (index<3?a-b:b-a)/(a+b);
 }
 for(var index=0;index<6;index++){
  var y=(index%3+2)/6;
  var ref=sample(index<3 ? .25 : .75,y),rat=[];
  if(!ref)continue;
  var target=chroma(ref,white,index);
  if(!(target>.08&&target<.85))continue;
  for(var j=1;j<=4;j++){
   var strip=sample(index<3?-j*.016:1+j*.016,(index%3+.5)/3);
   if(!strip||lum(strip)<.015)continue;
   var actual=chroma(strip,white.map(function(n,c){return n/rgb[c];}),index);
   if(actual>.06&&actual<.9)rat.push(100*Math.sqrt(target/actual));
  }
  var value=stable(rat,2,18,60,150);
  if(value!==null)colors.push(value);
 }
 result.saturation=stable(colors,4,20,70,135);
 return result;
}
var photoActive=false,closePhoto=function(){};
function addPhoto(section){
 var box=node('details',section);box.id='photoCal';box.hidden=true;
 node('summary',box,'Camera calibration');
 var example=el('photoExample');box.appendChild(example);example.hidden=false;
// @if desktop
 node('small',box,'Photograph the whole display and the wall glow together. Keep all four gray squares in view. Take one photo or select several from the same pattern. Photos stay on this device.');
// @else
 node('small',box,'Photograph the whole TV and the wall glow together. Keep all four gray squares in view. Take one photo or select several from the same pattern. Photos stay on this device.');
// @end
 var bar=node('div',box);bar.className='actions';
 function button(text,fn){var b=node('button',bar,text);b.type='button';b.onclick=fn;return b;}

 // A direct tap on a native input preserves the mobile browser's user gesture.
 function picker(text,camera){
  var label=node('label',bar,text);label.className='photoPick';label.hidden=true;
  var input=node('input',label);input.type='file';input.accept='image/*';
  input.setAttribute('aria-label',text);
  if(camera)input.setAttribute('capture','environment');else input.multiple=true;
  input.onchange=input.oninput=function(){
   if(!box.open||!input.files||!input.files.length)return;
   var files=Array.prototype.slice.call(input.files);
   input.value='';
   selected(files);
  };
  input.oncancel=function(){note.textContent='No photo selected. Try again or restart the pattern.';};
  return label;
 }
 var take=picker('Take photo',true),multi=picker('Select photos',false);
 var choices=node('div',box);choices.id='photoResults';

 var note=node('div',box);note.id='photoStatus';note.setAttribute('role','status');box.insertBefore(note,bar);
 var canvas=node('canvas',box);canvas.hidden=true;
 var ctx=canvas.getContext('2d'),proposal,timer,revision=0,matched=false;

 var start=button('Restart pattern',function(){begin();});
 function begin(){
  if(pending)return;
  if(saved.Sync===false||saved.Brightness<10){note.textContent='Enable Sync and save brightness of at least 10% first.';return;}
  clear();photoActive=true;
  var token=revision;
  start.hidden=true;take.hidden=multi.hidden=true;note.textContent='Starting the lights…';
  patternQueue=patternQueue.then(function(){
   if(token!==revision||!photoActive)return;
   return guidePost('calibrate',{step:10,reference:true});
  }).then(function(result){
   if(token!==revision||!photoActive)return;
   matched=!!(result&&result.reference);
   el('referenceMarks').style.display=matched?'':'none';
   if(!matched){
    return guidePost('calibrate',{step:9}).then(function(){
     if(token===revision)ready();
    });
   }
   ready();
   function ready(){
   note.textContent=matched?'Include all four markers and the glow within 60 seconds.':'Wall only · Pause on a dark screen. Only white balance and gamma are available.';
   take.hidden=multi.hidden=false;
   start.disabled=false;
   timer=setTimeout(function(){stop();note.textContent='Pattern ended. Choose your photo or restart.';},60000);
   }
  }).catch(function(e){if(token===revision){stop();note.textContent=e.message;}});
 }
 var use=button('Preview on strip',function(){
  if(!proposal)return;
  var v=values();
  ['Red','Green','Blue'].forEach(function(c,i){v[c]=proposal.rgb[i];});
  if(option.hidden===false&&gamma.checked){
   ['Gamma','Brightness','Saturation'].forEach(function(key){
    var value=proposal[key.toLowerCase()];
    if(value==null)return;
    v[key]=value;
    if(guiding)cameraAdjustments[key]=true;
   });
  }
  closePhoto();fill(v);showPattern(1);
 });
 use.hidden=true;
 var option=node('label',box),gamma=node('input',option);gamma.type='checkbox';
 option.appendChild(document.createTextNode(' Include measured adjustments'));option.hidden=true;
 button('Back to manual',function(){showPattern(1);});
 function stop(){
  clearTimeout(timer);start.hidden=false;
  if(photoActive){photoActive=false;sendPattern(0);}
 }
 function clear(keepSelection){
  revision++;stop();choices.textContent="";take.hidden=multi.hidden=keepSelection!==true;
  proposal=null;canvas.hidden=true;canvas.width=1;canvas.height=1;
  use.hidden=option.hidden=true;gamma.checked=false;note.textContent='';
 }
 function cameraMode(on){
  ['Red','Green','Blue'].forEach(function(c){el(c).closest('.row').classList.toggle('inactiveGain',on||!!step&&calibrationSteps()[step-1][3].indexOf(c)<0);});
  el('calNote').hidden=on;
 }
 closePhoto=function(){if(!box.open&&!photoActive)return;clear();box.open=false;cameraMode(false);};
 box.ontoggle=function(){
  if(box.open){
   clearTimeout(expiry);clearTimeout(updatePattern);cameraMode(true);
   start.click();
  }else if(calMethod==='Camera'&&step){
   clear();cameraMode(false);
   if(!document.hidden)showPattern(1);
  }
 };
 // Decode the selected File directly in sandboxed frames. Avoid blob URLs,
 // which can fail under opaque origins. Keep a FileReader path for WebKit.
 function decode(file,done){
  var finished=false,reader,img;
  var deadline=setTimeout(function(){finish(null,'Photo timed out. Try a smaller JPEG.');},15000);
  function finish(source,message){
   if(finished){if(source&&source.close)source.close();return;}
   finished=true;clearTimeout(deadline);
   if(img)img.onload=img.onerror=null;
   if(reader&&reader.readyState===1)reader.abort();
   try{done(source,message);}finally{if(source&&source.close)source.close();}
  }
  function fallback(){
   if(finished||reader)return;
   try{
    reader=new FileReader();
    reader.onerror=function(){finish(null,'Could not read the photo. Choose a local file.');};
    reader.onload=function(){
     if(finished)return;
     img=new Image();
     img.onerror=function(){finish(null,'Cannot decode this photo. Try a JPEG or PNG.');};
     img.onload=function(){finish(img);};
     img.src=reader.result;
    };
    reader.readAsDataURL(file);
   }catch(e){finish(null,'Could not open this photo. Try a JPEG or PNG.');}
  }
  try{
   if(typeof createImageBitmap==='function')createImageBitmap(file).then(function(bitmap){finish(bitmap);},fallback);
   else fallback();
  }catch(e){fallback();}
 }
 function offer(result,prefix){
  proposal=result;
  var details=['RGB '+result.rgb.join(' / ')+'%'];
  if(result.gamma!=null)details.push('Gamma '+(result.gamma/100).toFixed(2));
  if(result.brightness!=null)details.push('Brightness '+result.brightness+'%');
  if(result.saturation!=null)details.push('Saturation '+result.saturation+'%');
  note.textContent=(prefix||'')+details.join(' · ')+'. Other settings stay unchanged.';
  option.hidden=details.length===1;gamma.checked=true;
  take.hidden=multi.hidden=true;use.hidden=false;
 }
 function selected(files){
  clear(true);
  var token=revision,index=0,complete=false,results=[],reason='';
  take.hidden=multi.hidden=true;
  function next(){
   if(token!==revision)return;
   if(index===files.length){
    complete=true;
    if(!results.length){note.textContent=reason;take.hidden=multi.hidden=false;return;}
    try{
     var combined=combinePhotos(results);
     offer(combined,files.length>1?'Used '+combined.used+' of '+files.length+' · ':'');
    }catch(e){note.textContent=e.message;}
    return;
   }
   var file=files[index++];
   note.textContent='Measuring photo '+index+' of '+files.length+'…';
   decode(file,function(source,message){
    if(token!==revision)return;
    try{
     if(!source)throw Error(message);
     var scale=Math.min(1,420/Math.max(source.width,source.height));
     canvas.width=Math.round(source.width*scale);canvas.height=Math.round(source.height*scale);
     if(Math.min(canvas.width,canvas.height)<32)throw Error('Photo too small.');
     ctx.drawImage(source,0,0,canvas.width,canvas.height);
     var result=(matched?tvMatch:detectPhoto)(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,saved.Brightness);
     combinePhotos([result]);
     results.push(result);
     if(files.length>1){
      var title='Photo '+index+' · ';
      var choice=node('button',choices,title+result.rgb.join(' / '));
      choice.type='button';choice.onclick=function(){
       if(token!==revision)return;
       if(!complete){revision++;choices.textContent='';}
       offer(result,title);
      };
     }
    }catch(err){
     reason=err.message||'Could not measure this photo.';
     if(files.length>1)node('small',choices,'Photo '+index+' · '+reason);
    }finally{canvas.width=canvas.height=1;}
    setTimeout(next,0);
   });
  }
  next();
 }

}

// FastLED color.h TypicalSMD5050 and Typical8mmPixel, converted to percentages.
