  var bx=W*cutX,by=H*cutY,edge=previewTheme.accents[0];
  var where=cutX&&cutY?'All sides':cutX?'Left + right':'Top + bottom';
  c.save();
  c.beginPath();c.rect(X,Y,W,H);c.clip();
  if(bx){box(X,Y,bx,H,'#03040be8');box(X+W-bx,Y,bx,H,'#03040be8');}
  if(by){box(X,Y,W,by,'#03040be8');box(X,B-by,W,by,'#03040be8');}
  c.strokeStyle=edge;c.lineWidth=1.25;
  c.beginPath();
  if(bx)for(var x of [X+bx,X+W-bx]){c.moveTo(x,Y+by);c.lineTo(x,B-by);}
  if(by)for(var y of [Y+by,B-by]){c.moveTo(X+bx,y);c.lineTo(X+W-bx,y);}
  c.stroke();
  var tagW=Math.min(W-6,136),tagY=Y+Math.min(13,H/4);
  plate(200-tagW/2,tagY-9,tagW,18,9,'#080b17f2',edge+'70');
  var pxX=Math.round(cutX*axes.width),pxY=Math.round(cutY*axes.height);
  var pixels=bx&&by?pxX+' px · ↕ '+pxY:Math.max(pxX,pxY);
  label((bx&&by?'↔ ':where+' · ')+pixels+' px',200,tagY,11,edge,tagW-10);
  c.restore();
  detail+=' · Black bars excluded · '+where+' · '+pixels+' px';
