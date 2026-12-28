const { test } = require('node:test')
const assert = require('node:assert/strict')
const { segmentError, deskPreset, wireIndex } = require('../desk')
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
 const {sceneScale}=require('../desk')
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
