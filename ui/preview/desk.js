   // The existing monitor and bezel always occlude the wall wash.
   let left=a+14,right=-a-14;
   const desk=targets.at(-1);
   if(desk===targets.find(t=>list[t.i].icon==='Desk')){
    for(const speaker of list){
     if(speaker.icon!=='Speaker'||mounts.indexOf(speaker.mount)<=0)continue;
     const zoom=partInches(speaker)*physical.pitch/89,width=52*zoom;
     const mount=cornerPosition(speaker,desk,width,zoom,physical.pitch);
     if(mount.side<0)left=Math.max(left,(mount.x+width/2-x)/scale);
     else right=Math.min(right,(mount.x-width/2-x)/scale);
    }
   }
   const span=Math.max(0,right-left);
   // Taper the outer LEDs to zero before either speaker. Clip only at the
   // physical rear edge so nothing leaks below the desktop.
   c.save();c.beginPath();c.rect(left,b-54,span,54);c.clip();
   for(let j=0;span>0&&j<32;j++){
    const f=(j+.5)/32,center=left+span*f;
    const edge=Math.min(center-left,right-center),tint=swatch(f);
    const weight=Math.min(1,edge/26);
    c.globalAlpha=.17*weight;
    glow(center,b,Math.min(edge,span*.13),54,tint,'destination-over');
    c.globalAlpha=.34*weight;
    glow(center,b,Math.min(edge,span*.055),12,tint,'destination-over');
   }
   c.restore();
   box(a,9,bw,5,2,fade(9,5,'#bec8dc','#aab5cc'));
   c.save();c.beginPath();c.moveTo(a+14,b);c.lineTo(-a-14,b);
   c.lineTo(-a,10);c.lineTo(a,10);c.closePath();
   c.fillStyle=fade(b,24,'#c6cede','#d9dfed','#e1e6f2');c.fill();
   c.restore();
