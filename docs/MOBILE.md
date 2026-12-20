# JARVIS on your iPhone

The phone app is the JARVIS website, installed to the Home Screen. It uses the same account, database, memory, conversations, settings and subscription as the Mac app.

Status, 20 December 2026: built and tested on this Mac in Chromium at iPhone size. **Not deployed yet, and not tested on a real iPhone.**

## Put it online

The free way, and what it costs, is in [DEPLOY.md](DEPLOY.md). What follows is Fly.io, which never sleeps.

You need two accounts. Create them yourself; JARVIS never needs those passwords.

1. **Supabase** (sign-in and database). Follow step 1 of [server/README.md](../server/README.md). Turn on *Confirm email*.
2. **Fly.io** (runs the server). Sign up at fly.io, which asks for a payment card, then in Terminal:
   ```sh
   curl -L https://fly.io/install.sh | sh
   fly auth login
   ```
3. **Settings.** In the JARVIS project folder:
   ```sh
   cp server/.env.production.example server/.env.production
   ```
   Open the new file and fill it in. `FLY_APP` becomes your address: `https://NAME.fly.dev`.
4. In Supabase → Authentication → URL Configuration, set the Site URL to that address and add `https://NAME.fly.dev/**` to Redirect URLs.
5. **Deploy:** `npm run deploy`. It builds, uploads, and checks the live site. Run it again to publish an update.
6. **Connect the Mac:** Settings → Account → Advanced, enter the same address, and sign in. Choose *merge* to bring your existing data.

Back up `server/.env.production`. If `JARVIS_MASTER_KEY` is lost, the saved API keys must be entered again.

## On the iPhone

Open the address in Safari, tap Share → Add to Home Screen, then open JARVIS from its icon and sign in. Notifications: More → Notifications.

To let the phone use the Mac: on the Mac, Settings → Account → Your other devices. It is off until you turn it on there.

## What works where

| | Phone | Needs the Mac online |
| --- | --- | --- |
| Chat, voice, memory, tasks, notes, projects, research, news, weather, briefing | ✓ | |
| Mac status, its calendar and reminders, searching its documents | | ✓ *Look only* |
| Opening apps and websites, music, reminders, your saved scripts | | ✓ *Look and act*; you approve each one |
| Files and Finder, shell, Gmail, iMessage, calls, camera view, TickR, Hockey, COSMOS, Sonic, Video | Only at the Mac | |

If the Mac is off, JARVIS says nothing was done. If the connection drops halfway, it says it does not know.

## iPhone limits

- Notifications need the Home Screen app (iOS 16.4 or later).
- Recording stops when you leave the app, and spoken replies stop too. iOS does not let a web app listen or speak in the background, so there is no "Hey JARVIS" on the phone.
- Replies use the iPhone's built-in English voice, not the JARVIS Original Voice, which runs on the Mac.
- Voice input needs a GroqCloud key (Settings → AI Providers) or a plan with hosted AI.
- Photos can be attached in chat; documents cannot.

## iPhone checklist

Nothing below counts as working until it has been tried on the phone.

- [ ] Added to the Home Screen: JARVIS icon and name, no Safari bars, black launch screen with the mark
- [ ] Top and bottom bars clear of the notch and home bar, upright and sideways
- [ ] Chat: the keyboard does not cover the message box, and the page does not zoom
- [ ] Voice: asks for the microphone once, shows *Recording*, answers aloud, stops when tapped
- [ ] Voice: leaving the app stops the recording; a phone call during recording does not freeze it
- [ ] Notifications: turn on, *Send a test*, lock the phone, tap the alert
- [ ] A task added on the phone appears on the Mac, and the reverse
- [ ] My Mac: status with the Mac on; a clear message with it asleep
- [ ] Airplane mode shows the offline screen and recovers

## Security

- The Mac link uses the Mac's own device credential. A revoked or signed-out Mac is cut off at once.
- The Mac checks every request itself against its setting and a fixed list in `src/shared/mobile.ts`. The server cannot widen either.
- *Look and act* trusts the server to have asked you first. Choose *Look only* if you would rather not.
- Push messages are encrypted for your device, but the text can appear on your lock screen.
- The phone stores the app's code and your sign-in, never your conversations or memories.
- Server and app errors are kept 60 days in your database with emails, keys and tokens removed: `GET /api/errors` as the owner. New server errors also arrive as a notification.
