# Cybersecurity Centre

`src/main/security` (service, outside services, key scanner, platform layer), `src/shared/security.ts` (all rules, no system access), `src/renderer/src/security`, migration 0056, methods `sec.*`.

## What it reuses

| Need | Existing part |
| --- | --- |
| Threats, incidents, evidence history, threat lists, sealed audit log | Anomaly Detection (`submit`, `settle`, `note`, `networkView`) |
| Mac settings, startup items, processes, app permissions, quarantine | System Intelligence |
| Keys and encryption | `SecretVault` and its Keychain cipher |
| Sign-in alert emails | The Gmail or Mac Mail connection you already made |
| Signed-in devices | The JARVIS account server |
| Links between things | Knowledge Graph adapters `sec_*` |
| Automation and agents | Autonomy trigger `security.alert`, workforce Cybersecurity Agent, tools `security_centre` and `security_schedule` |

## What needs something from you

| Feature | Needs |
| --- | --- |
| Looking up an address in breaches | A Have I Been Pwned key (paid) |
| GitHub status, keys and code alerts | A read-only classic token: `read:user`, `user:email`, `read:public_key`; `security_events` for code alerts |
| App permission list, extensions of other browsers | Full Disk Access for JARVIS |
| Sign-in alerts by email | A connected mailbox, and the switch in Settings (off by default) |
| Other devices on your account | Signing in to the JARVIS account |

## What is not possible

Google, Apple, Microsoft and most others give apps no way to read a personal account's sign-in history, two-step status, passkeys, recovery details or connected apps. The Centre links to their pages, records what you saw as "you said so", and asks again later. Google's Cross-Account Protection is for companies that run a sign-in service, not for reading your own account.

## Rules it follows

- A password typed into the checker is hashed in the main process and dropped. Five characters of the SHA-1 go to Pwned Passwords.
- Address lookups send six characters of the SHA-1 and discard every other result. Sending the full address is a separate switch.
- Found keys are kept as a keyed fingerprint, a place and a masked hint. GitHub is asked to leave the secret out (`hide_secret=true`).
- Addresses, IPs and email subjects are encrypted at rest; chat, reports and the graph get masked forms.
- Every request to an outside service is a GET. Nothing signs in, scans other computers or tries a found key.
- Changes (`reset-permission`, `disable-startup`, `revoke-session`, `revoke-device`, `signout-others`, `gitignore`) are prepared as a row in `sec_actions`, checked against what really exists, and run only after approval of that row, once.
- "Verified fact" means JARVIS read it directly. Everything else is "suspected" until you confirm it. Nothing is called malicious.

## Other computers

`platform.ts` holds one interface. macOS is complete. Windows reads the same facts through PowerShell and its parser is tested, but it has not run on a real Windows computer and the screen says so. iOS gives apps none of these facts; it can use the server's session list.

## Known limits

- The key scan reads current files, not git history, up to 40,000 files per folder and 1 MB per file.
- CISA's list does not say which version fixes a flaw, so "may need an update" is a suspicion.
- An email's sender can be forged, so email alerts are never treated as proof.
