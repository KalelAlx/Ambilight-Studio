import ScreenCaptureKit
import AVFoundation

final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    var stream: SCStream?
    let queue = DispatchQueue(label:"studio.capture")
    let output = FileHandle.standardOutput
    var pcm = [Int16](repeating:0,count:962)
    var offset = 2

    func start() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
        guard let display = content.displays.first(where:{$0.displayID == CGMainDisplayID()}) ?? content.displays.first else {exit(1)}
        let mode = CommandLine.arguments[2]
        let picture = mode != "tv-audio"
        let audio = !picture || (mode == "screen-audio" && CommandLine.arguments[3] != "0")
        let config = SCStreamConfiguration()
        let displayMode=CGDisplayCopyDisplayMode(display.displayID)
        let w=displayMode?.pixelWidth ?? display.width, h=displayMode?.pixelHeight ?? display.height
        let scale=Int(CommandLine.arguments[4]) ?? 100
        let fps=Int32(CommandLine.arguments[5]) ?? 60
        func scaled(_ size:Int)->Int {max(128,(size*scale+100)/200*2)}
        config.width = picture ? scaled(w) : 128
        config.height = picture ? scaled(h) : 128
        config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        config.colorMatrix = kCVImageBufferYCbCrMatrix_ITU_R_709_2
        config.minimumFrameInterval = CMTime(value:1,timescale:picture ? fps : 1)
        config.showsCursor = false
        config.capturesAudio = audio
        config.sampleRate = 48000
        config.channelCount = 2
        let s = SCStream(filter:SCContentFilter(display:display,excludingWindows:[]),configuration:config,delegate:self)
        stream = s
        try s.addStreamOutput(self,type:.screen,sampleHandlerQueue:queue)
        if audio {try s.addStreamOutput(self,type:.audio,sampleHandlerQueue:queue)}
        try await s.startCapture()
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
        } else if type == .screen, CommandLine.arguments[2] != "tv-audio",let pixel=sample.imageBuffer {
            guard CVPixelBufferGetPlaneCount(pixel)==2,CVPixelBufferLockBaseAddress(pixel,.readOnly) == kCVReturnSuccess else{return}
            defer{CVPixelBufferUnlockBaseAddress(pixel,.readOnly)}
            let w=CVPixelBufferGetWidth(pixel),h=CVPixelBufferGetHeight(pixel)
            let header=[UInt16(w),UInt16(h)].withUnsafeBytes{Data($0)}
            output.write(header)
            for plane in 0...1 {
                let stride=CVPixelBufferGetBytesPerRowOfPlane(pixel,plane)
                guard let bytes=CVPixelBufferGetBaseAddressOfPlane(pixel,plane)?.assumingMemoryBound(to:UInt8.self) else{return}
                let rows=h >> plane
                if stride==w {
                    output.write(Data(bytesNoCopy:bytes,count:w*rows,deallocator:.none))
                }else{
                    var packed=Data(capacity:w*rows)
                    for row in 0..<rows{packed.append(bytes+row*stride,count:w)}
                    output.write(packed)
                }
            }

        }
    }
}
