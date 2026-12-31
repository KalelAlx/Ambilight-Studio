'use strict';
module.exports = function(ctx) {
    var fs = require('fs'), path = require('path'), isPrivateIpv4 = require('./target');
    var detail = {}, timer, busy = false, active = false, captureEnabled = true;
    var unit = 'vetro-ambilight-studio.service';
    var runtimeDir = path.join(ctx.dir,'runtime');
    function events(name){
        try{
            if(!fs.lstatSync(runtimeDir).isDirectory())return [];
            var f=path.join(runtimeDir,name),st=fs.lstatSync(f);
            if(st.isFile() && st.size<=32768)return fs.readFileSync(f,'utf8').split('\n').filter(Boolean).slice(-64);
        }catch(e){}
        return [];
    }
    function record(message){
        var file=path.join(runtimeDir,'supervisor.log'),tmp=file+'.'+Date.now()+'.tmp',created=false;
        try{
            ensureRuntimeDir();
            var lines=events('supervisor.log').slice(-63);
            lines.push(new Date().toISOString()+' '+message);
            fs.writeFileSync(tmp,lines.join('\n')+'\n',{flag:'wx',mode:384});
            created=true;
            fs.renameSync(tmp,file);
        }catch(e){if(created)try{fs.unlinkSync(tmp);}catch(ignore){}}
    }
    var calibration=path.join(runtimeDir,'calibration');
    var heartbeat = path.join(runtimeDir,'capture-heartbeat');
    var failures=0, nextCheck=0, startedAt=0, failedStarts=false, epoch=0, validating=-1, approvedTarget, checks=Promise.resolve();
    var validationFailures=0, nextValidation=0;
    function settings(){return ctx.config.get() || {};}
    function hasTarget(){return isPrivateIpv4(settings().Wled);}
    function shouldRun(){return active && captureEnabled && hasTarget();}
    function queue(job){
        var result=checks.then(job);
        checks=result.catch(function(){});
        return result;
    }
    function clearRuntime(){
        ['rate.txt','preview.b64','calibration'].forEach(function(name){
            try{fs.unlinkSync(path.join(runtimeDir,name));}catch(e){}
        });
    }
    function clearHeartbeat(){
        try{fs.unlinkSync(heartbeat);}catch(e){}
    }
    function refreshHeartbeat(){
        var tmp=heartbeat+'.tmp';
        try {
            fs.writeFileSync(tmp,'',{flag:'wx',mode:384});
            fs.renameSync(tmp,heartbeat);
        } catch(e) {
            try{fs.unlinkSync(tmp);}catch(cleanup){}
            throw e;
        }
    }
    // Revoking the heartbeat asks the output loop to drain its worker.
    // Never signal an in-flight Samsung read or reuse an ambiguous unit.
    function stopUnit(){
        clearHeartbeat();
        var cmd='i=0; while [ "$i" -lt 32 ]; do '+
            'state=$(systemctl show -p ActiveState -p MainPID '+unit+' 2>/dev/null); '+
            'case "$state" in *MainPID=0*) case "$state" in *ActiveState=inactive*|*ActiveState=failed*) echo stopped; exit 0;; esac;; esac; '+
            'if [ -z "$state" ] && [ "$(systemctl show -p LoadState '+unit+' 2>/dev/null)" = "LoadState=not-found" ]; then echo stopped; exit 0; fi; '+
            'i=$((i+1)); sleep 0.1; done; exit 1';
        return ctx.execute(cmd,5000).then(function(result){
            if(result.timed_out || result.exit_code!==0 || (result.stdout||'').trim()!=='stopped')
                throw Error('Capture stop timed out waiting for the previous helper to exit');
        });
    }
    function stopFailed(generation,error){
        if(generation===epoch)detail={stdout:error.message,state:'stop-failed'};
    }
    function resetBudget(){failures=0;startedAt=0;nextCheck=0;failedStarts=false;}
    function failure(message){
        record(message);
        startedAt=0;
        failures++;
        nextCheck=Date.now()+Math.min(60000,5000*Math.pow(2,failures-1));
        if(failures>=5){failedStarts=true;captureEnabled=false;clearHeartbeat();}
        detail={stdout:failedStarts?'Capture helper failed five attempts. Press Start to retry.':message+'; retry delayed',state:failedStarts?'failed':'backoff'};
    }
    function quote(value){return "'"+String(value).replace(/'/g,"'\\''")+"'";}
    function ensureRuntimeDir(){
        var st;
        try {st=fs.lstatSync(runtimeDir);}catch(e){if(e.code!=='ENOENT')throw e;}
        if(st){
            if(st.isSymbolicLink()||!st.isDirectory())throw Error('Unsafe runtime directory');
            if((st.mode & 511)!==448)fs.chmodSync(runtimeDir,448);
        } else fs.mkdirSync(runtimeDir,448);
    }
    function writeAsset(name,body){
        var tmp=path.join(ctx.dir,name+'.new'), target=path.join(ctx.dir,name);
        fs.writeFileSync(tmp,body);
        fs.renameSync(tmp,target);
    }
    function readRuntime(){
        try { if(!fs.existsSync(path.join(runtimeDir,'rate.txt'))) return {}; return {stdout:fs.readFileSync(path.join(runtimeDir,'rate.txt'),'utf8'),exit_code:0,timed_out:false}; } catch(e){return {stdout:'Capture status unavailable',exit_code:1,error:e.message};}
    }
    var hdrFile = path.join(ctx.dir,'hdr-state'), recoveryFile = path.join(ctx.dir,'picture-recovery-until'), hdrTimer, readingHdr = false, tvHdr = null;
    function readHdr() {
        if (readingHdr || !shouldRun())return;
        var config=settings();
        if(config.Lighting==="tv-audio" || config.Source==="sampler" || (config.Hdr && config.Hdr!=="auto"))return;
        readingHdr = true;
        ctx.execute('busctl --system call org.tizen.tv.avoc /org/tizen/tv/avoc org.tizen.tv.avoc.AvOutputControl GetHdrStatus',2000).then(function(r){
            var m = /^[iyu]{2}\s+([01])\s+0\s*$/.exec(r.stdout || '');
            if (shouldRun() && settings().Lighting!=="tv-audio" && r.exit_code === 0 && m) {
                tvHdr=m[1]==='1';
                var old=''; try{old=fs.readFileSync(hdrFile,'utf8');}catch(e){}
                if(old!==m[1]){
                    fs.writeFileSync(hdrFile+'.tmp',m[1]);
                    fs.renameSync(hdrFile+'.tmp',hdrFile);
                }
            }
        }).catch(function(){}).then(function(){readingHdr=false;});
    }
    var lastBeat=0,lastPoll=0,lastReport=0,reportStamp=null;
    function armTimers(){
        clearInterval(timer);clearInterval(hdrTimer);
        lastBeat=lastPoll=Date.now();
        hdrTimer=setInterval(tickRuntime,2000);timer=setInterval(poll,5000);
    }
    // Either timer may resume first. Revoke the expired lease before renewing it.
    function overdue(now){
        return now-lastBeat>90000 || now-lastPoll>90000 || now<lastBeat-8000 || now<lastPoll-8000;
    }
    function recover(){
        record('Supervision gap after standby or timer stall');
        var generation=++epoch;
        captureEnabled=false;
        clearHeartbeat();
        armTimers();
        detail={state:'checking',stdout:'Recovering capture after standby'};
        return queue(function(){if(generation===epoch)return stopUnit();}).then(function(){
            if(generation!==epoch)return;
            clearRuntime();
            try{fs.unlinkSync(recoveryFile);}catch(e){}
            return startAfterValidation(generation,true);
        },function(e){stopFailed(generation,e);});
    }
    var probing=false,powerEpoch=-1,powerMisses=0;
    function waitForPower(reason){
        record(reason);
        var generation=++epoch;
        captureEnabled=false;clearHeartbeat();clearRuntime();
        detail={state:'power-wait',stdout:reason+' · Output suspended'};
        return queue(stopUnit).then(function(){
            if(generation===epoch)nextValidation=Date.now()+3000;
        },function(error){stopFailed(generation,error);});
    }
    function tickRuntime(){
        if(shouldRun() && overdue(Date.now()))return recover();
        lastBeat=Date.now();
        if(!shouldRun())return;
        if(probing)return;
        var generation=epoch;
        probing=true;
        return settingsRoute.powerReady(true).then(function(reason){
            if(generation!==epoch || !shouldRun())return;
            // An HTTP timeout says nothing about UDP delivery to a validated controller.
            if(powerEpoch!==generation){powerEpoch=generation;powerMisses=0;}
            if(reason==='WLED power unavailable'){
                if(++powerMisses===1)record('WLED power check missed, keeping capture active');
                return renew();
            }
            if(powerMisses && !reason)record('WLED responded after '+powerMisses+' missed checks');
            powerMisses=0;
            if(reason)return waitForPower(reason);
            renew();
        }).then(function(){probing=false;},function(){probing=false;});
    }
    function renew(){
        try{refreshHeartbeat();}catch(e){
            detail={stdout:'Capture heartbeat unavailable',state:'checking'};
            return;
        }
        readHdr();
    }
    function validationFailed(generation,error){
        if(generation!==epoch)return;
        captureEnabled=false;
        clearHeartbeat();clearRuntime();
        if(!validationFailures)record('Controller validation failed');
        var message='WLED controller validation failed: '+error.message;
        validationFailures++;
        if(validationFailures>=5){
            detail={stdout:message+'. Press Start to retry.',state:'failed'};
            return;
        }
        var delay=5000*Math.pow(2,validationFailures-1);
        nextValidation=Date.now()+delay;
        detail={stdout:message+'. Retrying in '+delay/1000+' seconds.',state:'validation-backoff'};
    }
    function startAfterValidation(generation,retrying,validatedSwitch){
        nextValidation=0;
        // A switch already validated the controller inside the settings queue.
        // Calling start() there would wait on the same pending settings update.
        validating=generation;
        var ready=validatedSwitch?Promise.resolve():settingsRoute.start();
        var target;
        return ready.then(function(){
            target=settings().Wled;
            return settingsRoute.powerReady();
        }).then(function(reason){
            if(!active || generation!==epoch)return;
            validating=-1;
            approvedTarget=reason?null:target;
            validationFailures=0;
            if(reason){
                if(detail.state!=='power-wait')record(reason);
                captureEnabled=false;clearHeartbeat();
                detail={state:'power-wait',stdout:reason+' · Output suspended'};
                nextValidation=Date.now()+3000;
                return;
            }
            if(detail.state==='power-wait')record('Power restored');
            if(!retrying)resetBudget();
            else {startedAt=0;nextCheck=0;}
            lastReport=lastBeat=lastPoll=Date.now();reportStamp=null;
            captureEnabled=true;
            if(hasTarget()){renew();return check(true);}
            clearHeartbeat();clearRuntime();detail={stdout:'Select a private IPv4 WLED target',state:'waiting'};
            return queue(stopUnit).catch(function(e){stopFailed(generation,e);});
        },function(error){if(validating===generation)validating=-1;validationFailed(generation,error);});
    }
    function poll(){
        if(shouldRun() && overdue(Date.now()))return recover();
        lastPoll=Date.now();
        if(active && nextValidation && Date.now()>=nextValidation){
            if(detail.state==='power-wait'){
                var generation=epoch;
                nextValidation=0;
                return settingsRoute.powerReady().then(function(reason){
                    if(generation!==epoch||!active)return;
                    if(!reason)return startAfterValidation(generation);
                    detail.stdout=reason+' · Output suspended';
                    nextValidation=Date.now()+3000;
                });
            }
            return startAfterValidation(epoch);
        }
        return check();
    }
    function check(force){
        if((!force && busy) || !shouldRun() || Date.now()<nextCheck)return checks;
        busy=true;
        var generation=epoch;
        return queue(function(){
            if(generation!==epoch || !shouldRun())return;
            return ctx.execute('systemctl is-active '+unit+' || true',3000).then(function(r){
                if(generation!==epoch || !shouldRun())return;
                if(r.timed_out || r.exit_code!==0)throw Error('Unit status unavailable');
                var state=(r.stdout||'').trim();
                if(state==='active'){
                    // A live systemd unit can be stuck before its first capture.
                    // The helper publishes every five seconds, even in fallback.
                    var report=readRuntime(),stamp=null,now=Date.now();
                    if(report.stdout && report.exit_code===0){
                        try{stamp=fs.statSync(path.join(runtimeDir,'rate.txt')).mtime.getTime();}catch(e){}
                    }
                    if(stamp!==null && stamp!==reportStamp){
                        reportStamp=stamp;lastReport=now;
                        if(startedAt && now-startedAt>=15000){failures=0;startedAt=0;}
                        detail=report;observeNative(report.stdout,now);
                    }else if(now-lastReport<20000){
                        detail=reportStamp===null?{stdout:'Waiting for first capture report',state:'starting'}:report;
                    }else{
                        failures++;
                        captureEnabled=false;clearHeartbeat();
                        record('Helper stopped reporting, attempting recovery');
                        detail={state:'checking',stdout:'Capture helper stopped reporting. Recovering…'};
                        return stopUnit().then(function(){
                            if(generation!==epoch)return;
                            clearRuntime();
                            if(failures>=5){
                                failedStarts=true;
                                detail={state:'failed',stdout:'Capture helper stopped reporting five times. Press Start to retry.'};
                                return;
                            }
                            return true;
                        },function(e){stopFailed(generation,e);});
                    }
                    return;
                }
                if(['inactive','failed','unknown'].indexOf(state)<0){
                    detail={stdout:'Waiting for capture service transition',state:'checking'};
                    return;
                }
                if(reportStamp!==null)record('Capture service '+state);
                if(startedAt){failure('Helper exited during startup');return;}
                refreshHeartbeat();
                var exe=path.join(ctx.dir,'Colour.dll');
                var cmd='systemctl reset-failed '+unit+' 2>/dev/null; systemd-run --unit='+unit+' /usr/bin/dotnet '+quote(exe)+' --status-dir '+quote(runtimeDir)+' --target '+quote(approvedTarget);
                return ctx.execute(cmd,8000).then(function(start){
                    if(generation!==epoch || !shouldRun())return;
                    if(start.timed_out || start.exit_code!==0){failure('Could not launch helper');return;}
                    lastReport=startedAt=Date.now();reportStamp=null;detail={stdout:'Capture starting',state:'starting'};
                },function(){
                    if(generation===epoch && shouldRun())failure('Helper launch failed');
                });
            });
        }).then(function(retry){
            // Revalidation queues another service check, so leave the queue first.
            if(retry===true && generation===epoch)return startAfterValidation(generation,true);
        }).catch(function(e){
            if(generation!==epoch)return;
            // A failed status query does not establish that the helper crashed.
            nextCheck=Date.now()+5000;
            detail={stdout:e.message,state:'checking'};
        }).then(function(){busy=false;});
    }
    var gameBusy=false,gameNote='',lastTry=0,attempted=false,errors=0,errorEpoch=-1,verifyEpoch=-1,deadline=0;
    var gameCommand=[
        "av(){ busctl --system --timeout=2 call org.tizen.tv.avoc /org/tizen/tv/avoc org.tizen.tv.avoc.AvOutputControl \"$@\"; }",
        "mode(){ av GetGameMode i 0; }",
        "real(){ av GetRealGameMode i 0; }",
        "case \"$(mode)\" in 'ii 0 0') old=0;; 'ii 1 0') old=1;; 'ii 2 0') old=2;; *) echo unsupported; exit 1;; esac",
        "case \"$(real)\" in 'ii 0 0') new=1;; 'ii 1 0') new=0;; *) echo unsupported; exit 1;; esac",
        "[ \"$old\" != \"$new\" ] || { echo unsupported; exit 1; }",
        "restore(){",
        " trap '' 1 2 15",
        " for n in 1 2 3; do",
        "  av SetGameMode ii 0 \"$old\" >/dev/null",
        "  sleep 1",
        "  if [ \"$(mode)\" = \"ii $old 0\" ]; then echo restored; return; fi",
        " done",
        " echo restore-failed",
        "}",
        "trap restore 0",
        "trap 'exit 1' 1 2 15",
        "[ \"$(av SetGameMode ii 0 \"$new\")\" = 'i 0' ] || exit 1",
        "sleep 2",
        "[ \"$(real)\" = \"ii $new 0\" ] && echo changed"
    ].join('\n');
    function eligible(){
        var s=settings();
        if(!shouldRun() || s.Source==='sampler' || s.Lighting==='tv-audio' || s.Sync===false)return false;
        try{return Number(fs.readFileSync(calibration,'utf8').split(' ')[0])<=Date.now();}
        catch(e){return e.code==='ENOENT';}
    }
    function restoreNative(auto){
        if(gameBusy || verifyEpoch===epoch)throw Error('Recovery already in progress');
        if(!eligible())throw Error('Start picture sync and finish calibration first');
        var generation=epoch;
        function valid(){return generation===epoch && eligible() && (!auto || settings().AutoGameRecovery===true);}
        gameBusy=true;gameNote='Checking TV and WLED power…';
        settingsRoute.powerReady().then(function(reason){
            if(reason || !valid())throw Error(reason || 'Recovery cancelled');
            attempted=true;lastTry=Date.now();
            gameNote='Cycling Game Mode. Stay on this input…';
            record('Game Mode recovery');
            return ctx.execute(gameCommand,45000);
        }).then(function(r){
            var output=(r.stdout||'').trim();
            if(output==='unsupported' && !auto && valid()){
                gameNote='Game Mode unavailable. Restarting capture only.';
                return captureAction('restart');
            }
            if(output==='unsupported')throw Error('Game Mode unavailable on this input');
            if(r.timed_out || !/\brestored$/.test(output))throw Error('Check Game Mode on the TV. Restoration could not be confirmed.');
            if(r.exit_code!==0 || !/^changed\s+restored$/.test(output))throw Error('Game Mode restored. Toggle was not confirmed.');
            if(!valid())throw Error('Game Mode restored. Restart cancelled.');
            gameNote='Game Mode restored. Restarting capture…';
            var restart=captureAction('restart'),target=epoch;
            return restart.then(function(result){
                if(!result.ok || target!==epoch)throw Error('Game Mode restored. Check capture status.');
                verifyEpoch=target;deadline=Date.now()+20000;
                gameNote='Waiting for fresh native frames…';
            });
        }).catch(function(e){gameNote=e.message;}).then(function(){gameBusy=false;});
        return Promise.resolve({ok:true,state:'recovering'});
    }
    function observeNative(text,now){
        var native=/\d+x\d+ video plane/.test(text),changed=/changed ([\d.]+)\/s/.exec(text);
        var fresh=native && changed && Number(changed[1])>0;
        if(fresh)attempted=false;
        if(verifyEpoch===epoch && (fresh || now>=deadline)){
            gameNote=fresh?'Fresh native frames confirmed.':native?'Native capture active. No movement confirmed.':'Native frames unavailable. Check capture status.';
            verifyEpoch=-1;
        }
        if(errorEpoch!==epoch){errors=0;errorEpoch=epoch;}
        errors=/vplane rc=-[24]\b/.test(text) && settings().AutoGameRecovery===true ? errors+1 : 0;
        if(errors>=3 && !attempted && !gameBusy && verifyEpoch!==epoch && now-lastTry>=600000 && eligible()){
            errors=0;
            restoreNative(true);
        }
    }
    function recoveryStatus(){
        if(verifyEpoch!==-1 && (verifyEpoch!==epoch || Date.now()>deadline+5000)){
            gameNote=verifyEpoch!==epoch?'Recovery interrupted.':'No fresh native frames confirmed.';
            verifyEpoch=-1;
        }
        return gameNote;
    }
    function captureAction(action){
        record('Capture requested '+action);
        if(action==='restore')return restoreNative(false);
        if(!active)throw Error('Ambilight Studio is disabled');
        if(action==='stop'){
            var stopEpoch=++epoch;
            nextValidation=0;
            captureEnabled=false;resetBudget();clearHeartbeat();clearRuntime();
            detail={stdout:'Capture stopping',state:'stopping'};
            return queue(stopUnit).then(function(){
                if(stopEpoch===epoch){
                    clearRuntime();
                    detail={stdout:'Capture stopped',state:'stopped'};
                }
                return {ok:stopEpoch===epoch,state:detail.state};
            },function(e){stopFailed(stopEpoch,e);throw e;});
        } else if(action==='start' || action==='restart'){
            if(action==='start' && shouldRun() && detail.state!=='stop-failed'){
                return Promise.resolve({ok:true,state:detail.state||'active'});
            }
            if(!active || !hasTarget())throw Error('Enable the Shard and select a WLED target first');
            var generation=++epoch;
            armTimers();
            nextValidation=0;validationFailures=0;
            captureEnabled=false;clearHeartbeat();clearRuntime();
            if(action==='restart'){
                detail={stdout:'Capture stopping',state:'stopping'};
            } else detail={stdout:'Validating WLED controller',state:'checking'};
            return queue(function(){if(generation===epoch)return stopUnit();}).then(function(){
                if(generation!==epoch)return;
                if(action==='restart'){
                    fs.writeFileSync(recoveryFile+'.tmp',String(Date.now()+8000));
                    fs.renameSync(recoveryFile+'.tmp',recoveryFile);
                }
                return startAfterValidation(generation);
            }).then(function(){
                return {ok:generation===epoch && captureEnabled && !failures && detail.state!=='checking',state:detail.state||'active'};
            },function(e){stopFailed(generation,e);throw e;});
        } else throw Error('Unknown capture action');
    }
    var buttons=require('./ha-buttons')(captureAction,null,path.join(runtimeDir,'mqtt-cleanup.json'),{
        read:function(){return settingsRoute.values();},
        write:function(patch){return settingsRoute.remote(patch);}
    });
    function syncMode(next,previous){
        if(next.Sync!==previous.Sync)record(next.Sync?'Output resumed':'Output paused');
        buttons.enable(active && next.HaButtons===true);
        buttons.publishState(next);
        if(!next.Sync)try{fs.unlinkSync(calibration);}catch(e){}
        if(next.Wled===previous.Wled)return;
        try{fs.unlinkSync(calibration);}catch(e){}
        if(!hasTarget()){
            var generation=++epoch;
            nextValidation=0;
            clearHeartbeat();clearRuntime();detail={stdout:'Select a private IPv4 WLED target',state:'waiting'};
            return queue(stopUnit).catch(function(e){stopFailed(generation,e);});
        }else if(active && (captureEnabled||validating===epoch||detail.state==='power-wait')){
            var switched=++epoch;
            captureEnabled=false;nextValidation=0;clearHeartbeat();clearRuntime();
            return queue(stopUnit).then(function(){
                if(switched===epoch)return startAfterValidation(switched,false,true);
            },function(e){stopFailed(switched,e);});
        }
        else if(active && detail.state==='waiting'){
            // A manual stop survives controller changes, but Start is available again.
            detail={stdout:'Capture stopped',state:'stopped'};
        }
    }
    var settingsRoute = require("./settings.js")(ctx,function(previewOnly){
        // A status request can revive supervision if both intervals were suspended.
        if(shouldRun() && overdue(Date.now()))recover().catch(function(){});
        if(previewOnly)return detail;
        var status={};
        Object.keys(detail).forEach(function(k){status[k]=detail[k];});
        status.gameRecovery=recoveryStatus();
        status.gameBusy=gameBusy || verifyEpoch===epoch;
        status.tvHdr=tvHdr;
        status.mqtt=buttons.status();
        status.controls=buttons.values();
        return status;},syncMode);
    function json(res,value,code) {
        res.writeHead(code || 200,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify(value));
    }
    function referenceWindow(res){
        var unitName='vetro-ambilight-reference.service';
        var cmd='test -S /run/user/5001/wayland-0 && test -f /usr/lib/libecore_evas.so.1 || exit 1; '+
            'systemctl stop '+unitName+' 2>/dev/null; systemctl reset-failed '+unitName+' 2>/dev/null; '+
            'systemd-run --unit='+unitName+' --property=RuntimeMaxSec=62 /usr/bin/env XDG_RUNTIME_DIR=/run/user/5001 WAYLAND_DISPLAY=wayland-0 /usr/bin/dotnet '+
            quote(path.join(ctx.dir,'Colour.dll'))+' --reference '+quote(calibration)+' || exit 1; '+
            'sleep 1; enlightenment_info -topvwins | grep AmbilightReference';
        ctx.execute(cmd,6000).then(function(r){
            json(res,{ok:true,reference:r.exit_code===0&&/AmbilightReference/.test(r.stdout||'')});
        },function(){json(res,{ok:true,reference:false});});
    }
    function route(req,res,sub) {
        if(sub==='interruptions' && req.method==='GET'){
            json(res,{events:events('supervisor.log').concat(events('capture-lifecycle.txt')).sort().reverse()});
            return true;
        }
        if (sub === "ui") return settingsRoute(req,res,sub);
        if ((sub !== 'capture-action' && sub !== 'calibrate') || req.method !== 'POST') return settingsRoute(req,res,sub);
        var chunks=[],size=0,done=false;
        req.on('error',function(){done=true;});
        req.on('data',function(chunk){
            if(done)return;
            var buf=Buffer.isBuffer(chunk)?chunk:new Buffer(String(chunk),'utf8');
            size+=buf.length;
            if(size>128){
                done=true;
                json(res,{error:'Invalid capture action'},400);
                if(typeof req.destroy==='function')req.destroy();
                return;
            }
            chunks.push(buf);
        });
        req.on('end',function(){
            if(done)return;
            done=true;
            try {
                var body=Buffer.concat(chunks).toString('utf8');
                var data=JSON.parse(body);
                if(sub==='calibrate'){
                    if(data.step===0){
                        if(fs.existsSync(calibration))fs.unlinkSync(calibration);
                    }else{
                        if(!shouldRun())throw Error('Start capture before calibration');
                        if(settings().Sync===false)throw Error('Enable Sync output before calibration');
                        var gainMax=data.step===8?150:225;
                        var limits=[10,gainMax,gainMax,gainMax,250,200], draft=data.values;
                        if(data.step===9||data.step===10)draft=[100,100,100,100,100];
                        if(data.step===7)limits.push(1000);
                        if(!Array.isArray(draft)||draft.length!==limits.length-1 ||
                           ![data.step].concat(draft).every(function(n,i){
                               return typeof n==='number'&&n===Math.floor(n)&&n>=(i===0?1:i===4?50:i===6?100:0)&&n<=limits[i];
                           }))return json(res,{error:'Invalid calibration'},400);
                        if(data.layout!==undefined){
                            var layout=data.layout,max=[4096,4096,4096,4096,15,3,1,4095];
                            if(data.step!==8||!Array.isArray(layout)||layout.length!==8||
                               !layout.every(function(n,i){return typeof n==='number'&&n===Math.floor(n)&&n>=0&&n<=max[i];}))
                                return json(res,{error:'Invalid strip layout'},400);
                            var counts=layout.slice(0,4);
                            if(counts.reduce(function(sum,n){return sum+n;},0)>4096||
                               !counts.some(function(n,i){return n&&(layout[4]&(1<<i));}))
                                return json(res,{error:'Invalid edge counts'},400);
                            draft=draft.concat(layout);
                        }
                        var tmp=calibration+'.tmp';
                        try{
                            fs.writeFileSync(tmp,[Date.now()+(data.step>=9?60000:15000),data.step].concat(draft).join(' '),{flag:'wx',mode:384});
                            fs.renameSync(tmp,calibration);
                        }finally{try{fs.unlinkSync(tmp);}catch(e){}}
                    }
                    if(data.step>=9 && data.reference===true)return referenceWindow(res);
                    return json(res,{ok:true});
                }
                var action=data.action;
                captureAction(action).then(function(result){json(res,result);},function(e){json(res,{error:e.message},500);});
            } catch(e){json(res,{error:e.message},400);}
        });
        return true;
    }
    return {route:route,start:function(){
        ensureRuntimeDir();
        var startEpoch=++epoch;
        active=true;captureEnabled=false;resetBudget();
        validationFailures=0;nextValidation=0;
        clearInterval(timer);clearInterval(hdrTimer);timer=null;hdrTimer=null;
        clearHeartbeat();clearRuntime();
        return queue(stopUnit).then(function(){
            if(!active || startEpoch!==epoch)return;
            writeAsset('Colour.dll',new Buffer(fs.readFileSync(path.join(__dirname,'payload.b64'),'utf8'),'base64'));
            writeAsset('Colour.runtimeconfig.json',fs.readFileSync(path.join(__dirname,'Colour.runtimeconfig.json'),'utf8'));
            writeAsset('Colour.deps.json',fs.readFileSync(path.join(__dirname,'Colour.deps.json'),'utf8'));
            buttons.enable(settings().HaButtons===true);
            armTimers();
            return startAfterValidation(startEpoch);
        },function(e){stopFailed(startEpoch,e);throw e;});
    },stop:function(){
        var generation=++epoch, helperStopped=false;
        nextValidation=0;
        active=false;captureEnabled=false;clearInterval(timer);clearInterval(hdrTimer);timer=null;hdrTimer=null;
        var cleanup=buttons.stop();
        settingsRoute.pause();
        clearHeartbeat();clearRuntime();
        detail={stdout:'Capture stopping',state:'stopping'};
        return queue(stopUnit).then(function(){
            if(generation!==epoch)return;
            helperStopped=true;
            clearRuntime();detail={stdout:'Capture stopped',state:'stopped'};
        },function(e){stopFailed(generation,e);}).then(function(){
            if(generation!==epoch || !helperStopped)return;
            return settingsRoute.stop().catch(function(e){
                if(generation!==epoch)return;
                if(detail.state==='stop-failed')detail.stdout+='; WLED power restore pending: '+e.message;
                else detail={stdout:e.message,state:'restore-pending'};
            });
        }).then(function(){return cleanup;});
    },status:function(){return detail;}};
};
