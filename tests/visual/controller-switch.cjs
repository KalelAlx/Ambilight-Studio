const {chromium}=require('playwright-core'),assert=require('node:assert/strict'),{PassThrough}=require('node:stream')
const a='192.168.1.20',b='192.168.1.21'
const root=require('node:path').resolve(process.argv[2]||'.')
const load=name=>require(root+'/'+name)
const mock=(name,exports)=>require.cache[require.resolve(root+'/'+name)]={loaded:true,exports}
mock('controller',(ip,url,timeout,body,cb)=>cb(null,200,JSON.stringify({brand:'WLED',ver:'16',leds:{count:ip===a?496:80}})))
mock('discover',async()=>[{address:b,name:'Small'}])
let cfg={Wled:a,SetupDone:true,Leds:496,TopCount:173,RightCount:49,BottomCount:225,LeftCount:49,Segments:load('desk').deskPreset({BottomCount:225})}
const server=load('settings')({config:{get:()=>cfg,set:v=>cfg=v}},()=>({state:'stopped',controls:{}}))
;(async()=>{
 const browser=await chromium.launch({channel:'chrome'})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(4500)
 p.on('pageerror',e=>{throw e})
 await p.route('**/*',r=>{
  const name=new URL(r.request().url()).pathname.slice(1)
  if(name.endsWith('.js'))return r.fulfill({contentType:'application/javascript',body:!process.argv[2]?require('../../scripts/ui.cjs')(name):require('fs').readFileSync(root+'/'+name)})
  const req=Object.assign(new PassThrough(),{method:r.request().method()})
  let status,headers
  if(!server(req,{writeHead(s,h){status=s;headers=h},end(body){r.fulfill({status,headers,body})}},name))return r.fulfill({json:{}})
  req.end(r.request().postData()||'')
 })
 await p.goto('http://127.0.0.1:40123/ui')
 await p.click('[data-view=advanced]')
 const click=name=>p.getByRole('button',{name,exact:true}).click()
 await click('Connections')
 await click('Find WLED')
 await click('Small · '+b)
 await p.waitForFunction(()=>saved.BottomCount===26&&parts.length===0)
 await p.fill('#Wled',a)
 await p.click('#apply')
 await p.waitForFunction(()=>saved.BottomCount===225&&parts.length===3)
 assert.equal(cfg.Segments[0].count,179)
 await p.fill('#Wled',b);await p.click('#apply')
 await p.waitForFunction(()=>saved.BottomCount===26&&parts.length===0)
 console.log('Discovery, manual switch and restored desk passed')
 }finally{await browser.close()}
})()
