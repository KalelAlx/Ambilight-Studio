// Verify the actual shipping resources, including platform-specific UI changes.
const {execFileSync}=require('node:child_process')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const render=require('./ui.cjs')
const version=require('../manifest.json').version
const mac='Ambilight-Studio-v'+version+'-macOS-arm64.zip'
const win='Ambilight-Studio-'+version+'-win-x64.zip'
const file=(zip,name)=>execFileSync('unzip',['-p','dist/'+zip,(zip===win?'Ambilight Studio/':'Ambilight Studio.app/Contents/Resources/')+name])
for(const zip of [mac,win]){
 execFileSync('shasum',['-a','256','-c',zip+'.sha256'],{cwd:'dist'})
 assert.equal(JSON.parse(file(zip,'manifest.json')).version,version)
 assert.equal(file(zip,'desk.js').toString(),render('desk.js'))
 for(const name of fs.readdirSync('.').filter(f=>f.endsWith('.js')&&f!=='desk.js'))
  assert.ok(file(zip,name).equals(fs.readFileSync(name)),name+' differs in '+zip)
}
assert.equal(file(mac,'panel.html').toString(),render('panel.html'))
const tmp=fs.mkdtempSync('.cache/package-check-')
try{
 for(const name of ['panel.html','controls.json'])fs.writeFileSync(tmp+'/'+name,file(mac,name))
 execFileSync('python3',['windows/package.py',tmp])
 for(const name of ['panel.html','controls.json'])
  assert.ok(file(win,name).equals(fs.readFileSync(tmp+'/'+name)),name+' differs in Windows package')
 assert.match(file(win,'panel.html').toString(),/Windows display/)
 assert.equal(JSON.parse(file(win,'controls.json')).find(f=>f.key==='Hdr').options.off,'SDR')
 if(process.argv.includes('--browser')){
  const routes='tests/visual/routes.cjs'
  execFileSync(process.execPath,[routes,'Ambilight Studio.app/Contents/Resources'],{stdio:'inherit'})
  // Reuse the exact web files shipped in the Windows archive on the Mac host.
  for(const name of ['panel.html','controls.json','manifest.json','favicon.png',...fs.readdirSync('.').filter(f=>f.endsWith('.js'))])
   fs.writeFileSync(tmp+'/'+name,file(win,name))
  execFileSync(process.execPath,[routes,tmp],{stdio:'inherit'})
 }
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
