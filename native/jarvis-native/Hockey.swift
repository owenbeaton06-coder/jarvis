// Hockey video intelligence, on this Mac (AVFoundation + Apple Vision; no downloaded models):
//   hockey-probe    {path}                                   -> {duration, width, height, fps, codec}
//   hockey-track    {path, start?, fps?, maxSeconds?, max?, tiles?}          -> streams {"progress": 0..1}; then
//                    {duration, width, height, fps, samples: [{t, dx, dy, people: [[x, y, w, h, confidence]]}]}
//                    people: Vision human-body rectangles, normalised, top-left origin.
//                    dx, dy: camera pan between consecutive samples (Vision translational registration),
//                    as a fraction of the frame; the content moved by (dx, dy) from the previous sample.
//   hockey-annotate {path, outDir, frames: [{t, boxes: [{x, y, w, h, label, rgb}]}], max?} -> {files: [...]}
//   hockey-clip     {path, out, fps, frames: [{t, boxes}], max?} -> streams progress; then {path, frames}
//   hockey-selftest {}                                       -> registration sign check on synthetic images
import AVFoundation
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

private func hkLine(_ obj: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return }
    FileHandle.standardOutput.write(d)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

private func hkAsset(_ path: String) -> (AVURLAsset, AVAssetTrack, Double)? {
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let dur = CMTimeGetSeconds(asset.duration)
    guard dur.isFinite, dur > 0, let track = asset.tracks(withMediaType: .video).first else { return nil }
    return (asset, track, dur)
}

private func hkGenerator(_ asset: AVURLAsset, max: Int, tolerance: Double) -> AVAssetImageGenerator {
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: max, height: max)
    gen.requestedTimeToleranceBefore = CMTime(seconds: tolerance, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: tolerance, preferredTimescale: 600)
    return gen
}

private func hkProbe(_ args: [String: Any]) -> [String: Any] {
    guard let path = args["path"] as? String else { return ["error": "path is required"] }
    guard let (_, track, dur) = hkAsset(path) else { return ["error": "No readable video track (unsupported format or damaged file)"] }
    let size = track.naturalSize.applying(track.preferredTransform)
    var codec = ""
    if let f = track.formatDescriptions.first {
        let v = CMFormatDescriptionGetMediaSubType(f as! CMFormatDescription).bigEndian
        codec = String(bytes: withUnsafeBytes(of: v) { Array($0) }, encoding: .ascii) ?? ""
    }
    return ["duration": dur, "width": abs(size.width), "height": abs(size.height), "fps": Double(track.nominalFrameRate), "codec": codec.trimmingCharacters(in: .whitespaces)]
}

/// Camera translation from `prev` to `cur` as a fraction of the frame (content moved by +dx right, +dy down).
private func hkShift(_ prev: CGImage, _ cur: CGImage) -> (Double, Double)? {
    let req = VNTranslationalImageRegistrationRequest(targetedCGImage: cur, options: [:])
    do { try VNImageRequestHandler(cgImage: prev, options: [:]).perform([req]) } catch { return nil }
    guard let o = req.results?.first as? VNImageTranslationAlignmentObservation else { return nil }
    let t = o.alignmentTransform
    // The transform aligns the targeted (current) image onto the reference (previous): content moved by its inverse.
    return (Double(-t.tx) / Double(prev.width), Double(t.ty) / Double(prev.height))
}

private var hkUsePose = false
private var hkBoth = true

