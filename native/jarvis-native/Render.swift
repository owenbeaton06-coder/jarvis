// VIDEO CREATION CENTRE renderer and audio helpers, all native (AVFoundation + Core Image + Core Text).
//   video-render {plan}  -> streams {"progress":0..1} lines, then {"done":true, durationMs, width, height, size}
//   media-peaks  {path, buckets} -> {peaks:[0..1], durationMs}
//
// The plan is the JARVIS timeline resolved to files: video/image layers (in z order) with crop,
// transform, colour, opacity, keyframes, fades and transitions; text layers; and audio clips with
// volume envelopes (fades and ducking precomputed by JARVIS). A custom compositor draws every frame.
import AppKit
import AVFoundation
import CoreImage
import CoreText
import Foundation

// MARK: - Plan

struct KF { let t: Double; let prop: String; let v: Double }

final class VLayer {
    let id: String, path: String, isImage: Bool
    let start: Double, inPt: Double, outPt: Double, speed: Double, z: Int
    let x: Double, y: Double, scale: Double, rotation: Double
    let crop: (l: Double, t: Double, r: Double, b: Double)
    let opacity: Double, brightness: Double, contrast: Double, saturation: Double
    let fadeIn: Double, fadeOut: Double
    let transition: (type: String, ms: Double)?
    let keyframes: [KF]
    var trackID: CMPersistentTrackID = kCMPersistentTrackID_Invalid
    var image: CIImage?
    var duration: Double { (outPt - inPt) / speed }
    var end: Double { start + duration }

    init(_ d: [String: Any]) {
        id = d["id"] as? String ?? ""
        path = d["path"] as? String ?? ""
        isImage = (d["kind"] as? String) == "image"
        start = num(d["start"]); inPt = num(d["in"]); outPt = num(d["out"]); speed = max(0.01, num(d["speed"], 1))
        z = Int(num(d["z"]))
        x = num(d["x"]); y = num(d["y"]); scale = num(d["scale"], 1); rotation = num(d["rotation"])
        let c = d["crop"] as? [String: Any] ?? [:]
        crop = (num(c["l"]), num(c["t"]), num(c["r"]), num(c["b"]))
        opacity = num(d["opacity"], 1); brightness = num(d["brightness"]); contrast = num(d["contrast"], 1); saturation = num(d["saturation"], 1)
        fadeIn = num(d["fadeIn"]); fadeOut = num(d["fadeOut"])
        if let tr = d["transition"] as? [String: Any], let ty = tr["type"] as? String { transition = (ty, num(tr["ms"])) } else { transition = nil }
        keyframes = (d["keyframes"] as? [[String: Any]] ?? []).map { KF(t: num($0["t"]), prop: $0["prop"] as? String ?? "", v: num($0["v"])) }
    }

    /// Linear keyframe interpolation (same rule as the JARVIS preview).
    func prop(_ name: String, _ base: Double, _ local: Double) -> Double {
        let ks = keyframes.filter { $0.prop == name }.sorted { $0.t < $1.t }
        guard let first = ks.first, let last = ks.last else { return base }
        if local <= first.t { return first.v }
        if local >= last.t { return last.v }
        for i in 0..<(ks.count - 1) where local >= ks[i].t && local <= ks[i + 1].t {
            return ks[i].v + (ks[i + 1].v - ks[i].v) * (local - ks[i].t) / max(1, ks[i + 1].t - ks[i].t)
        }
        return base
    }
}

struct TLayer {
    let start: Double, end: Double, body: String, size: Double, color: String, bold: Bool, align: String
    let box: Bool, subtitle: Bool, x: Double, y: Double, opacity: Double, fadeIn: Double, fadeOut: Double, z: Int
}

func num(_ v: Any?, _ d: Double = 0) -> Double {
    if let n = v as? NSNumber { return n.doubleValue }
    return d
}

final class Plan {
    var width = 1920, height = 1080, fps = 30.0
    var video: [VLayer] = []
    var text: [TLayer] = []
    var textCache: [Int: CIImage] = [:]
}
nonisolated(unsafe) var plan = Plan()
nonisolated(unsafe) var keepAlive: [AVAsset] = []
nonisolated(unsafe) let ciContext = CIContext(options: [.cacheIntermediates: false])

// MARK: - Compositor

