import Foundation

@main struct UpdateTests {
    @MainActor static func main() async throws {
        let folder = URL(fileURLWithPath:CommandLine.arguments[1])
        let old = folder.appendingPathComponent("Ambilight Studio.app")
        let current = try Updates.version(old)
        let release = Updates.Release(tag_name:"v0.9.138-beta.10",draft:false,assets:[.init(name:"Ambilight-Studio-v0.9.138-beta.10-macOS-arm64.zip",digest:nil,size:10,state:"uploaded")])
        let newer = try Updates.select([release],current:"0.9.138-beta.2")
        let older = try Updates.select([release],current:"0.9.138")
        precondition(newer != nil && older == nil && Updates.rank("v1.2.3/invalid")==nil)
        precondition(Updates.rank("v2027.1.0-beta.3")!.lexicographicallyPrecedes(Updates.rank("v27.1.0-nightly.3")!))
        guard let offer = try await Updates.check(current:current) else {fatalError("Missing update")}
        print("Updating temporary copy from",current,"to",offer.tag)
        let corrupt=folder.appendingPathComponent("corrupt.zip")
        try Data("damaged".utf8).write(to:corrupt)
        do {
            _ = try Updates.unpack(corrupt,update:offer,installed:old,digest:"sha256:invalid")
            fatalError("Damaged download accepted")
        } catch is UpdateError {}
        let missing=folder.appendingPathComponent("missing")
        let absent=Updates.Staged(destination:old,replacement:missing.appendingPathComponent("missing.app"),folder:missing)
        do {try await absent.activate {fatalError("Launched missing replacement")};fatalError("Swap succeeded")} catch is UpdateError {}
        let failed = try await Updates.stage(offer,installed:old)
        do {
            try await failed.activate {
                let actual=try Updates.version(old)
                precondition("v"+actual==offer.tag)
                throw UpdateError("Simulated launch failure")
            }
            fatalError("Failed launch reported success")
        } catch let error as UpdateError {
            precondition(error.message.contains("restored"))
        }
        let afterFailure=try Updates.version(old)
        precondition(afterFailure==current && !FileManager.default.fileExists(atPath:failed.folder.path))
        print("Damaged archive rejected, failed exchange preserved installation, launch failure restored original")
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
