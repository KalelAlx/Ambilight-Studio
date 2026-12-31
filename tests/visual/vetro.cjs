const {chromium}=require('playwright-core'),assert=require('node:assert/strict'),fs=require('node:fs')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
 const folder='.cache/vetro/plugins/wled-screen-sync/'
 const fields=JSON.parse(fs.readFileSync(folder+'controls.json'))
 const values={...Object.fromEntries(fields.map(f=>[f.key,f.default])),SetupDone:true,Wled:'192.168.1.11',UiView:'simple'}
 for(const width of [375,1280]){
  const page=await browser.newPage({viewport:{width,height:900}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(3500)
  await page.route('**/*',r=>{
   const key=r.request().url().split('/').pop()
   if(key==='ui')return r.fulfill({path:folder+'panel.html',contentType:'text/html'})
   return r.fulfill({json:key==='settings'?{fields,values}:key==='live'?{stdout:'960x540 video plane, 538 regions, capture 35.0/s'}:{}})
  })
  await page.goto('http://127.0.0.1:40123/ui')
  await page.click('#moreControls')
  await page.waitForSelector('#Wled')
  assert.equal(await page.getAttribute('#openWled','href'),'http://192.168.1.11/settings')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.click('#expandPreview')
  await page.waitForFunction(()=>!!document.fullscreenElement)
  await page.click('#expandPreview')
  await page.waitForFunction(()=>!document.fullscreenElement)
  await page.click('#signalState')
  await page.waitForSelector('#connectionHealth')
  assert.deepEqual(errors,[])
  await page.close()
 }
 console.log('Vetro preview passed at 375 and 1280')
 }finally{await browser.close()}
})()
