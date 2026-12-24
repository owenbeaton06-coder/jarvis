// Archive Centre media support, all on this Mac (ImageIO, AVFoundation, Vision): read metadata,
// write thumbnails/previews, and (optionally) classify images and read the text in them.
//   media-ingest  {items: [{path, thumb, preview?}], max}  -> {items: [{kind, width, height, ...} | {error}]}
//   media-analyze {items: [{path, kind, ocr}]}            -> {items: [{labels, faces, text?} | {error}]}
import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

private func writeJPEG(_ img: CGImage, to path: String, quality: Double = 0.82) -> Bool {
    let url = URL(fileURLWithPath: path)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return false }
    CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    return CGImageDestinationFinalize(dest)
}

private func scaled(_ src: CGImageSource, max: Int) -> CGImage? {
    let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: max,
    ]
    return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
}

private func exifDate(_ s: String?) -> String? {
    guard let s else { return nil }
    let df = DateFormatter()
    df.locale = Locale(identifier: "en_US_POSIX")
    df.timeZone = TimeZone.current
    df.dateFormat = "yyyy:MM:dd HH:mm:ss"
    return df.date(from: s).map { iso.string(from: $0) }
}

private func fourCC(_ v: FourCharCode) -> String {
    let b = [24, 16, 8, 0].map { UInt8((v >> $0) & 0xff) }
    return String(bytes: b, encoding: .ascii)?.trimmingCharacters(in: .whitespaces) ?? ""
}

private func probeImage(_ path: String, thumb: String?, preview: String?, max: Int) -> [String: Any] {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), CGImageSourceGetCount(src) > 0 else {
        return ["error": "Not a readable image"]
    }
    let props = (CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]) ?? [:]
    var w = props[kCGImagePropertyPixelWidth] as? Int ?? 0
    var h = props[kCGImagePropertyPixelHeight] as? Int ?? 0
    if (props[kCGImagePropertyOrientation] as? Int ?? 1) >= 5 { swap(&w, &h) }
    if w == 0 || h == 0 { return ["error": "Not a readable image"] }
    let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
    let tiff = props[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
    let png = props[kCGImagePropertyPNGDictionary] as? [CFString: Any] ?? [:]
    var out: [String: Any] = ["kind": "photo", "width": w, "height": h, "gps": props[kCGImagePropertyGPSDictionary] != nil, "frames": CGImageSourceGetCount(src)]
    if let d = exifDate((exif[kCGImagePropertyExifDateTimeOriginal] as? String) ?? (tiff[kCGImagePropertyTIFFDateTime] as? String)) { out["takenAt"] = d }
    let camera = [tiff[kCGImagePropertyTIFFMake] as? String, tiff[kCGImagePropertyTIFFModel] as? String].compactMap { $0 }.joined(separator: " ")
    if !camera.isEmpty { out["camera"] = camera }
    if let s = (tiff[kCGImagePropertyTIFFSoftware] as? String) ?? (png[kCGImagePropertyPNGSoftware] as? String) { out["software"] = s }
    // Embedded text: macOS screenshots say "Screenshot" in the EXIF user comment; some generators
    // describe themselves in the PNG description/comment.
    let embedded = [exif[kCGImagePropertyExifUserComment] as? String, png[kCGImagePropertyPNGDescription] as? String, png[kCGImagePropertyPNGComment] as? String, tiff[kCGImagePropertyTIFFImageDescription] as? String]
        .compactMap { $0 }.joined(separator: " ")
    if !embedded.isEmpty { out["embedded"] = String(embedded.prefix(500)) }
    if let thumb, let t = scaled(src, max: max) { out["thumb"] = writeJPEG(t, to: thumb) }
    if let preview, let p = scaled(src, max: 3072) { out["preview"] = writeJPEG(p, to: preview, quality: 0.88) }
    return out
}

private func videoFrame(_ asset: AVURLAsset, at seconds: Double, max: Int) -> CGImage? {
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: max, height: max)
    gen.requestedTimeToleranceBefore = CMTime(seconds: 0.5, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: 0.5, preferredTimescale: 600)
    return try? gen.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil)
}

private func probeVideo(_ path: String, thumb: String?, max: Int) -> [String: Any] {
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let dur = CMTimeGetSeconds(asset.duration)
    guard dur.isFinite, dur > 0 else { return ["error": "Not a readable video (unsupported format or damaged file)"] }
    var out: [String: Any] = ["kind": "video", "durationMs": Int((dur * 1000).rounded())]
    let video = asset.tracks(withMediaType: .video).first
    if let v = video {
        let s = v.naturalSize.applying(v.preferredTransform)
        out["width"] = Int(abs(s.width).rounded())
        out["height"] = Int(abs(s.height).rounded())
        out["fps"] = Double(v.nominalFrameRate)
        if let f = v.formatDescriptions.first { out["codec"] = fourCC(CMFormatDescriptionGetMediaSubType(f as! CMFormatDescription)) }
    }
    out["hasAudio"] = !asset.tracks(withMediaType: .audio).isEmpty
    if let d = asset.creationDate?.dateValue { out["takenAt"] = iso.string(from: d) }
    for item in asset.commonMetadata {
        if item.commonKey == .commonKeyModel, let s = item.stringValue { out["camera"] = s }
        if item.commonKey == .commonKeySoftware, let s = item.stringValue { out["software"] = s }
    }
    if let thumb, video != nil, let img = videoFrame(asset, at: min(1.0, dur / 3), max: max) { out["thumb"] = writeJPEG(img, to: thumb) }
    return out
}

