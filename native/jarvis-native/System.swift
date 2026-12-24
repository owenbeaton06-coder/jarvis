// System control: audio, displays, Wi-Fi, Bluetooth, appearance, applications and privacy status,
// through public Apple frameworks only (CoreAudio, CoreGraphics, CoreWLAN, IOBluetooth, CoreBluetooth,
// CoreLocation, AppKit). Nothing here changes privacy settings; it only reports them.
import AppKit
import AudioToolbox
import CoreAudio
import CoreBluetooth
import CoreLocation
import CoreWLAN
import Foundation
import IOBluetooth

// MARK: Audio (CoreAudio)

func audioAddr(_ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

func audioDeviceIDs() -> [AudioDeviceID] {
    var addr = audioAddr(kAudioHardwarePropertyDevices)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size) == noErr else { return [] }
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids) == noErr else { return [] }
    return ids
}

func audioString(_ id: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String? {
    var addr = audioAddr(sel)
    var value: Unmanaged<CFString>? = nil
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &value) == noErr, let v = value else { return nil }
    return v.takeRetainedValue() as String
}

func hasStreams(_ id: AudioDeviceID, input: Bool) -> Bool {
    var addr = audioAddr(kAudioDevicePropertyStreams, input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput)
    var size: UInt32 = 0
    return AudioObjectGetPropertyDataSize(id, &addr, 0, nil, &size) == noErr && size > 0
}

func defaultDevice(input: Bool) -> AudioDeviceID {
    var addr = audioAddr(input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice)
    var id = AudioDeviceID(0)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &id)
    return id
}

func transport(_ id: AudioDeviceID) -> String {
    var addr = audioAddr(kAudioDevicePropertyTransportType)
    var t: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &t) == noErr else { return "unknown" }
    switch t {
    case kAudioDeviceTransportTypeBuiltIn: return "built-in"
    case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return "bluetooth"
    case kAudioDeviceTransportTypeUSB: return "usb"
    case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort: return "display"
    case kAudioDeviceTransportTypeAirPlay: return "airplay"
    case kAudioDeviceTransportTypeAggregate, kAudioDeviceTransportTypeAutoAggregate: return "aggregate"
    case kAudioDeviceTransportTypeVirtual: return "virtual"
    case kAudioDeviceTransportTypeThunderbolt: return "thunderbolt"
    default: return "other"
    }
}

func volume(_ id: AudioDeviceID, input: Bool) -> Float? {
    var addr = audioAddr(kAudioHardwareServiceDeviceProperty_VirtualMainVolume, input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput)
    guard AudioObjectHasProperty(id, &addr) else { return nil }
    var v: Float32 = 0
    var size = UInt32(MemoryLayout<Float32>.size)
    return AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &v) == noErr ? v : nil
}

func muted(_ id: AudioDeviceID, input: Bool) -> Bool? {
    var addr = audioAddr(kAudioDevicePropertyMute, input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput)
    guard AudioObjectHasProperty(id, &addr) else { return nil }
    var v: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    return AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &v) == noErr ? v != 0 : nil
}

func settable(_ id: AudioDeviceID, _ addr: inout AudioObjectPropertyAddress) -> Bool {
    var ok: DarwinBoolean = false
    return AudioObjectHasProperty(id, &addr) && AudioObjectIsPropertySettable(id, &addr, &ok) == noErr && ok.boolValue
}

func deviceJSON(_ id: AudioDeviceID, input: Bool) -> [String: Any] {
    var vAddr = audioAddr(kAudioHardwareServiceDeviceProperty_VirtualMainVolume, input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput)
    return [
        "uid": audioString(id, kAudioDevicePropertyDeviceUID) ?? "",
        "name": audioString(id, kAudioObjectPropertyName) ?? "?",
        "transport": transport(id),
        "volume": volume(id, input: input).map { Int(($0 * 100).rounded()) } as Any? ?? NSNull(),
        "muted": muted(id, input: input) as Any? ?? NSNull(),
        "volumeSettable": settable(id, &vAddr),
    ]
}

func audioStatus() -> [String: Any] {
    let ids = audioDeviceIDs()
    let out = defaultDevice(input: false), inp = defaultDevice(input: true)
    return [
        "output": ids.contains(out) ? deviceJSON(out, input: false) : NSNull(),
        "input": ids.contains(inp) ? deviceJSON(inp, input: true) : NSNull(),
        "outputs": ids.filter { hasStreams($0, input: false) }.map { deviceJSON($0, input: false) },
        "inputs": ids.filter { hasStreams($0, input: true) }.map { deviceJSON($0, input: true) },
    ]
}

