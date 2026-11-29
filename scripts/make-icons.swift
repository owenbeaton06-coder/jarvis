// Renders the JARVIS arc-reactor app icon and the menu-bar template icon.
import AppKit

func render(size: CGFloat, template: Bool, to path: String) {
    let img = NSImage(size: NSSize(width: size, height: size))
    img.lockFocus()
    let ctx = NSGraphicsContext.current!.cgContext
    let c = CGPoint(x: size / 2, y: size / 2)
    let ink = template ? NSColor.black : NSColor(red: 0.25, green: 0.9, blue: 1, alpha: 1)
    if !template {
        let bg = NSBezierPath(roundedRect: NSRect(x: size * 0.1, y: size * 0.1, width: size * 0.8, height: size * 0.8), xRadius: size * 0.18, yRadius: size * 0.18)
        NSColor(red: 0.01, green: 0.03, blue: 0.05, alpha: 1).setFill()
        bg.fill()
        let grad = NSGradient(colors: [NSColor(red: 0.6, green: 0.97, blue: 1, alpha: 0.95), NSColor(red: 0.1, green: 0.6, blue: 0.8, alpha: 0.25), .clear])!
        grad.draw(fromCenter: c, radius: 0, toCenter: c, radius: size * 0.3, options: [])
    }
    ctx.setStrokeColor(ink.cgColor)
    ctx.setLineCap(.round)
    let R = size * (template ? 0.44 : 0.32)
    // segmented ring
    ctx.setLineWidth(size * (template ? 0.09 : 0.035))
    for i in 0..<8 {
        let s = CGFloat(i) / 8 * .pi * 2
        ctx.addArc(center: c, radius: R, startAngle: s + 0.12, endAngle: s + .pi / 4 - 0.12, clockwise: false)
        ctx.strokePath()
    }
    // inner ring + triangle
    ctx.setLineWidth(size * (template ? 0.07 : 0.02))
    ctx.addArc(center: c, radius: R * 0.62, startAngle: 0, endAngle: .pi * 2, clockwise: false)
    ctx.strokePath()
    if !template {
        let t = R * 0.5
        ctx.move(to: CGPoint(x: c.x, y: c.y + t))
        ctx.addLine(to: CGPoint(x: c.x + t * 0.866, y: c.y - t * 0.5))
        ctx.addLine(to: CGPoint(x: c.x - t * 0.866, y: c.y - t * 0.5))
        ctx.closePath()
        ctx.strokePath()
    } else {
        ctx.setFillColor(ink.cgColor)
        ctx.addArc(center: c, radius: R * 0.28, startAngle: 0, endAngle: .pi * 2, clockwise: false)
        ctx.fillPath()
    }
    img.unlockFocus()
    let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

let args = CommandLine.arguments
let out = args[1]
let iconset = out + "/icon.iconset"
try? FileManager.default.createDirectory(atPath: iconset, withIntermediateDirectories: true)
for s in [16, 32, 128, 256, 512] {
    render(size: CGFloat(s), template: false, to: "\(iconset)/icon_\(s)x\(s).png")
    render(size: CGFloat(s * 2), template: false, to: "\(iconset)/icon_\(s)x\(s)@2x.png")
}
render(size: 1024, template: false, to: out + "/icon.png")
render(size: 18, template: true, to: args[2] + "/trayTemplate.png")
render(size: 36, template: true, to: args[2] + "/trayTemplate@2x.png")
