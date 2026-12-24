// jarvis-native: tiny JSON CLI bridging JARVIS to macOS frameworks.
//   jarvis-native <command> ['<json args>']  ->  JSON on stdout, exit 0 | {"error": "..."} exit 1
// Commands: access, request-access, calendars, events, create-event, update-event, reminders,
//           create-reminder, complete-reminder, pdf-text, plus System.swift and Accessibility.swift
import AppKit
import EventKit
import Foundation
import PDFKit
import Vision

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
    case .denied: return "denied"
    // Restricted = blocked by Screen Time or a device-management profile; the user cannot grant it here.
    case .restricted: return "restricted"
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

/// Shows macOS's own permission prompt (full access: JARVIS reads and edits events) and waits for the answer.
/// macOS only prompts while the status is "not determined"; after a decision, changes happen in System Settings.
/// Returns an error message if macOS refused to ask (for example a missing usage description).
func request(_ type: EKEntityType) -> String? {
    let sem = DispatchSemaphore(value: 0)
    var failure: String? = nil
    let done: (Bool, Error?) -> Void = { _, err in
        if let err = err { failure = err.localizedDescription }
        sem.signal()
    }
    if type == .event { store.requestFullAccessToEvents(completion: done) } else { store.requestFullAccessToReminders(completion: done) }
    if sem.wait(timeout: .now() + 170) == .timedOut { return "No answer to the permission prompt." }
    return failure
}