final class Instr: NSObject, AVVideoCompositionInstructionProtocol {
    let timeRange: CMTimeRange
    let enablePostProcessing = false
    let containsTweening = true
    let requiredSourceTrackIDs: [NSValue]?
    let passthroughTrackID: CMPersistentTrackID = kCMPersistentTrackID_Invalid
    init(_ range: CMTimeRange, _ tracks: [CMPersistentTrackID]) {
        timeRange = range
        requiredSourceTrackIDs = tracks.isEmpty ? nil : tracks.map { NSNumber(value: $0) }
    }
}

func hexColor(_ s: String) -> NSColor {
    var h = s.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
    let v = UInt32(h, radix: 16) ?? 0xFFFFFF
    return NSColor(srgbRed: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
}

/// Draw a text layer once into an image (white or chosen colour, optional dark box).
func textImage(_ t: TLayer, _ W: Int, _ H: Int) -> CIImage? {
    let k = Double(H) / 1080.0
    let font = NSFont.systemFont(ofSize: CGFloat(t.size * k), weight: t.bold ? .bold : .medium)
    let para = NSMutableParagraphStyle()
    para.alignment = t.align == "left" ? .left : t.align == "right" ? .right : .center
    let shadow = NSShadow()
    shadow.shadowColor = NSColor.black.withAlphaComponent(t.box ? 0 : 0.75)
    shadow.shadowBlurRadius = CGFloat(4 * k)
    shadow.shadowOffset = NSSize(width: 0, height: -1.5 * k)
    let attr = NSAttributedString(string: t.body, attributes: [.font: font, .foregroundColor: hexColor(t.color), .paragraphStyle: para, .shadow: shadow])
    let maxW = CGFloat(Double(W) * 0.86)
    let bounds = attr.boundingRect(with: NSSize(width: maxW, height: CGFloat(H)), options: [.usesLineFragmentOrigin, .usesFontLeading])
    let pad = CGFloat((t.box ? 18 : 6) * k)
    let w = Int(ceil(bounds.width + pad * 2)), h = Int(ceil(bounds.height + pad * 2))
    guard w > 0, h > 0, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    let ns = NSGraphicsContext(cgContext: ctx, flipped: false)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = ns
    if t.box {
        NSColor.black.withAlphaComponent(0.6).setFill()
        NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: w, height: h), xRadius: CGFloat(10 * k), yRadius: CGFloat(10 * k)).fill()
    }
    attr.draw(with: NSRect(x: pad, y: pad, width: CGFloat(w) - pad * 2, height: CGFloat(h) - pad * 2), options: [.usesLineFragmentOrigin, .usesFontLeading])
    NSGraphicsContext.restoreGraphicsState()
    guard let cg = ctx.makeImage() else { return nil }
    return CIImage(cgImage: cg)
}

func withAlpha(_ img: CIImage, _ a: Double) -> CIImage {
    if a >= 0.999 { return img }
    return img.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: CGFloat(max(0, a)))])
}

final class Compositor: NSObject, AVVideoCompositing {
    let sourcePixelBufferAttributes: [String: any Sendable]? = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    let requiredPixelBufferAttributesForRenderContext: [String: any Sendable] = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    func renderContextChanged(_ newRenderContext: AVVideoCompositionRenderContext) {}
    func cancelAllPendingVideoCompositionRequests() {}