/** 64-bit picture fingerprint: is each cell of a 9×8 grey thumbnail brighter than its right neighbour? */
private func pictureHash(_ cg: CGImage) -> String? {
    var px = [UInt8](repeating: 0, count: 72)
    let ok = px.withUnsafeMutableBytes { buf -> Bool in
        guard let c = CGContext(data: buf.baseAddress, width: 9, height: 8, bitsPerComponent: 8, bytesPerRow: 9, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        c.setFillColor(gray: 1, alpha: 1)
        c.fill(CGRect(x: 0, y: 0, width: 9, height: 8))
        c.interpolationQuality = .high
        c.draw(cg, in: CGRect(x: 0, y: 0, width: 9, height: 8))
        return true
    }
    guard ok else { return nil }
    var h: UInt64 = 0
    for y in 0..<8 { for x in 0..<8 { h = (h << 1) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1 : 0) } }
    let s = String(h, radix: 16)
    return String(repeating: "0", count: 16 - s.count) + s
}

private func analyze(_ cg: CGImage, ocr: Bool) -> [String: Any] {
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    let classify = VNClassifyImageRequest()
    let faces = VNDetectFaceRectanglesRequest()
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    text.usesLanguageCorrection = true
    do { try handler.perform(ocr ? [classify, faces, text] : [classify, faces]) } catch { return ["error": "Vision failed: \(error.localizedDescription)"] }
    let labels = (classify.results ?? [])
        .filter { $0.confidence >= 0.3 }
        .sorted { $0.confidence > $1.confidence }
        .prefix(12)
        .map { ["label": $0.identifier, "confidence": Double($0.confidence)] as [String: Any] }
    var out: [String: Any] = ["labels": Array(labels), "faces": faces.results?.count ?? 0]
    if let h = pictureHash(cg) { out["phash"] = h }
    if ocr { out["text"] = String((text.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n").prefix(20000)) }
    return out
}

// ---------------------------------------------------------------- video watching
// Frames at requested times (with on-device text recognition), a cheap scene scan, and 16 kHz mono
// WAV audio for transcription — all with AVFoundation, so no ffmpeg is needed.

private func videoFrames(_ args: [String: Any]) -> [String: Any] {
    guard let path = args["path"] as? String, let outDir = args["outDir"] as? String else { return ["error": "path and outDir are required"] }
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let dur = CMTimeGetSeconds(asset.duration)
    guard dur.isFinite, dur > 0, !asset.tracks(withMediaType: .video).isEmpty else { return ["error": "No readable video track (unsupported format or damaged file)"] }
    let maxSide = (args["max"] as? Int) ?? 768
    let ocr = (args["ocr"] as? Bool) ?? true
    let times = ((args["times"] as? [Any]) ?? []).compactMap { ($0 as? Double) ?? ($0 as? Int).map(Double.init) }
    try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: maxSide, height: maxSide)
    gen.requestedTimeToleranceBefore = CMTime(seconds: 0.3, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: 0.3, preferredTimescale: 600)
    var frames: [[String: Any]] = []
    for t in times where t >= 0 && t <= dur {
        var actual = CMTime.zero
        guard let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: &actual) else { continue }
        let file = (outDir as NSString).appendingPathComponent(String(format: "frame-%07.1f.jpg", t))
        guard writeJPEG(img, to: file, quality: 0.8) else { continue }
        var f: [String: Any] = ["t": t, "actual": CMTimeGetSeconds(actual), "path": file, "width": img.width, "height": img.height]
        if ocr {
            let req = VNRecognizeTextRequest()
            req.recognitionLevel = .accurate
            req.usesLanguageCorrection = true
            try? VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
            f["text"] = String((req.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n").prefix(4000))
        }
        frames.append(f)
    }
    return ["duration": dur, "frames": frames]
}

/** Mean absolute difference between consecutive 32×32 grey thumbnails every `step` seconds (scene changes). */
private func videoScan(_ args: [String: Any]) -> [String: Any] {
    guard let path = args["path"] as? String else { return ["error": "path is required"] }
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let dur = CMTimeGetSeconds(asset.duration)
    guard dur.isFinite, dur > 0, !asset.tracks(withMediaType: .video).isEmpty else { return ["error": "No readable video track"] }
    let step = max(0.5, (args["step"] as? Double) ?? Double((args["step"] as? Int) ?? 2))
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 64, height: 64)
    gen.requestedTimeToleranceBefore = CMTime(seconds: 1, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: 1, preferredTimescale: 600)
    let space = CGColorSpaceCreateDeviceGray()
    var prev: [UInt8]? = nil
    var out: [[String: Any]] = []
    var t = 0.0
    while t < dur {
        if let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) {
            var buf = [UInt8](repeating: 0, count: 32 * 32)
            if let ctx = CGContext(data: &buf, width: 32, height: 32, bitsPerComponent: 8, bytesPerRow: 32, space: space, bitmapInfo: CGImageAlphaInfo.none.rawValue) {
                ctx.draw(img, in: CGRect(x: 0, y: 0, width: 32, height: 32))
                if let p = prev {
                    var sum = 0
                    for i in 0..<buf.count { sum += abs(Int(buf[i]) - Int(p[i])) }
                    out.append(["t": t, "diff": Double(sum) / Double(buf.count) / 255.0])
                }
                prev = buf
            }
        }
        t += step
    }
    return ["duration": dur, "samples": out]
}

/** 16 kHz mono 16-bit PCM WAV of the audio track (optionally a range), for speech-to-text. */
private func audioWav(_ args: [String: Any]) -> [String: Any] {
    guard let path = args["path"] as? String, let outPath = args["out"] as? String else { return ["error": "path and out are required"] }
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    guard let track = asset.tracks(withMediaType: .audio).first else { return ["error": "No audio track"] }
    guard let reader = try? AVAssetReader(asset: asset) else { return ["error": "Cannot read the audio"] }
    let dur = CMTimeGetSeconds(asset.duration)
    let start = max(0, (args["start"] as? Double) ?? 0)
    let end = min(dur, (args["end"] as? Double) ?? dur)
    if end > start { reader.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600), end: CMTime(seconds: end, preferredTimescale: 600)) }
    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false]
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
    reader.add(output)
    guard reader.startReading() else { return ["error": "Audio decoding failed: \(reader.error?.localizedDescription ?? "unknown")"] }
    var pcm = Data()
    while let sb = output.copyNextSampleBuffer() {
        if let block = CMSampleBufferGetDataBuffer(sb) {
            var len = 0
            var ptr: UnsafeMutablePointer<Int8>? = nil
            if CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &len, dataPointerOut: &ptr) == kCMBlockBufferNoErr, let ptr { pcm.append(UnsafeRawPointer(ptr).assumingMemoryBound(to: UInt8.self), count: len) }
        }
    }
    if reader.status == .failed { return ["error": "Audio decoding failed: \(reader.error?.localizedDescription ?? "unknown")"] }
    var wav = Data()
    func u32(_ v: UInt32) { var x = v.littleEndian; wav.append(Data(bytes: &x, count: 4)) }
    func u16(_ v: UInt16) { var x = v.littleEndian; wav.append(Data(bytes: &x, count: 2)) }
    wav.append("RIFF".data(using: .ascii)!); u32(UInt32(36 + pcm.count)); wav.append("WAVE".data(using: .ascii)!)
    wav.append("fmt ".data(using: .ascii)!); u32(16); u16(1); u16(1); u32(16000); u32(32000); u16(2); u16(16)
    wav.append("data".data(using: .ascii)!); u32(UInt32(pcm.count)); wav.append(pcm)
    do { try wav.write(to: URL(fileURLWithPath: outPath)) } catch { return ["error": "Cannot write \(outPath): \(error.localizedDescription)"] }
    return ["path": outPath, "seconds": Double(pcm.count) / 32000.0, "bytes": wav.count]
}

