// Assemble the TV target in an isolated catalog layout. No checkout of the catalog required.
const fs=require('node:fs'),path=require('node:path'),{Script}=require('node:vm')
const {execFileSync:run}=require('node:child_process')
const {createHash}=require('node:crypto')
const {pack}=require('../platforms/vetro/scripts/pack.cjs')
const root=path.resolve(__dirname,'..')
process.chdir(root)
const src='platforms/vetro',id='wled-screen-sync',out='.cache/vetro'
const read=file=>fs.readFileSync(file,'utf8')
const stage=out+'/plugins/'+id
const render=require('./ui.cjs')
function build(){
 const env={...process.env,DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_NOLOGO:'1'}
 const sdk=path.join(root,'.sdk/vetro')
 if(fs.existsSync(sdk+'/dotnet')){
  env.PATH=sdk+path.delimiter+env.PATH
  env.DOTNET_ROOT=sdk
 }
 const opts={cwd:out,env,stdio:'inherit'}
 fs.mkdirSync(out,{recursive:true})
 // Only refresh generated inputs. Never package a local config or helper build directory.
 for(const dir of ['plugins','scripts','tests','helpers','docs']){
  fs.rmSync(out+'/'+dir,{recursive:true,force:true})
  fs.cpSync(src+'/'+(dir==='plugins'?'service':dir),dir==='plugins'?stage:out+'/'+dir,
   {recursive:true,filter:f=>!['bin','obj','config.json','.DS_Store'].includes(path.basename(f))})
 }
 fs.copyFileSync(src+'/NuGet.Config',out+'/NuGet.Config')
 const manifest=JSON.parse(read(stage+'/manifest.json'))
 const readme=stage+'/README.md'
 fs.writeFileSync(readme,read(readme).replace(/^# Ambilight Studio [0-9.]+/,'# Ambilight Studio '+manifest.version))
 const fields=require('./targets.cjs').fields('vetro')
 fs.writeFileSync(stage+'/controls.json','[\n '+fields.map(f=>JSON.stringify(f)).join(',\n ')+'\n]\n')
 const html=read(src+'/panel-restored.html')
 new Script(html.split('<script>')[1].split('</script>')[0])
 fs.writeFileSync(stage+'/panel.html',html)
 run(process.execPath,['scripts/build-wled-screen-sync-helper.cjs'],opts)
 let result=pack(stage,id)
 if(result.errors.length)throw Error(result.errors.join('\n'))
 const {fingerprint,next}=require('./tv-version.cjs')
 const hash=fingerprint(result.text)
 const version=next(manifest.version,hash,JSON.parse(read(src+'/version.json')))
 if(version!==manifest.version){
  fs.writeFileSync(stage+'/manifest.json',read(stage+'/manifest.json').replace('"'+manifest.version+'"','"'+version+'"'))
  fs.writeFileSync(readme,read(readme).replace(/^# Ambilight Studio [0-9.]+/,'# Ambilight Studio '+version))
  result=pack(stage,id)
 }
 if(result.errors.length)throw Error(result.errors.join('\n'))
 const name=id+'-'+result.manifest.version+'.vplugin'
 if(process.argv.includes('--test')){
  run(process.execPath,['--test','tests/wled-screen-sync.test.cjs'],opts)
  run('dotnet',['run','--project','../../tests/wled-helper/Checks.csproj','--configuration','Release'],
   {...opts,cwd:out+'/helpers/'+id})
 }
 const sha=createHash('sha256').update(result.text).digest('hex')
 fs.mkdirSync('dist',{recursive:true})
 fs.writeFileSync('dist/'+name,result.text)
 fs.writeFileSync('dist/'+name+'.sha256',sha+'  '+name+'\n')
 // An isolated, catalog-shaped export leaves the publishing checkout untouched.
 const target='dist/vetro-catalog'
 fs.rmSync(target,{recursive:true,force:true})
 for(const dir of ['plugins','helpers','tests','docs','scripts']){
  const source=dir==='plugins'?out:src
  fs.cpSync(source+'/'+dir,target+'/'+dir,{recursive:true,
   filter:f=>!['pack.cjs','bin','obj','.DS_Store'].includes(path.basename(f))})
 }
 for(const file of ['manifest.json','README.md']){
  if(read(stage+'/'+file)!==read(src+'/service/'+file))fs.copyFileSync(stage+'/'+file,src+'/service/'+file)
 }
 fs.writeFileSync(src+'/version.json',JSON.stringify({version,hash},null,2)+'\n')
 console.log(name,sha)
}
build()