    func startRequest(_ request: AVAsynchronousVideoCompositionRequest) {
        guard let out = request.renderContext.newPixelBuffer() else {
            request.finish(with: NSError(domain: "jarvis", code: 1, userInfo: [NSLocalizedDescriptionKey: "No output buffer"]))
            return
        }
        let W = Double(plan.width), H = Double(plan.height)
        let frame = CGRect(x: 0, y: 0, width: W, height: H)
        let t = CMTimeGetSeconds(request.compositionTime) * 1000
        var canvas = CIImage(color: .black).cropped(to: frame)

        for L in plan.video where t >= L.start && t < L.end {
            var img: CIImage?
            if L.isImage { img = L.image } else if let buf = request.sourceFrame(byTrackID: L.trackID) { img = CIImage(cvPixelBuffer: buf) }
            guard var src = img else { continue }
            let local = t - L.start
            // Crop (fractions of the source).
            let e = src.extent
            if L.crop.l + L.crop.t + L.crop.r + L.crop.b > 0 {
                let r = CGRect(x: e.minX + e.width * L.crop.l, y: e.minY + e.height * L.crop.b, width: e.width * max(0.05, 1 - L.crop.l - L.crop.r), height: e.height * max(0.05, 1 - L.crop.t - L.crop.b))
                src = src.cropped(to: r)
            }
            src = src.transformed(by: CGAffineTransform(translationX: -src.extent.minX, y: -src.extent.minY))
            if L.brightness != 0 || L.contrast != 1 || L.saturation != 1 {
                src = src.applyingFilter("CIColorControls", parameters: [kCIInputBrightnessKey: L.brightness, kCIInputContrastKey: L.contrast, kCIInputSaturationKey: L.saturation])
            }
            // Transform: fit to frame × scale, rotate, then place (x/y are fractions; y grows downward).
            var scale = L.prop("scale", L.scale, local)
            var x = L.prop("x", L.x, local), y = L.prop("y", L.y, local)
            let rot = L.prop("rotation", L.rotation, local)
            var alpha = L.prop("opacity", L.opacity, local)
            if L.fadeIn > 0, local < L.fadeIn { alpha *= local / L.fadeIn }
            if L.fadeOut > 0, L.duration - local < L.fadeOut { alpha *= max(0, (L.duration - local) / L.fadeOut) }
            var wipe: Double? = nil
            if let tr = L.transition, tr.ms > 0, local < tr.ms {
                let p = local / tr.ms
                let ease = p * p * (3 - 2 * p)
                switch tr.type {
                case "slide-left": x += (1 - ease)
                case "slide-up": y += (1 - ease)
                case "wipe-left": wipe = ease
                case "zoom": scale *= 1.25 - 0.25 * ease; alpha *= ease
                default: alpha *= ease // crossfade / fade-black
                }
            }
            let sw = src.extent.width, sh = src.extent.height
            let fit = min(W / sw, H / sh) * scale
            var tf = CGAffineTransform(translationX: -sw / 2, y: -sh / 2)
            tf = tf.concatenating(CGAffineTransform(scaleX: fit, y: fit))
            tf = tf.concatenating(CGAffineTransform(rotationAngle: CGFloat(-rot * .pi / 180)))
            tf = tf.concatenating(CGAffineTransform(translationX: W / 2 + x * W, y: H / 2 - y * H))
            var placed = withAlpha(src.transformed(by: tf), alpha)
            if let w = wipe { placed = placed.cropped(to: CGRect(x: W * (1 - w), y: 0, width: W * w, height: H)) }
            canvas = placed.composited(over: canvas)
        }

        for (i, T) in plan.text.enumerated() where t >= T.start && t < T.end {
            if plan.textCache[i] == nil { plan.textCache[i] = textImage(T, plan.width, plan.height) }
            guard let img = plan.textCache[i] else { continue }
            let local = t - T.start, dur = T.end - T.start
            var a = T.opacity
            if T.fadeIn > 0, local < T.fadeIn { a *= local / T.fadeIn }
            if T.fadeOut > 0, dur - local < T.fadeOut { a *= max(0, (dur - local) / T.fadeOut) }
            let w = img.extent.width, h = img.extent.height
            let cx = T.subtitle ? W / 2 : W / 2 + T.x * W
            let cy = T.subtitle ? H * 0.09 + h / 2 : H / 2 - T.y * H
            let placed = img.transformed(by: CGAffineTransform(translationX: cx - w / 2, y: cy - h / 2))
            canvas = withAlpha(placed, a).composited(over: canvas)
        }

        ciContext.render(canvas.cropped(to: frame), to: out, bounds: frame, colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
        request.finish(withComposedVideoFrame: out)
    }
}

// MARK: - Render

func out(_ o: [String: Any]) {
    if let d = try? JSONSerialization.data(withJSONObject: o) {
        FileHandle.standardOutput.write(d)
        FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    }
}

func ms(_ v: Double) -> CMTime { CMTime(value: CMTimeValue((v * 600 / 1000).rounded()), timescale: 600) }

func renderVideo(_ a: [String: Any]) -> [String: Any] {
    guard let outPath = a["out"] as? String else { return ["error": "out is required"] }
    plan = Plan()
    plan.width = Int(num(a["width"], 1920)); plan.height = Int(num(a["height"], 1080)); plan.fps = num(a["fps"], 30)
    let total = num(a["durationMs"])
    guard total > 0 else { return ["error": "Nothing to render (the timeline is empty)."] }
    plan.video = (a["video"] as? [[String: Any]] ?? []).map { VLayer($0) }.sorted { $0.z < $1.z }
    plan.text = (a["text"] as? [[String: Any]] ?? []).map {
        TLayer(start: num($0["start"]), end: num($0["end"]), body: $0["body"] as? String ?? "", size: num($0["size"], 64), color: $0["color"] as? String ?? "#ffffff", bold: ($0["bold"] as? Bool) ?? false, align: $0["align"] as? String ?? "center", box: ($0["box"] as? Bool) ?? false, subtitle: ($0["subtitle"] as? Bool) ?? false, x: num($0["x"]), y: num($0["y"]), opacity: num($0["opacity"], 1), fadeIn: num($0["fadeIn"]), fadeOut: num($0["fadeOut"]), z: Int(num($0["z"])))
    }.sorted { $0.z < $1.z }

    let comp = AVMutableComposition()
    let totalTime = ms(total)
    // A base video track spanning the whole timeline drives the compositor (black where nothing is
    // shown): a generated 1-second black clip stretched to the full length. (An empty track alone does
    // not drive an export, so timelines of stills and text would fail without it.)
    guard let base = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { return ["error": "Could not create the composition"] }
    // Keep the asset alive for the whole render: a track does not retain its asset.
    guard let blackURL = blackClip() else { return ["error": "Could not prepare the base layer"] }
    let blackAsset = AVURLAsset(url: blackURL)
    keepAlive.append(blackAsset)
    guard let blackTrack = blackAsset.tracks(withMediaType: .video).first else { return ["error": "Could not prepare the base layer"] }
    do {
        let one = CMTimeRange(start: .zero, duration: blackTrack.timeRange.duration)
        try base.insertTimeRange(one, of: blackTrack, at: .zero)
        base.scaleTimeRange(CMTimeRange(start: .zero, duration: one.duration), toDuration: totalTime)
    } catch { return ["error": "Could not prepare the base layer: \(error.localizedDescription)"] }
    let baseID = base.trackID

    for L in plan.video {
        let url = URL(fileURLWithPath: L.path)
        if L.isImage {
            L.image = CIImage(contentsOf: url, options: [.applyOrientationProperty: true])
            if L.image == nil { return ["error": "Could not read the image \(url.lastPathComponent)"] }
            continue
        }
        let asset = AVURLAsset(url: url)
        keepAlive.append(asset)
        guard let src = asset.tracks(withMediaType: .video).first else { return ["error": "\(url.lastPathComponent) has no video track"] }
        guard let tr = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { return ["error": "Too many video layers"] }
        let srcRange = CMTimeRange(start: ms(L.inPt), end: ms(min(L.outPt, CMTimeGetSeconds(asset.duration) * 1000)))
        do { try tr.insertTimeRange(srcRange, of: src, at: ms(L.start)) } catch { return ["error": "Could not place \(url.lastPathComponent): \(error.localizedDescription)"] }
        if abs(L.speed - 1) > 0.001 { tr.scaleTimeRange(CMTimeRange(start: ms(L.start), duration: srcRange.duration), toDuration: ms(CMTimeGetSeconds(srcRange.duration) * 1000 / L.speed)) }
        tr.preferredTransform = src.preferredTransform
        L.trackID = tr.trackID
    }

    // Instructions: one per span between clip boundaries, naming only the tracks active in it.
    var cuts = Set<Double>([0, total])
    for L in plan.video { cuts.insert(max(0, min(total, L.start))); cuts.insert(max(0, min(total, L.end))) }
    let times = cuts.sorted()
    var instrs: [Instr] = []
    for i in 0..<(times.count - 1) where times[i + 1] - times[i] > 0.5 {
        let s = times[i], e = times[i + 1]
        let ids = plan.video.filter { !$0.isImage && $0.start < e && $0.end > s && $0.trackID != kCMPersistentTrackID_Invalid }.map { $0.trackID }
        instrs.append(Instr(CMTimeRange(start: ms(s), end: ms(e)), Array(Set(ids + [baseID]))))
    }
    // Make the instructions contiguous in CMTime exactly.
    for i in 1..<max(1, instrs.count) {
        let prev = instrs[i - 1].timeRange
        if CMTimeCompare(CMTimeRangeGetEnd(prev), instrs[i].timeRange.start) != 0 {
            instrs[i] = Instr(CMTimeRange(start: CMTimeRangeGetEnd(prev), end: CMTimeRangeGetEnd(instrs[i].timeRange)), instrs[i].requiredSourceTrackIDs?.compactMap { ($0 as? NSNumber)?.int32Value } ?? [])
        }
    }
    let vc = AVMutableVideoComposition()
    vc.customVideoCompositorClass = Compositor.self
    vc.renderSize = CGSize(width: plan.width, height: plan.height)
    vc.frameDuration = CMTime(value: 1000, timescale: CMTimeScale(plan.fps * 1000))
    vc.instructions = instrs

    // Audio: one track per clip with its volume envelope.
    var params: [AVMutableAudioMixInputParameters] = []
    for c in a["audio"] as? [[String: Any]] ?? [] {
        guard let path = c["path"] as? String else { continue }
        let asset = AVURLAsset(url: URL(fileURLWithPath: path))
        keepAlive.append(asset)
        guard let src = asset.tracks(withMediaType: .audio).first, let tr = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
        let start = num(c["start"]), inPt = num(c["in"]), outPt = min(num(c["out"]), CMTimeGetSeconds(asset.duration) * 1000), speed = max(0.01, num(c["speed"], 1))
        let srcRange = CMTimeRange(start: ms(inPt), end: ms(outPt))
        guard (try? tr.insertTimeRange(srcRange, of: src, at: ms(start))) != nil else { continue }
        if abs(speed - 1) > 0.001 { tr.scaleTimeRange(CMTimeRange(start: ms(start), duration: srcRange.duration), toDuration: ms((outPt - inPt) / speed)) }
        let p = AVMutableAudioMixInputParameters(track: tr)
        let env = (c["envelope"] as? [[String: Any]] ?? []).map { (t: num($0["t"]), v: num($0["v"])) }
        if env.count >= 2 {
            for j in 0..<(env.count - 1) {
                let a0 = env[j], a1 = env[j + 1]
                if a1.t > a0.t { p.setVolumeRamp(fromStartVolume: Float(a0.v), toEndVolume: Float(a1.v), timeRange: CMTimeRange(start: ms(a0.t), end: ms(a1.t))) }
            }
        } else { p.setVolume(Float(num(c["volume"], 1)), at: .zero) }
        params.append(p)
    }
    let mix = AVMutableAudioMix()
    mix.inputParameters = params

    let outURL = URL(fileURLWithPath: outPath)
    try? FileManager.default.removeItem(at: outURL)
    // The frame size comes from renderSize (previews are already 720p); Medium would downscale further.
    let preset = AVAssetExportPresetHighestQuality
    guard let ex = AVAssetExportSession(asset: comp, presetName: preset) else { return ["error": "Export is not available for this composition"] }
    ex.outputURL = outURL
    ex.outputFileType = .mp4
    ex.videoComposition = vc
    ex.audioMix = mix
    ex.shouldOptimizeForNetworkUse = true
    ex.timeRange = CMTimeRange(start: .zero, duration: totalTime)
    let done = DispatchSemaphore(value: 0)
    ex.exportAsynchronously { done.signal() }
    while done.wait(timeout: .now() + 0.4) == .timedOut { out(["progress": Double(ex.progress)]) }
    if ex.status != .completed { return ["error": "Render failed: \(ex.error?.localizedDescription ?? "status \(ex.status.rawValue)")"] }

    // Validate the file that was actually written.
    let check = AVURLAsset(url: outURL)
    let d = CMTimeGetSeconds(check.duration)
    guard d.isFinite, d > 0, let vt = check.tracks(withMediaType: .video).first else { return ["error": "The rendered file is not a valid video"] }
    let size = (try? FileManager.default.attributesOfItem(atPath: outPath)[.size] as? NSNumber)?.intValue ?? 0
    return ["done": true, "durationMs": Int(d * 1000), "width": Int(vt.naturalSize.width), "height": Int(vt.naturalSize.height), "size": size, "hasAudio": !check.tracks(withMediaType: .audio).isEmpty]
}

/// A 1-second black H.264 clip (cached in the temp folder) used as the renderer's base layer.
func blackClip() -> URL? {
    let url = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("jarvis-render-base-v1.mov")
    if FileManager.default.fileExists(atPath: url.path), CMTimeGetSeconds(AVURLAsset(url: url).duration) > 0.5 { return url }
    try? FileManager.default.removeItem(at: url)
    guard let w = try? AVAssetWriter(outputURL: url, fileType: .mov) else { return nil }
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 64, AVVideoHeightKey: 64])
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 64, kCVPixelBufferHeightKey as String: 64])
    w.add(input)
    guard w.startWriting() else { return nil }
    w.startSession(atSourceTime: .zero)
    var pb: CVPixelBuffer?
    CVPixelBufferCreate(nil, 64, 64, kCVPixelFormatType_32BGRA, nil, &pb)
    guard let buf = pb else { return nil }
    CVPixelBufferLockBaseAddress(buf, [])
    memset(CVPixelBufferGetBaseAddress(buf), 0, CVPixelBufferGetDataSize(buf))
    CVPixelBufferUnlockBaseAddress(buf, [])
    for (i, t) in [0.0, 0.5, 1.0].enumerated() {
        while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.01) }
        _ = i
        adaptor.append(buf, withPresentationTime: CMTime(seconds: t, preferredTimescale: 600))
    }
    input.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    w.finishWriting { done.signal() }
    done.wait()
    return w.status == .completed ? url : nil
}