/// Vision full-body rectangles in a sub-rectangle of the frame (normalised, top-left origin), mapped back to the whole frame.
private func hkPeople(_ img: CGImage, in r: CGRect) -> [[Double]] {
    let W = CGFloat(img.width)
    let H = CGFloat(img.height)
    let crop = CGRect(x: r.minX * W, y: r.minY * H, width: r.width * W, height: r.height * H).integral
    guard let part = (r.width >= 1 && r.height >= 1) ? img : img.cropping(to: crop) else { return [] }
    if hkBoth {
        hkBoth = false
        hkUsePose = true
        let a = hkPeople(img, in: r)
        hkUsePose = false
        let b = hkPeople(img, in: r)
        hkBoth = true
        return a + b
    }
    if hkUsePose {
        let req = VNDetectHumanBodyPoseRequest()
        try? VNImageRequestHandler(cgImage: part, options: [:]).perform([req])
        return (req.results ?? []).compactMap { o -> [Double]? in
            guard let pts = try? o.recognizedPoints(.all).values.filter({ $0.confidence > 0.1 }), pts.count >= 4 else { return nil }
            let xs = pts.map { Double($0.location.x) }, ys = pts.map { Double($0.location.y) }
            var minX = xs.min()!, maxX = xs.max()!, minY = ys.min()!, maxY = ys.max()!
            let padX = (maxX - minX) * 0.15, padY = (maxY - minY) * 0.12
            minX = max(0, minX - padX); maxX = min(1, maxX + padX); minY = max(0, minY - padY); maxY = min(1, maxY + padY)
            let x = Double(crop.minX / W) + minX * Double(crop.width / W)
            let y = Double(crop.minY / H) + (1 - maxY) * Double(crop.height / H)
            return [x, y, (maxX - minX) * Double(crop.width / W), (maxY - minY) * Double(crop.height / H), pts.map { Double($0.confidence) }.reduce(0, +) / Double(pts.count)]
        }
    }
    let req = VNDetectHumanRectanglesRequest()
    req.upperBodyOnly = false
    try? VNImageRequestHandler(cgImage: part, options: [:]).perform([req])
    return (req.results ?? []).map { o in
        let b = o.boundingBox
        let x = Double(crop.minX / W) + Double(b.minX) * Double(crop.width / W)
        let y = Double(crop.minY / H) + Double(1 - b.maxY) * Double(crop.height / H)
        return [x, y, Double(b.width) * Double(crop.width / W), Double(b.height) * Double(crop.height / H), Double(o.confidence)]
    }
}

private func hkIoU(_ a: [Double], _ b: [Double]) -> Double {
    let x1 = max(a[0], b[0]), y1 = max(a[1], b[1])
    let x2 = min(a[0] + a[2], b[0] + b[2]), y2 = min(a[1] + a[3], b[1] + b[3])
    let inter = max(0, x2 - x1) * max(0, y2 - y1)
    let u = a[2] * a[3] + b[2] * b[3] - inter
    return u > 0 ? inter / u : 0
}