func findAudioDevice(_ query: String, input: Bool) -> AudioDeviceID? {
    let list = audioDeviceIDs().filter { hasStreams($0, input: input) }
    if let exact = list.first(where: { audioString($0, kAudioDevicePropertyDeviceUID) == query }) { return exact }
    let q = query.lowercased()
    return list.first(where: { (audioString($0, kAudioObjectPropertyName) ?? "").lowercased() == q })
        ?? list.first(where: { (audioString($0, kAudioObjectPropertyName) ?? "").lowercased().contains(q) })
}

func setAudio(_ args: [String: Any]) -> [String: Any] {
    let input = (args["direction"] as? String) == "input"
    if let dev = args["device"] as? String {
        guard let id = findAudioDevice(dev, input: input) else { fail("No \(input ? "input" : "output") device matches “\(dev)”.") }
        var addr = audioAddr(input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice)
        var v = id
        let st = AudioObjectSetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, UInt32(MemoryLayout<AudioDeviceID>.size), &v)
        if st != noErr { fail("macOS refused to switch the \(input ? "input" : "output") device (error \(st)).") }
    }
    let id = defaultDevice(input: input)
    let scope = input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput
    if let level = args["level"] as? Double {
        var addr = audioAddr(kAudioHardwareServiceDeviceProperty_VirtualMainVolume, scope)
        guard settable(id, &addr) else { fail("The current \(input ? "input" : "output") device (\(audioString(id, kAudioObjectPropertyName) ?? "?")) does not allow its volume to be set by software.") }
        var v = Float32(max(0, min(100, level)) / 100)
        let st = AudioObjectSetPropertyData(id, &addr, 0, nil, UInt32(MemoryLayout<Float32>.size), &v)
        if st != noErr { fail("Could not set the volume (error \(st)).") }
    }
    if let m = args["mute"] as? Bool {
        var addr = audioAddr(kAudioDevicePropertyMute, scope)
        guard settable(id, &addr) else { fail("The current \(input ? "input" : "output") device cannot be muted by software.") }
        var v: UInt32 = m ? 1 : 0
        let st = AudioObjectSetPropertyData(id, &addr, 0, nil, UInt32(MemoryLayout<UInt32>.size), &v)
        if st != noErr { fail("Could not change mute (error \(st)).") }
    }
    // Read back: the reported state is what macOS now has, not what was requested.
    return ["device": deviceJSON(defaultDevice(input: input), input: input)]
}

// MARK: Displays and appearance

func displays() -> [[String: Any]] {
    NSScreen.screens.map { s -> [String: Any] in
        let id = (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
        let mode = CGDisplayCopyDisplayMode(id)
        return [
            "id": Int(id),
            "name": s.localizedName,
            "builtIn": CGDisplayIsBuiltin(id) != 0,
            "main": CGDisplayIsMain(id) != 0,
            "points": ["width": Int(s.frame.width), "height": Int(s.frame.height)],
            "pixels": ["width": mode?.pixelWidth ?? 0, "height": mode?.pixelHeight ?? 0],
            "scale": s.backingScaleFactor,
            "refreshHz": mode.map { Int($0.refreshRate.rounded()) } ?? 0,
            "mirrored": CGDisplayIsInMirrorSet(id) != 0,
            "hdr": s.maximumPotentialExtendedDynamicRangeColorComponentValue > 1.0,
        ]
    }
}

func appearance() -> [String: Any] {
    let g = UserDefaults.standard.persistentDomain(forName: UserDefaults.globalDomain) ?? [:]
    let auto = (g["AppleInterfaceStyleSwitchesAutomatically"] as? Bool) ?? false
    let dark = NSApplication.shared.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    return ["mode": dark ? "dark" : "light", "automatic": auto]
}

// MARK: Wi-Fi (CoreWLAN)

func locationStatus() -> String {
    switch CLLocationManager().authorizationStatus {
    case .authorizedAlways, .authorized: return "granted"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "unknown"
    @unknown default: return "unknown"
    }
}

func wifi() -> [String: Any] {
    guard let i = CWWiFiClient.shared().interface() else { return ["present": false] }
    let on = i.powerOn()
    let ssid = i.ssid()
    let band: String
    switch i.wlanChannel()?.channelBand {
    case .band2GHz: band = "2.4 GHz"
    case .band5GHz: band = "5 GHz"
    case .band6GHz: band = "6 GHz"
    default: band = ""
    }
    return [
        "present": true,
        "interface": i.interfaceName ?? "",
        "power": on,
        "connected": on && i.wlanChannel() != nil,
        // macOS hides network names from apps without Location permission.
        "ssid": ssid as Any? ?? NSNull(),
        "ssidHidden": ssid == nil && on && i.wlanChannel() != nil,
        "rssi": on ? i.rssiValue() : 0,
        "noise": on ? i.noiseMeasurement() : 0,
        "txRateMbps": on ? i.transmitRate() : 0,
        "channel": i.wlanChannel()?.channelNumber ?? 0,
        "band": band,
        "location": locationStatus(),
    ]
}

func setWifiPower(_ on: Bool) -> [String: Any] {
    guard let i = CWWiFiClient.shared().interface() else { fail("This Mac has no Wi-Fi interface.") }
    do { try i.setPower(on) } catch { fail("macOS refused to turn Wi-Fi \(on ? "on" : "off"): \(error.localizedDescription)") }
    Thread.sleep(forTimeInterval: 0.6)
    return wifi()
}

/// Asks macOS for Location permission (needed only to read the Wi-Fi network name), waiting for the answer.
final class LocationAsker: NSObject, CLLocationManagerDelegate {
    let m = CLLocationManager()
    var done = false
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus != .notDetermined { done = true }
    }
}

