function initUpdater(){
 var btn=el('updateBtn'),dlg=el('updateDialog'),closeBtn=el('updClose');
 var checkBtn=el('updCheck'),installBtn=el('updInstall');
 var msgEl=el('updMsg'),curEl=el('updCurrent'),latEl=el('updLatest');
 var relBox=el('updRelease'),relName=el('updRelName'),relLink=el('updRelLink'),relMeta=el('updRelMeta'),relNotes=el('updNotes');
 if(!btn||!dlg)return;
 var pollTimer=0,reconnecting=false,targetVersion='';
 function setMsg(text,isErr){msgEl.textContent=text||'';msgEl.classList.toggle('err',!!isErr);}
 function render(s){
  if(!s)return;
  if(s.state==="checking")setTimeout(loadStatus,1500);
  curEl.textContent=s.currentVersion?'v'+s.currentVersion:'—';
  latEl.textContent=s.latestVersion?'v'+s.latestVersion:'—';
  renderBadge(s);
  installBtn.hidden=!s.updateAvailable;
  var busy=!!s.busy||reconnecting;
  checkBtn.disabled=busy;installBtn.disabled=busy||!s.updateAvailable;
  if(s.error)setMsg(s.error,true);
  else if(s.message)setMsg(s.message,false);
  if(s.latestVersion){
   relBox.hidden=false;
   relName.textContent=s.releaseName||('v'+s.latestVersion);
   if(s.releaseUrl){relLink.href=s.releaseUrl;relLink.hidden=false;}else relLink.hidden=true;
   var meta=[];
   if(s.publishedAt)meta.push('Published '+s.publishedAt.slice(0,10));
   if(s.assetSize>0)meta.push((s.assetSize/1024).toFixed(0)+' KB');
   relMeta.textContent=meta.join(' · ');
   relNotes.textContent=s.releaseNotes||'No release notes provided.';
  }else relBox.hidden=true;
 }
 function renderBadge(s){
  btn.classList.toggle('has-update',!!s.updateAvailable);
  btn.textContent=s.updateAvailable&&s.latestVersion?'Update v'+s.latestVersion:'Update';
  setUpdateBadge(btn,btn.textContent,btn.title,s.busy);
 }
 setInterval(function(){
  if(!document.hidden&&!dlg.hasAttribute('open')&&!reconnecting)
   request('update/status').then(renderBadge).catch(function(){});
 },60000);
 function loadStatus(){
  return request('update/status').then(function(s){render(s);return s;}).catch(function(){});
 }
 function waitForReconnect(expectVer){
  if(reconnecting)return;
  reconnecting=true;
  clearInterval(pollTimer);pollTimer=0;
  checkBtn.disabled=installBtn.disabled=true;
  setMsg('TV service is restarting… waiting for Ambilight Studio to come back online.',false);
  var tries=0;
  var timer=setInterval(function(){
   tries++;
   fetch('health',{cache:'no-store'}).then(function(r){return r.ok?r.json():null;}).then(function(h){
    if(h&&h.ok&&(!expectVer||h.version===expectVer||tries>8)){
     clearInterval(timer);
     setMsg('Updated to v'+(h.version||expectVer)+'. Reloading…',false);
     setTimeout(function(){location.reload();},700);
    }
   }).catch(function(){});
   if(tries>=45){
    clearInterval(timer);reconnecting=false;
    setMsg('Timed out waiting for restart. Reload the page manually.',true);
   }
  },1200);
 }
 function startPolling(){
  if(pollTimer)return;
  pollTimer=setInterval(function(){
   request('update/status').then(function(s){
    render(s);
    if(s.state==='restarting'){waitForReconnect(targetVersion||s.latestVersion);}
    else if(!s.busy){clearInterval(pollTimer);pollTimer=0;}
   }).catch(function(){
    waitForReconnect(targetVersion);
   });
  },700);
 }
 btn.onclick=function(){
  if(typeof dlg.showModal==='function')dlg.showModal();else dlg.setAttribute('open','');
  loadStatus();
 };
 closeBtn.onclick=function(){if(typeof dlg.close==='function')dlg.close();else dlg.removeAttribute('open');};
 dlg.addEventListener('click',function(e){if(e.target===dlg)closeBtn.click();});
 checkBtn.onclick=function(){
  checkBtn.disabled=true;setMsg('Checking GitHub Releases…',false);
  guidePost('update/check',{}).then(function(s){
   render(s);
  }).catch(function(e){checkBtn.disabled=false;setMsg(e.message,true);});
 };
 installBtn.onclick=function(){
  targetVersion=latEl.textContent.replace(/^v/,'');
  installBtn.disabled=checkBtn.disabled=true;
  setMsg('Downloading and verifying update…',false);
  guidePost('update/apply',{}).then(function(s){
   render(s);startPolling();
  }).catch(function(e){installBtn.disabled=checkBtn.disabled=false;setMsg(e.message,true);});
 };
 var fileIn=el('updFile'),uploadBtn=el('updUploadBtn');
 if(fileIn&&uploadBtn){
  fileIn.onchange=function(){uploadBtn.disabled=!fileIn.files||!fileIn.files.length||reconnecting;};
  uploadBtn.onclick=function(){
   var f=fileIn.files&&fileIn.files[0];
   if(!f)return;
   targetVersion='';
   uploadBtn.disabled=installBtn.disabled=checkBtn.disabled=true;
   setMsg('Uploading '+f.name+' ('+Math.round(f.size/1024)+' KB)…',false);
   fetch('update/upload',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f}).then(function(r){
    return r.json().then(function(d){if(!r.ok)throw Error(d.error||'Upload failed');return d;});
   }).then(function(s){
    render(s);startPolling();
   }).catch(function(e){
    uploadBtn.disabled=false;checkBtn.disabled=false;
    setMsg(e.message,true);
   });
  };
 }
 loadStatus();
}
