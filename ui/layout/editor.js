let parts=[],chosen=0,sceneOpen=true,dragPart=null;
function layoutChanged(){return JSON.stringify(parts)!==JSON.stringify(saved.Segments||[]);}
function sceneActive(){return activeGroup==='Strip'&&!guiding&&sceneOpen;}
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
 const switcher=node('div',root);switcher.id='layoutViews';
 layoutAction(switcher,'Layout',()=>{stopEdges();sceneOpen=true;change();}).id='layoutView';
 layoutAction(switcher,'Wiring',()=>{sceneOpen=false;change();}).id='sceneSwitch';
 const editor=node('div',root);editor.id='objectsEditor';
 const head=node('div',editor);head.className='partTools';node('strong',head,'Objects');
 const picker=node('div',editor);picker.id='objectPicker';picker.hidden=true;
 const add=layoutAction(head,'+ Add object',()=>{
  picker.hidden=!picker.hidden;add.setAttribute('aria-expanded',String(!picker.hidden));
 });
 add.id='newPart';add.setAttribute('aria-controls',picker.id);
 for(const type of objects){
  const pick=layoutAction(picker,type,()=>{
   picker.hidden=true;add.setAttribute('aria-expanded','false');addObject(type);
  });
  icon(pick,type);
 }
 function addObject(type){
  const v=values();
  for(const edge of ['Bottom','Top','Left','Right']){
   let start=1;
   const used=parts.filter(s=>s.edge===edge).sort((a,b)=>a.start-b.start);
   for(const s of used){if(s.start>start)break;start=s.start+s.count;}
   const end=used.find(s=>s.start>start)?.start||v[edge+'Count']+1;
   if(start>=end)continue;
   let name=type;
   for(let n=2;parts.some(t=>t.name===name);n++)name=type+' '+n;
   parts.push({name,icon:type,edge,start,count:Math.min(16,end-start),
    x:type==='Desk'?50:15+(parts.length*17)%70,y:type==='Desk'?84:35,size:100,mode:'Follow edge'});
   choosePart(parts.length-1);return;
  }
  el('partStatus').textContent='All LEDs assigned. Shorten an existing segment to free LEDs.';
 }
 layoutAction(head,'Desk + speakers',()=>{
  const v=values();
  parts=parts.filter(s=>s.edge!=='Bottom').concat(deskPreset(v));
  choosePart(parts.length-2);
 }).id='partPreset';
 layoutAction(head,'Fit corners',()=>{
  fitCorners(parts);choosePart(parts.findIndex(s=>s.icon==='Speaker'));
 }).id='fitCorners';
 node('div',editor).id='partList';
 node('div',editor).id='partForm';
 const status=node('div',editor);status.id='partStatus';status.setAttribute('role','status');
 const mountRow=node('div',editor);mountRow.id='mountRow';
 node('label',mountRow,'Monitor stand').htmlFor='mount';
 mountRow.appendChild(el('mount'));
 node('div',root,'Set the total LED count on each edge. Include LEDs assigned to objects.').id='wireHint';
}
function choosePart(i){
 el('objectPicker').hidden=true;el('newPart').setAttribute('aria-expanded','false');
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
 const identity=node('div',form);identity.className='fieldGrid identity';
 let group=identity;
 function block(title){
  const section=node('div',form);section.className='editBlock';
  node('strong',section,title);
  group=node('div',section);group.className='fieldGrid';
  return section;
 }
 function field(key,title,options){
  const label=node('label',group,title);
  const input=node(Array.isArray(options)?'select':'input',label);
  input.id='part-'+key;
  if(Array.isArray(options))options.forEach(o=>node('option',input,o));
  else if(options){input.type='number';input.min=options.min;input.max=options.max;input.step=options.step||1;}
  else input.maxLength=32;
  input.value=part[key]??({source:partSources[0],mount:'Free',lift:5,overhang:35}[key]??partInches(part));
  input.oninput=()=>{
   part[key]=input.type==='number'?Number(input.value):input.value;
   if(key==='icon'){
    for(const k of ['inches','mount','lift','overhang','stem','base'])delete part[k];
   }
   if(key==='icon'||key==='mount'||key==='source'){renderParts();change();return;}
   const chip=list.children[chosen];chip.textContent=part.name||'Untitled';icon(chip,part.icon);
   change();
  };
 }
 field('name','Name');field('icon','Object type',objects);
 const remove=layoutAction(identity,'Remove',()=>{
  parts.splice(chosen,1);choosePart(Math.min(chosen,parts.length-1));
 });
 remove.id='removePart';
 const routing=node('div',form);routing.id='sourceRow';group=routing;
 field('source','Lighting source',partSources);
 const source=part.source||partSources[0];
 node('span',routing,source==='Audio only'?'Uses system audio, even on a black screen.':
  source==='Screen only'?'Uses screen colors without audio effects.':
  source==='Screen + audio'?'Applies audio intensity to screen colors.':'Follows the mode selected in Lighting.');
 const pair=parts.filter(t=>t!==part&&t.icon==='Speaker');
 if(part.icon==='Speaker'&&pair.length===1&&(pair[0].source||partSources[0])!==source){
  layoutAction(routing,'Use for both speakers',()=>{pair[0].source=source;renderParts();change();}).id='pairSource';
 }
 block('Position & size');
 if(part.icon==='Speaker'){
  field('mount','Placement',mounts);
  field('inches','Cabinet height (in)',{min:1,max:60,step:.1});
 }else if(part.icon==='Desk')field('inches','Desk width (in)',{min:1,max:240,step:.1});
 else field('size','Size %',{min:25,max:160});
 if(part.icon==='Speaker'&&mounts.indexOf(part.mount)>0&&parts.some(t=>t.icon==='Desk')){
  field('overhang','Overhang %',{min:0,max:80});field('lift','Clearance (in)',{min:0,max:24,step:.1});
 }else{
  field('x','Horizontal %',{min:0,max:100});field('y','Vertical %',{min:0,max:100});
 }
 if(part.icon==='Speaker'){
  const stand=block('Speaker stand');
  const style=standStyle(part);
  const width=node('label',group,'Stem width');width.className='stemWidth';
  const readout=node('span',width,style.stem+'%');
  const slider=node('input',width);slider.id='part-stem';slider.type='range';
  slider.min=5;slider.max=100;slider.value=style.stem;slider.setAttribute('aria-label','Stem width');
  function refreshStand(){
   const copy=el('matchStands');
   if(copy)copy.textContent=others.length===1?'Copy to other stand':'Apply to all stands';
   change();
  }
  slider.oninput=()=>{part.stem=Number(slider.value);readout.textContent=slider.value+'%';refreshStand();};
  const base=node('label',group,'Show base');base.className='standBase';
  const toggle=node('input',base);toggle.id='part-base';toggle.type='checkbox';toggle.checked=style.base;
  toggle.onchange=()=>{part.base=toggle.checked;refreshStand();};
  const others=parts.filter(t=>t.icon==='Speaker'&&t!==part);
  if(others.length){
   const copy=layoutAction(stand,others.length===1?'Copy to other stand':'Apply to all stands',()=>{
    for(const other of others)Object.assign(other,standStyle(part));
    change();copy.textContent='Stands matched';
   });
   copy.id='matchStands';copy.title='Copy this stem width and base visibility to the other speakers';
  }
 }
 const leds=node('details',form);leds.id='partLEDs';
 node('summary',leds,'LED range & sampling');
 group=node('div',leds);group.className='fieldGrid';
 field('edge','Edge',sides);if(source!=='Audio only')field('mode','Sampling',sampling);
 field('start','First LED on edge',{min:1,max:4096});field('count','LED count',{min:1,max:4096});
}
function updateDesigner(v){
 const s=parts[chosen],issue=segmentError(parts,v);
 el('designer').hidden=guiding;
 el('newPart').disabled=parts.length>=32;
 const pair=parts.filter(t=>t.icon==='Speaker');
 el('fitCorners').hidden=pair.length!==2||!parts.some(t=>t.icon==='Desk');
 el('fitCorners').title='Place the speakers at the left and right rear corners';
 el('partPreset').hidden=v.BottomCount<3||parts.some(t=>t.edge==='Bottom')||parts.length>29;
 el('objectsEditor').hidden=!sceneOpen;el('wireHint').hidden=sceneOpen;
 el('layoutView').setAttribute('aria-pressed',String(sceneOpen));
 el('sceneSwitch').setAttribute('aria-pressed',String(!sceneOpen));
 el('designer').classList.toggle('placing',sceneOpen);
 if(issue&&el('partLEDs'))el('partLEDs').open=true;
 const status=el('partStatus');
 status.classList.toggle('problem',!!issue);
 status.textContent=issue||(s?'':'Add an object or start with the desk preset. Set edge totals in Wiring.');
}