func requestLocation() -> [String: Any] {
    let a = LocationAsker()
    a.m.delegate = a
    if a.m.authorizationStatus == .notDetermined {
        a.m.requestWhenInUseAuthorization()
        let until = Date().addingTimeInterval(120)
        while !a.done && Date() < until { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
    }
    return ["location": locationStatus()]
}

// MARK: Bluetooth (IOBluetooth for classic devices; CoreBluetooth for the permission state)

func bluetoothAuth() -> String {
    switch CBManager.authorization {
    case .allowedAlways: return "granted"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "unknown"
    @unknown default: return "unknown"
    }
}

func btKind(_ d: IOBluetoothDevice) -> String {
    switch Int(d.deviceClassMajor) {
    case kBluetoothDeviceClassMajorAudio: return "audio"
    case kBluetoothDeviceClassMajorPeripheral: return "input"
    case kBluetoothDeviceClassMajorPhone: return "phone"
    case kBluetoothDeviceClassMajorComputer: return "computer"
    case kBluetoothDeviceClassMajorWearable: return "wearable"
    default: return "other"
    }
}

func btJSON(_ d: IOBluetoothDevice) -> [String: Any] {
    ["name": d.name ?? d.addressString ?? "?", "address": d.addressString ?? "", "connected": d.isConnected(), "paired": d.isPaired(), "kind": btKind(d)]
}

final class Inquiry: NSObject, IOBluetoothDeviceInquiryDelegate {
    var found: [IOBluetoothDevice] = []
    var complete = false
    func deviceInquiryDeviceFound(_ sender: IOBluetoothDeviceInquiry!, device: IOBluetoothDevice!) { if let d = device { found.append(d) } }
    func deviceInquiryComplete(_ sender: IOBluetoothDeviceInquiry!, error: IOReturn, aborted: Bool) { complete = true }
}

func bluetooth(discover: Bool) -> [String: Any] {
    let auth = bluetoothAuth()
    // Touching IOBluetooth while undetermined would show the prompt; only callers acting on a user
    // request pass through here (the status view reports auth alone).
    if auth == "denied" || auth == "restricted" { return ["authorization": auth, "power": NSNull(), "devices": []] }
    let host = IOBluetoothHostController.default()
    let on = host?.powerState == kBluetoothHCIPowerStateON
    let paired = (IOBluetoothDevice.pairedDevices() as? [IOBluetoothDevice]) ?? []
    var nearby: [[String: Any]] = []
    if discover && on {
        let inq = Inquiry()
        if let i = IOBluetoothDeviceInquiry(delegate: inq) {
            i.inquiryLength = 6
            i.updateNewDeviceNames = true
            if i.start() == kIOReturnSuccess {
                let until = Date().addingTimeInterval(10)
                while !inq.complete && Date() < until { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
                i.stop()
            }
        }
        let known = Set(paired.compactMap { $0.addressString })
        nearby = inq.found.filter { !known.contains($0.addressString ?? "") }.map(btJSON)
    }
    return ["authorization": bluetoothAuth(), "power": on, "controller": host?.nameAsString() ?? "", "devices": paired.map(btJSON), "nearby": nearby]
}

func bluetoothConnect(_ query: String, connect: Bool) -> [String: Any] {
    let paired = (IOBluetoothDevice.pairedDevices() as? [IOBluetoothDevice]) ?? []
    let q = query.lowercased()
    guard let d = paired.first(where: { ($0.addressString ?? "").lowercased() == q }) ?? paired.first(where: { ($0.name ?? "").lowercased() == q }) ?? paired.first(where: { ($0.name ?? "").lowercased().contains(q) })
    else { fail("No paired Bluetooth device matches “\(query)”. New devices must be paired in System Settings > Bluetooth first.") }
    let st = connect ? d.openConnection() : d.closeConnection()
    if st != kIOReturnSuccess { fail("\(d.name ?? "The device") did not \(connect ? "connect" : "disconnect") (IOReturn \(st)). It may be off, out of range, or connected to another device.") }
    let until = Date().addingTimeInterval(4)
    while d.isConnected() != connect && Date() < until { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
    return ["device": btJSON(d), "verified": d.isConnected() == connect]
}

// MARK: Applications

func findApp(_ q: String) -> NSRunningApplication? {
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    let l = q.lowercased()
    return apps.first(where: { $0.bundleIdentifier?.lowercased() == l }) ?? apps.first(where: { $0.localizedName?.lowercased() == l })
        ?? apps.first(where: { ($0.localizedName ?? "").lowercased().contains(l) })
}

func activateApp(_ q: String) -> [String: Any] {
    guard let a = findApp(q) else { fail("“\(q)” is not running.") }
    a.unhide()
    a.activate()
    Thread.sleep(forTimeInterval: 0.4)
    return ["name": a.localizedName ?? q, "bundleId": a.bundleIdentifier ?? "", "active": a.isActive]
}

/// Asks the app to quit normally (like ⌘Q): it can still show its own "save changes?" dialog. Never force-quits.
func quitApp(_ q: String) -> [String: Any] {
    guard let a = findApp(q) else { fail("“\(q)” is not running.") }
    let name = a.localizedName ?? q
    guard a.terminate() else { fail("\(name) did not accept the quit request.") }
    let until = Date().addingTimeInterval(6)
    while !a.isTerminated && Date() < until { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
    return ["name": name, "quit": a.isTerminated]
}

// MARK: Privacy status (read-only; nothing here grants anything)

func automationStatus(_ bundleId: String) -> String {
    let target = NSAppleEventDescriptor(bundleIdentifier: bundleId)
    let st = AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, false)
    switch st {
    case noErr: return "granted"
    case OSStatus(errAEEventNotPermitted): return "denied"
    case OSStatus(errAEEventWouldRequireUserConsent): return "unknown"
    case OSStatus(procNotFound): return "not-running"
    default: return "error \(st)"
    }
}

func privacy() -> [String: Any] {
    [
        "accessibility": AXIsProcessTrusted() ? "granted" : "denied",
        "screen": CGPreflightScreenCaptureAccess() ? "granted" : "denied",
        "bluetooth": bluetoothAuth(),
        "location": locationStatus(),
        "automationSystemEvents": automationStatus("com.apple.systemevents"),
    ]
}

/// Disk bytes per process, from the kernel's own counters. Processes macOS does not let us read are left out.
private func diskIo() -> [String: Any] {
    var pids = [pid_t](repeating: 0, count: 8192)
    let n = proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size))
    var out: [String: Any] = [:]
    for pid in pids.prefix(Int(max(0, n))) where pid > 0 {
        var info = rusage_info_v4()
        let ok = withUnsafeMutablePointer(to: &info) { p in
            p.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
        }
        if ok == 0 { out[String(pid)] = ["read": info.ri_diskio_bytesread, "written": info.ri_diskio_byteswritten] }
    }
    return ["processes": out]
}

/// Dispatch for the commands in this file; nil = not a system command.
func systemCommand(_ cmd: String, _ args: [String: Any]) -> [String: Any]? {
    switch cmd {
    case "audio": return audioStatus()
    case "disk-io": return diskIo()
    case "audio-set": return setAudio(args)
    case "displays": return ["displays": displays()]
    case "appearance": return appearance()
    case "wifi": return wifi()
    case "wifi-power": return setWifiPower((args["on"] as? Bool) ?? true)
    case "request-location": return requestLocation()
    case "bluetooth": return bluetooth(discover: (args["discover"] as? Bool) ?? false)
    case "bluetooth-auth": return ["authorization": bluetoothAuth()]
    case "bluetooth-connect": return bluetoothConnect((args["device"] as? String) ?? "", connect: (args["connect"] as? Bool) ?? true)
    case "app-activate": return activateApp((args["app"] as? String) ?? "")
    case "app-quit": return quitApp((args["app"] as? String) ?? "")
    case "privacy": return privacy()
    default: return nil
    }
}
