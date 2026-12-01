// Accessibility automation: read another app's interface (roles, labels, values) and act on specific
// controls through the macOS Accessibility API, which works only after the user enables JARVIS in
// System Settings > Privacy & Security > Accessibility. No synthetic keyboard or mouse events are used.
//
// Elements are addressed by a path from the application element: "w0" (first window) or "m" (menu bar)
// followed by child indexes, e.g. "w0.3.1". Actions re-check the element's role and title before acting
// so a stale path never hits a different control. Password fields are never read or written.
import AppKit
import ApplicationServices
import Foundation

func axAttr(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var v: AnyObject?
    return AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success ? v : nil
}

func axString(_ el: AXUIElement, _ name: String) -> String? {
    guard let v = axAttr(el, name) else { return nil }
    if let s = v as? String { return s.isEmpty ? nil : s }
    if let n = v as? NSNumber { return n.stringValue }
    return nil
}

func axChildren(_ el: AXUIElement) -> [AXUIElement] {
    (axAttr(el, kAXChildrenAttribute) as? [AXUIElement]) ?? []
}

func axActions(_ el: AXUIElement) -> [String] {
    var names: CFArray?
    guard AXUIElementCopyActionNames(el, &names) == .success, let a = names as? [String] else { return [] }
    return a.filter { !$0.hasPrefix("AXScrollTo") && $0 != "AXShowDefaultUI" && $0 != "AXShowAlternateUI" }
}

func isSecure(_ el: AXUIElement) -> Bool {
    axString(el, kAXSubroleAttribute) == "AXSecureTextField" || axString(el, kAXRoleAttribute) == "AXSecureTextField"
}

func axValueSettable(_ el: AXUIElement) -> Bool {
    var ok: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(el, kAXValueAttribute as CFString, &ok) == .success && ok.boolValue
}

func axDescribe(_ el: AXUIElement, path: String, depth: Int) -> [String: Any] {
    let secure = isSecure(el)
    var d: [String: Any] = ["path": path, "depth": depth, "role": axString(el, kAXRoleAttribute) ?? "?"]
    if let s = axString(el, kAXSubroleAttribute) { d["subrole"] = s }
    if let t = axString(el, kAXTitleAttribute) { d["title"] = String(t.prefix(160)) }
    if let t = axString(el, kAXDescriptionAttribute) { d["label"] = String(t.prefix(160)) }
    if let t = axString(el, kAXHelpAttribute) { d["help"] = String(t.prefix(160)) }
    if let t = axString(el, kAXIdentifierAttribute) { d["identifier"] = t }
    if secure { d["value"] = "(password field: not read)" } else if let v = axString(el, kAXValueAttribute) { d["value"] = String(v.prefix(300)) }
    if let e = axAttr(el, kAXEnabledAttribute) as? Bool, !e { d["enabled"] = false }
    if let f = axAttr(el, kAXFocusedAttribute) as? Bool, f { d["focused"] = true }
    let acts = axActions(el)
    if !acts.isEmpty { d["actions"] = acts }
    if axValueSettable(el) && !secure { d["editable"] = true }
    return d
}

func axTarget(_ args: [String: Any]) -> (AXUIElement, NSRunningApplication) {
    let app: NSRunningApplication?
    if let q = args["app"] as? String, !q.isEmpty { app = findApp(q) } else { app = NSWorkspace.shared.frontmostApplication }
    guard let a = app else { fail("That application is not running.") }
    let el = AXUIElementCreateApplication(a.processIdentifier)
    AXUIElementSetMessagingTimeout(el, 3)
    return (el, a)
}

