import Foundation
import Network

/// Tiny HTTP/1.1 server on Network.framework. One request per connection (Connection: close),
/// streaming uploads to disk, ranged file responses (video seeking) and Server-Sent Events.
final class HTTPRequest {
    var method = "GET"
    var path = "/"
    var query: [String: String] = [:]
    var headers: [String: String] = [:]
    var body = Data()
    var bodyFile: URL?
    var json: [String: Any] { (JSON.obj(body) as? [String: Any]) ?? [:] }
    func header(_ k: String) -> String? { headers[k.lowercased()] }
}

final class HTTPResponder {
    let conn: NWConnection
    private var closed = false
    init(_ c: NWConnection) { conn = c }

    static let reasons: [Int: String] = [200: "OK", 206: "Partial Content", 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 416: "Range Not Satisfiable", 500: "Internal Server Error", 503: "Service Unavailable"]

    private func head(_ status: Int, _ headers: [String: String]) -> Data {
        var s = "HTTP/1.1 \(status) \(Self.reasons[status] ?? "OK")\r\n"
        var h = headers
        if h["Connection"] == nil { h["Connection"] = "close" }
        h["Access-Control-Allow-Origin"] = h["Access-Control-Allow-Origin"] ?? "null"
        for (k, v) in h { s += "\(k): \(v)\r\n" }
        return Data((s + "\r\n").utf8)
    }

    func send(_ status: Int, _ body: Data, type: String = "application/json", headers: [String: String] = [:]) {
        var h = headers
        h["Content-Type"] = type
        h["Content-Length"] = "\(body.count)"
        h["Cache-Control"] = h["Cache-Control"] ?? "no-store"
        var d = head(status, h); d.append(body)
        conn.send(content: d, completion: .contentProcessed { [weak self] _ in self?.close() })
    }
    func json(_ v: Any, status: Int = 200) { send(status, JSON.data(v)) }
    func text(_ s: String, status: Int = 200) { send(status, Data(s.utf8), type: "text/plain; charset=utf-8") }

    func file(_ url: URL, range: String?, type: String, cache: String) {
        guard let fh = try? FileHandle(forReadingFrom: url),
              let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value else { return text("not found", status: 404) }
        var start: Int64 = 0, end: Int64 = max(0, size - 1), status = 200
        var h: [String: String] = ["Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": cache]
        if let range, let m = range.range(of: #"bytes=(\d*)-(\d*)"#, options: .regularExpression) {
            let spec = range[m].dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
            let a = spec.first.flatMap { Int64($0) }, b = spec.count > 1 ? Int64(spec[1]) : nil
            if let a { start = a; if let b { end = min(b, size - 1) } }
            else if let b { start = max(0, size - b) }
            if start >= size { try? fh.close(); return send(416, Data(), headers: ["Content-Range": "bytes */\(size)"]) }
            status = 206
            h["Content-Range"] = "bytes \(start)-\(end)/\(size)"
        }
        let length = size == 0 ? 0 : end - start + 1
        h["Content-Length"] = "\(length)"
        try? fh.seek(toOffset: UInt64(start))
        conn.send(content: head(status, h), completion: .contentProcessed { _ in })
        var remaining = length
        func pump() {
            if remaining <= 0 || closed { try? fh.close(); close(); return }
            let n = Int(min(remaining, 512 * 1024))
            let chunk = (try? fh.read(upToCount: n)) ?? Data()
            if chunk.isEmpty { try? fh.close(); close(); return }
            remaining -= Int64(chunk.count)
            conn.send(content: chunk, completion: .contentProcessed { e in if e != nil { try? fh.close(); self.close() } else { pump() } })
        }
        pump()
    }

    // SSE
    func startEvents() {
        conn.send(content: head(200, ["Content-Type": "text/event-stream", "Cache-Control": "no-cache", "Connection": "keep-alive"]) + Data("retry: 1500\n\n".utf8), completion: .contentProcessed { _ in })
    }
    func event(_ s: String) { if !closed { conn.send(content: Data(s.utf8), completion: .contentProcessed { _ in }) } }

    func close() {
        if closed { return }
        closed = true
        conn.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [conn] _ in conn.cancel() })
    }
    var isClosed: Bool { closed }
}

