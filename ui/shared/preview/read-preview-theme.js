function readPreviewTheme(style){
 function value(key){return style.getPropertyValue('--'+key).trim();}
 previewTheme={accents:['aqua','lavender','coral'].map(value),base:value('base'),text:value('text'),muted:value('muted')};
}
