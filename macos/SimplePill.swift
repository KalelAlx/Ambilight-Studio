import Cocoa
import WebKit

private final class MonitorView: WKWebView {
    override func hitTest(_ point:NSPoint) -> NSView? { nil }
}

final class PillPanel: NSPanel {
    func isDragArea(_ point:NSPoint) -> Bool {
        guard let content=contentView else{return false}
        let local=content.convert(point,from:nil)
        return !content.subviews.contains { view in
            (view is NSButton || view is NSSegmentedControl || view is NSSlider)
                && !view.isHidden && view.frame.contains(local)
        }
    }
    override func sendEvent(_ event:NSEvent){
        if event.type == .leftMouseDown && isDragArea(event.locationInWindow) {
            performDrag(with:event)
            return
        }
        super.sendEvent(event)
    }
}

final class SimplePill: NSObject {
    let panel = PillPanel(contentRect:NSRect(x:0,y:0,width:404,height:288),
                        styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    private let modes = ["screen","screen-audio","tv-audio"]
    private let mode = NSSegmentedControl(labels:["Screen","Screen + Audio","Audio"],trackingMode:.selectOne,target:nil,action:nil)
    private let brightness = NSSlider(value:100,minValue:0,maxValue:100,target:nil,action:nil)
    private let percent = NSTextField(labelWithString:"—")
    private let previewButton=NSButton()
    private var source:URL?
    private var expanded=UserDefaults.standard.object(forKey:"pillPreview") as? Bool ?? true
    private let pin = NSButton()
    private let capture = NSButton()
    private let pause = NSButton()
    private var stopped = true, syncing = true
    private let send:(String,[String:Any])->Void

    init(send:@escaping (String,[String:Any])->Void){
        self.send=send
        super.init()
        panel.isOpaque=false
        panel.backgroundColor = .clear
        panel.hasShadow=true
        panel.isFloatingPanel=true
        panel.hidesOnDeactivate=false
        panel.isMovableByWindowBackground=false
        panel.isReleasedWhenClosed=false
        panel.animationBehavior = .utilityWindow
        let glass=NSVisualEffectView(frame:NSRect(x:0,y:0,width:404,height:288))
        glass.material = .hudWindow
        glass.state = .active
        glass.blendingMode = .behindWindow
        glass.wantsLayer=true
        glass.layer?.cornerRadius=30
        glass.layer?.masksToBounds=true
        glass.layer?.borderWidth=1
        glass.layer?.borderColor=NSColor.white.withAlphaComponent(0.21).cgColor
        glass.appearance=NSAppearance(named:.darkAqua)
        panel.contentView=glass
        func put(_ v:NSView,_ x:Int,_ y:Int,_ w:Int,_ h:Int){
            v.frame=NSRect(x:x,y:y,width:w,height:h)
            glass.addSubview(v)
        }
        func button(_ b:NSButton,_ x:Int,_ y:Int,_ action:Selector){
            b.isBordered=false;b.title="";b.target=self;b.action=action
            put(b,x,y,28,28)
        }
        mode.target=self;mode.action=#selector(selectMode)
        mode.segmentStyle = .rounded
        for (i,w) in [64,113,58].enumerated(){mode.setWidth(CGFloat(w),forSegment:i)}
        put(mode,16,49,263,26)
        button(previewButton,286,49,#selector(togglePreview))
        button(pin,318,49,#selector(togglePin))
        let close=NSButton()
        button(close,350,49,#selector(dismiss))
        icon(close,"xmark","Close pill")
        let sun=NSImageView()
        sun.image=NSImage(systemSymbolName:"sun.max.fill",accessibilityDescription:"Brightness")
        put(sun,25,20,18,18)
        brightness.isContinuous=false
        brightness.target=self;brightness.action=#selector(setBrightness)
        brightness.setAccessibilityLabel("LED brightness")
        put(brightness,51,17,186,24)
        percent.font = .monospacedDigitSystemFont(ofSize:12,weight:.medium)
        percent.alignment = .right
        put(percent,241,20,44,17)
        button(capture,310,15,#selector(toggleCapture))
        button(pause,346,15,#selector(togglePause))
        applyPin()
        update([:])
        panel.center()
    }
    private func icon(_ b:NSButton,_ symbol:String,_ label:String){
        b.image=NSImage(systemSymbolName:symbol,accessibilityDescription:label)
        b.toolTip=label;b.setAccessibilityLabel(label)
    }
    private var monitor: MonitorView?
    func show(_ url:URL? = nil){
        source=url
        refreshPreview()
        panel.orderFrontRegardless()
    }
    @objc private func togglePreview(){
        expanded.toggle()
        UserDefaults.standard.set(expanded,forKey:"pillPreview")
        refreshPreview()
    }
    private func refreshPreview(){
        icon(previewButton,expanded ? "eye.slash":"eye",expanded ? "Hide preview":"Show preview")
        var frame=panel.frame
        frame.size.height=expanded ? 288:92
        if let screen=panel.screen {
            frame.origin.y=min(frame.minY,screen.visibleFrame.maxY-frame.height)
        }
        panel.setFrame(frame,display:true)
        guard let glass=panel.contentView as? NSVisualEffectView else{return}
        glass.maskImage=NSImage(size:glass.bounds.size,flipped:false){ rect in
            NSColor.white.setFill()
            NSBezierPath(roundedRect:rect,xRadius:30,yRadius:30).fill()
            return true
        }
        panel.invalidateShadow()
        if !expanded {monitor?.removeFromSuperview();monitor=nil;return}
        if let url=source, let target=URL(string:"#pill",relativeTo:url)?.absoluteURL, monitor?.url != target {
            monitor?.removeFromSuperview()
            let config=WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            let view=MonitorView(frame:NSRect(x:10,y:90,width:384,height:188),configuration:config)
            view.setValue(false,forKey:"drawsBackground")
            panel.contentView?.addSubview(view)
            monitor=view
            view.load(URLRequest(url:target))
        }

    }
    @objc private func dismiss(){panel.orderOut(nil);monitor?.removeFromSuperview();monitor=nil}
    private var pinned:Bool { UserDefaults.standard.object(forKey:"pillPinned") as? Bool ?? true }
    private func applyPin(){
        panel.collectionBehavior=pinned ? [.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle] : [.moveToActiveSpace,.fullScreenAuxiliary]
        panel.level=pinned ? .statusBar : .normal
        icon(pin,pinned ? "pin.fill":"pin",pinned ? "Unpin from top":"Keep on top across full-screen spaces")
        pin.contentTintColor=pinned ? .systemMint:.labelColor
    }
    @objc private func togglePin(){
        UserDefaults.standard.set(!pinned,forKey:"pillPinned")
        applyPin()
    }
    @objc private func selectMode(){
        guard modes.indices.contains(mode.selectedSegment) else{return}
        send("settings",["Lighting":modes[mode.selectedSegment]])
    }
    @objc private func setBrightness(){
        let value=Int(brightness.doubleValue.rounded())
        percent.stringValue="\(value)%"
        send("settings",["Brightness":value])
    }
    @objc private func toggleCapture(){send("capture-action",["action":stopped ? "start":"stop"])}
    @objc private func togglePause(){send("settings",["Sync":!syncing])}
    func update(_ data:[String:Any]){
        let state=data["state"] as? String ?? "unknown"
        let controls=data["controls"] as? [String:Any]
        mode.isEnabled=controls != nil
        brightness.isEnabled=controls != nil
        if let value=controls?["Brightness"] as? Int, !brightness.isHighlighted {
            brightness.integerValue=value
            percent.stringValue="\(value)%"
        }
        mode.selectedSegment=modes.firstIndex(of:controls?["Lighting"] as? String ?? "") ?? -1
        syncing=controls?["Sync"] as? Bool ?? false
        stopped=["stopped","failed","validation-backoff","waiting"].contains(state)
        capture.isEnabled = !["waiting","unknown","stopping"].contains(state)
        pause.isEnabled=controls != nil
        icon(capture,stopped ? "play.fill":"stop.fill",stopped ? "Start capture":"Stop capture")
        icon(pause,syncing ? "pause.fill":"arrowtriangle.right.circle.fill",syncing ? "Pause output":"Resume output")
    }
}
