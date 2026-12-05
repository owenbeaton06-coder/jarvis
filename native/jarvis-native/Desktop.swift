// Desktop awareness: what is in front of the user, from public APIs only. Window bounds and ids come
// from CGWindowList (no permission needed); window titles need Screen Recording (CGWindowList name)
// or Accessibility (AX title), and are left out otherwise. Nothing here captures pixels.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Foundation

func displayBounds() -> [(CGDirectDisplayID, CGRect)] {
    var count: UInt32 = 0
    CGGetActiveDisplayList(0, nil, &count)
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
    CGGetActiveDisplayList(count, &ids, &count)
    return ids.map { ($0, CGDisplayBounds($0)) }
}

func frontmostInfo() -> [String: Any] {
    guard let app = NSWorkspace.shared.frontmostApplication else { return ["name": "", "bundleId": "", "pid": 0] }
    let pid = app.processIdentifier
    var info: [String: Any] = [
        "name": app.localizedName ?? "",
        "bundleId": app.bundleIdentifier ?? "",
        "pid": Int(pid),
        "windowTitle": NSNull(),
        "windowId": NSNull(),
        "fullscreen": false,
        "displayId": NSNull(),
        "category": NSNull(),
        "secureInput": IsSecureEventInputEnabled(),
    ]
    if let url = app.bundleURL, let cat = Bundle(url: url)?.object(forInfoDictionaryKey: "LSApplicationCategoryType") as? String { info["category"] = cat }
    let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    // Front-to-back order: the first ordinary (layer 0) window of the frontmost app is its front window.
    if let w = list.first(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 }) {
        info["windowId"] = w[kCGWindowNumber as String] as? Int ?? NSNull()
        if let name = w[kCGWindowName as String] as? String, !name.isEmpty { info["windowTitle"] = name }
        if let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b) {
            let center = CGPoint(x: r.midX, y: r.midY)
            if let (id, d) = displayBounds().first(where: { $0.1.contains(center) }) {
                info["displayId"] = Int(id)
                info["fullscreen"] = r.width >= d.width - 1 && r.height >= d.height - 1 && abs(r.minX - d.minX) < 2 && abs(r.minY - d.minY) < 2
            }
        }
    }
    if info["windowTitle"] is NSNull, AXIsProcessTrusted() {
        let el = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(el, 1)
        var w: AnyObject?
        if AXUIElementCopyAttributeValue(el, kAXFocusedWindowAttribute as CFString, &w) == .success, let win = w {
            var t: AnyObject?
            if AXUIElementCopyAttributeValue(win as! AXUIElement, kAXTitleAttribute as CFString, &t) == .success, let s = t as? String, !s.isEmpty { info["windowTitle"] = s }
        }
    }
    return info
}

func emitLine(_ obj: Any) {
    guard let d = try? JSONSerialization.data(withJSONObject: obj) else { return }
    FileHandle.standardOutput.write(d)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

/// Streams one JSON line whenever the frontmost app or the active Space changes (fullscreen apps live
/// in their own Space), plus a light 10-second check for window changes within the same app.
/// Exits when JARVIS closes our stdin, so it never outlives the app.
func watchFrontmost() -> Never {
    var last = ""
    let send = {
        let info = frontmostInfo()
        guard let d = try? JSONSerialization.data(withJSONObject: info, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8), s != last else { return }
        last = s
        emitLine(info)
    }
    let nc = NSWorkspace.shared.notificationCenter
    nc.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { _ in send() }
    nc.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { _ in
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { send() }
    }
    Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { _ in send() }
    DispatchQueue.global().async {
        while FileHandle.standardInput.availableData.count > 0 {}
        exit(0)
    }
    send()
    RunLoop.main.run()
    exit(0)
}

func desktopCommand(_ cmd: String, _ args: [String: Any]) -> [String: Any]? {
    switch cmd {
    case "frontmost": return frontmostInfo()
    case "watch-frontmost": watchFrontmost()
    default: return nil
    }
}
