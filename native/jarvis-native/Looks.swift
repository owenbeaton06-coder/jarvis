// Personal-care visual analysis, all on this Mac (Apple Vision): face outline landmarks and head pose
// for practical styling (face-shape estimate, capture guidance). No identification, no face prints:
// only geometry is returned, and nothing is stored by the helper.
//   face-landmarks {path} -> {width, height, brightness, faces: [{box, roll, yaw, pitch, quality, contour, leftBrow, rightBrow, leftEye, rightEye, nose, lips}]}
import CoreImage
import Foundation
import ImageIO
import Vision

private func pts(_ r: VNFaceLandmarkRegion2D?, _ size: CGSize) -> [[Double]] {
    guard let r else { return [] }
    // Image coordinates, origin top-left.
    return r.pointsInImage(imageSize: size).map { [Double($0.x), Double(size.height - $0.y)] }
}

private func meanBrightness(_ cg: CGImage) -> Double {
    let ci = CIImage(cgImage: cg)
    guard let f = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: ci, kCIInputExtentKey: CIVector(cgRect: ci.extent)]), let out = f.outputImage else { return -1 }
    var px = [UInt8](repeating: 0, count: 4)
    CIContext(options: [.workingColorSpace: NSNull()]).render(out, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: nil)
    return (0.299 * Double(px[0]) + 0.587 * Double(px[1]) + 0.114 * Double(px[2])) / 255.0
}

func looksCommand(_ cmd: String, _ args: [String: Any]) -> [String: Any]? {
    guard cmd == "face-landmarks" else { return nil }
    guard let path = args["path"] as? String else { return ["error": "path is required"] }
    let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1600]
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return ["error": "Not a readable image"] }
    let size = CGSize(width: cg.width, height: cg.height)
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    let landmarks = VNDetectFaceLandmarksRequest()
    let quality = VNDetectFaceCaptureQualityRequest()
    do { try handler.perform([landmarks, quality]) } catch { return ["error": "Vision failed: \(error.localizedDescription)"] }
    let qs = quality.results ?? []
    let faces: [[String: Any]] = (landmarks.results ?? []).map { f in
        let b = f.boundingBox
        let box: [Double] = [Double(b.minX * size.width), Double((1 - b.maxY) * size.height), Double(b.width * size.width), Double(b.height * size.height)]
        let q = qs.min(by: { abs($0.boundingBox.midX - b.midX) + abs($0.boundingBox.midY - b.midY) < abs($1.boundingBox.midX - b.midX) + abs($1.boundingBox.midY - b.midY) })?.faceCaptureQuality
        let l = f.landmarks
        return [
            "box": box,
            "roll": (f.roll?.doubleValue ?? 0) * 180 / .pi,
            "yaw": (f.yaw?.doubleValue ?? 0) * 180 / .pi,
            "pitch": (f.pitch?.doubleValue ?? 0) * 180 / .pi,
            "quality": q.map { Double($0) } as Any? ?? NSNull(),
            "contour": pts(l?.faceContour, size),
            "leftBrow": pts(l?.leftEyebrow, size),
            "rightBrow": pts(l?.rightEyebrow, size),
            "leftEye": pts(l?.leftEye, size),
            "rightEye": pts(l?.rightEye, size),
            "nose": pts(l?.nose, size),
            "lips": pts(l?.outerLips, size),
        ]
    }
    return ["width": Double(size.width), "height": Double(size.height), "brightness": meanBrightness(cg), "faces": faces]
}
