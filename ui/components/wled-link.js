function wledSettingsUrl(address){
 if(typeof address!=='string')return '';
 var parts=address.split('.');
 if(parts.length!==4||!parts.every(function(p){return /^(0|[1-9][0-9]{0,2})$/.test(p)&&Number(p)<=255;}))return '';
 var a=Number(parts[0]),b=Number(parts[1]);
 if(!(a===10||a===172&&b>=16&&b<=31||a===192&&b===168))return '';
 return 'http://'+address+'/settings';
}
function activeControllerAddress(address){
 const h=controllerHealth;
 return h?.address===address&&h.network?.ip&&wledSettingsUrl(h.network.ip)?h.network.ip:address;
}
function updateWledLink(address){
 address=activeControllerAddress(address);
 var link=el('openWled'),url=wledSettingsUrl(address);
 if(url)link.href=url;else link.removeAttribute('href');
 link.setAttribute('aria-disabled',String(!url));
 link.title=url||'Enter a private IPv4 controller address first';
}
function addDiscovery(parent,input){
 var search=node('button',parent,'Find WLED'),test=node('button',parent,'Test connection');
 var link=node('a',parent,'Open WLED settings ↗');
 link.id='openWled';link.target='_blank';link.rel='noopener noreferrer';
 link.setAttribute('aria-label','Open WLED settings in a new tab');