/// Small, distant players are missed on a whole broadcast frame: detect on the frame and on overlapping
/// tiles (each seen at higher effective resolution), then merge duplicates (non-maximum suppression).
private func hkPeopleTiled(_ img: CGImage, grid: Int) -> [[Double]] {
    var all = hkPeople(img, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    let size = 1.0 / Double(grid) * 1.3
    let step = (1.0 - size) / Double(max(grid - 1, 1))
    for gy in 0..<grid { for gx in 0..<grid {
        all += hkPeople(img, in: CGRect(x: Double(gx) * step, y: Double(gy) * step, width: size, height: size))
    } }
    all.sort { $0[4] > $1[4] }
    var keep: [[Double]] = []
    for b in all where !keep.contains(where: { hkIoU($0, b) > 0.4 || (hkIoU($0, b) > 0.2 && min(b[2] * b[3], $0[2] * $0[3]) / max(b[2] * b[3], $0[2] * $0[3]) < 0.5) }) { keep.append(b) }
    return keep
}

private func hkTrack(_ args: [String: Any]) -> [String: Any] {
    guard let path = args["path"] as? String else { return ["error": "path is required"] }
    guard let (asset, track, dur) = hkAsset(path) else { return ["error": "No readable video track (unsupported format or damaged file)"] }
    let fps = max(1.0, min(15.0, (args["fps"] as? Double) ?? Double((args["fps"] as? Int) ?? 5)))
    let maxSeconds = (args["maxSeconds"] as? Double) ?? Double((args["maxSeconds"] as? Int) ?? 900)
    let maxSide = (args["max"] as? Int) ?? 1280
    let tiles = (args["tiles"] as? Int) ?? 3
    let det = (args["detector"] as? String) ?? "both"
    hkUsePose = det == "pose"
    hkBoth = det == "both"
    let start = max(0, (args["start"] as? Double) ?? Double((args["start"] as? Int) ?? 0))
    let span = max(0, min(dur - start, maxSeconds))
    let n = Int(span * fps)
    let gen = hkGenerator(asset, max: maxSide, tolerance: 0.5 / fps)
    var prev: CGImage?
    var samples: [[String: Any]] = []
    var w = 0
    var h = 0
    for i in 0..<n {
        let t = start + Double(i) / fps
        guard let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) else { continue }
        w = img.width
        h = img.height
        let people = tiles > 1 ? hkPeopleTiled(img, grid: tiles) : hkPeople(img, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        var dx = 0.0
        var dy = 0.0
        if let p = prev, let s = hkShift(p, img) { (dx, dy) = s }
        prev = img
        samples.append(["t": t, "dx": dx, "dy": dy, "people": people])
        if i % 10 == 0 { hkLine(["progress": Double(i) / Double(max(n, 1))]) }
    }
    let size = track.naturalSize.applying(track.preferredTransform)
    return ["duration": dur, "start": start, "analysedSeconds": span, "width": w > 0 ? w : Int(abs(size.width)), "height": h > 0 ? h : Int(abs(size.height)), "fps": fps, "samples": samples, "detector": hkBoth ? "Apple Vision human rectangles + body pose (merged)" : hkUsePose ? "Apple Vision body pose" : "Apple Vision human rectangles", "registration": "Apple Vision VNTranslationalImageRegistrationRequest"]
}

private func hkDraw(_ img: CGImage, boxes: [[String: Any]], into ctx: CGContext, width: Int, height: Int) {
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: width, height: height))
    let W = CGFloat(width)
    let H = CGFloat(height)
    for b in boxes {
        let x = CGFloat((b["x"] as? Double) ?? 0) * W
        let y = CGFloat((b["y"] as? Double) ?? 0) * H
        let bw = CGFloat((b["w"] as? Double) ?? 0) * W
        let bh = CGFloat((b["h"] as? Double) ?? 0) * H
        let rgb = (b["rgb"] as? [Double]) ?? [0.2, 0.85, 1.0]
        let color = CGColor(red: rgb[0], green: rgb[1], blue: rgb[2], alpha: 1)
        let rect = CGRect(x: x, y: H - y - bh, width: bw, height: bh)
        ctx.setStrokeColor(color)
        ctx.setLineWidth(max(2, W / 400))
        ctx.stroke(rect)
        if let label = b["label"] as? String, !label.isEmpty {
            let font = CTFontCreateWithName("Menlo-Bold" as CFString, max(11, W / 70), nil)
            let attr = NSAttributedString(string: label, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 0, green: 0, blue: 0, alpha: 1)])
            let line = CTLineCreateWithAttributedString(attr)
            let tb = CTLineGetBoundsWithOptions(line, [])
            let bg = CGRect(x: rect.minX, y: rect.maxY, width: tb.width + 8, height: tb.height + 4)
            ctx.setFillColor(color)
            ctx.fill(bg)
            ctx.textPosition = CGPoint(x: bg.minX + 4, y: bg.minY + 3 - tb.minY)
            CTLineDraw(line, ctx)
        }
    }
}

private func hkContext(_ w: Int, _ h: Int) -> CGContext? {
    CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
}

private func hkAnnotate(_ args: [String: Any]) -> [String: Any] {
    guard let path = args["path"] as? String, let outDir = args["outDir"] as? String else { return ["error": "path and outDir are required"] }
    guard let (asset, _, _) = hkAsset(path) else { return ["error": "No readable video track"] }
    let frames = (args["frames"] as? [[String: Any]]) ?? []
    let gen = hkGenerator(asset, max: (args["max"] as? Int) ?? 1280, tolerance: 0.05)
    try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
    var files: [String] = []
    for (i, f) in frames.enumerated() {
        let t = (f["t"] as? Double) ?? Double((f["t"] as? Int) ?? 0)
        guard let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil), let ctx = hkContext(img.width, img.height) else { continue }
        hkDraw(img, boxes: (f["boxes"] as? [[String: Any]]) ?? [], into: ctx, width: img.width, height: img.height)
        guard let out = ctx.makeImage() else { continue }
        let name = (f["name"] as? String) ?? String(format: "annotated-%03d.jpg", i)
        let file = (outDir as NSString).appendingPathComponent(name)
        let url = URL(fileURLWithPath: file)
        guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { continue }
        CGImageDestinationAddImage(dest, out, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        if CGImageDestinationFinalize(dest) { files.append(file) }
    }
    return ["files": files]
}

