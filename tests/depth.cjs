const {test}=require('node:test')
const assert=require('node:assert/strict')
const {edgePacket}=require('../ui/chrome')
const defaults=Object.fromEntries(require('../controls.json').map(f=>[f.key,f.default]))
const edgeConfig=cfg=>({band:cfg.SampleMode==='extension'?14:Math.max(1,cfg.Depth),mask:15})

test('each depth crops exactly the requested scaled pixels on all four edges',()=>{
 for(let Depth=0;Depth<=48;Depth++){
  const {band,mask}=edgeConfig({...defaults,Depth,Lighting:'screen',SampleMode:'average'})
  const d=Math.max(1,Depth),even=d+(d&1)
  assert.equal(band,d)
  const crops=[]
  const contexts=Array.from({length:4},()=>({canvas:{},drawImage(frame,...args){crops.push(args.slice(0,4))},
   getImageData(x,y,w,h){return {data:new Uint8Array(w*h*4)}}}))
  const packet=edgePacket({displayWidth:640,displayHeight:360},contexts,320,180,band,mask)
  assert.deepEqual(crops,[[0,0,640,2*d],[640-2*d,0,2*d,360],[0,360-2*d,640,2*d],[0,0,2*d,360]])
  assert.equal(packet.byteLength,8+2*(320+180)*even*3/2)
  assert.equal(new Uint16Array(packet)[2],d)
 }
 assert.equal(edgeConfig({...defaults,Depth:48,SampleMode:'extension'}).band,14)
})

test('preview scales strip thickness and length equally on every edge',()=>{
 const html=require('../scripts/ui.cjs')('panel.html')
 const geometry=new Function(html.slice(html.indexOf('function monitorBounds('),html.indexOf('function createWallLight('))+
  html.slice(html.indexOf('function edgePreviewRects('),html.indexOf('function decodeEdge('))+
  'return frame=>edgePreviewRects(frame,monitorBounds(frame))')()
 for(const [width,height] of [[5120,1440],[1920,1080],[1080,1920]]){
  for(const band of [1,14,16,31,48]){
   const rects=geometry({width,height,band})
   rects.forEach(([, ,w,h],i)=>{
    assert.ok(Math.abs(w/(i%2?band:width)-h/(i%2?height:band))<1e-10)
   })
  }
 }
 assert.deepEqual(geometry({width:5120,height:1440,band:16}),[[40,40,320,1],[359,40,1,90],[40,129,320,1],[40,40,1,90]])
})

test('uniform lighting has equal falloff and fades before the canvas boundary',()=>{
 const html=require('../scripts/ui.cjs')('panel.html')
 let pixels
 const layer={getContext:()=>({createImageData:(w,h)=>({data:new Uint8ClampedArray(4*w*h)}),putImageData:img=>pixels=img.data})}
 const art=new Function('document',html.slice(html.indexOf('function previewSlot('),html.indexOf('function previewRgb('))+'return {monitorBounds,createWallLight}')({createElement:()=>layer})
 for(const [width,height] of [[5120,1440],[1920,1080],[1080,1920]]){
  const bounds=art.monitorBounds({width,height})
  let rect
  art.createWallLight(bounds)({save(){},restore(){},drawImage(_, ...args){rect=args}},'ÿ'.repeat(144),{TopCount:16,RightCount:8,BottomCount:16,LeftCount:8,Offset:0,StartCorner:'top-left'})
  const [x,y,w,h]=rect
  const alpha=(i,j)=>pixels[4*(j*layer.width+i)+3]
  for(let i=0;i<layer.width;i++)assert.equal(alpha(i,0)+alpha(i,layer.height-1),0)
  for(let j=0;j<layer.height;j++)assert.equal(alpha(0,j)+alpha(layer.width-1,j),0)
  const sample=(a,b)=>alpha(Math.floor((a-x)*layer.width/w),Math.floor((b-y)*layer.height/h))
  for(const d of [8,17,30,40]){
   const top=sample(200,bounds.y-4-d),side=sample(bounds.x-4-d,bounds.y+bounds.h/2)
   assert.ok(Math.abs(top-side)<28&&top>0&&side>0)
  }
 }
})

test('glass preview pairs opposing edges and uses each of the 48 samples once',()=>{
 const html=require('../scripts/ui.cjs')('panel.html')
 const palette=new Function(html.slice(html.indexOf('function displayPalette('),html.indexOf('var bandTrail='))+'return displayPalette')()
 for(let i=0;i<48;i++){
  const rgb=new Uint8Array(144)
  rgb[i*3]=248
  const expected=Array(6).fill('rgb(0,0,0)')
  expected[i<16?1+(i>>2):i<24?5:i<40?4-((i-24)>>2):0]='rgb(31,0,0)'
  assert.deepEqual(palette(rgb),expected)
 }
})

test('audio history uses timed band peaks, leaves gaps empty and resets on disconnect',()=>{
 const html=require('../scripts/ui.cjs')('panel.html')
 const history=new Function(html.slice(html.indexOf('function bandHistory('),html.indexOf('function displayPalette('))+'return bandHistory()')()
 history.push([130,45,0],0)
 history.push([42,200,0],59)
 history.push([0,0,255],120)
 assert.deepEqual(history.data.map(row=>Array.from(row.slice(-3))),[[130,0,0],[200,0,0],[0,0,255]])
 history.push([0,0,0],2520)
 assert(history.data.every(row=>!row.some(Boolean)))
 history.push([5,6,7],2580)
 history.push(null,0)
 assert(history.data.every(row=>!row.some(Boolean)))
})

test('moving strips translate without expanding capture or adding any pixels',()=>{
 for(const [x,y] of [[1280,0],[0,260],[1280,80]]){
  const crops=[]
  const contexts=Array.from({length:4},()=>({canvas:{},drawImage(frame,...a){crops.push(a.slice(0,4))},
   getImageData(x,y,w,h){return {data:new Uint8Array(w*h*4)}}}))
  const packet=edgePacket({displayWidth:5120,displayHeight:1440},contexts,5120,1440,13,15,[x,y,5120,1440])
  assert.deepEqual(crops,[[0,y,5120,13],[5107-x,0,13,1440],[0,1427-y,5120,13],[x,0,13,1440]])
  assert.deepEqual([...new Uint16Array(packet,0,6)],[5120,1440,13,0x400f,x,y])
  assert.equal(packet.byteLength,12+3*14*(5120+1440))
 }
})
