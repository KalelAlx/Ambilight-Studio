import Foundation

@main struct HDRTests {
    static func main(){
        let balanced=HDRMapper(reference:203,curve:"balanced")
        let detail=HDRMapper(reference:203,curve:"detail")
        let bright=HDRMapper(reference:203,curve:"clip")
        let dim=HDRMapper(reference:400,curve:"balanced")
        func sample(_ mapper:HDRMapper,_ v:Float16)->Data {
            let row=[v,v,v,1,v,v,v,1,0,0].map{$0.bitPattern}
            return (row+row).withUnsafeBufferPointer{
                mapper.convert($0.baseAddress!,stride:10,width:2,height:2)
            }
        }
        for mapper in [balanced,detail,bright,dim] {
            var previous:UInt8=0
            for v:Float16 in [0,0.05,0.18,0.5,1,2,5,10,100] {
                let pixel=sample(mapper,v)
                precondition(pixel.count==6 && pixel[0]>=previous && pixel[0]<=235)
                precondition(pixel[4]==128 && pixel[5]==128)
                previous=pixel[0]
            }
        }
        precondition(sample(balanced,0)[0]==16 && sample(bright,1)[0]==235)
        precondition(sample(balanced,1)[0]<sample(balanced,2)[0])
        precondition(sample(detail,1)[0]<sample(balanced,1)[0])
        precondition(sample(dim,1)[0]<sample(balanced,1)[0])
        precondition(sample(bright,.nan)[0]==16)
        let red=Array<[UInt16]>(repeating:[Float16(3).bitPattern,0,0,0],count:4).flatMap{$0}
        let yuv=red.withUnsafeBufferPointer{bright.convert($0.baseAddress!,stride:8,width:2,height:2)}
        precondition(yuv[0]==63 && yuv[4]==102 && yuv[5]==240)
        print("HDR highlight curves, white point, range, stride and red primary passed")
    }
}
