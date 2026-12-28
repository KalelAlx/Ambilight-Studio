   // Extend the post to a nearby tabletop without moving the cabinet.
   const table=targets.find(t=>list[t.i].icon==='Desk'&&Math.abs(x-t.x)<t.w/2-12&&
    t.y-t.h/3-y>28*scale&&Math.abs(t.y-t.h/3-y-61*scale)<Math.max(48*scale,64));
   const foot=corner?Math.max(21,(corner.rear-y)/scale):table?(table.y-table.h/3-y)/scale:61;
   const post=Math.max(0,foot-19);
   const stem=standGeometry(s,corner,x,scale);
   box(stem.center-stem.width/2,19,stem.width,post+1,1,fade(19,post+1,'#9faec7','#dce5f6'));
   if(stem.base){
    const width=Math.max(40,stem.width+6);
    box(stem.center-width/2,foot-2,width,4,2,'#d2d9ed');
   }
   // A cabinet-mounted emitter shines down independently of the stand.
   c.save();
   if(color!=='#000000'){
    const strength=Math.max(...color.slice(1).match(/../g).map(h=>parseInt(h,16)))/255;
    c.globalAlpha=.64*strength;
    box(stem.center-stem.width/2,21,stem.width,foot-21,1,fade(21,foot-21,color,color+'55'));
   }
   if(post>2){
    c.globalAlpha=.68;glow(0,21,bw/2,post-2,color);
   }
   const surface=corner?tableTarget:table;
   if(surface){
    // Fit the reflection inside the shared footprint of the speaker and table.
    const rear=(surface.y-surface.h/2-y)/scale;
    const mid=(surface.x-x)/scale,back=surface.w*236/500/scale;
    const left=Math.max(a,mid-back),right=Math.min(-a,mid+back);
    const depth=Math.min(10,surface.h*.4/scale);
    if(right>left){
     const center=(left+right)/2,radius=(right-left)/2;
     c.globalAlpha=1;
     contact(center,rear+depth*.48,radius,depth*.48);
     c.globalAlpha=.6;glow(center,rear+depth,radius,depth,color);
    }
   }
   c.restore();
   box(a,b,bw,89,4,fade(b,89,'#ffffff','#e0e5f5','#9299b5'));
   box(-1.6,15,3.2,2.4,1,color);
   for(const [cy,r] of [[-50,11],[-10,21.5]]){
    const cone=c.createRadialGradient(-2,cy-2,1,0,cy,r);
    ['#697187','#090b15','#414957','#111524','#080913','#788299'].forEach((col,j)=>cone.addColorStop(j/5,col));
    box(-r,cy-r,2*r,2*r,r,cone);
   }
