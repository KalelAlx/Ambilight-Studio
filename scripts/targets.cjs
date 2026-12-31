const targets={
 macos:{desktop:true,samsung:false,updates:true},
 windows:{desktop:true,samsung:false,updates:true},
 vetro:{desktop:false,samsung:true,updates:false}
}
function fields(target,source=require('../controls.json')){
 if(!Object.hasOwn(targets,target))throw Error('Unknown platform '+target)
 const overrides=targets[target].samsung?require('../platforms/vetro/controls.json'):{}
 const exclude=targets[target].samsung?['CaptureScale','HdrCurve','MonitorMount','MonitorInches','Segments','Theme']:[]
 const keys=new Set(source.map(f=>f.key))
 if(keys.size!==source.length)throw Error('Duplicate setting')
 for(const key of [...exclude,...Object.keys(overrides)])if(!keys.has(key))throw Error('Missing setting '+key)
 const result=source.filter(f=>!exclude.includes(f.key)).map(f=>{
  const item={...f,...overrides[f.key]}
  for(const key in item)if(item[key]===null)delete item[key]
  return item
 })
 if(targets[target].samsung){
  for(const [key,after] of [['Hdr','Depth'],['SendHz','Protocol']]){
   const [item]=result.splice(result.findIndex(f=>f.key===key),1)
   result.splice(result.findIndex(f=>f.key===after)+1,0,item)
  }
 }
 if(target==='windows'){
  const hdr=result.find(f=>f.key==='Hdr')
  hdr.options={off:'SDR'}
  hdr.hint='Windows capture supports SDR.'
  return JSON.parse(windowsLabels(JSON.stringify(result)))
 }
 return result
}
function windowsLabels(text){
 return text.replaceAll('macOS sends','Windows sends').replaceAll('HDR requires macOS 15','Windows capture uses SDR')
  .replaceAll('Mac','Windows').replaceAll('live TV sound','system sound')
  .replaceAll('your Windows.', 'your PC.').replaceAll('/Windows audio sync active/', '/audio sync active/')
}
module.exports={targets,fields,windowsLabels}
