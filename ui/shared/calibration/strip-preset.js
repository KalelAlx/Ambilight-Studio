function stripPreset(model){
 if(model==='choose'||!Object.prototype.hasOwnProperty.call(stripModels,model))return {note:'Select the strip you installed. Presets are starting estimates.'};
 if(model==='sk6812'||model==='generic')return {rgb:[100,100,100],note:model==='sk6812'?'Neutral RGB. WLED handles the white channel.':'Neutral RGB. No model correction.'};
 if(model==='pixel')return {rgb:[100,88,55],note:'FastLED 8 mm pixel preset. Use only for through-hole pixel strings.'};
 return {rgb:[100,69,94],note:'FastLED 5050 preset. This is an estimate.'};
}
