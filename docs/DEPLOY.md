# Putting JARVIS online

Status, 20 December 2026: ready to publish, **not deployed**. The production build was run on this Mac from a clean copy; the Docker image itself has not been built yet (no Docker here), so the first deploy is its first run.

## How it fits together

| Part | Technology | Where it runs |
| --- | --- | --- |
| Mac app | Electron, React, SQLite | Your Mac |
| Website and phone app | The same React interface, installable | Hosting service |
| Server | Node.js (Fastify), one process | Hosting service |
| Shared account data | PostgreSQL | Supabase |
| Sign-in | Supabase Auth | Supabase |
| Server's working copies | SQLite, rebuilt from PostgreSQL at any time | Hosting service, disposable |

Your Mac's own database stays as it is. Going online adds a shared copy of the parts that sync.

**Why not Vercel:** the server keeps live connections to your phone and Mac, and Vercel closes connections when a function reaches its time limit. It also needs one long-running process.

## What is shared, and what stays on the Mac

- **Shared everywhere:** conversations, memories, summaries, tasks, notes, projects, research reports, notifications, activity, profile and preferences, API keys (encrypted).
- **Only on the Mac:** finance and TickR, hockey, science, automations and jobs, agent missions, the knowledge graph, media, documents, Sonic, chess, development usage. They keep working there and are not uploaded or changed.
- **Through the Mac while it is on:** see [MOBILE.md](MOBILE.md).

## Cost

| | Monthly | Notes |
| --- | --- | --- |
| **Render free + Supabase free** | $0 | Sleeps after 15 quiet minutes; the next open takes about a minute. While the Mac app is open it syncs every minute, which keeps the server awake. |
| Fly.io + Supabase free | about US$7 | Never sleeps. |
| Your own domain (optional) | paid yearly | The free address works without it. |

Prices were looked up on 20 December 2026; check them before paying. AI replies use your own provider key, as now.

## Publish on Render (free)

1. **GitHub.** Render builds from a repository. It must be **private**. The address is already set on this project; nothing has been pushed from here.
   ```sh
   git push -u origin main
   ```
2. **Supabase.** Create a free project. In Authentication, keep *Confirm email* on and set the minimum password length to 10. Copy four values: Project URL, anon key and service_role key (Project Settings → API), and the **Session pooler** connection string (Connect) with your database password in it.
3. **Render.** Sign up, then New → Blueprint, choose the `jarvis` repository, and paste the four values plus your own email for `OWEN_OWNER_EMAILS` (this makes you the owner, with nothing to pay).
4. When it is live, copy `JARVIS_MASTER_KEY` from the service's Environment page into your password manager.
5. **Back in Supabase** → Authentication → URL Configuration: set Site URL to your Render address and add `https://YOUR-ADDRESS/**` to Redirect URLs.
6. **Check it:** `npm run deploy -- --check https://YOUR-ADDRESS`

For Fly.io instead, see [MOBILE.md](MOBILE.md); it needs no GitHub.

**Your own domain:** in Render, Settings → Custom Domains → add `jarvis.yourdomain.com` and create the DNS record it shows. Set `PUBLIC_URL` to `https://jarvis.yourdomain.com` and update the two Supabase addresses.

## Bring your data

1. On the Mac: JARVIS → Settings → Account → Advanced, enter the address.
2. Create your account with the email from step 3, and confirm it.
3. If asked about existing data, choose **merge**. *Replace* would swap this Mac's shared records for the account's.

Rehearsed on 20 December with a copy of the real database: 2,583 records went up and into an empty workspace, every one identical, none refused. A second account could see none of them.

**Backup:** `~/Library/Application Support/JARVIS/backups/jarvis-2026-12-20T17-54-02-000Z.db`, checked table by table. To go back: quit JARVIS, replace `jarvis.db` with it, and delete `jarvis.db-wal` and `jarvis.db-shm`.

## Security

- Secrets live in the host's environment settings. The repository's full history was scanned for keys; the only match is a made-up one in a test.
- Every account route needs a valid session, and each query is limited to that user. Owner pages check the owner role.
- Set `DATABASE_CA` to Supabase's certificate to verify the database's identity. Without it the connection is encrypted but not verified.
- The Mac is never open to the internet. It connects out to the server, and its access is off until you turn it on.

## iPhone

Open the address in Safari → Share → Add to Home Screen → open from the icon → sign in. Then go through the checklist in [MOBILE.md](MOBILE.md).