private func hkClip(_ args: [String: Any]) -> [String: Any] {
    guard let path = args["path"] as? String, let out = args["out"] as? String else { return ["error": "path and out are required"] }
    guard let (asset, _, _) = hkAsset(path) else { return ["error": "No readable video track"] }
    let frames = (args["frames"] as? [[String: Any]]) ?? []
    guard !frames.isEmpty else { return ["error": "No frames to write"] }
    let fps = max(1.0, (args["fps"] as? Double) ?? Double((args["fps"] as? Int) ?? 10))
    let gen = hkGenerator(asset, max: (args["max"] as? Int) ?? 1280, tolerance: 0.5 / fps)
    let t0 = (frames[0]["t"] as? Double) ?? 0
    guard let first = try? gen.copyCGImage(at: CMTime(seconds: t0, preferredTimescale: 600), actualTime: nil) else { return ["error": "Could not read the first frame"] }
    let w = first.width - first.width % 2
    let h = first.height - first.height % 2
    let url = URL(fileURLWithPath: out)
    try? FileManager.default.removeItem(at: url)
    guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mp4) else { return ["error": "Cannot create the clip file"] }
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h])
    input.expectsMediaDataInRealTime = false
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
    writer.add(input)
    guard writer.startWriting() else { return ["error": writer.error?.localizedDescription ?? "Cannot start writing"] }
    writer.startSession(atSourceTime: .zero)
    var written = 0
    for (i, f) in frames.enumerated() {
        let t = (f["t"] as? Double) ?? Double((f["t"] as? Int) ?? 0)
        guard let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil), let pool = adaptor.pixelBufferPool else { continue }
        var pb: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
        guard let buf = pb else { continue }
        CVPixelBufferLockBaseAddress(buf, [])
        if let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buf), width: w, height: h, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buf), space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) {
            hkDraw(img, boxes: (f["boxes"] as? [[String: Any]]) ?? [], into: ctx, width: w, height: h)
        }
        CVPixelBufferUnlockBaseAddress(buf, [])
        while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.005) }
        if adaptor.append(buf, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: CMTimeScale(fps))) { written += 1 }
        if i % 20 == 0 { hkLine(["progress": Double(i) / Double(frames.count)]) }
    }
    input.markAsFinished()
    let sem = DispatchSemaphore(value: 0)
    writer.finishWriting { sem.signal() }
    sem.wait()
    if writer.status != .completed { return ["error": writer.error?.localizedDescription ?? "Writing the clip failed"] }
    return ["path": out, "frames": written, "width": w, "height": h]
}

/// Registration sign check: a noise texture shifted right by 12 px and down by 7 px must report dx > 0, dy > 0.
private func hkSelfTest() -> [String: Any] {
    let W = 320
    let H = 240
    var seed: UInt64 = 42
    func rnd() -> UInt8 {
        seed = seed &* 6364136223846793005 &+ 1442695040888963407
        return UInt8(truncatingIfNeeded: seed >> 56)
    }
    var tex = [UInt8](repeating: 0, count: (W + 40) * (H + 40))
    for i in 0..<tex.count { tex[i] = rnd() }
    func image(offsetX: Int, offsetY: Int) -> CGImage? {
        var px = [UInt8](repeating: 0, count: W * H)
        for y in 0..<H { for x in 0..<W { px[y * W + x] = tex[(y + 20 - offsetY) * (W + 40) + (x + 20 - offsetX)] } }
        let provider = CGDataProvider(data: Data(px) as CFData)!
        return CGImage(width: W, height: H, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: W, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: 0), provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
    guard let a = image(offsetX: 0, offsetY: 0), let b = image(offsetX: 12, offsetY: 7), let s = hkShift(a, b) else { return ["error": "registration failed"] }
    return ["dxPixels": s.0 * Double(W), "dyPixels": s.1 * Double(H), "expected": [12, 7]]
}

func hockeyCommand(_ cmd: String, _ args: [String: Any]) -> [String: Any]? {
    switch cmd {
    case "hockey-probe": return hkProbe(args)
    case "hockey-track": return hkTrack(args)
    case "hockey-annotate": return hkAnnotate(args)
    case "hockey-clip": return hkClip(args)
    case "hockey-selftest": return hkSelfTest()
    default: return nil
    }
}