func axResolve(_ root: AXUIElement, _ path: String) -> AXUIElement? {
    var parts = path.split(separator: ".").map(String.init)
    guard let head = parts.first else { return nil }
    parts.removeFirst()
    var el: AXUIElement
    if head == "m" {
        guard let mb = axAttr(root, kAXMenuBarAttribute) else { return nil }
        el = mb as! AXUIElement
    } else if head.hasPrefix("w"), let i = Int(head.dropFirst()) {
        let wins = (axAttr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []
        guard i < wins.count else { return nil }
        el = wins[i]
    } else { return nil }
    for p in parts {
        guard let i = Int(p) else { return nil }
        let c = axChildren(el)
        guard i < c.count else { return nil }
        el = c[i]
    }
    return el
}

func axWindowTitles(_ root: AXUIElement) -> [String] {
    ((axAttr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []).map { axString($0, kAXTitleAttribute) ?? "" }
}

/// The interface tree (windows, optionally the menu bar), flattened, skipping empty layout groups.
func axTree(_ args: [String: Any]) -> [String: Any] {
    guard AXIsProcessTrusted() else { fail("Accessibility permission is off for JARVIS. Enable it in System Settings > Privacy & Security > Accessibility.") }
    let (root, app) = axTarget(args)
    let maxDepth = min((args["depth"] as? Int) ?? 14, 30)
    let maxNodes = min((args["max"] as? Int) ?? 350, 1500)
    let query = (args["query"] as? String)?.lowercased()
    var out: [[String: Any]] = []
    var visited = 0
    func walk(_ el: AXUIElement, _ path: String, _ depth: Int) {
        if out.count >= maxNodes || visited > 6000 { return }
        visited += 1
        let d = axDescribe(el, path: path, depth: depth)
        let informative = d["title"] != nil || d["label"] != nil || d["value"] != nil || d["actions"] != nil || d["editable"] != nil
        if informative {
            if let q = query {
                let hay = [d["title"], d["label"], d["value"], d["help"], d["identifier"]].compactMap { $0 as? String }.joined(separator: " ").lowercased()
                if hay.contains(q) { out.append(d) }
            } else { out.append(d) }
        }
        if depth >= maxDepth { return }
        for (i, c) in axChildren(el).enumerated() { walk(c, "\(path).\(i)", depth + 1) }
    }
    let wins = (axAttr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    for (i, w) in wins.enumerated() { walk(w, "w\(i)", 0) }
    if (args["menus"] as? Bool) == true, let mb = axAttr(root, kAXMenuBarAttribute) { walk(mb as! AXUIElement, "m", 0) }
    return ["app": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "windows": axWindowTitles(root), "elements": out, "truncated": out.count >= maxNodes]
}

/// One action on one element, verified: the element must still match `expect`, and the result is read back.
func axAct(_ args: [String: Any]) -> [String: Any] {
    guard AXIsProcessTrusted() else { fail("Accessibility permission is off for JARVIS. Enable it in System Settings > Privacy & Security > Accessibility.") }
    let (root, app) = axTarget(args)
    guard let path = args["path"] as? String, let el = axResolve(root, path) else { fail("That element is no longer on screen. Inspect the app again.") }
    let before = axDescribe(el, path: path, depth: 0)
    if let role = args["expectRole"] as? String, role != (before["role"] as? String) { fail("The element at \(path) changed (now \(before["role"] ?? "?")). Inspect the app again.") }
    if let name = args["expectName"] as? String, !name.isEmpty {
        let names = [before["title"], before["label"], before["value"]].compactMap { $0 as? String }
        if !names.contains(where: { $0 == name }) { fail("The element at \(path) is no longer “\(name)”. Inspect the app again.") }
    }
    let action = (args["action"] as? String) ?? "press"
    var err: AXError = .success
    switch action {
    case "set-value":
        if isSecure(el) { fail("JARVIS does not type into password fields.") }
        guard axValueSettable(el) else { fail("That element cannot be edited.") }
        let value = (args["value"] as? String) ?? ""
        err = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, value as CFTypeRef)
    case "focus":
        err = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    case "press", "show-menu", "increment", "decrement", "confirm", "cancel", "pick", "raise":
        let name = ["press": kAXPressAction, "show-menu": kAXShowMenuAction, "increment": kAXIncrementAction, "decrement": kAXDecrementAction,
                    "confirm": kAXConfirmAction, "cancel": kAXCancelAction, "pick": kAXPickAction, "raise": kAXRaiseAction][action]!
        guard axActions(el).contains(name) else { fail("That element does not support “\(action)” (it supports: \(axActions(el).joined(separator: ", ")))." ) }
        err = AXUIElementPerformAction(el, name as CFString)
    default: fail("Unknown action \(action).")
    }
    if err != .success { fail("macOS rejected the action (AXError \(err.rawValue)).") }
    Thread.sleep(forTimeInterval: 0.5)
    let after = axResolve(root, path).map { axDescribe($0, path: path, depth: 0) }
    return ["app": app.localizedName ?? "", "before": before, "after": after as Any? ?? NSNull(), "windows": axWindowTitles(root)]
}

/// Choose a menu item by its titles, e.g. ["File", "New Window"], verifying each step exists.
func axMenu(_ args: [String: Any]) -> [String: Any] {
    guard AXIsProcessTrusted() else { fail("Accessibility permission is off for JARVIS. Enable it in System Settings > Privacy & Security > Accessibility.") }
    let (root, app) = axTarget(args)
    guard let titles = args["menu"] as? [String], !titles.isEmpty, let mbObj = axAttr(root, kAXMenuBarAttribute) else { fail("menu is required") }
    var el = mbObj as! AXUIElement
    for (n, t) in titles.enumerated() {
        // Menu bar items hold one AXMenu child, which holds the items.
        var candidates = axChildren(el)
        if candidates.count == 1, axString(candidates[0], kAXRoleAttribute) == "AXMenu" { candidates = axChildren(candidates[0]) }
        guard let next = candidates.first(where: { (axString($0, kAXTitleAttribute) ?? "").lowercased() == t.lowercased() }) else {
            let have = candidates.compactMap { axString($0, kAXTitleAttribute) }.filter { !$0.isEmpty }
            fail("No menu item “\(t)” in \(app.localizedName ?? "the app"). Available: \(have.prefix(30).joined(separator: ", ")).")
        }
        if n == titles.count - 1 {
            if let e = axAttr(next, kAXEnabledAttribute) as? Bool, !e { fail("“\(t)” is disabled right now.") }
            let r = AXUIElementPerformAction(next, kAXPressAction as CFString)
            if r != .success { fail("macOS rejected the menu action (AXError \(r.rawValue)).") }
        } else {
            el = next
            if let sub = axChildren(next).first { el = sub }
        }
    }
    Thread.sleep(forTimeInterval: 0.5)
    return ["app": app.localizedName ?? "", "chose": titles, "windows": axWindowTitles(root)]
}

func accessibilityCommand(_ cmd: String, _ args: [String: Any]) -> [String: Any]? {
    switch cmd {
    case "ax-tree": return axTree(args)
    case "ax-act": return axAct(args)
    case "ax-menu": return axMenu(args)
    case "ax-trusted": return ["trusted": AXIsProcessTrusted()]
    default: return nil
    }
}
