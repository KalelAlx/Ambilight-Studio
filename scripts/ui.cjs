// Preserve the classic script scope, cascade and original line endings.
const fs = require('node:fs')
const path = require('node:path')
const {Script} = require('node:vm')
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8')
function render(file) {
 return read(file).replace(/^\/\/ @ui ([\w/-]+\.(?:css|js))\r?\n/gm, (_,name)=>render('ui/'+name))
}
module.exports = render
if(require.main===module){
 const target=process.argv[2]
 const panel=render('panel.html'),desk=render('desk.js')
 new Script(desk,{filename:'desk.js'})
 new Script(panel.split('<script>')[1].split('</script>')[0],{filename:'panel.html'})
 if(target){
  fs.mkdirSync(target,{recursive:true})
  fs.writeFileSync(path.join(target,'panel.html'),panel)
  fs.writeFileSync(path.join(target,'desk.js'),desk)
 }
}
