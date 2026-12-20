# TickR: changes of 19 Dec 2026

- New screens: Dashboard (default), AI Briefing, Alerts Centre, Settings & Data Health; manual trades in the Paper Trading Lab.
- Listing fix: the add-holding form no longer defaults to TSX; unpriced holdings can be moved to the right exchange from the Dashboard.
- Prices older than four days are marked stale and left out of "latest session" change.
- Whole shares only for stocks and ETFs entered by hand or traded; an identical trade within 10 seconds is rejected.
- Twelve Data requests are shared while in flight and retried once after a network or server error.
- Risk score: min(volatility / 40%, 1) × 6 + min(largest weight / 50%, 1) × 4.

Limits: price levels cover US symbols; fundamentals depend on the Twelve Data plan; CSV import still accepts fractional shares a broker reports; there is no sign-in (single local user).
