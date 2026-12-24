import Foundation

@main struct UpdateTests {
    static func main() async throws {
        let folder = URL(fileURLWithPath:CommandLine.arguments[1])
        let old = folder.appendingPathComponent("Ambilight Studio.app")
        let current = try Updates.version(old)
        let release = Updates.Release(tag_name:"v0.9.138-beta.10",draft:false,assets:[.init(name:"Ambilight-Studio-v0.9.138-beta.10-macOS-arm64.zip",digest:nil,size:10,state:"uploaded")])
        let newer = try Updates.select([release],current:"0.9.138-beta.2")
        let older = try Updates.select([release],current:"0.9.138")
        precondition(newer != nil && older == nil && Updates.rank("v1.2.3/invalid")==nil)
        guard let offer = try await Updates.check(current:current) else {fatalError("Missing update")}
        print("Updating temporary copy from",current,"to",offer.tag)
        let staged = try await Updates.stage(offer,installed:old)
        defer {staged.clean()}
        try staged.swap()
        let updated = try Updates.version(old)
        precondition("v"+updated == offer.tag)
        try staged.swap()
        let restored = try Updates.version(old)
        precondition(restored == current)
        try Data("changed".utf8).write(to:staged.replacement.appendingPathComponent("Contents/Resources/manifest.json"))
        do {try Updates.verify(staged.replacement,against:old);fatalError("Tampered build accepted")} catch is UpdateError {}
        print("Verified GitHub download, swap, rollback and tamper rejection")
    }
}
