// Renders the macOS menu-bar template icon at exact pixel sizes (18 px @1x, 36 px @2x for an
// 18-pt status item). Black on transparent: macOS tints template images for light/dark menu bars.
// A simplified arc-reactor glyph: segmented ring, inner triangle, centre dot — thin strokes.
import AppKit

func render(px: Int, to path: String) {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = NSSize(width: px, height: px) // 1 unit = 1 pixel while drawing
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let ctx = NSGraphicsContext.current!.cgContext
    let s = CGFloat(px) / 18.0 // points → pixels
    let c = CGPoint(x: CGFloat(px) / 2, y: CGFloat(px) / 2)
    ctx.setStrokeColor(NSColor.black.cgColor)
    ctx.setFillColor(NSColor.black.cgColor)
    ctx.setLineCap(.round)

    // Segmented outer ring: 8 arcs, radius 7 pt (glyph spans 15 pt of the 18-pt canvas).
    ctx.setLineWidth(1.75 * s)
    let R = 7.0 * s
    for i in 0..<8 {
        let a0 = CGFloat(i) / 8 * .pi * 2 + 0.2
        ctx.addArc(center: c, radius: R, startAngle: a0, endAngle: a0 + .pi / 4 - 0.4, clockwise: false)
        ctx.strokePath()
    }
    // Inner triangle (point up). CoreGraphics' y axis points up in a bitmap context.
    ctx.setLineWidth(1.45 * s)
    ctx.setLineJoin(.round)
    let t = 4.1 * s
    for (i, ang) in [CGFloat.pi / 2, CGFloat.pi / 2 + 2 * .pi / 3, CGFloat.pi / 2 + 4 * .pi / 3].enumerated() {
        let p = CGPoint(x: c.x + cos(ang) * t, y: c.y + sin(ang) * t)
        if i == 0 { ctx.move(to: p) } else { ctx.addLine(to: p) }
    }
    ctx.closePath()
    ctx.strokePath()
    // Centre dot.
    ctx.addArc(center: c, radius: 1.3 * s, startAngle: 0, endAngle: .pi * 2, clockwise: false)
    ctx.fillPath()
    NSGraphicsContext.restoreGraphicsState()
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

let dir = CommandLine.arguments[1]
render(px: 18, to: dir + "/trayTemplate.png")
render(px: 36, to: dir + "/trayTemplate@2x.png")
