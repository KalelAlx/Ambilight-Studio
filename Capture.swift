import ScreenCaptureKit
import AVFoundation

func displayKey(_ id:CGDirectDisplayID)->String {
    guard let uuid=CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue() else{return "cg-"+String(id)}
    return CFUUIDCreateString(nil,uuid) as String
}

final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    var mapper:HDRMapper?
    var streams=[SCStream]()
    var sides=[ObjectIdentifier:Int]()
    var strips=[Data](repeating:Data(),count:4)
    var header=Data()
    var scheduled=false
    var interval=0.016
    var lastFlush=0.0
    var width=0,height=0,band=0,mask=0

    // Independent streams can be idle when only another edge changes.
    func flush(){
        scheduled=false
        for i in 0..<4 where mask & (1<<i) != 0 && strips[i].isEmpty {return}
        lastFlush=ProcessInfo.processInfo.systemUptime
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
            streams.append(s)
            sides[ObjectIdentifier(s)]=i
            if picture {try s.addStreamOutput(self,type:.screen,sampleHandlerQueue:queue)}
            if config.capturesAudio {try s.addStreamOutput(self,type:.audio,sampleHandlerQueue:queue)}
        }
        for s in streams {try await s.startCapture()}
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
                  let raw=meta[.status] as? Int,let status=SCFrameStatus(rawValue:raw),status != .idle else{return}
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
            if !scheduled {
                scheduled=true
                // Wait only for the remainder of this frame, not another full
                // frame after the next ScreenCaptureKit callback.
                let remaining=lastFlush+interval-ProcessInfo.processInfo.systemUptime
                queue.asyncAfter(deadline:.now()+max(0,remaining)){self.flush()}
            }
        }
    }
}
