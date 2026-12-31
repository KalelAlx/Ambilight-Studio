const {test}=require('node:test')
const assert=require('node:assert/strict')
const {PassThrough}=require('node:stream')
const {deskPreset}=require('../desk')

test('switching to 26 bottom LEDs isolates the desk and restores both layouts after restart',async t=>{
 const a='192.168.1.20',b='192.168.1.21',c='192.168.1.22'
 const counts={[a]:496,[b]:80,[c]:496}
 const controller=require.resolve('../controller')
 const old=require.cache[controller]
 require.cache[controller]={loaded:true,exports:(ip,url,timeout,body,cb)=>{
  assert.equal(url,'/json/info')
  cb(null,200,JSON.stringify({brand:'WLED',ver:'16',leds:{count:counts[ip]}}))
 }}
 t.after(()=>{if(old)require.cache[controller]=old;else delete require.cache[controller]})
 const original=deskPreset({BottomCount:225})
 original[1].source='Audio only'
 let config={Wled:a,Leds:496,TopCount:173,LeftCount:49,RightCount:49,BottomCount:225,
  Direction:'reverse',Offset:15,Segments:original,MonitorInches:49,Brightness:67}
 const start=()=>require('../settings')({config:{get:()=>config,set:v=>{config=structuredClone(v)}}})
 let route=start()
 const save=patch=>new Promise(resolve=>{
  const req=Object.assign(new PassThrough(),{method:'POST'})
  route(req,{writeHead(){},end:body=>resolve(JSON.parse(body))},'settings')
  req.end(JSON.stringify(patch))
 })
 const change=async Wled=>{
  const data=await save({Wled})
  assert.equal(data.error,undefined)
  assert.equal(data.values.controllerLayouts,undefined)
  return data.values
 }
 assert.match((await save({BottomCount:26})).error,/Desk exceeds/)
 assert.match((await save({Wled:b,Segments:original})).error,/Desk exceeds/)
 assert.equal(config.Wled,a)
 const small=await change(b)
 assert.equal(small.BottomCount,26)
 assert.equal(small.Leds,80)
 assert.deepEqual(small.Segments,[])
 assert.equal(small.Offset,0)
 assert.equal(small.Brightness,67)
 const second=deskPreset({BottomCount:26})
 assert.ok((await save({Segments:second,Offset:3})).values)
 route=start()
 await route.start()
 const restored=await change(a)
 assert.deepEqual(restored.Segments,original)
 assert.equal(restored.BottomCount,225)
 assert.equal(restored.Direction,'reverse')
 assert.equal(restored.Offset,15)
 assert.deepEqual((await change(c)).Segments,original)
 assert.deepEqual((await change(b)).Segments,second)
 assert.equal(config.Offset,3)
})