func calendarType(_ c: EKCalendar?) -> String {
    switch c?.type {
    case .local: return "local"
    case .calDAV: return "caldav"
    case .exchange: return "exchange"
    case .subscription: return "subscription"
    case .birthday: return "birthday"
    default: return "unknown"
    }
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
        "recurring": e.hasRecurrenceRules || e.isDetached,
        "writable": e.calendar?.allowsContentModifications ?? false,
        "calendarType": calendarType(e.calendar),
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

if let out = systemCommand(cmd, args) ?? accessibilityCommand(cmd, args) ?? desktopCommand(cmd, args) ?? mediaCommand(cmd, args) ?? renderCommand(cmd, args) ?? looksCommand(cmd, args) ?? hockeyCommand(cmd, args) { emit(out) }

switch cmd {
case "access":
    emit(["calendar": statusString(.event), "reminders": statusString(.reminder)])

case "request-access":
    // {"which": "calendar" | "reminders"}; both when omitted. Only asks when macOS has not decided yet.
    let which = args["which"] as? String
    var prompted: [String] = []
    var errors: [String: String] = [:]
    if which != "reminders" && statusString(.event) == "unknown" {
        prompted.append("calendar")
        if let e = request(.event) { errors["calendar"] = e }
    }
    if which != "calendar" && statusString(.reminder) == "unknown" {
        prompted.append("reminders")
        if let e = request(.reminder) { errors["reminders"] = e }
    }
    emit(["calendar": statusString(.event), "reminders": statusString(.reminder), "prompted": prompted, "errors": errors])

case "verify":
    // Proves access works (not just that it is recorded as granted): list calendars, read the next 7 days.
    var out: [String: Any] = ["calendar": statusString(.event), "reminders": statusString(.reminder)]
    if statusString(.event) == "granted" {
        let cals = store.calendars(for: .event)
        let now = Date()
        let events = store.events(matching: store.predicateForEvents(withStart: now, end: now.addingTimeInterval(7 * 86400), calendars: nil))
        out["calendars"] = cals.count
        out["writableCalendars"] = cals.filter { $0.allowsContentModifications }.count
        out["events7d"] = events.count
        out["defaultCalendar"] = store.defaultCalendarForNewEvents?.title ?? NSNull()
    }
    if statusString(.reminder) == "granted" { out["reminderLists"] = store.calendars(for: .reminder).count }
    emit(out)

case "calendars":
    requireAccess(.event)
    let ev = store.calendars(for: .event).filter { $0.allowsContentModifications }.map { ["title": $0.title, "source": $0.source.title] }
    let def = store.defaultCalendarForNewEvents?.title ?? ""
    var rem: [[String: String]] = []
    if statusString(.reminder) == "granted" { rem = store.calendars(for: .reminder).map { ["title": $0.title, "source": $0.source.title] } }
    let all = store.calendars(for: .event).map { ["id": $0.calendarIdentifier, "title": $0.title, "source": $0.source.title, "type": calendarType($0), "writable": $0.allowsContentModifications] as [String: Any] }
    emit(["eventCalendars": ev, "defaultEventCalendar": def, "reminderLists": rem, "allEventCalendars": all])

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
    // Optional repetition {"frequency": "daily"|"weekly", "count": n} (used by the deletion self-test).
    if let rep = args["repeat"] as? [String: Any], let n = rep["count"] as? Int, n > 1 {
        let f: EKRecurrenceFrequency = (rep["frequency"] as? String) == "weekly" ? .weekly : .daily
        e.addRecurrenceRule(EKRecurrenceRule(recurrenceWith: f, interval: 1, end: EKRecurrenceEnd(occurrenceCount: n)))
    }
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

case "delete-event":
    // Removes an event the user approved deleting. id = "<calendarItemIdentifier>|<occurrence start>".
    // span: "occurrence" (default; only that date of a repeating event), "future" (that date onward)
    // or "series" (every occurrence). Never widens the span on its own. Verifies the removal.
    requireAccess(.event)
    guard let ref = args["id"] as? String, !ref.isEmpty else { fail("id is required") }
    let span = (args["span"] as? String) ?? "occurrence"
    guard ["occurrence", "future", "series"].contains(span) else { fail("span must be occurrence, future or series") }
    let dparts = ref.components(separatedBy: "|")
    let itemId = dparts[0]
    var occ: Date? = nil
    var victim: EKEvent? = nil
    if dparts.count > 1, let o = parseDate(dparts[1]) {
        occ = o
        let pred = store.predicateForEvents(withStart: o.addingTimeInterval(-60), end: o.addingTimeInterval(2 * 86400), calendars: nil)
        victim = store.events(matching: pred).first { $0.calendarItemIdentifier == itemId && abs($0.startDate.timeIntervalSince(o)) < 1 }
    }
    if victim == nil && occ == nil { victim = store.calendarItem(withIdentifier: itemId) as? EKEvent }
    guard var ve = victim else { fail("That event no longer exists (it may already have been deleted).") }
    guard let cal = ve.calendar, cal.allowsContentModifications else {
        let t = calendarType(ve.calendar)
        fail(t == "subscription"
            ? "“\(ve.title ?? "This event")” is in the subscribed calendar “\(ve.calendar?.title ?? "")”, which macOS treats as read-only. Its events can only be removed by unsubscribing from that calendar in the Calendar app."
            : "“\(ve.title ?? "This event")” is in the read-only calendar “\(ve.calendar?.title ?? "")” (\(t)); macOS does not allow deleting its events.")
    }
    let recurring = ve.hasRecurrenceRules || ve.isDetached
    var ekSpan = EKSpan.thisEvent
    if recurring && span == "future" { ekSpan = .futureEvents }
    if recurring && span == "series" {
        // The first occurrence with "future events" removes the whole series.
        if let first = store.event(withIdentifier: ve.eventIdentifier) { ve = first }
        ekSpan = .futureEvents
    }
    let title = ve.title ?? "(untitled)"
    let removedFrom = ve.startDate ?? Date()
    do { try store.remove(ve, span: ekSpan, commit: true) } catch { fail("macOS refused to delete “\(title)”: \(error.localizedDescription)") }
    // Verify against a fresh store: the occurrence (or, for a series, any later occurrence) must be gone.
    let fresh = EKEventStore()
    let from = ekSpan == .futureEvents ? removedFrom.addingTimeInterval(-60) : (occ ?? removedFrom).addingTimeInterval(-60)
    let to = ekSpan == .futureEvents ? from.addingTimeInterval(365 * 86400) : from.addingTimeInterval(2 * 86400)
    let left = fresh.events(matching: fresh.predicateForEvents(withStart: from, end: to, calendars: nil)).filter {
        $0.calendarItemIdentifier == itemId && (ekSpan == .futureEvents || abs($0.startDate.timeIntervalSince(occ ?? removedFrom)) < 1)
    }
    emit(["deleted": true, "verified": left.isEmpty, "title": title, "span": recurring ? span : "occurrence", "recurring": recurring, "remaining": left.count])

case "calendar-info", "remove-calendar":
    // A calendar by identifier or exact title (case-insensitive), with what removing it would mean.
    // Removal is limited to subscribed and shared read-only calendars: never the user's own calendars,
    // the default calendar, or Birthdays (generated from Contacts).
    requireAccess(.event)
    let q = (args["calendar"] as? String) ?? ""
    let cals = store.calendars(for: .event)
    let matches = cals.filter { $0.calendarIdentifier == q || $0.title.lowercased() == q.lowercased() }
    guard !matches.isEmpty else { fail("No calendar named “\(q)”. Calendars: \(cals.map { $0.title }.joined(separator: ", ")).") }
    guard matches.count == 1, let cal = matches.first else { fail("More than one calendar is named “\(q)” (\(matches.map { "\($0.title) in \($0.source.title)" }.joined(separator: ", "))). Use its id from list_calendars.") }
    let type = calendarType(cal)
    var reason: String? = nil
    if type == "birthday" { reason = "Birthdays comes from Contacts; turn it off in Calendar ▸ Settings ▸ General instead." }
    else if cal.allowsContentModifications { reason = "“\(cal.title)” is one of your own (editable) calendars. JARVIS only removes subscribed or shared read-only calendars." }
    else if cal.calendarIdentifier == store.defaultCalendarForNewEvents?.calendarIdentifier { reason = "“\(cal.title)” is the default calendar." }
    let now = Date()
    let upcoming = store.events(matching: store.predicateForEvents(withStart: now, end: now.addingTimeInterval(365 * 86400), calendars: [cal])).count
    let info: [String: Any] = ["id": cal.calendarIdentifier, "title": cal.title, "source": cal.source.title, "sourceType": cal.source.sourceType == .calDAV ? "caldav" : cal.source.sourceType == .subscribed ? "subscribed" : cal.source.sourceType == .local ? "local" : cal.source.sourceType == .exchange ? "exchange" : "other", "type": type, "writable": cal.allowsContentModifications, "upcomingEvents": upcoming, "removable": reason == nil, "reason": reason as Any? ?? NSNull()]
    if cmd == "calendar-info" { emit(info) }
    if let r = reason { fail(r) }
    let id = cal.calendarIdentifier
    do { try store.removeCalendar(cal, commit: true) } catch { fail("macOS refused to remove “\(cal.title)”: \(error.localizedDescription). Remove it in the Calendar app: right-click it in the sidebar and choose Unsubscribe or Delete.") }
    // Verify with a fresh store: the calendar must be gone.
    let fresh = EKEventStore()
    let still = fresh.calendar(withIdentifier: id) != nil || fresh.calendars(for: .event).contains { $0.calendarIdentifier == id }
    emit(["removed": true, "verified": !still, "title": cal.title, "source": cal.source.title, "upcomingEvents": upcoming])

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
    emit(["pages": doc.pageCount, "text": text, "locked": doc.isLocked])

case "pdf-ocr":
    // Text recognition for scanned PDFs, on this Mac (Apple Vision).
    guard let path = args["path"] as? String else { fail("path is required") }
    guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else { fail("Could not open PDF") }
    let limit = min(doc.pageCount, (args["maxPages"] as? Int) ?? 25)
    var text = ""
    for i in 0..<limit {
        autoreleasepool {
            guard let page = doc.page(at: i) else { return }
            let b = page.bounds(for: .mediaBox)
            let scale = min(3.0, 2000.0 / max(b.width, b.height, 1))
            let img = page.thumbnail(of: CGSize(width: b.width * scale, height: b.height * scale), for: .mediaBox)
            var r = CGRect(origin: .zero, size: img.size)
            guard let cg = img.cgImage(forProposedRect: &r, context: nil, hints: nil) else { return }
            let req = VNRecognizeTextRequest()
            req.recognitionLevel = .accurate
            req.usesLanguageCorrection = true
            try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
            let t = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
            if !t.isEmpty { text += "\n\n--- Page \(i + 1) ---\n" + t }
        }
    }
    emit(["pages": doc.pageCount, "read": limit, "text": text])

default:
    fail("unknown command \(cmd)")
}
