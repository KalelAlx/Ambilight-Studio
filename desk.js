// Segment positions are one-based in front view. Horizontal edges read left
// to right, vertical edges top to bottom. Wiring rotation is applied last.
const sides=['Top','Right','Bottom','Left'];
const objects=['Desk','Speaker','Shelf','Light bar','Lamp','Panel','Tower','Custom'];
const sampling=['Follow edge','Full edge','Reverse edge','First corner','Last corner'];
function segmentError(list,v){
 if(!Array.isArray(list)||list.length>32)return 'Choose up to 32 segments.';
 for(const [i,s] of list.entries()){
  if(!s||!objects.includes(s.icon)||!sides.includes(s.edge)||!sampling.includes(s.mode)||
     typeof s.name!=='string'||!s.name.trim()||s.name.length>32||
     !['start','count','x','y','size'].every(k=>Number.isInteger(s[k]))||
     s.x<0||s.x>100||s.y<0||s.y>100||s.size<25||s.size>160||
     s.start<1||s.count<1||s.start+s.count-1>4096||
     (s.inches!==undefined&&(!Number.isFinite(s.inches)||!Number.isInteger(s.inches*10)||s.inches<1||s.inches>(s.icon==='Speaker'?60:240)))||
     Object.keys(s).length!==(s.inches===undefined?9:10))return 'Check the name, size and LED range of segment '+(i+1)+'.';
  if(v&&s.start+s.count-1>v[s.edge+'Count'])return s.name+' exceeds the '+s.edge.toLowerCase()+' edge of '+v[s.edge+'Count']+' LEDs.';
  const other=list.slice(0,i).find(t=>t.edge===s.edge&&t.start<s.start+s.count&&s.start<t.start+t.count);
  if(other)return other.name+' and '+s.name+' overlap on the '+s.edge.toLowerCase()+' edge.';
 }
 return '';
}
function deskPreset(v){
 const n=v.BottomCount,l=v.DeskLeft??Math.max(1,Math.round(n*.1)),r=v.DeskRight??l;
 return [
  {icon:'Desk',name:'Desk',inches:v.DeskWidth??64,edge:'Bottom',start:l+1,count:n-l-r,x:50,y:84,size:100,mode:'Full edge'},
  {icon:'Speaker',name:'Left speaker',edge:'Bottom',start:1,count:l,x:12,y:58,size:100,mode:'First corner'},
  {icon:'Speaker',name:'Right speaker',edge:'Bottom',start:n-r+1,count:r,x:88,y:58,size:100,mode:'Last corner'}
 ].filter(s=>s.count>0);
}
function wireIndex(v,edge,position){
 const counts=sides.map(k=>v[k+'Count']),side=sides.indexOf(edge);
 const sum=i=>counts.slice(0,i).reduce((a,b)=>a+b,0);
 const origin=sum(['top-left','top-right','bottom-right','bottom-left'].indexOf(v.StartCorner))+v.Offset;
 const logical=sum(side)+(side>=2?counts[side]-position:position-1);
 const index=v.Direction==='reverse'?origin-1-logical:logical-origin;
 return (index%sum(4)+sum(4))%sum(4);
}
// Legacy layouts used a percentage for the entire speaker, including its stand.
function partInches(s){
 return Math.min(s.icon==='Speaker'?60:240,Math.max(1,s.inches??(s.icon==='Speaker'?Math.round(120*s.size/100)/10:64)));
}
function sceneScale(v,list,w,h){
 const diagonal=Math.min(160,Math.max(5,v.MonitorInches||49));
 const width=diagonal*w/Math.hypot(w,h),height=width*h/w;
 const desks=list.filter(s=>s.icon==='Desk').map(partInches);
 const tallest=Math.max(0,...list.filter(s=>s.icon==='Speaker').map(partInches));
 // Fit all measured objects using the same number of drawing units per inch.
 const pitch=Math.min(472/(desks.length?Math.max(...desks):64),454/width,320/height,160/tallest);
 return {pitch,zoom:width*pitch/w,minHeight:Math.ceil((tallest*pitch+78)/.84)};
}
if(typeof module!=='undefined')module.exports={segmentError,deskPreset,wireIndex,sceneScale};