// MARK: - Waveform peaks

func peaks(_ path: String, _ buckets: Int) -> [String: Any] {
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let dur = CMTimeGetSeconds(asset.duration)
    guard dur.isFinite, dur > 0 else { return ["error": "Not a readable media file"] }
    guard let track = asset.tracks(withMediaType: .audio).first else { return ["peaks": [Double](repeating: 0, count: buckets), "durationMs": Int(dur * 1000)] }
    guard let reader = try? AVAssetReader(asset: asset) else { return ["error": "Cannot read audio"] }
    let rate = 8000.0
    let o = AVAssetReaderTrackOutput(track: track, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1])
    reader.add(o)
    reader.startReading()
    let total = max(1, Int(dur * rate))
    var p = [Double](repeating: 0, count: buckets)
    var i = 0
    while let sb = o.copyNextSampleBuffer(), let bb = CMSampleBufferGetDataBuffer(sb) {
        var len = 0
        var ptr: UnsafeMutablePointer<Int8>?
        CMBlockBufferGetDataPointer(bb, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &len, dataPointerOut: &ptr)
        guard let raw = ptr else { continue }
        raw.withMemoryRebound(to: Int16.self, capacity: len / 2) { s in
            for k in 0..<(len / 2) {
                let b = min(buckets - 1, i * buckets / total)
                let v = Double(abs(Int(s[k]))) / 32768.0
                if v > p[b] { p[b] = v }
                i += 1
            }
        }
    }
    let mx = max(0.001, p.max() ?? 1)
    return ["peaks": p.map { (min(1, $0 / mx) * 1000).rounded() / 1000 }, "durationMs": Int(dur * 1000)]
}

func probeAudio(_ path: String) -> [String: Any] {
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let dur = CMTimeGetSeconds(asset.duration)
    guard dur.isFinite, dur > 0, let t = asset.tracks(withMediaType: .audio).first else { return ["error": "Not a readable audio file"] }
    var o: [String: Any] = ["kind": "audio", "durationMs": Int((dur * 1000).rounded()), "hasAudio": true]
    if let f = t.formatDescriptions.first {
        let st = CMFormatDescriptionGetMediaSubType(f as! CMFormatDescription)
        o["codec"] = String(bytes: [24, 16, 8, 0].map { UInt8((st >> $0) & 0xff) }, encoding: .ascii)?.trimmingCharacters(in: .whitespaces) ?? ""
    }
    if let d = asset.creationDate?.dateValue { o["takenAt"] = iso.string(from: d) }
    return o
}

func renderCommand(_ cmd: String, _ args: [String: Any]) -> [String: Any]? {
    switch cmd {
    case "video-render": return renderVideo(args)
    case "media-peaks": return peaks(args["path"] as? String ?? "", max(16, min(4000, Int(num(args["buckets"], 600)))))
    default: return nil
    }
}
