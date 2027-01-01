import ScreenCaptureKit
import AVFoundation

func displayKey(_ id:CGDirectDisplayID)->String {
    guard let uuid=CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue() else{return "cg-"+String(id)}
    return CFUUIDCreateString(nil,uuid) as String
}

// Anchor deadlines to the previous target, never to a late timer wake-up.
struct EdgeClock {
    var next=0.0
    mutating func delay(_ now:Double,_ period:Double)->Double {
        if now >= next+period {next=now}
        let wait=max(0,next-now)
        next+=period
        return wait
    }
}

struct EdgeReport {
    var incoming=[Int](repeating:0,count:4)
    var replaced=[Int](repeating:0,count:4)
    var dirty=0, idle=0, invalid=0, sent=0, blocked=0
    mutating func accept(_ side:Int) {
        let bit=1<<side
        if dirty & bit != 0 {replaced[side]+=1}
        dirty |= bit
    }
    mutating func tick(_ ms:Int, moving:Bool)->[UInt32] {
        let count=incoming.max() ?? 0
        // Silence alone is ambiguous. Require consecutive windows with
        // complete buffers but no successful writes before restarting.
        blocked = !moving && count>0 && sent==0 ? blocked+1 : 0
        let values=[ms,count,idle,replaced.max() ?? 0,invalid,sent].map{UInt32(clamping:$0)}
        incoming=[0,0,0,0]
        replaced=[0,0,0,0]
        idle=0; invalid=0; sent=0
        return values
    }
}

