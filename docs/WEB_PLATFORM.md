# JARVIS web platform and shared accounts: design

Status: W1 and W2 built and tested locally (2026-11-29). W3 (deployment to the user's Supabase and host) needs the user's accounts; see server/README.md. Decisions made with the user:

| Decision | Choice |
| --- | --- |
| Backend | Supabase (accounts and PostgreSQL) plus a small JARVIS server that runs the AI for the website |
| API keys | Entered once and shared by both platforms: encrypted at rest on the server and never sent to a browser |
| Offline | Offline-first: the Mac keeps its local database and syncs both ways |

## Architecture

```
 macOS app (Electron)                 JARVIS server (Node, Fly/Render)          Supabase
 ───────────────────                  ───────────────────────────────          ────────
 React UI ── IPC ── main process      /api/rpc  ── per-user workspace ──┐      Auth (GoTrue):
   local SQLite (offline copy)        /api/ws   (same Orchestrator,     │        sign-up, login,
   SyncEngine ──── HTTPS ──────────►  /api/sync  tools, memory code)    │        reset, sessions
   Keychain vault ◄── device-auth ──  /api/secrets                      ▼
                                      static web app ◄── browser    PostgreSQL schema "jarvis":
 Browser: same React UI, window.jarvis = WebBridge (HTTPS + WS)        records, devices, secrets,
                                                                       conflicts (single source of truth)
```

- **One source of truth.** The `jarvis.records` table in Supabase PostgreSQL. Each Mac, and each server-side workspace, is a sync client of it.
- **The website reuses the desktop renderer.** The React app talks to the Mac only through `window.jarvis` (`call` and `on`). The web build installs a `WebBridge` that sends the same typed RPCs over HTTPS and receives events over a WebSocket.
- **The server reuses the desktop core.** Each signed-in user gets a workspace: a SQLite working copy with the same schema and repositories, plus the Orchestrator, memory service and the web-safe subset of tools. The workspace is a cache that can be rebuilt from PostgreSQL at any time, so the server needs no persistent disk.
- **Mac-only features stay Mac-only.** The wake word and on-device voice, macOS Calendar and Reminders, files, shell, apps and system stats are unavailable on the web. The web UI hides or labels them: no fake buttons. Shell, file and app tools are never registered on the server.

## Sync

**Change tracking.** It is automatic, through SQLite triggers, so the repositories are unchanged.

- Every synced table gets a `uid` (a global id) and a `dirty` flag.
- Insert and update triggers mark rows dirty. Delete triggers write `sync_tombstones`.
- Rows written by the sync engine are excluded: it raises the `sync_flags.applying` flag first.

**Synced entities:**

- conversations
- messages (immutable)
- memories and episodes
- tasks and notes
- reports (saved research)
- projects
- notifications
- activity (append-only)
- the shared part of settings

Embeddings, usage counters and device-specific settings are not synced. The device-specific settings are the microphone, wake word, hotkey, launch at login, folders, scripts and tool permissions. Permissions stay per device, so a web session can never loosen the Mac's shell or file approvals.

**Pointers.** Local integer foreign keys (for example `messages.conversation_id`) travel as uids and are translated back to local ids on arrival.

**Ordering.** The server assigns a per-user revision number, with writes serialized per user by an advisory lock, so a pull never skips a change.

- `push`: the client sends dirty rows, each with its `baseRev` and a base snapshot. The server returns the merged rows.
- `pull?since=N`: the client applies the merged rows in parent-first order.

**Conflict handling.** Merges are field by field:

| Situation | Result |
| --- | --- |
| A field changed on one side only | That change is kept |
| The same field changed on both sides | The newer edit (by client edit time) wins |
| A note's title or body conflicts | The losing version is saved as a "conflict copy" note |
| An edit conflicts with a delete elsewhere | Whichever happened later wins |

Every discarded value is recorded in `jarvis.conflicts` and surfaced as a notification. Nothing is lost silently.

**Live updates.** After each write the server pushes `{type:'sync', rev}` to the user's other sockets, and they pull. The Mac also syncs on a 60-second interval and a few seconds after local changes, with backoff while offline.

## Accounts and security

**Authentication.** Supabase Auth handles email and password sign-up, email confirmation, login, logout, password reset and email change.

- The web app uses `supabase-js` directly; the anon key is public by design.
- The Mac signs in from Settings → Account. Its refresh token is stored in the Keychain vault.

**Requests to the server.** Every server request needs a Supabase access token, verified against the project's JWKS. The token's `session_id` is checked against `auth.sessions`, so a revoked session stops working immediately rather than at token expiry.

**Isolation between accounts:**

- Every hub query is scoped by the verified `user_id`.
- Each user's workspace is a separate SQLite file.
- The `jarvis` schema is not exposed through Supabase's public REST API: RLS is enabled with no policies, and privileges are revoked from `anon` and `authenticated`.
- Tests prove that one user cannot read another user's data.

**Secrets:**

- Stored per user with AES-256-GCM. The master key comes from a server environment variable, and the associated data binds each secret to its user and name.
- The browser can only set, clear or see a hint: never plaintext.
- The Mac can download plaintext keys only with a **device credential**. That credential is issued when the Mac signs in with the account password and stored in the Keychain. A stolen browser token alone cannot read keys.

**Hardening:**

- Server responses carry a strict CSP, HSTS, `frame-ancestors 'none'` and `no-referrer`.
- Sensitive endpoints are rate-limited.
- Request bodies are size-limited and validated with zod.
- The server's `web_read` blocks private and metadata addresses, against server-side request forgery.

**Account management:**

- Profile (display name)
- Change email and change password (the current password is required)
- List and revoke sessions and devices
- Sign out everywhere
- Delete the account: requires the password, and removes all data, secrets and devices

## Phases

1. **W1: hub and sync.** Server package, hub schema and store, auth verification, sync push and pull with merging, secrets, devices and the WebSocket. On the desktop: local sync migration, SyncEngine, Account and sync UI, and projects and notifications tables. Tested with an embedded PostgreSQL (PGlite) and locally signed JWTs.
2. **W2: website.** Server workspaces reusing the core, the web RPC endpoint, the shared core handlers extracted from `app.ts`, the web build of the renderer with `WebBridge`, the auth screens, the responsive and mobile layout, and Mac-only gating.
3. **W3: deployment and the rest.** Deploy to the user's Supabase and host, then real end-to-end checks across two devices. After that: browser voice (push-to-talk, using Groq transcription and Fish speech through the server), and Gmail and Google Calendar on the web.

## Status (2026-11-29)

**Built:**

- Sync hub, sync engine, server API and per-user workspaces.
- Website: sign-up, sign-in, reset and new-password screens, a responsive layout with phone tabs, and the Account settings screen.
- On the Mac: Account settings (sign-in, devices, sessions, profile, password, email, delete account), projects, the notification list, and shared keys.

**Tests:**

| Suite | Result |
| --- | --- |
| Sync (`server/tests/sync.test.ts`) | 13 passed |
| Server API security (`server/tests/server-api.test.ts`) | 8 passed |
| Web workspace (`server/tests/workspace.test.ts`) | 7 passed |
| Cross-platform end to end (`tests/e2e/platform.spec.ts`) | 7 passed |
| All suites together | 172 unit and server tests, 22 end-to-end tests |

The cross-platform test uses the real website in Chromium and the real Mac app.

**Rehearsal on the real database.** Migration 4 was rehearsed on a copy of the user's real database. All rows were preserved, the integrity check passed, and 27 records are queued for the first upload.

**Not verified yet:**

- Real Supabase Auth: email delivery, the `auth.sessions` checks, and account deletion through the admin API. Locally, `server/scripts/dev-auth.mjs` stood in for Supabase Auth.
- Deployment: there is no Docker on this machine, so the image was not built. The server bundle was run standalone instead.
- Voice in the browser, and Gmail and Google Calendar on the website, are not built yet: they are the planned W3 items.

**Dependencies added:**

- Root development dependency: `@supabase/supabase-js`, bundled into the website.
- Server package (`server/package.json`): fastify, @fastify/websocket, @fastify/static, @fastify/rate-limit, pg, jose and undici, plus the shared core's runtime packages.
- Server development dependencies: PGlite and esbuild.