let parts=[],chosen=0,sceneOpen=true,dragPart=null;
function layoutChanged(){return JSON.stringify(parts)!==JSON.stringify(saved.Segments||[]);}
function sceneActive(){return activeGroup==='Strip'&&!guiding&&sceneOpen&&parts.length>0;}
function layoutAction(host,label,fn){
 const button=node('button',host,label);button.type='button';button.onclick=fn;return button;
}
function setupDesigner(section){
 Object.assign(glyphs,{
  Speaker:'M5 2h14v20H5ZM12 6a1 1 0 1 0 .01 0M12 11a4 4 0 1 0 .01 0',
  Shelf:'M2 15h20v3H2Zm4 3v3m12-3v3M5 15V6h6v9m2 0V4h5v11',
  'Light bar':'M8 3h8v15H8Zm-2 18h12M12 6v9',
  Lamp:'M7 3h10l4 11H3Zm5 11v7m-5 0h10',
  Panel:'M12 2 21 7v10l-9 5-9-5V7Z',
  Tower:'M5 2h14v20H5ZM9 6h6M9 10h6M12 16v1',
  Custom:'M3 3h18v18H3ZM7 12h10m-5-5v10'
 });
 const root=node('div',section);root.id='designer';
 const head=node('div',root);head.className='partTools';node('strong',head,'Segments');
 layoutAction(head,'+ Add',()=>{
  const v=values();
  for(const edge of ['Bottom','Top','Left','Right']){
   let start=1;
   const used=parts.filter(s=>s.edge===edge).sort((a,b)=>a.start-b.start);
   for(const s of used){if(s.start>start)break;start=s.start+s.count;}
   const end=used.find(s=>s.start>start)?.start||v[edge+'Count']+1;
   if(start>=end)continue;
   parts.push({name:'Segment '+(parts.length+1),icon:'Light bar',edge,start,count:Math.min(16,end-start),
    x:15+(parts.length*17)%70,y:35,size:100,mode:'Follow edge'});
   choosePart(parts.length-1);return;
  }
  el('partStatus').textContent='All LEDs assigned. Shorten an existing segment to free LEDs.';
 }).id='newPart';
 layoutAction(head,'Desk + speakers',()=>{
  const v=values();
  parts=parts.filter(s=>s.edge!=='Bottom').concat(deskPreset(v));
  choosePart(parts.length-3);
 }).id='partPreset';
 layoutAction(head,'Wiring',()=>{sceneOpen=!sceneOpen;change();}).id='sceneSwitch';
 node('div',root).id='partList';node('div',root).id='partForm';
 node('div',root).id='partBar';
 node('div',root).id='partStatus';el('partStatus').setAttribute('role','status');
}
function choosePart(i){
 chosen=Math.max(0,i);sceneOpen=true;renderParts();change();
}
function renderParts(){
 const list=el('partList'),form=el('partForm');
 list.replaceChildren();form.replaceChildren();
 parts.forEach((s,i)=>{
  const b=layoutAction(list,s.name,()=>choosePart(i));
  icon(b,s.icon);b.setAttribute('aria-pressed',i===chosen);
 });
 const part=parts[chosen];if(!part)return;
 function field(key,title,options){
  const label=node('label',form,title);
  const input=node(Array.isArray(options)?'select':'input',label);
  input.id='part-'+key;
  if(Array.isArray(options))options.forEach(o=>node('option',input,o));
  else if(options){input.type='number';input.min=options.min;input.max=options.max;input.step=options.step||1;}
  else input.maxLength=32;
  input.value=part[key]??partInches(part);
  input.oninput=()=>{
   part[key]=input.type==='number'?Number(input.value):input.value;
   if(key==='icon'){delete part.inches;renderParts();change();return;}
   const chip=list.children[chosen];chip.textContent=part.name||'Untitled';icon(chip,part.icon);
   change();
  };
 }
 field('name','Name');field('icon','Icon',objects);field('edge','Edge',sides);
 field('mode','Screen sampling',sampling);field('start','First on edge',{min:1,max:4096});
 field('count','LED count',{min:1,max:4096});
 field('x','Horizontal %',{min:0,max:100});field('y','Vertical %',{min:0,max:100});
 if(part.icon==='Desk')field('inches','Desk width (in)',{min:1,max:240,step:.1});
 else if(part.icon==='Speaker')field('inches','Cabinet height (in)',{min:1,max:60,step:.1});
 else field('size','Size %',{min:25,max:160});
 layoutAction(form,'Remove',()=>{parts.splice(chosen,1);choosePart(Math.min(chosen,parts.length-1));});
}
function updateDesigner(v){
 const s=parts[chosen],issue=segmentError(parts,v);
 el('designer').hidden=guiding;
 el('newPart').disabled=parts.length>=32;
 el('partPreset').disabled=v.BottomCount<3||parts.some(t=>t.edge==='Bottom')||parts.length>29;
 el('partPreset').title='Uses the entire bottom edge. Remove bottom segments first.';
 el('sceneSwitch').hidden=!parts.length;
 el('sceneSwitch').textContent=sceneOpen?'Wiring':'Scene';
 if(!el('partBar').adjusting)rangeBar(v);
 const status=el('partStatus');
 status.classList.toggle('problem',!!issue);
 status.textContent=issue||(s?s.edge+' '+s.start+'–'+(s.start+s.count-1)+' of '+v[s.edge+'Count']+
  '  ·  Strip LEDs '+(wireIndex(v,s.edge,s.start)+1)+' → '+(wireIndex(v,s.edge,s.start+s.count-1)+1)+
  (v[s.edge]?'':'  ·  Edge off'):'Assign sections of your existing strip to objects. The desk preset uses the entire bottom edge.');
}

