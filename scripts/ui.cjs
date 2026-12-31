// Preserve the classic script scope, cascade and original line endings.
const fs = require('node:fs')
const path = require('node:path')
const {Script} = require('node:vm')
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8')
const {targets}=require('./targets.cjs')
function render(file,target='macos',parents=[]){
 if(!Object.hasOwn(targets,target))throw Error('Unknown platform '+target)
 if(parents.includes(file))throw Error('Circular include '+file)
 const features=targets[target],stack=[]
 let active=true,output=''
 for(const line of read(file).split(/(?<=\n)/)){
  const directive=line.trimEnd().match(/^\/\/ @(if|else|end|ui|tv)(?: (.*))?$/)
  if(!directive){if(active)output+=line;continue}
  const [,op,arg]=directive
  if(op==='if'&&Object.hasOwn(features,arg)){
   stack.push({active,otherwise:false})
   active=active&&features[arg]
  }else if(op==='else'&&!arg&&stack.length&&!stack.at(-1).otherwise){
   stack.at(-1).otherwise=true
   active=stack.at(-1).active&&!active
  }else if(op==='end'&&!arg&&stack.length){
   active=stack.pop().active
  }else if((op==='ui'||op==='tv')&&/^[\w/-]+\.(css|js)$/.test(arg)){
   if(active)output+=render((op==='tv'?'platforms/vetro/':'')+'ui/'+arg,target,[...parents,file])
  }else throw Error(file+' invalid directive '+line)
 }
 if(stack.length)throw Error(file+' unclosed feature block')
 return target==='windows'&&file==='panel.html'?require('./targets.cjs').windowsLabels(output):output
}
module.exports = render
if(require.main===module){
 const target=process.argv[2]
 const platform=process.argv[3]||'macos'
 const panel=render('panel.html',platform),desk=render('desk.js',platform)
 new Script(desk,{filename:'desk.js'})
 new Script(panel.split('<script>')[1].split('</script>')[0],{filename:'panel.html'})
 if(target){
  fs.mkdirSync(target,{recursive:true})
  if(platform==='windows')fs.writeFileSync(path.join(target,'controls.json'),JSON.stringify(require('./targets.cjs').fields(platform)))
  fs.writeFileSync(path.join(target,'panel.html'),panel)
  fs.writeFileSync(path.join(target,'desk.js'),desk)
 }
}
