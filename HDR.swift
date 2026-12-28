import Foundation

// Extended linear sRGB in, limited-range BT.709 NV12 out. Only edge strips enter
// the mapper. EDR 1.0 is relative white, mapped to a nominal 203 nits here.
struct HDRMapper {
    private let gain: [Float]
    private let gamma: [Float]

    init(reference: Int, curve: String) {
        let exposure = 203 / Float(max(100,min(reference,1000)))
        let knee:Float = curve == "detail" ? 0.4 : curve == "clip" ? 1 : 0.75
        gain = (0..<0x7c00).map { i in
            let peak = Float(Float16(bitPattern:UInt16(i)))
            let level = peak*exposure
            if level <= knee {return exposure}
            let room = 1-knee
            return (1-room*room/(level-knee+room))/peak
        }
        gamma = (0...4096).map { i in
            let x = Float(i)/4096
            return 255 * (x <= 0.0031308 ? 12.92*x : 1.055*powf(x,1/2.4)-0.055)
        }
    }

    func convert(_ pixels:UnsafePointer<UInt16>,stride:Int,width:Int,height:Int) -> Data {
        var result = Data(count:width*height*3/2)
        result.withUnsafeMutableBytes { (raw:UnsafeMutableRawBufferPointer) in
            let out=raw.bindMemory(to:UInt8.self)
            for y in Swift.stride(from:0,to:height,by:2) {
                for x in Swift.stride(from:0,to:width,by:2) {
                    var cb:Float=0,cr:Float=0
                    for k in 0..<4 {
                        let row=y+(k>>1),col=x+(k&1)
                        let p=pixels+row*stride+4*col
                        // Positive finite half-floats sort by their bit pattern.
                        let r=p[0]<0x7c00 ? p[0] : 0
                        let g=p[1]<0x7c00 ? p[1] : 0
                        let b=p[2]<0x7c00 ? p[2] : 0
                        let scale=gain[Int(max(r,g,b))]*4096
                        func encode(_ v:UInt16)->Float {
                            gamma[min(4096,Int(Float(Float16(bitPattern:v))*scale+0.5))]
                        }
                        let red=encode(r),green=encode(g),blue=encode(b)
                        let luma=0.2126*red+0.7152*green+0.0722*blue
                        out[row*width+col]=UInt8(16.5+0.858824*luma)
                        cb += blue-luma
                        cr += red-luma
                    }
                    let uv=width*height+(y/2)*width+x
                    out[uv]=UInt8(128.5+cb*0.11835)
                    out[uv+1]=UInt8(128.5+cr*0.13946)
                }
            }
        }
        return result
    }
}
