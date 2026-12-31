import Cocoa

final class ChartWindow:NSWindow {
    override var canBecomeKey:Bool { true }
}

final class Studio:NSObject,NSApplicationDelegate,NSMenuDelegate {
    let server=Process(), pipe=Pipe(), input=Pipe()
    let status=NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
    let menu=NSMenu()
    var panelURL:URL?
    var requestID=0
    var busy=false
    var pendingActions:[(String,[String:Any])]=[]
    var updateStatus:String?
    var updateInstallTimer:Timer?
    var pendingUpdate:Updates.Candidate?
    var installing=false
    var automaticUpdateCheckComplete=false
    var checkingAutomatically=false
    func writeUpdateStatus(_ tag:String="",current:String="",phase:String="ready"){
        let file=root.appendingPathComponent("runtime/update-status.json")
        let data=["tag":tag,"current":current,"phase":phase]
        if let json=try? JSONSerialization.data(withJSONObject:data){try? json.write(to:file,options:.atomic)}
    }
    func applicationShouldTerminate(_ sender:NSApplication) -> NSApplication.TerminateReply {
        installing ? .terminateCancel : .terminateNow
    }
    var pending=""
    var chart:NSWindow?
    lazy var simplePill = SimplePill { [weak self] route, body in self?.send(route, body) }
    @objc func openSimplePill(){simplePill.show(panelURL);refresh()}
    let root=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Ambilight Studio")