func mediaCommand(_ cmd: String, _ args: [String: Any]) -> [String: Any]? {
    switch cmd {
    case "video-frames": return videoFrames(args)
    case "video-scan": return videoScan(args)
    case "audio-wav": return audioWav(args)
    case "media-ingest":
        let max = (args["max"] as? Int) ?? 640
        let items = (args["items"] as? [[String: Any]]) ?? []
        return ["items": items.map { it -> [String: Any] in
            guard let path = it["path"] as? String else { return ["error": "path is required"] }
            let thumb = it["thumb"] as? String
            if (it["kind"] as? String) == "video" { return probeVideo(path, thumb: thumb, max: max) }
            if (it["kind"] as? String) == "audio" { return probeAudio(path) }
            return probeImage(path, thumb: thumb, preview: it["preview"] as? String, max: max)
        }]
    case "media-analyze":
        let items = (args["items"] as? [[String: Any]]) ?? []
        return ["items": items.map { it -> [String: Any] in
            guard let path = it["path"] as? String else { return ["error": "path is required"] }
            let ocr = (it["ocr"] as? Bool) ?? true
            if (it["kind"] as? String) == "video" {
                let asset = AVURLAsset(url: URL(fileURLWithPath: path))
                let dur = CMTimeGetSeconds(asset.duration)
                guard dur.isFinite, dur > 0, let img = videoFrame(asset, at: dur / 2, max: 1024) else { return ["error": "No video frame to analyse"] }
                return analyze(img, ocr: ocr)
            }
            guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), let img = scaled(src, max: 1600) else { return ["error": "Not a readable image"] }
            return analyze(img, ocr: ocr)
        }]
    default:
        return nil
    }
}
