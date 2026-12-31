const {createHash}=require('node:crypto')
function fingerprint(text){
 const bundle=JSON.parse(text)
 delete bundle.manifest.version
 bundle.files['README.md']=bundle.files['README.md'].replace(/^# Ambilight Studio [0-9.]+/,'# Ambilight Studio')
 return createHash('sha256').update(JSON.stringify(bundle)).digest('hex')
}
function next(version,hash,last){
 const current=version.split('.').map(Number),prior=last.version.split('.').map(Number)
 const change=current.map((v,i)=>v-prior[i]).find(Boolean)
 if(change<0)throw Error('TV version moved backwards')
 if(change>0||hash===last.hash)return version
 current[2]++
 return current.join('.')
}
module.exports={fingerprint,next}
