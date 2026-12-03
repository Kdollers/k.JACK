# JENESIS 1.0.4 — Release Notes

**Four independent desktop applications in one installation, sharing one company database.**

> **Release status:** Built and verified on branch `dev/jenesis-1.0.4` (pre-release deployment candidate). Production JENESIS 1.0.3 (`main` / `v1.0.3`) remains untouched until final approval.

**Install:** download `JENESIS 1.0.4 Setup.exe`, double-click it, accept the Windows SmartScreen prompt
(*More info → Run anyway*), and follow the setup wizard. **Four colour-coded shortcuts** are created on
the Desktop and in the Start menu (`Start Menu → JENESIS`) — no command prompt or browser required.

**Portable:** `JENESIS 1.0.4 Portable.zip` runs without installation (extract and run `JENESIS.exe`,
or create shortcuts with `--app=seller`, `--app=admin`, `--app=maintenance`, `--app=settings`).
Business data is stored in `%APPDATA%\JENESIS`, so installed and portable runs share the same database.

---

## The four applications

| Shortcut | Colour | Purpose |
|---|---|---|
| **JENESIS Seller** | Red | Counter sales, POS checkout, customers, stock visibility, and counter receipt printing. Includes Calculator and Messenger. No financial reports or accounting ledger. |
| **JENESIS Accounting & Business** | Blue | Full business operations: sales, purchases, FIFO inventory & multi-warehouse stock transfers, banking, double-entry accounting, multi-currency FX & revaluation, and all financial reports. Includes Calculator and Messenger. |
| **JENESIS Network & Maintenance** | Green | Startup & LAN Host/Client HTTPS configuration, TLS certificate pinning, service diagnostics, SQLite database `.db` snapshots, integrity verification (`PRAGMA integrity_check`), and logs. No business screens; no Calculator; no Messenger. |
| **JENESIS Settings & Access Point** | Yellow | Centralized governance: multi-company management, 6 user roles & per-app permissions, tax rates, ISO 4217 currencies & exchange rates, independent printing profiles, Document Customization Studio, Format v3 44-table backups & restoration, language & theme. No Calculator; no Messenger. |

All four applications share one SQLite database and enforce server-side RBAC and application-scope
boundaries on every API route.

---

## What is new in JENESIS 1.0.4

### 1. Independent Printing Profiles & Document Customization Studio (Modifications 1 & 2)

- **Separate printing profiles** for **JENESIS Seller** (`seller`, counter thermal/A4 receipts) and
  **JENESIS Accounting & Business** (`admin`, invoices, purchase bills, statements, and reports).
- Independent paper sizes (58 mm, 80 mm, A4, Letter, Custom), margins, font scale, orientation, and
  per-profile **company logo upload** (stored per company & profile, sanitized, and persisted across
  restarts).
- **Document Customization Studio** with live preview, header/footer blocks, payment/tax/legal notes,
  signature blocks, and per-document visibility toggles in EN, FR, and RW.
- Printing configuration is strictly isolated from accounting balances and enforced by RBAC.

### 2. Startup Mode & Database Selection + Secured LAN Host/Client HTTPS (Requirement 4)

- **Startup Mode & Database Selection screen** allowing users to run in **This Computer (Host / Local
  Database)** mode or **Network Client (Connect to Host)** mode, pick or browse local `.db` files,
  and configure custom backup destinations.
- **Self-signed TLS certificate management** (`server/tlsManager.js`) and **pinned HTTPS LAN proxy**
  (`server/lanProxy.js`) for encrypted Host/Client traffic on local networks.
- **Idempotency key enforcement** (`X-Idempotency-Key`, `server/idempotency.js`) protecting critical
  mutating requests over unreliable LAN links against duplicate posting.

### 3. Multi-Company Management & Strict Company Isolation (Requirement 5)

- Full **multi-company lifecycle** in **JENESIS Settings & Access Point**: create new companies with
  isolated charts of accounts, switch active company per user session, manage per-company user
  memberships and role overrides, and **deactivate / reactivate / archive** companies safely.
- **Strict company isolation** across every database query, API route, report, Messenger conversation,
  and backup/restore operation.
- Deactivating or archiving a company immediately revokes affected sessions for that company without
  touching other active companies.

### 4. Multi-Currency Accounting, ISO 4217 Catalog & XAF/XOF Distinction (Requirement 6)

- Comprehensive **ISO 4217 currency catalog** (`server/isoCurrencies.js`) with explicit separation
  between **XAF (Central African CFA Franc — BEAC, 0 decimals)** and **XOF (West African CFA Franc —
  BCEAO, 0 decimals)**, alongside RWF, USD, EUR, GBP, KES, UGX, TZS, NGN, ZAR, and more.
- **Per-company base currency management** with accounting safety guards (prevents unsafe base-currency
  changes after transactions are posted).
- **Exchange rate management, historical rate lookups, foreign-currency transactions, settlement FX
  gain/loss, and period-end FX revaluation** integrated into the double-entry ledger.
- Respects currency-specific decimal precision (0-decimal currencies such as XAF, XOF, RWF vs 2-decimal
  currencies such as USD, EUR) across formatting and reporting.

### 5. Complete 44-Table Backup & Recovery + Format v2 Compatibility (Requirement 7)

