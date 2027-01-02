function captureLayout(v,leds,activeHDR){
 var sampler=v.Source==='sampler',hybrid=v.Source==='hybrid';
 return {sampler:sampler,hybrid:hybrid,
  hdr:!sampler&&captureHDR(v,activeHDR),
  zones:v.ZonesMode==='match'?Math.min(538,v.TopCount+v.RightCount+v.BottomCount+v.LeftCount||leds):v.Zones,
  probes:sampler?v.Fallback:hybrid?4:0};
}
