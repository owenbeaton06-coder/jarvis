# Owen Corp platform: audit, architecture and plan

Owen Corp is the parent platform behind all of Owen's products. JARVIS is the first product; ULTRON and others will follow. This document records what JARVIS already provides, how it becomes the Owen Corp foundation without breaking anything, and how future products connect.

## 1. Audit of JARVIS (2026-11-30)

| Area | What exists | Reusable for Owen Corp? |
| --- | --- | --- |
| Backend | One modular Node (Fastify) server in `server/`: auth verification, sync hub, per-user AI workspaces, billing, demo, downloads | Yes. It becomes the Owen Platform server. It is modular, so no microservices are needed. |
| Database | One PostgreSQL (Supabase). All JARVIS data lives in a `jarvis` schema: records, devices, keys, conflicts, subscriptions, usage, billing events. | Yes, with a split: control-plane data moves to a new `owen` schema, and `jarvis` stays as JARVIS's product namespace. |
| Identity | Supabase Auth: email and password, reset, sessions. Tokens are verified against JWKS, and revoked sessions are refused immediately. | Yes. Supabase Auth becomes **Owen ID**: one user pool for every product. |
| Billing | Free, Plus, Pro and Ultra plans (configurable), server-enforced entitlements, atomic daily metering, Stripe Checkout, Portal and webhooks | Yes. It becomes **Owen Billing** once plans carry per-product entitlements. |
| AI | A provider-neutral orchestrator, tools with risk tiers and approvals, hybrid memory, research and briefing, tool routing and token budgets | Partly. These are TypeScript modules in `src/main` that the server already reuses. They become **Owen AI Core** services with a product-agnostic interface (Phase 6). |
| Memory | Per-user semantic memory (categories, importance, review queue), synced as JARVIS records | It becomes **Owen Memory** once memories can be shared across products under the user's control (Phase 5). |
| Clients | The Mac app (Electron) and the website, both calling `/api/*` | They stay unchanged. JARVIS keeps its API and also identifies itself to the platform. |

**Risks:** nothing in JARVIS is renamed or moved in place. Existing routes, tables and clients keep working, and every new boundary is added alongside them first, then migrated with a rehearsal.

## 2. Architecture

```
            Owen ID (Supabase Auth: one account, one login)
                              │  user access tokens (JWT)
   ┌──────────────────────────┼──────────────────────────────┐
   │            Owen Platform server (one modular backend)    │
   │  ┌─────────── control plane (schema "owen") ──────────┐  │
   │  │ identity: profiles, sessions, devices, audit log   │  │
   │  │ registry: applications, scopes, features, rules    │  │
   │  │ consent: which apps a user connected, what is      │  │
   │  │          shared between them                       │  │
   │  │ billing: Owen plans → product entitlements, usage  │  │
   │  │ admin: roles, audit                                │  │
   │  └────────────────────────────────────────────────────┘  │
   │  shared services: Owen Cloud · Owen Memory · AI Core     │
   │  ┌── product namespace "jarvis" ──┐ ┌── "ultron" ─────┐  │
   │  │ records, devices, keys, sync   │ │ its own tables  │  │
   │  └────────────────────────────────┘ └─────────────────┘  │
   └──────────────────────────────────────────────────────────┘
        ▲ x-owen-app: jarvis           ▲ x-owen-app: ultron
     JARVIS Mac app / website        ULTRON clients
```

**One account.** Owen ID is the single user pool. Every product signs in against the same Supabase project, so an account created in JARVIS works in ULTRON.

**Applications are registered.** Each product has a manifest (`server/src/owen/apps/*.ts`) containing:
- id, name and description
- client type (public or confidential)
- allowed origins
- the scopes it may request, and the features it offers
- the entitlement each feature requires
- data rules: its own namespace, plus which shared data it may ask for

Requests identify the product with `x-owen-app`. Confidential (server) apps also present a client secret.

**Database boundaries:**
- `owen` is the control plane and shared services, owned by the platform.
- Each product has its own schema (`jarvis`, and later `ultron`) that only that product's module reads and writes.
- Cross-product access goes through platform services that check the user's sharing choices, never by one product reading another's schema.

**Consent.** A user's first sign-in to a product connects that product to their Owen ID. A first-party product is granted its own namespace automatically. Shared data (memories, profile, preferences) is readable by a product only when the user enables sharing, per category, in the account dashboard.

