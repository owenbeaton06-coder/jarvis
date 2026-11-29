// jarvis-native: tiny JSON CLI bridging JARVIS to macOS frameworks.
//   jarvis-native <command> ['<json args>']  ->  JSON on stdout, exit 0 | {"error": "..."} exit 1
// Commands: access, request-access, calendars, events, create-event, update-event, reminders,
//           create-reminder, complete-reminder, pdf-text
import AppKit
import EventKit
import Foundation
import PDFKit

let store = EKEventStore()
let iso: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f
}()
let isoFrac: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
}()

func parseDate(_ s: Any?) -> Date? {
    guard let s = s as? String else { return nil }
    if let d = iso.date(from: s) ?? isoFrac.date(from: s) { return d }
    // Accept local "YYYY-MM-DDTHH:MM[:SS]" and "YYYY-MM-DD" without offset.
    let df = DateFormatter()
    df.locale = Locale(identifier: "en_US_POSIX")
    df.timeZone = TimeZone.current
    for fmt in ["yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd HH:mm", "yyyy-MM-dd"] {
        df.dateFormat = fmt
        if let d = df.date(from: s) { return d }
    }
    return nil
}

func emit(_ obj: Any) -> Never {
    let data = try! JSONSerialization.data(withJSONObject: obj, options: [])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    exit(0)
}

func fail(_ msg: String) -> Never {
    let data = try! JSONSerialization.data(withJSONObject: ["error": msg], options: [])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    exit(1)
}

func statusString(_ type: EKEntityType) -> String {
    switch EKEventStore.authorizationStatus(for: type) {
    case .fullAccess, .authorized: return "granted"
    case .writeOnly: return "write-only"
    case .denied, .restricted: return "denied"
    case .notDetermined: return "unknown"
    @unknown default: return "unknown"
    }
}

func requireAccess(_ type: EKEntityType) {
    let s = statusString(type)
    if s != "granted" {
        fail(type == .event
            ? "Calendar access is \(s). Grant it in System Settings > Privacy & Security > Calendars."
            : "Reminders access is \(s). Grant it in System Settings > Privacy & Security > Reminders.")
    }
}

func request(_ type: EKEntityType) {
    let sem = DispatchSemaphore(value: 0)
    let done: (Bool, Error?) -> Void = { _, _ in sem.signal() }
    if type == .event { store.requestFullAccessToEvents(completion: done) } else { store.requestFullAccessToReminders(completion: done) }
    _ = sem.wait(timeout: .now() + 120)
}

func eventJSON(_ e: EKEvent) -> [String: Any] {
    return [
        "id": e.calendarItemIdentifier + "|" + iso.string(from: e.startDate),
        "title": e.title ?? "(untitled)",
        "start": iso.string(from: e.startDate),
        "end": iso.string(from: e.endDate),
        "allDay": e.isAllDay,
        "location": e.location as Any? ?? NSNull(),
        "calendar": e.calendar?.title ?? "",
        "notes": e.notes as Any? ?? NSNull(),
    ]
}

func reminderJSON(_ r: EKReminder) -> [String: Any] {
    var due: Any = NSNull()
    if let c = r.dueDateComponents, let d = Calendar.current.date(from: c) { due = iso.string(from: d) }
    return [
        "id": r.calendarItemIdentifier,
        "title": r.title ?? "(untitled)",
        "dueAt": due,
        "completed": r.isCompleted,
        "list": r.calendar?.title ?? "",
        "notes": r.notes as Any? ?? NSNull(),
    ]
}

let argv = CommandLine.arguments
guard argv.count >= 2 else { fail("usage: jarvis-native <command> [json]") }
let cmd = argv[1]
var args: [String: Any] = [:]
if argv.count >= 3, let d = argv[2].data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] { args = o }