final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    var mapper:HDRMapper?
    var streams=[SCStream]()
    var sides=[ObjectIdentifier:Int]()
    var strips=[Data](repeating:Data(),count:4)
    var header=Data()
    var moving=false
    var configs=[SCStreamConfiguration]()
    var origins=[CGRect]()
    var scheduled=false
    var interval=0.016
    var cadence=EdgeClock()
    var report=EdgeReport()
    var timer:DispatchSourceTimer?
    var reportedAt=0.0
    var generation=0

    func startReporting(){
        let timer=DispatchSource.makeTimerSource(queue:queue)
        self.timer=timer
        reportedAt=ProcessInfo.processInfo.systemUptime
        timer.schedule(deadline:.now()+1,repeating:1)
        timer.setEventHandler { [weak self] in
            guard let self else{return}
            let now=ProcessInfo.processInfo.systemUptime
            let values=self.report.tick(Int((now-self.reportedAt)*1000),moving:self.moving)
            self.reportedAt=now
            // Reserved width, followed by six little-endian counters. No pixels.
            self.output.write(([UInt32.max]+values).withUnsafeBytes{Data($0)})
            if self.report.blocked>=5 {
                fputs("Edge pipeline stalled despite complete callbacks\n",stderr)
                exit(1)
            }
        }
        timer.resume()
    }
    var width=0,height=0,band=0,mask=0

    // Independent streams can be idle when only another edge changes.
    func flush(){
        scheduled=false
        guard !moving else{return}
        for i in 0..<4 where mask & (1<<i) != 0 && strips[i].isEmpty {return}
        report.dirty=0
        report.sent+=1
        output.write(header)
        for strip in strips where !strip.isEmpty {output.write(strip)}
    }
    let queue = DispatchQueue(label:"studio.capture")
    let output = FileHandle.standardOutput
    var pcm = [Int16](repeating:0,count:962)
    var offset = 2

    func start() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
        let selected=ProcessInfo.processInfo.environment["STUDIO_DISPLAY"] ?? displayKey(CGMainDisplayID())
        guard let display=content.displays.first(where:{displayKey($0.displayID)==selected}) else {
            fputs("Selected display disconnected.\n",stderr);exit(1)
        }
        let mode = CommandLine.arguments[2]
        let picture = mode != "tv-audio"
        let audio = !picture || (mode == "screen-audio" && CommandLine.arguments[3] != "0")

        let displayMode=CGDisplayCopyDisplayMode(display.displayID)
        let w=displayMode?.pixelWidth ?? display.width, h=displayMode?.pixelHeight ?? display.height
        let scale=Int(CommandLine.arguments[4]) ?? 100
        let fps=Int32(CommandLine.arguments[5]) ?? 60
        func scaled(_ size:Int)->Int {max(128,(size*scale+100)/200*2)}
        width=scaled(w); height=scaled(h)
        let depth=Int(CommandLine.arguments[6]) ?? 0
        band=depth+(depth&1)
        mask=picture ? Int(CommandLine.arguments[7]) ?? 0 : 0
        guard (1...48).contains(depth),width<=8192,height<=8192,
              width*height<=8192*4320, (!picture || (1...15).contains(mask)) else {exit(1)}
        if #available(macOS 15.0,*),picture,CommandLine.arguments.count>=11,CommandLine.arguments[8]=="hdr" {
            mapper=HDRMapper(reference:Int(CommandLine.arguments[9]) ?? 203,curve:CommandLine.arguments[10])
        }
        interval=1/Double(fps)
        header=[width,height,depth,mask | (mapper == nil ? 0 : 0x8000)].map{UInt16($0)}.withUnsafeBytes{Data($0)}
        let sx=Double(display.width)/Double(width),sy=Double(display.height)/Double(height)
        for i in 0..<4 where picture ? mask & (1<<i) != 0 : i==0 {
            let config=SCStreamConfiguration()
            config.width=picture && i%2==0 ? width : band
            config.height=picture && i%2==1 ? height : band
            config.sourceRect=CGRect(x:i==1 ? Double(width-depth)*sx : 0,
                                     y:i==2 ? Double(height-depth)*sy : 0,
                                     width:Double(picture && i%2==0 ? width : depth)*sx,
                                     height:Double(picture && i%2==1 ? height : depth)*sy)
            // Stretch odd crops into even NV12 planes without widening the source.
            config.preservesAspectRatio=false
            config.scalesToFit=true
            if #available(macOS 15.0,*),mapper != nil {
                config.captureDynamicRange = .hdrCanonicalDisplay
                config.pixelFormat=kCVPixelFormatType_64RGBAHalf
                config.colorSpaceName=CGColorSpace.extendedLinearSRGB
            } else {
                config.pixelFormat=kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
                config.colorMatrix=kCVImageBufferYCbCrMatrix_ITU_R_709_2
            }
            config.minimumFrameInterval=CMTime(value:1,timescale:picture ? fps : 1)
            config.showsCursor=false
            config.capturesAudio=audio && streams.isEmpty
            config.sampleRate=48000
            config.channelCount=2
            let s=SCStream(filter:SCContentFilter(display:display,excludingWindows:[]),configuration:config,delegate:self)
            configs.append(config)
            origins.append(config.sourceRect)
            streams.append(s)
            sides[ObjectIdentifier(s)]=i
            if picture {try s.addStreamOutput(self,type:.screen,sampleHandlerQueue:queue)}
            if config.capturesAudio {try s.addStreamOutput(self,type:.audio,sampleHandlerQueue:queue)}
        }
        for s in streams {try await s.startCapture()}
        guard picture else{return}
        queue.sync {startReporting()}
        let baseHeader=header
        for try await line in FileHandle.standardInput.bytes.lines {
            let a=line.split(separator:" ").compactMap{Int($0)}
            guard a.count==4,a[2]==width,a[3]==height,
                  (0...width*46/100).contains(a[0]),(0...height*46/100).contains(a[1]) else{continue}
            // Drain old callbacks before accepting samples at new coordinates.
            queue.sync {moving=true; generation+=1; scheduled=false; cadence=EdgeClock(); report.blocked=0}
            for (j,stream) in streams.enumerated(){
                guard let side=sides[ObjectIdentifier(stream)] else{continue}
                let dx=Double(a[0])*sx,dy=Double(a[1])*sy
                let rect=origins[j].offsetBy(dx:side==1 ? -dx : side==3 ? dx : 0,
                                             dy:side==2 ? -dy : side==0 ? dy : 0)
                guard configs[j].sourceRect != rect else{continue}
                try await stream.stopCapture()
                queue.sync {strips[side]=Data()}
                configs[j].sourceRect=rect
                try await stream.updateConfiguration(configs[j])
                try await stream.startCapture()
            }
            queue.sync {
                header=baseHeader
                header[7] |= 0x40
                header.append(contentsOf:[UInt16(a[0]),UInt16(a[1])].withUnsafeBytes{Array($0)})
                moving=false
                flush()
            }
        }
    }
    func stream(_ stream:SCStream,didStopWithError error:Error){fail(error)}
    func fail(_ error:Error){
        fputs("Check Screen & System Audio Recording permission for Ambilight Studio. \(error.localizedDescription)\n",stderr)
        exit(1)
    }
    func stream(_ stream:SCStream,didOutputSampleBuffer sample:CMSampleBuffer,of type:SCStreamOutputType){
        guard sample.isValid else{return}
        if type == .audio {
            try? sample.withAudioBufferList { list,_ in
                guard let first=list.first, let data=first.mData else{return}
                let channels=Int(first.mNumberChannels)
                let left=data.assumingMemoryBound(to:Float.self)
                let right=list.count>1 ? list[1].mData!.assumingMemoryBound(to:Float.self) : left.advanced(by:channels-1)
                for i in 0..<min(sample.numSamples,Int(first.mDataByteSize)/(4*channels)){
                    pcm[offset]=Int16(max(-32767,min(32767,left[i*channels]*32767)))
                    pcm[offset+1]=Int16(max(-32767,min(32767,right[i*channels]*32767)))
                    offset+=2
                    if offset==pcm.count {
                        pcm.withUnsafeBytes{output.write(Data($0))}
                        offset=2
                    }
                }
            }
        } else if type == .screen, let i=sides[ObjectIdentifier(stream)] {
            guard let meta=(CMSampleBufferGetSampleAttachmentsArray(sample,createIfNecessary:false) as? [[SCStreamFrameInfo:Any]])?.first,
                  let raw=meta[.status] as? Int,let status=SCFrameStatus(rawValue:raw) else{report.invalid+=1;return}
            if status == .idle {report.idle+=1;return}
            if status == .complete {report.incoming[i]+=1}
            var accepted=false
            defer {if !accepted {report.invalid+=1}}
            guard status == .complete,let pixel=sample.imageBuffer else {
                strips[i]=Data();return
            }
            let w=i%2==0 ? width : band,h=i%2==0 ? band : height
            guard CVPixelBufferGetWidth(pixel)==w,CVPixelBufferGetHeight(pixel)==h,
                  CVPixelBufferLockBaseAddress(pixel,.readOnly)==kCVReturnSuccess else{return}
            defer{CVPixelBufferUnlockBaseAddress(pixel,.readOnly)}
            if let mapper {
                guard CVPixelBufferGetPixelFormatType(pixel)==kCVPixelFormatType_64RGBAHalf,
                      let base=CVPixelBufferGetBaseAddress(pixel) else {
                    fputs("HDR pixel format unavailable\n",stderr);exit(1)
                }
                if strips[i].isEmpty,let space=CVImageBufferGetColorSpace(pixel)?.takeUnretainedValue(),
                   space.name != nil && !CFEqual(space.name,CGColorSpace.extendedLinearSRGB) {
                    fputs("Unexpected HDR color space \(String(describing:space.name))\n",stderr);exit(1)
                }
                strips[i]=mapper.convert(base.assumingMemoryBound(to:UInt16.self),
                    stride:CVPixelBufferGetBytesPerRow(pixel)/2,width:w,height:h)
            } else {
                guard CVPixelBufferGetPlaneCount(pixel)==2 else{return}
                var packed=Data(capacity:w*h*3/2)
                for plane in 0...1 {
                    let stride=CVPixelBufferGetBytesPerRowOfPlane(pixel,plane)
                    guard let bytes=CVPixelBufferGetBaseAddressOfPlane(pixel,plane)?.assumingMemoryBound(to:UInt8.self) else{return}
                    let rows=h >> plane
                    if stride==w {packed.append(bytes,count:w*rows)}
                    else {for row in 0..<rows{packed.append(bytes+row*stride,count:w)}}
                }
                strips[i]=packed
            }
            accepted=true
            report.accept(i)
            if !scheduled && !moving {
                scheduled=true
                let token=generation
                let wait=cadence.delay(ProcessInfo.processInfo.systemUptime,interval)
                queue.asyncAfter(deadline:.now()+wait){
                    if token==self.generation {self.flush()}
                }
            }
        }
    }
}
