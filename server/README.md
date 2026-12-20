# JARVIS account server

This server joins the macOS app and the website into one JARVIS. It does three jobs:

- Hosts the website.
- Runs the shared sync hub, which stores memories, conversations, tasks, notes, projects, research, notifications and preferences.
- Runs a JARVIS workspace for each signed-in browser.

Accounts and the database live in your own **Supabase** project. API keys are entered once and shared by both platforms. They are encrypted with AES-256-GCM under `JARVIS_MASTER_KEY`, and are never sent to a browser.

## 1. Create the Supabase project (about 5 minutes)

1. Create a free project at https://supabase.com/dashboard and choose a strong database password.
2. In **Authentication → Sign In / Providers**, under Email:
   - Keep **Confirm email** on.
   - Set the **minimum password length** to 10.
3. In **Authentication → URL Configuration**:
   - **Site URL**: your server's public address, for example `https://jarvis-yourname.fly.dev`.
   - **Redirect URLs**: add `https://jarvis-yourname.fly.dev/**`.
4. In **Project Settings → JWT Keys**, make sure asymmetric signing keys (ECC P-256) are in use. This is the default for new projects. JARVIS verifies tokens against the project's public JWKS.
5. Collect these values:

   | Value | Where to find it | Secret? |
   | --- | --- | --- |
   | Project URL and the **anon** (publishable) key | **Project Settings → API** | No, the anon key is public |
   | **service_role** key | **Project Settings → API** | Yes |
   | **Session pooler** connection string, with your database password filled in | **Connect** | Yes |

The server creates its own tables in a separate `jarvis` schema the first time it starts. Supabase's public REST API never exposes that schema: row-level security is enabled with no policies, and the API roles have no privileges on it.

## 2. Deploy

The short way: fill in `server/.env.production` and run `npm run deploy`. [docs/MOBILE.md](../docs/MOBILE.md) has the steps and the iPhone checklist. What follows is the same by hand.

Build the deployable files on your Mac:

```sh
npm run build:deploy          # website -> out/web, server -> server/dist
```

### Fly.io

Fly.io runs one small machine, at roughly US$2–5 a month.

```sh
fly launch --no-deploy --name jarvis-yourname       # accept the Dockerfile; 1 machine, shared-cpu-1x, 512 MB
fly secrets set SUPABASE_URL=… SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… DATABASE_URL=… \
  JARVIS_MASTER_KEY="$(openssl rand -base64 32)" PUBLIC_URL=https://jarvis-yourname.fly.dev
fly deploy
```

Keep it to a **single machine**, because each user's workspace lives in one process. Workspace files are only a cache and are rebuilt from Supabase when needed, so no volume is required.

### Any Docker host

Render, Railway and a VPS all work. Use the same `Dockerfile` and the same environment variables, and expose port 8080 behind HTTPS.

**Keep `JARVIS_MASTER_KEY` safe.** If it changes, the stored API keys can no longer be decrypted, and you will have to enter them again. No other data is affected.

## 2b. Optional: subscriptions, hosted AI, demo and downloads

All of these are environment variables, and each feature is off until it is set. Nothing pretends to work without its configuration.

| Variable | What it enables |
| --- | --- |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Paid plans. In Stripe, create three monthly prices in CAD and add a webhook to `https://YOUR-HOST/api/billing/webhook` for `checkout.session.completed` and `customer.subscription.*`. Also enable the Customer Portal: plan switching across your three prices, cancellation at period end, and invoice history. Use test-mode keys first. |
| `STRIPE_PRICE_PLUS`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_ULTRA` | The Stripe Price ids for each tier. |
| `JARVIS_PLANS_JSON` | Optional overrides for prices, highlights and limits, with no code change. For example: `{"plus":{"price":{"amount":12.99},"entitlements":{"dailyMessages":300}}}`. |
| `JARVIS_OPERATOR_GROQ_KEY`, `JARVIS_OPERATOR_TAVILY_KEY` | Hosted AI. Accounts without their own key use these, metered per plan. Users who add their own key are never metered. |
| `JARVIS_DEMO_GROQ_KEY`, `JARVIS_DEMO_DAILY_CAP` | The public demo. It falls back to the operator Groq key. It is limited per visitor (8 messages per 10 minutes, 25 a day) and by the global daily cap (default 300). |
| `OWEN_OWNER_EMAILS` | Owen Corp owners (administrators), comma-separated. They get the owner role on first sign-in, which is recorded in the audit log, and complimentary Ultra, so they never pay. Keep Supabase's "Confirm email" on so nobody can claim an owner address. |
| `JARVIS_COMPED_EMAILS` | Other accounts that always get Ultra (complimentary). |
| `RELEASES_DIR` | The download centre (default `server/releases`). Fill it with `npm run release`, which builds the DMG, records its size and SHA-256, and writes the release notes from `docs/CHANGELOG.md`. Large files can live elsewhere: set `url` on a manifest entry. |

**Signing and notarization** need an Apple Developer ID. With these set, `npm run release` signs and notarizes the build:

- `CSC_NAME`, the certificate name in your keychain
- `APPLE_ID`
- `APPLE_APP_SPECIFIC_PASSWORD`
- `APPLE_TEAM_ID`

Without them the build is ad-hoc signed, and the download page says so and explains how to open it.

## 3. Connect the Mac app

In JARVIS, open **Settings → Account**. Enter the server address, then sign in or create an account.

On the first sign-in the Mac does three things:

1. Registers itself as a device. The server re-checks your password for this.
2. Uploads everything already on the Mac.
3. Shares its API keys with the account.

## Run everything locally (development)

```sh
npm run build:deploy
node server/scripts/dev-auth.mjs &      # local stand-in for Supabase Auth, development only
SUPABASE_URL=http://localhost:9999 SUPABASE_ANON_KEY=dev JARVIS_MASTER_KEY=$(openssl rand -base64 32) \
  DATABASE_URL=pglite:server/data/hub WEB_ROOT=out/web MODELS_DIR=resources/models node server/dist/index.js
# open http://localhost:8787 ; in the Mac app set Settings → Account → server to http://localhost:8787
```

`npx playwright test tests/e2e/platform.spec.ts` runs the full scenario automatically: the website and the Mac app on one account.

## Security summary

**Authentication:**

- Every API request needs a Supabase access token, verified locally against the project's JWKS.
- The token's session must still exist in `auth.sessions`, so a revoked session stops working immediately.
- The WebSocket authenticates with its first message, not with a token in the URL.

**Isolation between accounts:**

- Every hub query is scoped by the verified user id.
- Each user's workspace is a separate SQLite file.
- Tests prove that one account cannot read another's records, keys or device credentials.

**Keys:**

- Encrypted per user, with the user id and key name as associated data.
- A browser can only set or clear a key and see its last four characters.
- Plaintext export needs the Mac's device credential, which is issued only after the server re-checks the password and is stored in the Mac Keychain.

**The website can never:**

- Run shell, file, app, system or macOS calendar tools. They are never registered on the server.
- Change the Mac's tool permissions, scripts, folders or endpoints. Those settings never sync.

**Outbound requests:** server-side fetches of user-supplied URLs (news feeds) cannot reach private or internal addresses. Every redirect, and the address at connection time, are checked.

**Hardening:**

- Strict CSP, HSTS and `frame-ancestors 'none'`.
- Rate limits on password-checked endpoints.
- Request bodies are size-limited and validated with zod.
- Errors carry no internal details.