- Upgraded structured company backup export/import to **Format v3**, capturing all **44 company-scoped
  business tables** (including printing profiles, logos, document templates, FX rates, warehouses, FIFO
  layers, transfers, and multi-currency metadata) with a SHA-256 integrity checksum.
- **Full Format v2 backward compatibility**: verified Format v2 backups from JENESIS 1.0.3 restore
  cleanly into JENESIS 1.0.4 without losing data.
- **Dry-run backup inspection (`POST /api/backup/inspect`)** validates checksum, format version,
  company ownership, table coverage, and accounting consistency before any write occurs.
- **Verified pre-restore safety copies** (`backups/pre-restore-*.db`), **company-scoped session
  revocation** (`sessionScope: 'COMPANY_ONLY'`), and **Maintenance `.db` snapshot integrity
  verification** (`POST /api/system/backup/:filename/verify` via `PRAGMA integrity_check`).
- **Calculator & Messenger access restrictions** enforced both in UI and server API: available in
  **Seller** and **Accounting & Business**, strictly excluded from **Network & Maintenance** and
  **Settings & Access Point**.

### 6. Synchronized Built-In Help Manuals & Complete EN / FR / RW Localization (Requirement 8)

- All four built-in Help manuals (`seller`, `admin`, `maintenance`, `settings`) updated across
  **English (EN)**, **French (FR)**, and **Kinyarwanda (RW)** via the deterministic generator
  (`scripts/helpgen/content/{en,fr,rw}.json` → `npm run help:build` / `npm run help:check`).
- Covers every JENESIS 1.0.4 feature accurately with exact localized application names and theme colours
  (Red = Seller, Blue = Accounting & Business, Green = Network & Maintenance, Yellow = Settings &
  Access Point).

---

## Release Artifacts & SHA-256 Checksums

| File | Size | SHA-256 |
|---|---|---|
| `JENESIS 1.0.4 Setup.exe` | 124,228,544 bytes (118.5 MiB) | `22189b45fd0544b77564fc78f5b9943e8cdc4d6f1cc1e29976da503b1b37a040` |
| `JENESIS 1.0.4 Portable.zip` | 172,035,257 bytes (164.1 MiB) | `d80d6791526950408f1410c7943844028f3ef3c766cc457ebb447ce83092bf36` |

*Runtime stack:* **Electron `44.12.0`** (`^44.7.0`, Chromium `152.0.7977.169`, Node `24.23.0`, ABI `149` — security-supported as of December 2026) + **`better-sqlite3` `13.2.0`** (N-API `prebuilds/win32-x64.node`).

Verify on Windows PowerShell or Command Prompt:

```powershell
certutil -hashfile "JENESIS 1.0.4 Setup.exe" SHA256
certutil -hashfile "JENESIS 1.0.4 Portable.zip" SHA256
```

---

## Verification Summary

| Verification Suite | Result |
|---|---|
| Automated regression suite (`npm run test:count`) | **833 checks passed, 0 failed** (48 suites, 0 crashed) |
| Live 6-role × 4-app HTTP permission probe | **16/16 passed** (`1,728` HTTP calls, `0` leaks) |
| Live report reconciliation, Seller, Settings & general checks | **50/50 passed** (total live checks: **66/66**) |
| Playwright E2E integration audit (Chromium, all 14 domains) | **35/35 passed, 0 failed** (0 page errors) |
| Package verification (`scripts/verify-package.cjs`) | **51/51 passed** (Electron `44.12.0` runtime check, Win PE32+ `prebuilds/win32-x64.node`, dual frontend, 4 icons, 0 DBs/tests) |
| Windows installer silent install, 8 `.lnk` shortcuts & live `JENESIS.exe` backend boot (Wine + Xvfb) | **Passed** (4/4 Desktop + 4/4 Start Menu shortcuts verified; Windows `JENESIS.exe` Electron `44.12.0` + `better-sqlite3@13.2.0` served `/api/health` v1.0.4 live) |
| Portable ZIP extraction & package verification | **51/51 passed** |

See **`JENESIS 1.0.4 VERIFICATION REPORT.md`** for full per-domain and per-suite details.

---

## Not Verified Here — Physical Windows PC Checklist

- **Unsigned installer:** Windows SmartScreen will display a warning until a code-signing certificate
  is configured.
- **Physical Windows 10/11 PC:** Installer execution, `.lnk` creation, and Windows `JENESIS.exe`
  backend startup were verified under Wine 10.0 + Xvfb on Linux (and `scripts/smoke-test-installed.ps1`
  is updated for native Windows CI). Native Windows GPU/Electron GUI rendering, Windows Defender,
  SmartScreen, and UAC have not yet been tested on a physical PC for this build.
- **Physical printers:** 58 mm / 80 mm thermal and A4 printing with logos and French/Kinyarwanda
  diacritics have not been run on physical printer hardware.
- **Two physical PCs on a LAN:** Encrypted LAN Host/Client HTTPS, certificate pinning, UDP discovery,
  and Messenger delivery were verified over real local sockets; testing across two separate physical
  computers and routers remains to be run on site.
- **Human visual review:** Automated contrast checks (`test:theme`, 34/34) and headless Chromium
  rendering passed, but Light and Dark modes have not been inspected by human eyes on a physical screen.
