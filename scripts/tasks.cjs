// All release actions are local. Keep successful logs out of the chat.
const fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const path=require('node:path')
process.chdir(path.resolve(__dirname,'..'))
const task=process.argv[2]
fs.mkdirSync('.cache/logs',{recursive:true})
function run(label,command,...args){
 const file='.cache/logs/'+label+'.log'
 const fd=fs.openSync(file,'w')
 const result=spawnSync(command,args,{stdio:['ignore',fd,fd]})
 fs.closeSync(fd)
 if(result.status!==0){
  console.error('Failed — '+label+' (see '+file+')')
  if(result.error)console.error(result.error.message)
  console.error(fs.readFileSync(file,'utf8').trim().split('\n').slice(-14).join('\n').slice(-1600))
  process.exit(result.status||1)
 }
 console.log('✓ '+label)
}
function preview(){
 const tools='./tests/visual'
 if(!fs.existsSync(tools+'/node_modules/playwright-core'))run('browser-tools','npm','ci','--prefix',tools,'--ignore-scripts','--no-audit','--no-fund')
 run('snapshots','node',tools+'/run.cjs')
 run('layout','node',tools+'/routes.cjs')
}
function check(){
 run('syntax','npm','run','audit:static')
 run('unit','node','--test',...fs.readdirSync('tests').filter(n=>n.endsWith('.cjs')&&n!=='share.cjs').map(n=>'tests/'+n))
 run('engine','./build.sh','--dev')
 run('input','python3','test-input.py')
 run('sharing','node','tests/share.cjs')
 if(process.platform==='darwin'){
  run('hdr-build','swiftc','-module-cache-path','.cache/swift-tests','HDR.swift','tests/HDRTests.swift','-o','.cache/dev/hdr-test')
  run('hdr','.cache/dev/hdr-test')
 }
}
switch(task){
 case 'dev':run('engine','./build.sh','--dev');break
 case 'check':check();break
 case 'test:preview':preview();break
 case 'release':
 case 'build:all':
  if(task==='release'){check();preview()}
  run('build-both','./build-windows.sh')
  run('packages','./release.sh')
  run('verify-packages','node','scripts/packages.cjs',...(task==='release'?['--browser']:[]))
  console.log('Local packages verified in dist for '+require('../manifest.json').version)
  break
 default:throw Error('Unknown task')
}
