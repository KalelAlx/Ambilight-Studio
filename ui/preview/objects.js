function paintParts(c,v,list,height,editing,physical,stand){
 const canvas=c.canvas,total=sides.reduce((a,k)=>a+v[k+'Count'],0);
 const exact=stripFrame&&objectFrame.length===total*3;
 const rgb=Uint8Array.from(exact?objectFrame:stripFrame,ch=>ch.charCodeAt(0));
 if(rgb.length)displayStripColors(relativeToWhite(rgb,saved));
 const targets=[];
 function box(x,y,w,h,r,color){
  c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=color;c.fill();
 }
 function fade(y,h,...colors){
  const g=c.createLinearGradient(0,y,0,y+h);
  colors.forEach((color,j)=>g.addColorStop(j/(colors.length-1),color));return g;
 }
 function glow(x,y,w,h,color,blend='screen'){
  const packed=parseInt(color.slice(1),16);
  const peak=Math.max(packed>>16,(packed>>8)&255,packed&255);
  if(!peak)return;
  c.save();c.globalAlpha*=peak/255;
  c.globalCompositeOperation=blend;c.translate(x,y);c.scale(w,h);
  const g=c.createRadialGradient(0,0,0,0,0,1);
  // Canvas interpolates unpremultiplied stops. Transparent black creates
  // dark rings when the canvas sits over a bright fullscreen background.
  g.addColorStop(0,color);g.addColorStop(1,color+'00');
  c.fillStyle=g;c.fillRect(-1,-1,2,2);c.restore();
 }
 // Contact shading stays on the surface, never on the wall or in the LED bloom.
 function contact(x,y,w,h){
  c.save();c.translate(x,y);c.scale(w,h);
  const g=c.createRadialGradient(0,0,0,0,0,1);
  g.addColorStop(0,'#26345432');g.addColorStop(1,'#26345400');
  c.fillStyle=g;c.fillRect(-1,-1,2,2);c.restore();
 }
 c.save();c.translate(-80,-24);
 // The tabletop must sit behind the light pools, even when added last.
 const order=list.map((s,i)=>i).sort((i,j)=>Number(list[j].icon==='Desk')-Number(list[i].icon==='Desk'));
 // Paint the stand on the desktop and behind the movable accessories.
 if(stand)order.splice(list.filter(s=>s.icon==='Desk').length,0,-1);
 order.forEach(i=>{
  if(i===-1){
   const top=height*.84-30;
   const desk=targets.find(t=>Math.abs(t.x-280)<t.w/2&&t.y-t.h/2>top);
   // The plate begins at the rear edge of the drawn tabletop.
   const foot=desk?desk.y-desk.h/2+2:top+26;
   const w=Math.min(106,106*physical.zoom);
   if(desk)contact(280,foot+3,w*.7,Math.min(5,desk.h*.3));
   box(269,top,22,foot-top,2,fade(top,foot-top,'#25283d','#727992','#ccd2df'));
   box(280-w/2,foot-2,w,5,2,fade(foot-2,5,'#e2e7f4','#62667c'));
   return;
  }
  const s=list[i],type=s.icon;
  const [bw,bh]=({Desk:[500,28],Speaker:[52,136],Shelf:[200,14],'Light bar':[18,106],
   Lamp:[64,88],Panel:[76,72],Tower:[67,114],Custom:[105,40]})[type];
  const scale=type==='Speaker'?partInches(s)*physical.pitch/89:
   type==='Desk'?partInches(s)*physical.pitch/472:Math.min(530/bw,Math.max(.25,Math.min(1.6,s.size/100)));
  const w=bw*scale,h=bh*scale;
  let x=Math.max(12+w/2,Math.min(548-w/2,s.x*5.6)),y=Math.max(10+h/2,Math.min(height-h/2-14,s.y*height/100));
  const tableTarget=type==='Speaker'&&mounts.indexOf(s.mount)>0&&targets.find(t=>list[t.i].icon==='Desk');
  const corner=tableTarget&&cornerPosition(s,tableTarget,w,scale,physical.pitch);
  if(corner){x=corner.x;y=corner.y;}
  const disabled=!v[s.edge]||s.start<1||s.start+s.count-1>v[s.edge+'Count'];
  function swatch(f){
   if(disabled)return '#000000';
   if(!rgb.length){
    if(type==='Speaker')return previewTheme.accents[x<280?0:2];
    return previewTheme.accents[type==='Desk'?1:i%3];
   }
   const idx=wireIndex(v,s.edge,s.start+Math.round(f*Math.max(0,s.count-1)));
   const offset=3*(exact?idx:previewSlot(idx,total));
   return '#'+(0x1000000+(rgb[offset]<<16)+(rgb[offset+1]<<8)+rgb[offset+2]).toString(16).slice(1);
  }
  targets.push({i,x,y,w,h,corner});
  c.save();c.translate(x,y);c.scale(scale,scale);
  const color=swatch(.5),a=-bw/2,b=-bh/2;
  const shell=fade(b,bh,'#fafaff','#c6d0e2','#777e98');
  const vertical=['Light bar','Tower'].includes(type);
  const line=c.createLinearGradient(a,b,vertical?a:-a,vertical?-b:b);
  const samples=Math.min(32,Math.max(2,s.count));
  for(let j=0;j<samples;j++){
   const f=j/(samples-1),col=swatch(f);line.addColorStop(f,col);
   if(type==='Shelf')glow(a+bw*f,0,bw/samples*1.8,28,col);
  }
  if(type==='Desk'){
// @ui preview/desk.js
  }else if(type==='Shelf'){
   box(a,b,bw,bh,4,shell);box(a,b,bw,5,2,line);
  }else if(type==='Speaker'){
// @ui preview/speakers.js
  }else{
   glow(0,0,bw*.9+24,bh*.9+14,color);
   if(type==='Lamp'){
    box(-3,0,6,42,2,shell);box(-22,40,44,4,2,shell);
    box(a,b,bw,47,18,line);
   }else{
    box(a,b,bw,bh,8,'#252a3e');box(a+3,b+3,bw-6,bh-6,6,line);
    if(type==='Tower')for(const cy of [-26,26]){
     box(-23,cy-23,46,46,23,'#0a1022');box(-16,cy-16,32,32,16,color);
    }
    if(type==='Custom'){
     box(a+3,b+3,bw-6,bh-6,5,'#101425bb');
     c.font='bold 14px system-ui';c.fillStyle='white';c.textAlign='center';c.fillText(s.name,0,5,bw-10);
    }
   }
  }
  c.restore();
 });
 if(editing&&list[chosen]?.icon!=='Desk'&&list[chosen]){
  const {x,y,w,h}=targets.find(t=>t.i===chosen);
  c.strokeStyle=previewTheme.accents[0];c.lineWidth=1.5;c.setLineDash([5,4]);
  c.beginPath();c.roundRect(x-w/2-5,y-h/2-5,w+10,h+10,8);c.stroke();
  const tx=Math.max(72,Math.min(488,x)),ty=y-h/2>34?y-h/2-19:y+h/2+19;
  box(tx-65,ty-11,130,22,10,'#101425ee');c.font='600 13px system-ui';
  c.fillStyle='white';c.textAlign='center';c.fillText(list[chosen].name,tx,ty+4,120);
 }
 c.restore();
 if(!editing)return;
 function point(e){
  const r=canvas.getBoundingClientRect();return [(e.clientX-r.left)*560/r.width,(e.clientY-r.top)*height/r.height];
 }
 canvas.onpointerdown=e=>{
  if(pending)return;
  const [x,y]=point(e),hit=targets.slice().reverse().find(t=>Math.abs(t.x-x)<t.w/2+4&&Math.abs(t.y-y)<t.h/2+4);
  if(!hit)return;
  dragPart={dx:x-hit.x,dy:y-hit.y,corner:hit.corner};canvas.setPointerCapture(e.pointerId);choosePart(hit.i);
 };
 canvas.onlostpointercapture=()=>{dragPart=null;};
 canvas.onpointermove=e=>{
  if(!dragPart||pending)return;
  const [x,y]=point(e);
  if(dragPart.corner){
   const {side,edge,rear,w,scale,pitch}=dragPart.corner;
   const s=parts[chosen];
   s.overhang=Math.max(0,Math.min(80,Math.round(50+side*(x-dragPart.dx-edge)*100/w)));
   s.lift=Math.max(0,Math.min(24,Math.round((rear-y+dragPart.dy-21*scale)*10/pitch)/10));
   el('part-overhang').value=s.overhang;el('part-lift').value=s.lift;
   change();return;
  }
  for(const [k,p] of [['x',(x-dragPart.dx)/5.6],['y',(y-dragPart.dy)*100/height]]){
   parts[chosen][k]=Math.max(0,Math.min(100,Math.round(p)));
   el('part-'+k).value=parts[chosen][k];
  }
  change();
 };
}