**Entitlements.** Products ask the platform, on the server, never in the browser:
- Is this user signed in?
- What plan are they on?
- Does it include this product, and this feature?
- What are the limits, and how much remains?

Plans are Owen plans (Free, Plus, Pro, Ultra), each granting a tier per product plus shared allowances such as AI usage and storage.

**Audit.** Security-relevant events go to an append-only audit log, viewable by the user (their own) and by administrators. These include sign-ins from new devices, app connections and revocations, key changes, data sharing changes, plan changes, account deletion and admin actions.

## 3. Phases

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | `owen` schema; application registry with the JARVIS manifest; app identification on every request; Owen ID profiles; connected applications with revocation; audit log; roles table | **Done** (see below) |
| 2 | Owen ID account dashboard (My Account, My Applications, My Security); JARVIS sign-in labelled as Owen ID | |
| 3 | Owen Billing: plans with per-product entitlements; the entitlement API; subscriptions and usage moved to `owen`; transfers between products | |
| 4 | Owen Cloud: namespaced data services, sharing grants, export, import and backup | |
| 5 | Owen Memory: shared memories with per-category, per-product permissions; JARVIS memory integrated | |
| 6 | Owen AI Core: model routing, usage and cost tracking as a service; SDK for products | |
| 7 | Admin dashboard with role-based access; security, sync, entitlement and migration tests | |

## 4. How a future product (ULTRON) connects

1. **Register.** Add `server/src/owen/apps/ultron.ts` with its manifest (id `ultron`, scopes, features with required entitlements, origins). It is upserted on boot, and an administrator can disable it.
2. **Sign in with Owen ID.** Use the same Supabase project (URL and anon key from `GET /owen/v1/config`). The user's existing account works.
3. **Identify.** Send `x-owen-app: ultron` with the user's access token. If ULTRON has a backend, it also sends its client secret.
4. **Ask about the user.** Call `GET /owen/v1/me` for the profile, connected apps and plan, and `GET /owen/v1/entitlements?app=ultron` (Phase 3) for the features and limits that apply.
5. **Store data.** Use the ULTRON namespace through Owen Cloud (Phase 4). Read shared memories through Owen Memory, only where the user has allowed it (Phase 5).

## Phase 1 report (2026-11-30)

**Built** (`server/src/owen/`):

- **Control-plane schema `owen`:** applications, profiles, connections, roles and the audit log. It has its own migrations, and is locked away from Supabase's public API like the product schemas.
- **Application registry:** manifests are validated with zod and upserted on boot. JARVIS is registered as the first product. Administrators can disable an app. Confidential apps get rotatable client secrets, stored only as hashes. `GET /owen/v1/apps` lists active products publicly.
- **App identification:** every authenticated JARVIS request (REST and WebSocket) passes `access()`. The product must be registered and active, and connected to the Owen ID. Clients without the `x-owen-app` header are treated as JARVIS, so older builds keep working.
- **Connected applications:** first-party products connect on first use. Third-party products require an explicit connection. Disconnecting a product locks it out until the user signs in to it again; for JARVIS it also revokes its Mac devices. The Mac app and the website now send `x-owen-app: jarvis` and reconnect on sign-in. A disconnect signs them out with a clear message.
- **Owen ID account API:** `GET /owen/v1/me` returns the profile, connections, roles and plan. Also `POST /owen/v1/me/connect`, `DELETE /owen/v1/me/apps/:id`, and `GET /owen/v1/me/audit` for the user's own security log.
- **Audit log:** records app connections and disconnections, device registrations (and refusals) and revocations, session revocations, key changes and exports (by name only, never values), plan changes from Stripe, and account deletion. Deleting an account removes the Owen ID footprint and anonymizes its audit entries.

**Tests:**

| Suite | Result |
| --- | --- |
| Server tests (9 new in `server/tests/owen.test.ts`) | 52 passed |
| Unit and server tests overall | 210 passed |
| End-to-end tests, including the cross-platform flow through the new access checks | 26 passed |

The new tests cover manifest validation, auto-connect and profile creation, unknown and disabled apps, the third-party consent gate, disconnect and reconnect with device revocation, isolation between Owen IDs, audit entries without secrets, client-secret rotation, and account deletion.

**Not yet built:** the account dashboard, Owen Billing per-product entitlements, Owen Cloud, Owen Memory sharing, AI Core and SDKs, and the admin console (Phases 2–7). The `owen.roles` table exists, but no admin endpoints use it yet.
