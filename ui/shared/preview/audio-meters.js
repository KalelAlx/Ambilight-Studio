 var showMeters=false;
 function meters(){
  showMeters=true;
  var stacked=W<225,pad=Math.min(10,H*.085,W*.06),gap=pad*.75;
  var width=stacked?W-pad*2:(W-2*pad-2*gap)/3;
  var height=stacked?(H-2*pad-2*gap)/3:H-pad*2;
  c.save();c.beginPath();c.rect(X,Y,W,H);c.clip();
  var levels=[];
  ['Bass','Mid','Treble'].forEach(function(name,i){
   var x=X+pad+(stacked?0:i*(width+gap)),y=Y+pad+(stacked?i*(height+gap):0);
   var accent=previewTheme.accents[i],series=bandTrail.data[i];
   var level=audioBands?audioBands[i]/255:0;
   var text=audioBands?Math.round(level*100)+'%':'—';
   levels.push(name+' '+text);
   var panel=c.createLinearGradient(x,y,x+width,y+height);
   panel.addColorStop(0,accent+'30');panel.addColorStop(.55,'#ffffff09');panel.addColorStop(1,accent+'16');
   plate(x,y,width,height,Math.min(10,height*.14),panel,accent+'50');
   var inset=Math.min(10,width*.085),head=y+Math.min(height*.2,17);
   var font=Math.min(12,width*.13,height*.18);
   dot(x+inset+2,head,2.25,accent);
   c.textAlign='left';c.textBaseline='middle';c.fillStyle=previewTheme.text;
   c.font='550 '+font+'px system-ui';c.fillText(name,x+inset+9,head,width*.44);
   c.textAlign='right';c.font='600 '+font+'px ui-monospace, monospace';c.fillStyle=accent;
   c.fillText(text,x+width-inset,head,width*.32);
   var bottom=y+height-inset-6,top=head+font,pitch=(width-2*inset)/series.length;
   var ink=c.createLinearGradient(0,top,0,bottom);
   ink.addColorStop(0,'#ffffff');ink.addColorStop(.32,accent);ink.addColorStop(1,accent+'55');
   for(var n=1;n<=3;n++)box(x+inset,bottom-(bottom-top)*n/3,width-inset*2,.5,'#ffffff17');
   for(var k=0;k<series.length;k++){
    var amplitude=Math.max(.8,series[k]/255*(bottom-top));
    box(x+inset+k*pitch,bottom-amplitude,pitch*.68,amplitude,ink);
   }
   var rail=width-inset*2;
   plate(x+inset,bottom+5,rail,2.6,1.3,'#ffffff19');
   if(level)plate(x+inset,bottom+5,level*rail,2.6,1.3,accent);
  });
  c.restore();
  el('guideArt').setAttribute('aria-label',audioBands?levels.join(', '):'Waiting for audio levels');
 }
