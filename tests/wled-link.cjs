const {test}=require('node:test')
const assert=require('node:assert/strict')
const panel=require('node:fs').readFileSync(require.resolve('../panel.html'),'utf8')
const valid=require('../target')
test('WLED settings link follows the private controller address, including unsaved edits',()=>{
 const link={setAttribute(key,v){this[key]=v},removeAttribute(key){delete this[key]}}
 const update=new Function('el',panel.slice(panel.indexOf('function wledSettingsUrl'),panel.indexOf('function addDiscovery'))+';return updateWledLink')(()=>link)
 for(const address of ['192.168.1.20','','10.0.1.5','10.0.1.5/path','172.16.0.1','172.32.0.1','127.0.0.1','192.168.1.999','10.0.01.1','example.org','172.31.255.1']){
  update(address)
  assert.equal(link.href,valid(address)?'http://'+address+'/settings':undefined)
  assert.equal(link['aria-disabled'],String(!valid(address)))
 }
})
