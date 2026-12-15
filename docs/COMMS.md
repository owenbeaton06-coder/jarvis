# Communications (VOICE) — status

## iMessage

- **Reading:**
  - JARVIS reads conversations and threads straight from the Messages database (`~/Library/Messages/chat.db`), read-only, without copying it. Text stored in the `attributedBody` format is decoded, and reactions are ignored.
  - This needs **Full Disk Access** for JARVIS: System Settings → Privacy & Security → Full Disk Access → JARVIS, then reopen JARVIS. Communications → Setup links to that pane.
- **Sending:**
  - Goes through the Messages app with AppleScript.
  - The recipient and text are passed as arguments and never become part of the script.
  - The first time, macOS asks to let JARVIS control Messages (Automation).
  - Every send is confirmed: in the window with a preview, and through the chat tool `imessage_send`, which is always-confirm.
- **Off until you turn it on:** JARVIS never touches the Messages database until you turn on "Let JARVIS read my Messages" in Communications. Status checks are answered from the last check and never read Messages.
- **Never on the main thread:** every read runs in a worker thread with a 15-second limit. If macOS holds the file access while it shows a permission prompt, only the worker waits; JARVIS stays responsive and shows "waiting for macOS" with a Try again button.
- **New messages:** JARVIS checks for incoming messages every 30 seconds. It only notifies you if you turn that on in Setup; it's off by default.
- **Untrusted text:** message text from other people is labelled as untrusted wherever JARVIS reads it.
- **Limitation:** contacts appear as phone numbers and emails. Contact names are not looked up yet.

## AI calls (Bland AI)

- **API:** built against Bland's documented endpoints (read December 2026), with the key stored in the Keychain:
  - `POST /v1/calls`
  - `GET /v1/calls/{id}`
  - `POST /v1/calls/{id}/stop`
  - `GET /v1/me` (the key check in Plugins)
  - `GET /v1/voices`
- **Rules enforced by JARVIS on every call:**
  - The opening line always says it's an AI (and that the call is recorded, when it is).
  - The agent is told never to claim to be human, pay, share secrets or agree to anything binding, and to end the call if asked.
  - Emergency, crisis, N11 and premium numbers are refused.
  - Only one AI call runs at a time, with a daily limit (10 by default).
  - Calls are capped at 30 minutes.
  - Each call is confirmed, showing the number, goal, opening line and cost note.
- **After a call:** status refreshes every 10 seconds while a call is live. When it ends, JARVIS stores the transcript, Bland's summary (labelled as written by Bland's AI), the length, the price, who answered, and the recording link if the call was recorded.
- **Not yet verified live:** tests run against a stand-in that answers on Bland's documented paths. The first real call is the live check, and it is billed by Bland.

## Calls from your iPhone

`tel:` links are handed to macOS Continuity: the Mac shows the call prompt, you press Call, and you do the talking. This needs iPhone Calling enabled in FaceTime settings on the Mac and the iPhone.