    func displayMode()->String {
        let screens:[[String:Any]]=NSScreen.screens.compactMap { screen in
            guard let id=(screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value,
                  let m=CGDisplayCopyDisplayMode(id) else{return nil}
            var hdr="unsupported"
            if #available(macOS 15.0,*) {
                hdr=screen.maximumExtendedDynamicRangeColorComponentValue>1 ? "edr" : "sdr"
            }
            return ["id":displayKey(id),"name":screen.localizedName,"primary":id==CGMainDisplayID(),
                    "width":m.pixelWidth,"height":m.pixelHeight,"hz":Int(m.refreshRate.rounded()),"hdr":hdr]
        }
        return (try? JSONSerialization.data(withJSONObject:screens).base64EncodedString()) ?? "W10="
    }
    @objc func displayChanged(){
        if server.isRunning {try? input.fileHandleForWriting.write(contentsOf:Data((displayMode()+"\n").utf8))}
    }
    func applicationDidFinishLaunching(_ note:Notification){
        if let icon=NSImage(contentsOf:Bundle.main.resourceURL!.appendingPathComponent("favicon.png")){
            icon.size=NSSize(width:18,height:18)
            icon.accessibilityDescription="Ambilight Studio"
            status.button?.image=icon
        }
        if status.button?.image == nil {status.button?.title="☀"}
        status.button?.toolTip="Ambilight Studio"
        status.menu=menu
        menu.delegate=self
        updateInstallTimer=Timer.scheduledTimer(withTimeInterval:0.5,repeats:true){[weak self] _ in
            Task { @MainActor in self?.consumeUpdateInstallRequest() }
        }
        Timer.scheduledTimer(withTimeInterval:1,repeats:true){[weak self] _ in
            Task { @MainActor in
                guard let self,self.simplePill.panel.isVisible,!self.busy else{return}
                self.refresh()
            }
        }
        render("Starting…")
        server.terminationHandler={_ in
            DispatchQueue.main.async {
                self.panelURL=nil
                self.render("Service stopped. Quit and reopen.")
            }
        }
        server.executableURL=Bundle.main.resourceURL!.appendingPathComponent("studio-host")
        server.arguments=["--server",Bundle.main.executableURL!.path,displayMode()]
        server.standardInput=input
        server.standardOutput=pipe
        server.currentDirectoryURL=root
        pipe.fileHandleForReading.readabilityHandler={ handle in
            let data=handle.availableData
            if data.isEmpty{handle.readabilityHandler=nil;return}
            DispatchQueue.main.async {
                self.pending+=String(decoding:data,as:UTF8.self)
                while let n=self.pending.firstIndex(of:"\n"){
                    let line=String(self.pending[..<n])
                    self.pending.removeSubrange(...n)
                    if line=="simple-pill"{self.openSimplePill()}
                    else if line.hasPrefix("chart "){self.reference(String(line.dropFirst(6)))}
                    else if line.hasPrefix("http://127.0.0.1:"),let url=URL(string:line){self.panelURL=url;self.refresh();self.openPanel()}
                }
            }
        }
        do{
            try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            try? FileManager.default.removeItem(at:root.appendingPathComponent("runtime/update-install.request"))
            try FileManager.default.createDirectory(at:root.appendingPathComponent("runtime"),withIntermediateDirectories:true)
            writeUpdateStatus(phase:"checking")
            try server.run()
            silentCheckForUpdates()
            Timer.scheduledTimer(withTimeInterval:3600,repeats:true){[weak self] _ in
                Task { @MainActor in self?.silentCheckForUpdates() }
            }
            NotificationCenter.default.addObserver(self,selector:#selector(displayChanged),name:NSApplication.didChangeScreenParametersNotification,object:nil)
        }catch{NSApp.presentError(error);NSApp.terminate(nil)}
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool{
        if panelURL != nil {openPanel()}
        return true
    }
    @objc func openPanel(){
        if let url=panelURL {NSWorkspace.shared.open(url)}
    }
    func menuWillOpen(_ menu:NSMenu){refresh()}
    func render(_ title:String, state:String?=nil, sync:Bool=true){
        menu.removeAllItems()
        func item(_ label:String,_ action:Selector?=nil){
            let i=menu.addItem(withTitle:label,action:action,keyEquivalent:"")
            i.target=self
        }
        item("Ambilight Studio · "+title)
        item("Open Web App…",panelURL == nil ? nil : #selector(openPanel))
        item("Simple Mode Pill",panelURL == nil ? nil : #selector(openSimplePill))
        menu.addItem(.separator())
        if let state=state {
            let inactive=["failed","stopped","validation-backoff"].contains(state)
            if inactive {
                item("Start Capture",#selector(startCapture))
            }else if state != "waiting"{
                item(sync ? "Pause Sync":"Resume Sync",sync ? #selector(pauseSync):#selector(resumeSync))
                item("Restart Capture",#selector(restartCapture))
                item("Stop Capture",#selector(stopCapture))
            }
            menu.addItem(.separator())
        }
        if let update=pendingUpdate {
            item("Update Available · "+update.tag,#selector(installPendingUpdate))
            menu.addItem(.separator())
        } else if let status=updateStatus {
            item(status)
            menu.addItem(.separator())
        } else if automaticUpdateCheckComplete && !checkingAutomatically {
            item("Check for Updates…",#selector(checkForUpdates))
            menu.addItem(.separator())
        }
        item("Quit Ambilight Studio",#selector(quit))
    }
    @objc func quit(){NSApp.terminate(nil)}
    @objc func startCapture(){send("capture-action",["action":"start"])}
    @objc func stopCapture(){send("capture-action",["action":"stop"])}
    @objc func restartCapture(){send("capture-action",["action":"restart"])}
    @objc func pauseSync(){send("settings",["Sync":false])}
    @objc func resumeSync(){send("settings",["Sync":true])}
    func refresh(){
        if !busy {send("live",nil)}
    }
    func send(_ endpoint:String,_ body:[String:Any]?){
        guard let base=panelURL else{return}
        if busy {
            if let body=body {pendingActions.append((endpoint,body))}
            return
        }
        requestID+=1
        let id=requestID
        var request=URLRequest(url:base.deletingLastPathComponent().appendingPathComponent(endpoint),timeoutInterval:8)
        if let body=body {
            busy=true
            render("Updating…")
            request.httpMethod="POST"
            request.httpBody=try? JSONSerialization.data(withJSONObject:body)
            request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        }
        URLSession.shared.dataTask(with:request){data,response,error in
            DispatchQueue.main.async {
                guard id==self.requestID,self.panelURL != nil else{return}
                self.busy=false
                if !self.pendingActions.isEmpty {
                    let (route,patch)=self.pendingActions.removeFirst()
                    self.send(route,patch)
                    return
                }
                guard let data=data,let result=try? JSONSerialization.jsonObject(with:data) as? [String:Any],
                      (response as? HTTPURLResponse)?.statusCode==200 else{
                    self.render("Request failed")
                    return
                }
                if body != nil {self.refresh();return}
                let state=result["state"] as? String ?? "unknown"
                let sync=(result["controls"] as? [String:Any])?["Sync"] as? Bool ?? true
                let title=["running":sync ? "Syncing":"Paused","waiting":"Choose WLED","share-needed":"Select a share in Capture","preview":"Preview only","failed":"Capture failed"][state] ?? state.capitalized
                let source=result["source"] as? String == "chrome" ? "Chrome · " : ""
                self.simplePill.update(result)
                self.render(source+title,state:state,sync:sync)
            }
        }.resume()
    }
    func reference(_ key:String){
        guard let screen=NSScreen.screens.first(where:{ screen in
            guard let id=(screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value else{return false}
            return displayKey(id)==key
        }) else{return}
        let file=root.appendingPathComponent("runtime/calibration")
        guard let session=try? Data(contentsOf:file) else{return}
        let w=ChartWindow(contentRect:screen.frame,styleMask:.borderless,backing:.buffered,defer:false)
        chart=w
        w.level = .screenSaver
        w.backgroundColor = .black
        let sx=screen.frame.width/1920,sy=screen.frame.height/1080
        func patch(_ x:Int,_ y:Int,_ width:Int,_ height:Int,_ r:Int,_ g:Int,_ b:Int){
            let view=NSView(frame:NSRect(x:CGFloat(x)*sx,y:CGFloat(1080-y-height)*sy,width:CGFloat(width)*sx,height:CGFloat(height)*sy))
            view.wantsLayer=true
            view.layer?.backgroundColor=NSColor(srgbRed:CGFloat(r)/255,green:CGFloat(g)/255,blue:CGFloat(b)/255,alpha:1).cgColor
            w.contentView?.addSubview(view)
        }
        for x in [208,1552]{for y in [136,784]{patch(x,y,160,160,88,88,88)}}
        patch(672,378,576,324,160,160,160)
        for (i,v) in [48,108,192].enumerated(){patch(720+i*192,232,96,96,v,v,v)}
        for (i,c) in [[160,80,80],[80,160,80],[80,80,160],[80,160,160],[160,80,160],[160,160,80]].enumerated(){
            patch(i<3 ? 432:1392,312+180*(i%3),96,96,c[0],c[1],c[2])
        }
        NSApp.activate(ignoringOtherApps:true)
        w.makeKeyAndOrderFront(nil)
        let end=Date().addingTimeInterval(60)
        let monitor=NSEvent.addLocalMonitorForEvents(matching:[.keyDown,.leftMouseDown]){event in
            if event.type == .leftMouseDown || event.keyCode==53{w.orderOut(nil);return nil}
            return event
        }
        Timer.scheduledTimer(withTimeInterval:0.2,repeats:true){timer in
            if !w.isVisible || Date()>end || (try? Data(contentsOf:file)) != session {
                timer.invalidate();NSEvent.removeMonitor(monitor as Any);w.orderOut(nil)
            }
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ app:NSApplication)->Bool{false}
    func applicationWillTerminate(_ notification:Notification){if server.isRunning{try? input.fileHandleForWriting.close()}}
}

extension Studio {
    @MainActor func notice(_ title:String,_ message:String,install:Bool=false) -> Bool {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle:install ? "Install and Restart" : "OK")
        if install { alert.addButton(withTitle:"Later") }
        NSApp.activate(ignoringOtherApps:true)
        return alert.runModal() == .alertFirstButtonReturn
    }

    @MainActor func silentCheckForUpdates() {
        guard !checkingAutomatically,updateStatus==nil,pendingUpdate==nil,!installing else {return}
        checkingAutomatically=true
        Task { @MainActor in
            defer { checkingAutomatically=false;automaticUpdateCheckComplete=true;refresh() }
            do {
                let current = try Updates.version(Updates.app)
                pendingUpdate = try await Updates.check(current:current)
                writeUpdateStatus(pendingUpdate?.tag ?? "",current:current)
            } catch {
                pendingUpdate=nil
                writeUpdateStatus()
            }
        }
    }

    @MainActor @objc func installPendingUpdate() {
        guard let update=pendingUpdate else {return}
        Task { @MainActor in
            await install(update)
        }
    }

    @MainActor func consumeUpdateInstallRequest(){
        let file=root.appendingPathComponent("runtime/update-install.request")
        guard let requested=try? String(contentsOf:file,encoding:.utf8) else{return}
        guard (try? FileManager.default.removeItem(at:file)) != nil else{return}
        guard let update=pendingUpdate,requested==update.tag,updateStatus==nil else{return}
        Task { @MainActor in await install(update,confirm:false) }
    }

    @MainActor func install(_ update:Updates.Candidate,confirm:Bool=true) async {
        guard updateStatus==nil,!installing else{return}
        guard let current=try? Updates.version(Updates.app) else {
            writeUpdateStatus(update.tag,phase:"failed");return
        }
        if confirm {
            guard notice("Install Ambilight Studio \(update.tag)?","You have \(current). Studio will verify the download and signing identity, then restart. Lighting will pause briefly. Chrome shares must be selected again.",install:true) else {return}
        }
        writeUpdateStatus(update.tag,current:current,phase:"installing")
        updateStatus="Downloading and verifying…";refresh()
        do {
            let staged=try await Updates.stage(update,installed:Updates.app)
            installing=true
            defer { installing=false }
            try await staged.activate {
                if server.isRunning {try? input.fileHandleForWriting.close();server.waitUntilExit()}
                let config=NSWorkspace.OpenConfiguration()
                config.createsNewApplicationInstance=true
                _=try await NSWorkspace.shared.openApplication(at:Updates.app,configuration:config)
            }
            installing=false;NSApp.terminate(nil)
        } catch {
            pendingUpdate=update
            writeUpdateStatus(update.tag,current:current,phase:"failed")
            updateStatus=nil;refresh();_ = notice("Update failed",error.localizedDescription)
        }
    }

    @MainActor @objc func checkForUpdates() {
        guard updateStatus == nil,!checkingAutomatically else {return}
        updateStatus = "Checking GitHub…"
        refresh()
        Task { @MainActor in
            defer { updateStatus=nil;refresh() }
            do {
                let current = try Updates.version(Updates.app)
                guard let update = try await Updates.check(current:current) else {
                    pendingUpdate=nil
                    writeUpdateStatus("",current:current)
                    _ = notice("Studio is up to date","Version \(current) is the latest compatible release.")
                    return
                }
                pendingUpdate=update
                writeUpdateStatus(update.tag,current:current)
                updateStatus=nil;refresh()
                await install(update)
            } catch { _ = notice("Update failed",error.localizedDescription) }
        }
    }
}

if CommandLine.arguments.contains("--capture"){
    let activity=ProcessInfo.processInfo.beginActivity(options:.userInitiatedAllowingIdleSystemSleep,reason:"Live display and audio capture")
    let reader=Capture()
    Task{do{try await reader.start()}catch{reader.fail(error)}}
    withExtendedLifetime(activity) { dispatchMain() }
}
let app=NSApplication.shared
let studio=Studio()
app.delegate=studio
app.setActivationPolicy(.accessory)
app.run()
