const { test } = require('node:test')
const assert = require('node:assert/strict')
const { segmentError, deskPreset, wireIndex } = require('../ui/desk')
const strip={TopCount:173,BottomCount:224,RightCount:49,LeftCount:49,
 StartCorner:'bottom-left',Direction:'reverse',Offset:0}

test('Desk preset partitions a single run and preserves legacy speaker counts',()=>{
 for(const n of [3,4,5,224,999]){
  const v={...strip,BottomCount:n},list=deskPreset(v)
  assert.equal(segmentError(list,v),'')
  assert.equal(list.reduce((a,s)=>a+s.count,0),n)
 }
 assert.deepEqual(deskPreset(strip).map(s=>s.count),[180,22,22])
 assert.deepEqual(deskPreset({...strip,DeskLeft:12,DeskRight:35}).map(s=>s.count),[177,12,35])
 assert.equal(wireIndex(strip,'Bottom',1),0)
 assert.equal(wireIndex(strip,'Bottom',224),223)
})
test('Physical numbers cover each LED once across wiring settings',()=>{
 for(const StartCorner of ['top-left','top-right','bottom-left','bottom-right'])
 for(const Direction of ['normal','reverse'])for(const Offset of [0,11,4095]){
  const used=new Set()
  for(const side of ['Top','Left','Bottom','Right'])
   for(let i=1;i<=strip[side+'Count'];i++)
    used.add(wireIndex({...strip,StartCorner,Direction,Offset},side,i))
  assert.equal(used.size,495)
  assert.equal(Math.min(...used),0)
  assert.equal(Math.max(...used),494)
 }
})
test('Segments are bounded and exclusive on the same edge',()=>{
 const list=deskPreset(strip),base={...list[1],icon:'Custom'}
 assert.equal(segmentError([...list,{...base,edge:'Top'}],strip),'')
 assert.match(segmentError([...list,base],strip),/overlap/)
 assert.match(segmentError([{...base,count:225}],strip),/exceeds/)
 for(const patch of [{name:''},{mode:'unknown'},{size:-1},{start:0},{count:1.5},{x:101}])
  assert.ok(segmentError([{...base,...patch}],strip))
})
test('Desk, cabinets and monitor use a shared scale and accept fractional inches',()=>{
 const {sceneScale}=require('../ui/desk')
 const layout=deskPreset(strip)
 layout[1].inches=10.5
 assert.equal(segmentError(layout,strip),'')
 for(const h of [90,180,240]){
  const {pitch,zoom}=sceneScale({MonitorInches:47.5},layout,320,h)
  assert.ok(Math.abs(Math.hypot(320,h)*zoom/pitch-47.5)<1e-8)
  assert.ok(pitch*64<=472)
 }
 layout[1].inches=10.52
 assert.ok(segmentError(layout,strip))
})
test('Fitting speakers to corners preserves wiring and tracks the rear edge',()=>{
 const {fitCorners,cornerPosition}=require('../ui/desk')
 const list=deskPreset(strip)
 const wiring=()=>list.map(({edge,start,count,mode})=>[edge,start,count,mode])
 const before=wiring()
 for(const s of list){delete s.mount;delete s.wall;delete s.lift;delete s.overhang}
 fitCorners(list)
 assert.deepEqual(wiring(),before)
 assert.equal(segmentError(list,strip),'')
 const desk={x:280,y:190,w:500,h:28}
 for(const s of list.slice(1)){
  const p=cornerPosition(s,desk,52,1,7)
  assert.equal(p.rear,176)
  assert.equal(p.rear-p.y-21,35)
  assert.ok(Math.abs(p.x-p.edge)<26)
  assert.equal(cornerPosition(s,{...desk,y:200},52,1,7).y,p.y+10)
 }
 for(const patch of [{lift:-1},{overhang:81},{mount:'unknown'},{wall:'other'}])
  assert.ok(segmentError([{...list[1],...patch}],strip))
})
test('Stand width and base remain independent of placement and wiring',()=>{
 const {standGeometry,standStyle,fitCorners}=require('../ui/desk')
 const list=deskPreset(strip)
 const speaker=list[1]
 Object.assign(speaker,{stem:40,base:true,mount:'Free'})
 assert.deepEqual(standGeometry(speaker,null,80,1),{width:20.8,center:0,base:true})
 fitCorners(list)
 assert.deepEqual(standStyle(speaker),{stem:40,base:true})
 assert.equal(segmentError(list,strip),'')
 for(const patch of [{stem:0},{stem:101},{base:0},{base:'false'}])
  assert.ok(segmentError([{...speaker,...patch}],strip))
})
test('Segment overrides capture only active inputs and picture edges',()=>{
 const {lightingPlan}=require('../ui/desk')
 const Segments=deskPreset(strip)
 const v={...strip,Top:true,Right:true,Bottom:true,Left:true,Lighting:'screen',AudioBlend:0,Segments}
 assert.equal(lightingPlan(v).mode,'screen')
 for(const s of Segments.slice(1))s.source='Audio only'
 assert.deepEqual(lightingPlan(v),{mask:15,solo:true,combined:false,picture:true,audio:true,mode:'screen-audio'})
 Segments[0].source='Audio only'
 assert.equal(lightingPlan(v).mask,11)
 v.Bottom=false
 assert.equal(lightingPlan(v).audio,false)
 v.Bottom=true
 v.Lighting='tv-audio'
 assert.equal(lightingPlan(v).mode,'tv-audio')
 Segments[0].source='Screen only'
 assert.equal(lightingPlan(v).mask,4)
 v.Lighting='screen'
 for(const s of Segments)s.source='Screen + audio'
 assert.equal(lightingPlan(v).audio,false)
 v.AudioBlend=20
 assert.equal(lightingPlan(v).audio,true)
 assert.ok(segmentError([{...Segments[0],source:'invalid'}],v))
})
