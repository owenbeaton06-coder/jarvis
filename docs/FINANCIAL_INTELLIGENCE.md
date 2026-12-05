# JARVIS Financial Intelligence — plan and progress

Living document. **done** = implemented and tested, **partial** = some of it works (gap listed),
**missing** = not built. Settings chosen: complete scope, bank integrations + manual entry,
recommendation-only, hybrid local/cloud, Notion as a mirror, Canada (with provinces) first.

## Principles enforced in code

- Money is integer minor units (cents); never floats. Different currencies are only added after an
  explicit conversion with a **dated** exchange rate you recorded (BigInt arithmetic); otherwise the
  account is listed as "not included in the totals" with the reason.
- Every figure carries its basis (reported / entered by you / estimated / mixed) and date.
- Imports are staged and reviewed before anything is written; re-importing the same file is a no-op
  (per-account dedupe keys). Statement text is data, never instructions.
- JARVIS can draft a transaction or account only with your approval, and drafts are marked
  unverified until you confirm them. Every change is in the finance audit log (actor: you / import / jarvis).
- JARVIS cannot transfer, pay, trade, withdraw, modify bank accounts, cancel subscriptions,
  change allocations or file taxes. No tool for any of these exists.
- No banking passwords are collected; no provider tokens exist yet, and none will reach the model.
- Account numbers: only the last four digits are stored.

## Architecture (reuses existing infrastructure)

| Piece | Where |
| --- | --- |
| Money, FX, parsing | `src/shared/finance/money.ts` |
| Analysis (recurring, unusual, CSV parsing/mapping, forecasting, loans) | `src/shared/finance/analysis.ts` (pure, shared by UI and main) |
| Ledger (SQLite, migration 9: 15 `fin_*` tables) | `src/main/finance/ledger.ts` |
| Service (categorisation, imports, net worth, budgets, affordability, snapshots) | `src/main/finance/service.ts` |
| AI tools (group `finance`, routed like other groups) | `src/main/tools/finance.ts` |
| Daily net-worth snapshot | the existing job engine (`system:finance-snapshot`, daily 23:50) |
| UI | Workspaces → Finance (`src/renderer/src/finance/`) |

## Milestone 1 — local ledger and analysis: **done** (2026-12-05)

| Feature | State | Notes |
| --- | --- | --- |
| Accounts (13 kinds incl. TFSA, RRSP, FHSA, RESP, line of credit, mortgage) | done | Manual balances with date; archive; delete (local only) |
| Transactions | done | Manual entry, search, per-account filter, category edit, confirm drafts |
| CSV import with review | done | Delimiter + column detection (amount or debit/credit), date-format detection, duplicate detection, per-row include, commit/discard |
| Categorisation | done | 20 categories; keyword rules + learns from your corrections per merchant |
| Net worth, cash, investments, debts | done | With basis/date and excluded-account reasons |
| Monthly income/spending by category | done | Refunds reduce spending; transfers excluded |
| Budgets | done | Per month and category, pace projection, copy from previous month |
| Goals | done | Weekly amount needed by the target date |
| Subscriptions / recurring | done | ≥3 regular charges; weekly → yearly cadences, price increases, next due, yearly cost; confirm / not recurring |
| Unusual charges | done | Large vs merchant history, new large merchants, duplicates |
| "Can I afford it?" | done | Verdict + the assumptions it used (cash, upcoming bills, buffer) |
| Forecasts | done | Conservative / baseline / optimistic scenarios, contribution needed, loan amortisation; labelled hypothetical |
| Investments | partial | Holdings and prices you enter (dated, labelled estimates); **no market-data feed** |
| Exchange rates | partial | Recorded by you (e.g. Bank of Canada daily rate); no automatic feed |
| Net-worth history chart | done | Needs ≥2 daily snapshots to appear |
| Audit log and full export (JSON) | done | |
| AI tools | done | `finance_overview`, `finance_spending`, `finance_transactions`, `finance_recurring`, `finance_afford`, `finance_forecast` (read-only); `finance_record` (approval required, creates unverified drafts) |

Tests: 16 (`tests/unit/finance.test.ts`: money/FX, CSV mapping and dedupe, recurring/unusual, forecasting,
ledger, imports, budgets, net worth, affordability). Full suite 364 passing. Packaged app: migration 9
applied to the real database (15 tables, 20 categories), snapshot job scheduled.

## Milestone 2 — home screen, reports, portfolio: **done** (2026-12-05)

| Feature | State | Notes |
| --- | --- | --- |
| Home-screen Financial Intelligence card | done | Net worth, assets, available cash, investments, debts, month spending/income, 3-month trend, data-quality line (source + last balance update; "no bank sync connected"), quick links to Accounts / Investments / Transactions / Budget / Goals / Reports. Empty state says no data rather than showing numbers |
| Reports tab | done | 6/12/24-month cash flow (income vs spending chart + totals), spending by category, budget performance per month, net-worth history, investment summary, CSV export |
| Investments | done (manual prices) | Units, average cost, recorded price with date and source, market value, unrealised gain/loss, weight, allocation by asset class; US listings held in USD and only totalled with a recorded USD→CAD rate |
| Transactions | done | Date range and income/expense filters with in/out totals |
| Categories | done | Added "Savings" and "Investments" (money moved, not spent) |
| Financial Intelligence branch | done | Health, connections (ledger, manual, CSV, snapshot job; bank and market data shown as not configured), activity and performance in Workspaces → Branches |

## Not built yet (later milestones)

| Area | State | Needs |
| --- | --- | --- |
| Bank connections (Flinks / Plaid / Wealthsimple etc.) | missing | A provider account and API credentials; Canadian institution coverage varies by provider and plan |
| Market data | missing | A licensed data provider + key |
| Automatic FX rates | missing | Bank of Canada Valet API (no key) — next milestone |
| Tax (CRA + provinces, versioned rules, RRSP/TFSA/FHSA room) | missing | Rates verified against canada.ca for each tax year; never applied silently when out of date |
| Documents (receipts, statements, T-slips: OCR + review) | missing | |
| Gmail receipts | missing | Uses the existing Gmail connection; read-only, review before import |
| Notion mirror | missing | Notion token (shared with Master Intelligence Phase 6) |
| Scheduled analyses and alerts (bills due, budget pace, price increases) | missing | Uses the job engine |
| Reports (monthly / yearly, PDF) | missing | |
| Sync of the finance ledger to your account | missing | Finance tables are local-only for now (not in the sync engine) |
| Encryption at rest beyond FileVault | missing | |