switch cmd {
case "access":
    emit(["calendar": statusString(.event), "reminders": statusString(.reminder)])

case "request-access":
    if statusString(.event) == "unknown" { request(.event) }
    if statusString(.reminder) == "unknown" { request(.reminder) }
    emit(["calendar": statusString(.event), "reminders": statusString(.reminder)])

case "calendars":
    requireAccess(.event)
    let ev = store.calendars(for: .event).filter { $0.allowsContentModifications }.map { ["title": $0.title, "source": $0.source.title] }
    let def = store.defaultCalendarForNewEvents?.title ?? ""
    var rem: [[String: String]] = []
    if statusString(.reminder) == "granted" { rem = store.calendars(for: .reminder).map { ["title": $0.title, "source": $0.source.title] } }
    emit(["eventCalendars": ev, "defaultEventCalendar": def, "reminderLists": rem])

case "events":
    requireAccess(.event)
    let start = parseDate(args["start"]) ?? Calendar.current.startOfDay(for: Date())
    let end = parseDate(args["end"]) ?? start.addingTimeInterval(86400)
    let pred = store.predicateForEvents(withStart: start, end: end, calendars: nil)
    let events = store.events(matching: pred).sorted { $0.startDate < $1.startDate }.map(eventJSON)
    emit(["events": events])

case "create-event":
    requireAccess(.event)
    guard let title = args["title"] as? String, !title.isEmpty else { fail("title is required") }
    guard let start = parseDate(args["start"]) else { fail("start must be an ISO-8601 date-time") }
    let allDay = (args["allDay"] as? Bool) ?? false
    let end = parseDate(args["end"]) ?? start.addingTimeInterval(allDay ? 86400 : 3600)
    if end < start { fail("end is before start") }
    let e = EKEvent(eventStore: store)
    e.title = title
    e.startDate = start
    e.endDate = end
    e.isAllDay = allDay
    if let loc = args["location"] as? String { e.location = loc }
    if let notes = args["notes"] as? String { e.notes = notes }
    if let calName = args["calendar"] as? String, let cal = store.calendars(for: .event).first(where: { $0.title == calName && $0.allowsContentModifications }) {
        e.calendar = cal
    } else {
        guard let def = store.defaultCalendarForNewEvents else { fail("No writable default calendar is configured") }
        e.calendar = def
    }
    if let mins = args["alertMinutes"] as? Int { e.addAlarm(EKAlarm(relativeOffset: TimeInterval(-60 * mins))) }
    do { try store.save(e, span: .thisEvent, commit: true) } catch { fail("Could not save event: \(error.localizedDescription)") }
    emit(["event": eventJSON(e)])

case "update-event":
    // id is "<calendarItemIdentifier>|<occurrence start>" as produced by eventJSON; edits that one occurrence.
    requireAccess(.event)
    guard let ref = args["id"] as? String, !ref.isEmpty else { fail("id is required") }
    let parts = ref.components(separatedBy: "|")
    var target: EKEvent? = nil
    if parts.count > 1, let occ = parseDate(parts[1]) {
        let pred = store.predicateForEvents(withStart: occ.addingTimeInterval(-60), end: occ.addingTimeInterval(2 * 86400), calendars: nil)
        target = store.events(matching: pred).first { $0.calendarItemIdentifier == parts[0] && abs($0.startDate.timeIntervalSince(occ)) < 1 }
    }
    if target == nil { target = store.calendarItem(withIdentifier: parts[0]) as? EKEvent }
    guard let e = target else { fail("That event no longer exists.") }
    guard e.calendar.allowsContentModifications else { fail("The \"\(e.calendar.title)\" calendar is read-only.") }
    let duration = e.endDate.timeIntervalSince(e.startDate)
    if let t = args["title"] as? String, !t.isEmpty { e.title = t }
    if let ad = args["allDay"] as? Bool { e.isAllDay = ad }
    if args["start"] != nil {
        guard let d = parseDate(args["start"]) else { fail("start must be an ISO-8601 date-time") }
        e.startDate = d
        if args["end"] == nil { e.endDate = d.addingTimeInterval(duration) }
    }
    if args["end"] != nil {
        guard let d = parseDate(args["end"]) else { fail("end must be an ISO-8601 date-time") }
        e.endDate = d
    }
    if e.endDate < e.startDate { fail("end is before start") }
    if let loc = args["location"] as? String { e.location = loc.isEmpty ? nil : loc }
    if let notes = args["notes"] as? String { e.notes = notes.isEmpty ? nil : notes }
    do { try store.save(e, span: .thisEvent, commit: true) } catch { fail("Could not update event: \(error.localizedDescription)") }
    emit(["event": eventJSON(e)])

case "reminders":
    requireAccess(.reminder)
    let includeCompleted = (args["includeCompleted"] as? Bool) ?? false
    let pred = includeCompleted
        ? store.predicateForReminders(in: nil)
        : store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil)
    let sem = DispatchSemaphore(value: 0)
    var out: [[String: Any]] = []
    store.fetchReminders(matching: pred) { rs in
        out = (rs ?? []).map(reminderJSON)
        sem.signal()
    }
    _ = sem.wait(timeout: .now() + 30)
    emit(["reminders": out])

case "create-reminder":
    requireAccess(.reminder)
    guard let title = args["title"] as? String, !title.isEmpty else { fail("title is required") }
    let r = EKReminder(eventStore: store)
    r.title = title
    if let notes = args["notes"] as? String { r.notes = notes }
    if let listName = args["list"] as? String, let cal = store.calendars(for: .reminder).first(where: { $0.title == listName }) {
        r.calendar = cal
    } else {
        guard let def = store.defaultCalendarForNewReminders() else { fail("No default Reminders list is configured") }
        r.calendar = def
    }
    if let due = parseDate(args["dueAt"]) {
        r.dueDateComponents = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .timeZone], from: due)
        r.addAlarm(EKAlarm(absoluteDate: due))
    }
    do { try store.save(r, commit: true) } catch { fail("Could not save reminder: \(error.localizedDescription)") }
    emit(["reminder": reminderJSON(r)])

case "complete-reminder":
    requireAccess(.reminder)
    guard let id = args["id"] as? String, let item = store.calendarItem(withIdentifier: id) as? EKReminder else { fail("reminder not found") }
    item.isCompleted = (args["completed"] as? Bool) ?? true
    do { try store.save(item, commit: true) } catch { fail("Could not update reminder: \(error.localizedDescription)") }
    emit(["reminder": reminderJSON(item)])

case "running-apps":
    // Regular (Dock) applications only; no special permission is required.
    let apps = NSWorkspace.shared.runningApplications
        .filter { $0.activationPolicy == .regular }
        .map { app -> [String: Any] in
            [
                "name": app.localizedName ?? "?",
                "bundleId": app.bundleIdentifier ?? "",
                "pid": Int(app.processIdentifier),
                "active": app.isActive,
                "hidden": app.isHidden,
                "launchedAt": app.launchDate.map { iso.string(from: $0) } ?? NSNull(),
            ]
        }
    emit(["apps": apps])

case "pdf-text":
    guard let path = args["path"] as? String else { fail("path is required") }
    guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else { fail("Could not open PDF") }
    var text = ""
    for i in 0..<doc.pageCount {
        if let p = doc.page(at: i), let s = p.string { text += "\n\n--- Page \(i + 1) ---\n" + s }
    }
    emit(["pages": doc.pageCount, "text": text])

default:
    fail("unknown command \(cmd)")
}
