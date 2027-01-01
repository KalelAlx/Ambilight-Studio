// Segment positions are one-based in front view. Horizontal edges read left
// to right, vertical edges top to bottom. Wiring rotation is applied last.
const sides=['Top','Right','Bottom','Left'];
const objects=['Desk','Speaker','Shelf','Light bar','Lamp','Panel','Tower','Custom'];
const sampling=['Follow edge','Full edge','Reverse edge','First corner','Last corner'];
const partSources=['Follow main mode','Screen only','Audio only','Screen + audio'];
// Each enabled edge needs picture capture only if at least one LED uses it.
function lightingPlan(v,segments=v.Segments||[]){
 let mask=0,solo=false,combined=false,active=false;
 sides.forEach((edge,i)=>{
  if(!v[edge]||!v[edge+'Count'])return;
  active=true;
  let remaining=v[edge+'Count'];
  function use(mode){
   if(mode!=='tv-audio')mask|=1<<i;
   if(mode==='tv-audio')solo=true;
   if(mode==='screen-audio')combined=true;
  }
  for(const s of segments){
   if(s.edge!==edge||!s.source||s.source===partSources[0])continue;
   remaining-=s.count;
   use(s.source==='Audio only'?'tv-audio':s.source==='Screen only'?'screen':'screen-audio');
  }
  if(remaining>0)use(v.Lighting);
 });
 const picture=active?!!mask:v.Lighting!=='tv-audio';
 const audio=solo||combined&&v.AudioBlend>0;
 return {mask,solo,combined,picture,audio,mode:picture?(audio?'screen-audio':'screen'):'tv-audio'};
}
const mounts=['Free','Left corner','Right corner'];

function segmentError(list,v){
 if(!Array.isArray(list)||list.length>32)return 'Choose up to 32 segments.';
 for(const [i,s] of list.entries()){
  if(!s||!objects.includes(s.icon)||!sides.includes(s.edge)||!sampling.includes(s.mode)||
     typeof s.name!=='string'||!s.name.trim()||s.name.length>32||
     !['start','count','x','y','size'].every(k=>Number.isInteger(s[k]))||
     s.x<0||s.x>100||s.y<0||s.y>100||s.size<25||s.size>160||
     s.start<1||s.count<1||s.start+s.count-1>4096||
     (s.inches!==undefined&&(!Number.isFinite(s.inches)||!Number.isInteger(s.inches*10)||s.inches<1||s.inches>(s.icon==='Speaker'?60:240)))||
     (s.source!==undefined&&!partSources.includes(s.source))||
     (s.mount!==undefined&&!mounts.includes(s.mount))||
     (s.stem!==undefined&&(!Number.isInteger(s.stem)||s.stem<5||s.stem>100))||
     (s.base!==undefined&&typeof s.base!=='boolean')||
     (s.overhang!==undefined&&(!Number.isInteger(s.overhang)||s.overhang<0||s.overhang>80))||
     (s.lift!==undefined&&(!Number.isFinite(s.lift)||!Number.isInteger(s.lift*10)||s.lift<0||s.lift>24))||
     Object.keys(s).some(k=>!['name','edge','start','count','icon','x','y','size','mode','inches','stem','base','source','mount','overhang','lift'].includes(k)))return 'Check the name, size and LED range of segment '+(i+1)+'.';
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
  {icon:'Speaker',name:'Left speaker',mount:'Left corner',inches:8.5,stem:68,base:false,lift:5,overhang:35,edge:'Bottom',start:1,count:l,x:12,y:58,size:100,mode:'First corner'},
  {icon:'Speaker',name:'Right speaker',mount:'Right corner',inches:8.5,stem:68,base:false,lift:5,overhang:35,edge:'Bottom',start:n-r+1,count:r,x:88,y:58,size:100,mode:'Last corner'}
 ].filter(s=>s.count>0);
}
function fitCorners(list){
 const pair=list.filter(s=>s.icon==='Speaker').sort((a,b)=>a.x-b.x);
 const desk=list.find(s=>s.icon==='Desk');
 if(!desk||pair.length!==2)return;
 pair.forEach((s,i)=>{
  s.mount=i?'Right corner':'Left corner';
  s.inches??=8.5;s.lift??=5;s.overhang??=35;s.stem??=68;s.base??=false;
 });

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
 const mounted=list.filter(s=>s.icon==='Speaker'&&mounts.indexOf(s.mount)>0);
 const rise=Math.max(0,...mounted.map(s=>partInches(s)+Math.min(24,s.lift??5)));
 const extension=Math.max(0,...mounted.map(s=>partInches(s)*52/89*Math.min(80,s.overhang??35)/100));
 const tallest=Math.max(0,...list.filter(s=>s.icon==='Speaker').map(partInches));
 // Fit all measured objects using the same number of drawing units per inch.
 const pitch=Math.min(472/(desks.length?Math.max(...desks):64),454/width,320/height,160/tallest,520/(Math.max(0,...desks)+2*extension));
 return {pitch,zoom:width*pitch/w,minHeight:Math.ceil(Math.max(tallest*pitch+78,rise*pitch+44)/.84)};
}
if(typeof module!=='undefined')module.exports={lightingPlan,segmentError,deskPreset,wireIndex,sceneScale,cornerPosition,fitCorners,standGeometry,standStyle};

// @ui layout/editor.js
// Draw in the display's coordinate system. Keep the original display and audio
// renderer intact, with extra space around it for independently placed objects.
// Anchor the cabinet to the rear tabletop, independent of LED direction.
function cornerPosition(s,table,w,scale,pitch){
 const side=s.mount==='Left corner'?-1:1;
 const edge=table.x+side*table.w*236/500;
 const rear=table.y-table.h/2;
 const outside=Math.max(0,Math.min(80,s.overhang??35));
 const gap=Math.max(0,Math.min(24,s.lift??5));
 const x=Math.max(6+w/2,Math.min(554-w/2,edge+side*w*(outside/100-.5)));
 const y=Math.max(6+68*scale,rear-gap*pitch-21*scale);
 return {side,edge,rear,x,y,w,scale,pitch};
}
function standStyle(s){
 const fitted=mounts.indexOf(s.mount)>0;
 return {stem:s.stem??(fitted?68:15),base:s.base??!fitted};
}
function standGeometry(s,corner,x,scale){
 const style=standStyle(s),width=52*style.stem/100;
 // Center a free stand. Keep a corner stand supported by the tabletop.
 const center=corner?-corner.side*Math.min(26,Math.max(0,width/2+corner.side*(x-corner.edge)/scale)):0;
 return {width,center,base:style.base};
}
// @ui preview/objects.js