final class HTTPServer {
    typealias Handler = (HTTPRequest, HTTPResponder) -> Void
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "gomini.http", attributes: .concurrent)
    let handler: Handler
    /// Return a file URL to stream this request's body into (uploads) instead of memory.
    var uploadTarget: ((HTTPRequest) -> URL?)?
    private(set) var port: UInt16 = 0

    init(handler: @escaping Handler) { self.handler = handler }

    func start(port: UInt16, loopbackOnly: Bool, bonjour: NWListener.Service? = nil, onReady: ((UInt16) -> Void)? = nil, onFail: ((Error) -> Void)? = nil) {
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        if loopbackOnly { params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!) }
        do {
            let l = (port == 0 || loopbackOnly) ? try NWListener(using: params) : try NWListener(using: params, on: NWEndpoint.Port(rawValue: port)!)
            if let bonjour { l.service = bonjour }
            l.newConnectionHandler = { [weak self] c in self?.accept(c) }
            l.stateUpdateHandler = { [weak self, weak l] st in
                switch st {
                case .ready: self?.port = l?.port?.rawValue ?? 0; onReady?(self?.port ?? 0)
                case .failed(let e): onFail?(e); l?.cancel()
                default: break
                }
            }
            l.start(queue: queue)
            listener = l
        } catch { onFail?(error) }
    }

    func stop() { listener?.cancel(); listener = nil }

    private func accept(_ c: NWConnection) {
        c.start(queue: queue)
        var buf = Data()
        var req: HTTPRequest?
        var need = 0
        var fileHandle: FileHandle?
        var received = 0

        func finish() {
            guard let r = req else { return }
            try? fileHandle?.close()
            handler(r, HTTPResponder(c))
        }
        func readMore() {
            c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { data, _, done, err in
                if let data, !data.isEmpty {
                    if req == nil {
                        buf.append(data)
                        if let r = buf.range(of: Data("\r\n\r\n".utf8)) {
                            let headData = buf.subdata(in: 0..<r.lowerBound)
                            let rest = buf.subdata(in: r.upperBound..<buf.count)
                            buf = Data()
                            guard let parsed = Self.parseHead(headData) else { c.cancel(); return }
                            req = parsed
                            need = Int(parsed.header("content-length") ?? "0") ?? 0
                            if need > 0, let target = self.uploadTarget?(parsed) {
                                FileManager.default.createFile(atPath: target.path, contents: nil)
                                fileHandle = try? FileHandle(forWritingTo: target)
                                parsed.bodyFile = target
                            }
                            if !rest.isEmpty { received += rest.count; if let fh = fileHandle { fh.write(rest) } else { parsed.body.append(rest) } }
                        }
                    } else {
                        received += data.count
                        if let fh = fileHandle { fh.write(data) } else { req!.body.append(data) }
                    }
                }
                if req != nil && received >= need { finish(); return }
                if done || err != nil { c.cancel(); return }
                readMore()
            }
        }
        readMore()
    }

    private static func parseHead(_ d: Data) -> HTTPRequest? {
        guard let s = String(data: d, encoding: .utf8) else { return nil }
        let lines = s.components(separatedBy: "\r\n")
        let first = lines[0].split(separator: " ")
        guard first.count >= 2 else { return nil }
        let r = HTTPRequest()
        r.method = String(first[0])
        let target = String(first[1])
        let comps = URLComponents(string: "http://x" + target)
        r.path = comps?.percentEncodedPath.removingPercentEncoding ?? target
        for q in comps?.queryItems ?? [] { r.query[q.name] = q.value ?? "" }
        for l in lines.dropFirst() {
            guard let i = l.firstIndex(of: ":") else { continue }
            r.headers[l[..<i].trimmingCharacters(in: .whitespaces).lowercased()] = l[l.index(after: i)...].trimmingCharacters(in: .whitespaces)
        }
        return r
    }
}

let MIME: [String: String] = [
    "html": "text/html; charset=utf-8", "js": "text/javascript", "mjs": "text/javascript", "css": "text/css", "json": "application/json",
    "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp", "avif": "image/avif",
    "heic": "image/heic", "ico": "image/x-icon", "mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/quicktime", "webm": "video/webm",
    "mp3": "audio/mpeg", "wav": "audio/wav", "m4a": "audio/mp4", "ogg": "audio/ogg", "aac": "audio/aac", "flac": "audio/flac",
    "pdf": "application/pdf", "woff2": "font/woff2", "txt": "text/plain; charset=utf-8", "webmanifest": "application/manifest+json",
]
func mimeType(_ path: String) -> String { MIME[(path as NSString).pathExtension.lowercased()] ?? "application/octet-stream" }

