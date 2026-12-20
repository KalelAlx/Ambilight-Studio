// Exercise the real supervisor and settings routes with no network or hardware.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')

test('power confirmation, stale HTTP checks, explicit off, restart and manual stop',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-power-'))
 const cwd=process.cwd()
 process.chdir(dir)
 t.after(()=>{process.chdir(cwd);fs.rmSync(dir,{recursive:true,force:true})})
 fs.writeFileSync('config.json',JSON.stringify({Wled:'192.168.1.20'}))
 const children=[],timers={},server=new EventEmitter()
 let reply=null,handle,release
 const tick=()=>new Promise(resolve=>setImmediate(resolve))
 t.mock.method(require('node:child_process'),'spawn',()=>{
  const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stderr:new PassThrough(),kill(){this.killed=true}})
  children.push(p)
  return p
 })
 t.mock.method(global,'setInterval',(fn,ms)=>{timers[ms]=fn})
 t.mock.method(console,'log',()=>{})
 server.listen=(port,host,ready)=>ready()
 server.address=()=>({port:12345})
 t.mock.method(require('node:http'),'createServer',fn=>{handle=fn;return server})
 const controller=require.resolve('../controller')
 require.cache[controller]={loaded:true,exports:(ip,url,timeout,body,cb)=>{
  if(url==='/json/info')return cb(null,200,'{"brand":"WLED","ver":"16","leds":{"count":495}}')
  assert.equal(url,'/json/state')
  assert.equal(timeout,4000)
  if(reply==='pending'){release=()=>cb(null,200,'{"on":true}');return}
  if(reply instanceof Error)return cb(reply)
  cb(null,200,JSON.stringify({on:reply}))
 }}
 const crypto=require('node:crypto')
 const original=crypto.randomBytes
 t.mock.method(crypto,'randomBytes',n=>n===24?Buffer.alloc(n):original(n))
 // Keep the CLI's stdin and signal handlers separate from the test runner.
 const execute=require('node:module').createRequire(require.resolve('../index'))
 const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),argv:[],cwd:()=>dir})
 const run=new Function('require','process','__dirname',fs.readFileSync(require.resolve('../index'),'utf8'))
 run(execute,proc,path.dirname(require.resolve('../index')))
 await tick()
 function call(route,data){
  return new Promise(resolve=>{
   const req=Object.assign(new PassThrough(),{headers:{host:'127.0.0.1:12345'},url:'/'+'0'.repeat(48)+'/'+route,method:data?'POST':'GET'})
   handle(req,{writeHead(){},end(body){resolve(JSON.parse(body))}})
   req.end(data?JSON.stringify(data):undefined)
  })
 }
 const poll=timers[2000]
 assert.equal((await call('live')).state,'power-wait')
 assert.equal(children.length,0)
 reply=true;await poll()
 assert.equal(children.length,2)
 for(let n=0;n<12;n++){
  reply=n%2?new Error('WLED timed out'):null
  await poll()
  timers[1000]()
  assert.ok(fs.existsSync('runtime/capture-heartbeat'))
  assert.equal((await call('live')).state,'running')
  assert.ok(children.every(p=>!p.killed))
 }
 assert.match((await call('live')).powerStatus,/12 missed/)
 reply=true;await poll()
 assert.equal(children.length,2)
 assert.match((await call('live')).powerStatus,/confirmed/)
 reply=false;await poll()
 assert.equal((await call('live')).state,'power-wait')
 assert.ok(children.every(p=>p.killed))
 assert.ok(!fs.existsSync('runtime/capture-heartbeat'))
 reply=null;await poll()
 assert.equal(children.length,2)
 reply=true;await poll()
 assert.equal(children.length,4)
 reply='pending'
 const pending=poll()
 await call('capture-action',{action:'stop'})
 release();await pending
 assert.equal((await call('live')).state,'stopped')
 assert.ok(children.every(p=>p.killed))
 assert.equal(children.length,4)
 proc.stdin.destroy()
})
