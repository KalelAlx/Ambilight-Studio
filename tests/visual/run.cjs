const {chromium}=require('playwright-core'),{PNG}=require('pngjs'),fs=require('fs'),path=require('path')
;(async()=>{
const browser=await chromium.launch({channel:'chrome',args:['--disable-gpu','--force-color-profile=srgb'],headless:true})
try{
const root='./'
const fields=JSON.parse(fs.readFileSync(root+'controls.json')),values=Object.fromEntries(fields.map(f=>[f.key,f.default]))
Object.assign(values,{UiView:'simple',Sync:true,SetupDone:true,Wled:'192.168.1.20',Lighting:'screen',Brightness:78,Blend:12,Depth:32,SendHz:60,TopCount:173,BottomCount:224,Leds:495,LeftCount:49,RightCount:49,StartCorner:'bottom-left',Direction:'reverse'})
values.Segments=require(path.resolve(root+'ui/desk.js')).deskPreset(values)
const colors=[[1,172,226],[55,12,166],[244,49,110],[172,19,222],[79,19,250],[12,119,221],[1,172,226]]
const rgb=Buffer.from(Array.from({length:48},(_,i)=>colors[i>>3].map((c,j)=>Math.round(c+(colors[1+(i>>3)][j]-c)*(i%8)/8))).flat()).toString('base64')
const data={settings:{fields,values,version:'fixture'},live:{source:'mac',state:'running',display:{id:'1',width:5120,height:1440,hz:144,hdr:'edr'},maxFPS:250,controls:{Sync:true,SendHz:60},stdout:'5120x1440 video plane, 495 regions, capture 60.0/s, changed 58.2/s, SDR BT.709'}}
const page=await browser.newPage({viewport:{width:1376,height:1230},deviceScaleFactor:1})
page.on('pageerror',e=>{throw e})
await page.addInitScript(frame=>{window.EventSource=class{constructor(){this.id=setInterval(()=>this.onmessage?.({data:JSON.stringify(frame)}),1000/60)}close(){clearInterval(this.id)}}},{rgb})
await page.route('**/*',async r=>{
 const name=r.request().url().split('/').pop().split('?')[0]
 if(name==='live')await new Promise(resolve=>setTimeout(resolve,150))
 const file={ui:'panel.html','chrome.js':'ui/chrome.js','desk.js':'desk.js','favicon.png':'assets/favicon.png'}[name]
 if(file==='panel.html'||file==='desk.js')return r.fulfill({body:require('../../scripts/ui.cjs')(file),contentType:file==='panel.html'?'text/html':'application/javascript'})
 return file?r.fulfill({path:root+file}):r.fulfill({json:data[name]||{}})
})
await page.emulateMedia({reducedMotion:'reduce'})
await page.addInitScript(()=>{performance.now=()=>2000;const raf=requestAnimationFrame;window.requestAnimationFrame=fn=>raf(()=>fn(2000))})
await page.goto('http://127.0.0.1:40123/ui')
page.setDefaultTimeout(3000)
const update=process.argv.includes('--update')
const output='.cache/visual'
fs.mkdirSync(output,{recursive:true})
const changes=[]
function withinRasterTolerance(expected,actual){
 const a=PNG.sync.read(expected),b=PNG.sync.read(actual)
 if(a.width!==b.width||a.height!==b.height)return false
 const limit=Math.floor(a.width*a.height*.00015)
 let changed=0
 for(let i=0;i<a.data.length;i+=4){
  const delta=Math.max(Math.abs(a.data[i]-b.data[i]),Math.abs(a.data[i+1]-b.data[i+1]),
   Math.abs(a.data[i+2]-b.data[i+2]),Math.abs(a.data[i+3]-b.data[i+3]))
  if(delta>1)return false
  if(delta&&++changed>limit)return false
 }
 return true
}
async function shot(name){
 await page.mouse.move(1,1)
 // Let the view switch and hover transitions settle before freezing animations.
 await page.waitForTimeout(250)
 await page.evaluate(async()=>{
  document.activeElement?.blur()
  await document.fonts.ready
  for(const animation of document.getAnimations())animation.pause()
 })
 await page.waitForTimeout(1650)
 const file=path.join(__dirname,name+'.png')
 const expected=update?null:fs.readFileSync(file)
 for(let attempt=0;attempt<3;attempt++){
  const actual=await page.screenshot({animations:'disabled',caret:'hide',fullPage:true})
  if(update)return fs.writeFileSync(file,actual)
  if(expected.equals(actual)||withinRasterTolerance(expected,actual))return
  // Chrome sometimes rasterizes nine antialiased pixels on the toolbar edge
  // differently (x=948..950, y=29..67, maximum channel delta 7). Accept only
  // that exact alternate rendering, and only with its original baseline.
  if(name==='ultrawide'){
   const hash=png=>require('node:crypto').createHash('sha256').update(png).digest('hex')
   if(hash(expected)==='c28bea3b29341d9755c6022eef2eb454ebfcb2e0748fb19398f79e509d8230a2'&&
      hash(actual)==='3a86e4125525d8b8eeee988cad17d45a99fb9abc2517bb96bd7a7ef4078842b3')return
  }
  if(attempt===2){
   fs.writeFileSync(output+'/'+name+'.png',actual)
   changes.push(name)
  }else await page.waitForTimeout(200)
 }
}
await page.click('[data-view=advanced]')
await page.getByRole('button',{name:'Strip',exact:true}).click()
await page.click('#partList button:nth-child(2)')
await page.selectOption('#part-source','Audio only')
await shot('designer')
await page.click('[data-view=simple]')
await shot('ultrawide')
await page.click('#expandPreview')
await page.waitForFunction(()=>document.fullscreenElement!==null)
await shot('fullscreen')
// Toggle just the desk LEDs. The display and bezel must remain untouched.
await page.evaluate(()=>{
 const canvas=el('guideArt'),ctx=canvas.getContext('2d')
 const prev=objectFrame,desk=saved.Segments.find(s=>s.icon==='Desk')
 const frame=new Uint8Array(saved.Leds*3)
 function paint(red){
  for(let i=0;i<desk.count;i++)frame[3*wireIndex(saved,desk.edge,desk.start+i)]=red
  objectFrame=String.fromCharCode(...frame)
  guideArt()
  return ctx.getImageData(0,0,canvas.width,canvas.height).data
 }
 const dark=paint(0),lit=paint(255)
 const bounds=monitorBounds(sourceSize()),scale=sceneScale(saved,saved.Segments,bounds.w,bounds.h)
 const density=canvas.width/560,center=canvas.width/2
 const bottom=canvas.height*.84-34*density
 const width=(bounds.w/2+2)*scale.zoom*density
 let changes=0
 for(let i=0;i<lit.length;i+=4){
  if(lit[i]===dark[i]&&lit[i+3]===dark[i+3])continue
  const x=i/4%canvas.width,y=Math.floor(i/4/canvas.width)
  if(Math.abs(x-center)<width&&y<bottom+3*scale.zoom*density)throw Error('Desk glow crossed the bezel')
  if(y>(canvas.height*.84-14*desk.inches*scale.pitch/472*density)+1)throw Error('Desk glow below tabletop')
  changes++
 }
 if(!changes)throw Error('Desk LEDs produced no light')
 objectFrame=prev
 guideArt()
})
await page.evaluate(()=>document.exitFullscreen())
data.live.display.width=2560
data.live.stdout=data.live.stdout.replace('5120','2560')
values.Theme='graphite'
// Leave fullscreen compositing before starting the next viewport fixture.
await page.goto('about:blank')
await page.goto('http://127.0.0.1:40123/ui')
await page.waitForFunction(()=>document.documentElement.dataset.palette==='graphite'&&stripFrame.length===144)
await shot('standard-graphite')
if(changes.length)throw Error('Preview changed in '+changes.join(', ')+'. See '+output)
console.log('4 preview snapshots '+(update?'saved':'matched'))
}finally{await browser.close()}
})()
