const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const render = require('../../scripts/ui.cjs')
const { fields } = require('../../scripts/targets.cjs')

async function check(browser, target) {
  const tv = target === 'tizen'
  const schema = tv ? require('../../tizen/assets/controls.json') : fields(target)
  const values = Object.fromEntries(schema.map(f => [f.key, f.default]))
  Object.assign(values, {SetupDone:true, UiView:'advanced', Lighting:'screen', Sync:true, Wled:'192.168.1.20'})
  const sample = Buffer.from([255,255,255, 4,5,6, 7,8,9, 10,11,12])
  const frame = {samples:sample.toString('base64'), rgb:Buffer.alloc(144,50).toString('base64'),
    width:320,height:180,offset:[0,0],band:8,edges:[null,null,null,null]}
  const page = await browser.newPage({viewport:{width:1400,height:950}})
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(4000)
  await page.addInitScript(frame=>{
    window.streams = new Set()
    window.EventSource = class {
      constructor(url){
        this.url = url
        window.streams.add(this)
        this.id = setInterval(()=>this.onmessage?.({data:JSON.stringify(frame)}),60)
      }
      close(){clearInterval(this.id);window.streams.delete(this)}
    }
  },frame)
  await page.route('**/*',r=>{
    const key=new URL(r.request().url()).pathname.slice(1)
    if(key==='ui')return r.fulfill({contentType:'text/html',body:render('panel.html',target)})
    if(key==='desk.js'||key==='chrome.js')return r.fulfill({contentType:'application/javascript',body:render(key,target)})
    const data={settings:{fields:schema,values,version:'test',isRoot:true},preview:frame,
      live:{state:'running',source:'mac',stdout:'320x180 video plane',controls:{Sync:true}}}
    return r.fulfill({json:data[key]||{}})
  })
  try {
    await page.goto('http://127.0.0.1:40123/ui')
    await page.getByRole('button',{name:'Capture',exact:true}).first().click()
    const edgeCount=()=>page.evaluate(()=>[...streams].filter(s=>s.url==='edge-preview').length)
    assert.equal(await edgeCount(),0)
    await page.click('#zoneLive')
    await page.click('#zoneInspect summary')
    await page.waitForFunction(()=>document.querySelector('#zoneReadout').textContent.includes('RGB 255 255 255'))
    await page.locator('#zoneIndex').press('ArrowRight')
    await page.waitForFunction(()=>document.querySelector('#zoneReadout').textContent.includes('RGB 4 5 6'))
    await page.click('#zoneExample')
    assert.equal(await edgeCount(),0)
    for (const group of ['Lighting','Strip','Color','Connections']) {
      await page.getByRole('button',{name:group,exact:true}).first().click()
      await page.waitForFunction(g=>activeGroup===g,group)
      assert.ok(await page.locator('#artTitle').textContent(),group)
    }
    const info = await page.evaluate(()=>{
      const sample=values()
      sample.Lighting='screen-audio'
      sample.AudioBlend=50
      return [applies({group:capabilities.audioGroup,key:'AudioBlend'},sample),
        applies({group:'Lighting',key:'GlowColor'},{...sample,Glow:0}),
        !!document.querySelector('#designer'),!!document.querySelector('#screenPreviewToggle')]
    })
    assert.deepEqual(info,[true,false,!tv,tv])
    if(tv){
      const access=await page.evaluate(()=>{
        const v=values()
        updateAccessStatus({isRoot:false})
        const hidden=!applies({key:'Hdr',access:'root',group:'Capture'},v)
        updateAccessStatus({isRoot:true})
        return hidden
      })
      assert.equal(access,true)
    }
    await page.click('#themePicker summary')
    await page.click('#themeList [data-palette="ember"]')
    await page.waitForFunction(()=>document.documentElement.dataset.palette==='ember')
    await page.click('[data-view=simple]')
    await page.waitForFunction(()=>document.body.classList.contains('simpleView'))
    await page.click('#setup')
    await page.waitForFunction(()=>!document.querySelector('#guide').hidden)
    assert.deepEqual(errors,[])
    console.log(target,'zones, settings, layout, themes and setup passed')
  } catch(e) {
    console.error(target,errors.slice(0,3),await page.locator('body').innerText().then(x=>x.slice(0,250)))
    throw e
  } finally {await page.close()}
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
  try{ for(const target of ['macos','windows','tizen'])await check(browser,target) }
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
