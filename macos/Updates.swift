import Cocoa
import CryptoKit
import Security

struct UpdateError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

enum Updates {
    static let repo = "KalelAlx/Ambilight-Studio"
    static let app = Bundle.main.bundleURL
    struct Release: Decodable {
        let tag_name: String
        let draft: Bool
        let assets: [Asset]
        struct Asset: Decodable {
            let name: String
            let digest: String?
            let size: Int
            let state: String
        }
    }
    struct Candidate {
        let tag: String
        let asset: Release.Asset
        var url: URL { URL(string:"https://github.com/\(repo)/releases/download/\(tag)/\(asset.name)")! }
    }

    static func version(_ bundle: URL) throws -> String {
        let data = try Data(contentsOf:bundle.appendingPathComponent("Contents/Resources/manifest.json"))
        struct Manifest: Decodable { let version: String }
        return try JSONDecoder().decode(Manifest.self,from:data).version
    }

    // Accept historical full-year beta tags and current YY.M.0-nightly.N tags.
    static func rank(_ tag: String) -> [Int]? {
        guard tag.wholeMatch(of:#/v[0-9]+\.[0-9]+\.[0-9]+(-(beta|nightly)\.[0-9]+)?/#) != nil else { return nil }
        let beta = tag.contains("-beta.")
        let nightly = tag.contains("-nightly.")
        let normalized = tag.dropFirst().replacingOccurrences(of:"-nightly.",with:".").replacingOccurrences(of:"-beta.",with:".")
        let fields = normalized.split(separator:".")
        let numbers = fields.compactMap { Int($0) }
        guard numbers.count == fields.count, numbers.count == ((beta || nightly) ? 4 : 3) else { return nil }
        var result = numbers
        if result[0] >= 1000 { result[0] %= 100 }
        if beta { return [result[0], result[1], result[2], 0, result[3]] }
        if nightly { return [result[0], result[1], result[2], 1, result[3]] }
        return [result[0], result[1], result[2], 2, 0]
    }

    static func select(_ releases:[Release], current:String) throws -> Candidate? {
        guard var best = rank("v"+current) else { throw UpdateError("Unrecognized installed version.") }
        var result: Candidate?
        for release in releases where !release.draft {
            let tag = release.tag_name
            guard let next = rank(tag),best.lexicographicallyPrecedes(next),
                  let asset = release.assets.first(where:{$0.state=="uploaded" && $0.name=="Ambilight-Studio-\(tag)-macOS-arm64.zip"}) else { continue }
            best = next
            result = Candidate(tag:tag,asset:asset)
        }
        return result
    }

    static func check(current:String) async throws -> Candidate? {
        let url = URL(string:"https://api.github.com/repos/\(repo)/releases?per_page=100")!
        var request = URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:20)
        request.setValue("Ambilight-Studio",forHTTPHeaderField:"User-Agent")
        let (data,response) = try await URLSession.shared.data(for:request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw UpdateError("GitHub couldn’t list releases. Try again later.")
        }
        return try select(JSONDecoder().decode([Release].self,from:data),current:current)
    }

    static func verify(_ bundle:URL, against installed:URL) throws {
        let error = UpdateError("The update has an invalid signature or a different signing identity. Studio kept your current version.")
        let flags = SecCSFlags()
        func code(_ path:URL) throws -> SecStaticCode {
            var value:SecStaticCode?
            guard SecStaticCodeCreateWithPath(path as CFURL,flags,&value)==errSecSuccess,let value else { throw error }
            return value
        }
        func identity(_ code:SecStaticCode) throws -> SecRequirement {
            var req:SecRequirement?
            guard SecCodeCopyDesignatedRequirement(code,flags,&req)==errSecSuccess,let req else { throw error }
            return req
        }
        let original = try code(installed), candidate = try code(bundle)
        let requirement = try identity(original)
        let strict = SecCSFlags(rawValue:kSecCSStrictValidate | kSecCSCheckAllArchitectures | kSecCSCheckNestedCode)
        guard SecStaticCodeCheckValidity(original,strict,requirement)==errSecSuccess,
              SecStaticCodeCheckValidity(candidate,strict,requirement)==errSecSuccess,
              CFEqual(requirement,try identity(candidate)) else { throw error }
    }

    struct Staged {
        let destination:URL, replacement:URL, folder:URL
        func swap() throws {
            guard renamex_np(destination.path,replacement.path,UInt32(RENAME_SWAP)) == 0 else {
                throw UpdateError("Studio couldn’t exchange the app bundles. Make sure the app is in a writable folder.")
            }
        }
        // Keep the old signed bundle until the replacement actually opens.
        @MainActor func activate(open:() async throws -> Void) async throws {
            do {try swap()} catch {clean();throw error}
            do {try await open()} catch {
                do {try swap()} catch {
                    throw UpdateError("Restart and rollback failed. The previous app remains at \(replacement.path).")
                }
                clean()
                throw UpdateError("Restart failed. Your previous version was restored. Quit and reopen Studio.")
            }
            clean()
        }
        func clean() { try? FileManager.default.removeItem(at:folder) }
    }

    static func stage(_ update:Candidate, installed:URL) async throws -> Staged {
        let fm = FileManager.default
        let parent = installed.deletingLastPathComponent()
        guard fm.isWritableFile(atPath:parent.path), !installed.path.contains("/AppTranslocation/") else {
            throw UpdateError("Move Studio to a writable Applications folder and reopen it before updating.")
        }
        guard let digest = update.asset.digest, digest.hasPrefix("sha256:"), (1...300_000_000).contains(update.asset.size) else {
            throw UpdateError("This release has no usable GitHub checksum or package size.")
        }
        let (zip,response) = try await URLSession.shared.download(from:update.url)
        defer { try? fm.removeItem(at:zip) }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw UpdateError("GitHub couldn’t download this release.") }
        return try unpack(zip,update:update,installed:installed,digest:digest)
    }

    static func unpack(_ zip:URL,update:Candidate,installed:URL,digest:String)throws -> Staged {
        let fm=FileManager.default, parent=installed.deletingLastPathComponent()
        let bytes = try Data(contentsOf:zip,options:.mappedIfSafe)
        guard bytes.count == update.asset.size,
              "sha256:"+SHA256.hash(data:bytes).map({String(format:"%02x",$0)}).joined() == digest else {
            throw UpdateError("Download verification failed. Studio kept your current version.")
        }
        let folder = parent.appendingPathComponent(".studio-update-"+UUID().uuidString)
        try fm.createDirectory(at:folder,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        let staged = Staged(destination:installed,replacement:folder.appendingPathComponent("Ambilight Studio.app"),folder:folder)
        do {
            let unpack = Process()
            unpack.executableURL = URL(fileURLWithPath:"/usr/bin/ditto")
            unpack.arguments = ["-x","-k",zip.path,folder.path]
            try unpack.run()
            unpack.waitUntilExit()
            guard unpack.terminationStatus == 0,
                  try staged.replacement.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink != true else {
                throw UpdateError("Unable to extract the update.")
            }
            try verify(staged.replacement,against:installed)
            guard let archs = Bundle(url:staged.replacement)?.executableArchitectures,
                  archs.contains(NSNumber(value:NSBundleExecutableArchitectureARM64)) else {
                throw UpdateError("This release does not contain an Apple Silicon app.")
            }
            guard try "v"+version(staged.replacement) == update.tag,
                  let old = rank("v"+(try version(installed))),let new = rank(update.tag),
                  old.lexicographicallyPrecedes(new) else { throw UpdateError("The signed version doesn’t match a newer release.") }
            return staged
        } catch { staged.clean();throw error }
    }
}