// Draw in the display's coordinate system. Keep the original display and audio
// renderer intact, with extra space around it for independently placed objects.
function paintParts(c,v,list,height,editing,physical){
 const canvas=c.canvas,total=sides.reduce((a,k)=>a+v[k+'Count'],0);
 const rgb=Uint8Array.from(stripFrame,ch=>ch.charCodeAt(0));
 if(rgb.length)displayStripColors(relativeToWhite(rgb,saved));
 const targets=[];
 function box(x,y,w,h,r,color){
  c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=color;c.fill();
 }
 function fade(y,h,...colors){
  const g=c.createLinearGradient(0,y,0,y+h);
  colors.forEach((color,j)=>g.addColorStop(j/(colors.length-1),color));return g;
 }
 function glow(x,y,w,h,color){
  c.save();c.globalCompositeOperation='screen';c.translate(x,y);c.scale(w,h);
  const g=c.createRadialGradient(0,0,0,0,0,1);
  g.addColorStop(0,color);g.addColorStop(1,'transparent');
  c.fillStyle=g;c.fillRect(-1,-1,2,2);c.restore();
 }
 c.save();c.translate(-80,-24);
 // The tabletop must sit behind the light pools, even when added last.
 const order=list.map((s,i)=>i).sort((i,j)=>Number(list[j].icon==='Desk')-Number(list[i].icon==='Desk'));
 order.forEach(i=>{
  const s=list[i],type=s.icon;
  const [bw,bh]=({Desk:[500,28],Speaker:[52,136],Shelf:[200,14],'Light bar':[18,106],
   Lamp:[64,88],Panel:[76,72],Tower:[67,114],Custom:[105,40]})[type];
  const scale=type==='Speaker'?partInches(s)*physical.pitch/89:
   type==='Desk'?partInches(s)*physical.pitch/472:Math.min(530/bw,Math.max(.25,Math.min(1.6,s.size/100)));
  const w=bw*scale,h=bh*scale;
  const x=Math.max(12+w/2,Math.min(548-w/2,s.x*5.6)),y=Math.max(10+h/2,Math.min(height-h/2-14,s.y*height/100));
  const disabled=!v[s.edge]||s.start<1||s.start+s.count-1>v[s.edge+'Count'];
  function swatch(f){
   if(disabled)return '#000000';
   if(!rgb.length){
    if(type==='Speaker')return previewTheme.accents[x<280?0:2];
    return previewTheme.accents[type==='Desk'?1:i%3];
   }
   const idx=wireIndex(v,s.edge,s.start+Math.round(f*Math.max(0,s.count-1)));
   const offset=3*previewSlot(idx,total);
   return 'rgb('+rgb.slice(offset,offset+3).join(',')+')';
  }
  targets.push({i,x,y,w,h});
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
   // Overlapping pools soften the individual LED samples into reflected light.
   function wash(){
    const stops=16;
    for(let j=0;j<stops;j++){
     const f=(j+.5)/stops;
     glow(a+14+(bw-28)*f,b+2,84,54,swatch(f));
    }
   }
   c.save();c.globalAlpha=.23;wash();c.restore();
   box(a,9,bw,5,2,fade(9,5,'#dfe6f5','#767f9c'));
   c.save();c.beginPath();c.moveTo(a+14,b);c.lineTo(-a-14,b);
   c.lineTo(-a,10);c.lineTo(a,10);c.closePath();c.clip();
   box(a,b,bw,25,0,fade(b,25,'#353c56','#868da5','#dce2ef'));
   c.globalAlpha=.24;wash();
   c.restore();
  }else if(type==='Shelf'){
   box(a,b,bw,bh,4,shell);box(a,b,bw,5,2,line);
  }else if(type==='Speaker'){
   // Extend the post to a nearby tabletop without moving the cabinet.
   const table=targets.find(t=>list[t.i].icon==='Desk'&&Math.abs(x-t.x)<t.w/2-12&&
    t.y-t.h/3-y>28*scale&&Math.abs(t.y-t.h/3-y-61*scale)<Math.max(48*scale,64));
   const foot=table?(table.y-table.h/3-y)/scale:61;
   const post=Math.max(0,foot-19);
   box(-4,19,8,post,1,fade(19,post,'#f4f6ff','#8791ac'));
   box(-20,foot-2,40,4,2,'#d2d9ed');
   c.save();
   c.globalAlpha=.46;glow(0,25,60,post+36,color);
   c.globalAlpha=.56;glow(0,foot+3,67,23,color);
   c.globalAlpha=.39;glow(0,foot-2,40,post+8,color);
   c.restore();
   box(a,b,bw,89,5,fade(b,89,'#ffffff','#e0e5f5','#9299b5'));
   box(-1.6,15,3.2,2.4,1,color);
   for(const [cy,r] of [[-50,11],[-10,21.5]]){
    const cone=c.createRadialGradient(-2,cy-2,1,0,cy,r);
    ['#697187','#090b15','#414957','#111524','#080913','#788299'].forEach((col,j)=>cone.addColorStop(j/5,col));
    box(-r,cy-r,2*r,2*r,r,cone);
   }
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
  dragPart={dx:x-hit.x,dy:y-hit.y};canvas.setPointerCapture(e.pointerId);choosePart(hit.i);
 };
 canvas.onlostpointercapture=()=>{dragPart=null;};
 canvas.onpointermove=e=>{
  if(!dragPart||pending)return;
  const [x,y]=point(e);
  for(const [k,p] of [['x',(x-dragPart.dx)/5.6],['y',(y-dragPart.dy)*100/height]]){
   parts[chosen][k]=Math.max(0,Math.min(100,Math.round(p)));
   el('part-'+k).value=parts[chosen][k];
  }
  change();
 };
}

// Moving a shared boundary never changes the total or creates an overlap.
function rangeBar(v){
 const bar=el('partBar'),part=parts[chosen];
 bar.hidden=!part||!!segmentError(parts,v);
 if(bar.hidden)return;
 const n=v[part.edge+'Count'];
 const row=parts.filter(t=>t.edge===part.edge).sort((a,b)=>a.start-b.start);
 bar.replaceChildren();
 row.forEach(s=>{
  const b=layoutAction(bar,'',()=>choosePart(parts.indexOf(s)));
  b.title=s.name+' · '+s.count+' LEDs';
  b.setAttribute('aria-label',b.title);
  b.style.cssText='left:'+100*(s.start-1)/n+'%;width:'+100*s.count/n+'%;background:'+previewTheme.accents[parts.indexOf(s)%3];
 });
 for(let j=1;j<row.length;j++){
  const l=row[j-1],r=row[j];
  if(l.start+l.count!==r.start)continue;
  const knob=node('input',bar);
  knob.type='range';knob.min=l.start;knob.max=r.start+r.count-2;knob.value=r.start-1;
  knob.setAttribute('aria-label',l.name+' / '+r.name+' boundary');
  knob.title=knob.getAttribute('aria-label');

  function paint(){
   knob.style.left=100*(r.start-1)/n+'%';
   const before=bar.children[j-1],after=bar.children[j];
   before.style.width=100*l.count/n+'%';
   after.style.left=knob.style.left;after.style.width=100*r.count/n+'%';
   before.title=l.name+' · '+l.count+' LEDs';after.title=r.name+' · '+r.count+' LEDs';
  }
  paint();
  function resize(value){
   knob.min=l.start;knob.max=r.start+r.count-2;
   r.start=Math.max(+knob.min,Math.min(+knob.max,value))+1;
   r.count=Number(knob.max)+2-r.start;l.count=r.start-l.start;
   knob.value=r.start-1;paint();
   el('part-start').value=part.start;el('part-count').value=part.count;
   bar.adjusting=true;change();bar.adjusting=false;
  }
  knob.oninput=()=>resize(+knob.value);
  knob.onpointerdown=e=>{
   e.preventDefault();knob.focus();knob.setPointerCapture(e.pointerId);
   const x=e.clientX,from=r.start-1;
   knob.onpointermove=ev=>resize(from+Math.round((ev.clientX-x)*n/bar.clientWidth));
  };
  knob.onlostpointercapture=()=>{knob.onpointermove=null;rangeBar(values());};
  knob.onchange=()=>{if(!knob.onpointermove)paint();};
 }
}
