const test=require('node:test'),assert=require('node:assert/strict'),{Script}=require('node:vm')
const render=require('../scripts/ui.cjs'),{targets,fields}=require('../scripts/targets.cjs')
const {next}=require('../scripts/tv-version.cjs')
for(const target of Object.keys(targets))test(target+' inherits shared UI and settings',()=>{
 const html=render('panel.html',target)
 assert.doesNotMatch(html,/^\/\/ @(if|else|end|ui|tv)\b/m)
 new Script(html.split('<script>')[1].split('</script>')[0])
 const schema=fields(target,[...require('../controls.json'),{key:'Future',default:42}])
 assert.equal(schema.find(f=>f.key==='Future').default,42)
 assert.equal(schema.some(f=>f.key==='Segments'),targets[target].desktop)
 assert.equal(html.includes('src="chrome.js"'),targets[target].desktop)
})
test('TV rebuilds are stable and payload changes advance patch',()=>{
 const last={version:'0.9.141',hash:'a'}
 assert.equal(next(last.version,'a',last),last.version)
 assert.equal(next(last.version,'b',last),'0.9.142')
 assert.equal(next('0.10.0','b',last),'0.10.0')
})
test('identical audio samples and LED positions produce consistent results',()=>{
 const samples=Array.from({length:40},(_,i)=>({rms:60+i*4,rise:i%3?10:50}))
 const outputs=Object.keys(targets).map(target=>{
  const html=render('panel.html',target)
  const sound=html.slice(html.indexOf('function soundSettings('),html.indexOf('var soundRun=null'))
  const preview=html.slice(html.indexOf('function previewSlot('),html.indexOf('function relativeToWhite('))
  const context={samples,sourcesFor:()=>({combined:true})}
  const code=sound+preview+";var rgb=[0,0,0,8,16,32];displayStripColors(rgb);JSON.stringify([soundSettings(samples,{Lighting:'screen-audio'}),rgb,[5,48,190].map(n=>Array.from({length:n},(_,i)=>previewSlot(i,n)))])"
  return new Script(code).runInNewContext(context)
 })
 assert.equal(new Set(outputs).size,1)
 const [audio,rgb,slots]=JSON.parse(outputs[0])
 assert.ok(audio.AudioBlend>0&&audio.AudioSensitivity>0)
 assert.deepEqual(rgb.slice(0,3),[0,0,0])
 assert.equal(Math.floor(slots[0][4]*5/48),4)
})
