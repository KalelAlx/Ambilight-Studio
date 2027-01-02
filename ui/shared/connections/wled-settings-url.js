function wledSettingsUrl(address){
 if(typeof address!=='string')return '';
 var parts=address.split('.');
 if(parts.length!==4||!parts.every(function(p){return /^(0|[1-9][0-9]{0,2})$/.test(p)&&Number(p)<=255;}))return '';
 var a=Number(parts[0]),b=Number(parts[1]);
 if(!(a===10||a===172&&b>=16&&b<=31||a===192&&b===168))return '';
 return 'http://'+address+'/settings';
}
