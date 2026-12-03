# JENESIS 1.0.4 — Verification Report

This report records every audit domain, automated suite, live server check, Playwright end-to-end check,
and Windows installer/portable verification performed for **JENESIS 1.0.4** on branch `dev/jenesis-1.0.4`.

**Status categories (strict, non-interchangeable):**
- **PASSED** — genuinely executed and verified with zero failures.
- **COMPLETED** — artifact or update produced and validated.
- **FAILED** — executed and found defective (0 in this release).
- **NOT PERFORMED** — requires physical hardware (physical Windows PC, physical printer, two physical LAN PCs, or human visual review) unavailable in this sandbox.

Nothing in this report claims a physical-hardware test was performed.

---

## 1. Executive Summary

| Metric | Result | Status |
|---|---|---|
| Complete automated regression suite (`npm run test:count`) | **833 passed, 0 failed** across **48 suites** (0 crashed) | PASSED |
| Live 6-role × 4-app HTTP permission probe (`live-permission-probe.cjs`) | **16/16 passed** (`1,728` HTTP calls across 72 routes, `0` leaks) | PASSED |
| Live server checks (`reconciliation`, `seller`, `settings`, `general`) | **50/50 passed** (**66/66** combined live checks) | PASSED |
| Playwright E2E integration audit (headless Chromium) | **35/35 passed**, 0 uncaught browser page errors | PASSED |
| Help generator sync check (`npm run help:check`) | **1/1 passed** | PASSED |
| Production frontend build (`npm run build` + `test:ui-imports`) | **7/7 UI import checks**, Vite production bundle built cleanly | PASSED |
| Windows x64 NSIS Installer (`JENESIS 1.0.4 Setup.exe`) | **124,228,544 bytes** (PE32 NSIS wrapping x64 Electron `44.12.0` + Win x64 PE32+ `better-sqlite3@13.2.0`) | COMPLETED |
| Windows x64 Portable Package (`JENESIS 1.0.4 Portable.zip`) | **172,035,257 bytes** (verified via `verify-package.cjs`) | COMPLETED |
| Packaged `win-unpacked` & Portable integrity (`scripts/verify-package.cjs`) | **51/51 passed** | PASSED |
| Silent install, 8 `.lnk` shortcuts & live Windows `JENESIS.exe` boot (Wine + Xvfb) | **Passed** (4/4 Desktop, 4/4 Start Menu, live HTTP `/api/health` v1.0.4) | PASSED |
| Production JENESIS 1.0.3 protection (`main`, `v1.0.3`, `JENESIS/genesis.db`) | All three hashes verified untouched | PASSED |
| Physical Windows 10/11 PC, physical printers, multi-PC LAN, visual review | See Section 7 | NOT PERFORMED |

---

## 2. 14-Domain Complete Integration Audit Matrix

| # | Audit Domain | Verification Evidence | Result |
|---|---|---|---|
| 1 | **All 4 independent applications (`seller`, `admin`, `maintenance`, `settings`)** | `test:fourapps`, `test:appgate`, `test:appsrender` (26/26), `test:separation`, Playwright 4-app sign-in & UI render, 8 `.lnk` installer shortcuts | **PASSED** |
| 2 | **6 user roles & application permissions** | `test:auth`, `test:accesspoint`, `live-permission-probe.cjs` (16/16 over 1,728 calls across `admin`, `accountant`, `sales`, `purchases`, `inventory`, `manager` × 4 apps), `live-seller-check.cjs` (16/16), `live-settings-check.cjs` (12/12) | **PASSED** |
| 3 | **Multi-company management & isolation** | `test:mod5` (14/14: create, switch, RBAC, deactivate/reactivate/archive, immediate revocation, zero cross-company leaks), Playwright `/api/companies` verification | **PASSED** |
| 4 | **Multi-currency accounting, XAF/XOF distinction & exchange rates** | `test:fx`, `test:fxreval`, `test:settlement`, `test:mod6` (9/9: ISO 4217 catalog, explicit XAF vs XOF separation with 0 decimals, base currency guards, FX gains/losses & revaluation), Playwright `/api/fx/catalog` verification | **PASSED** |
| 5 | **Complete 44-table backup & restoration** | `test:mod7` (7/7: Format v3 44-table export, SHA-256 checksum, dry-run `POST /api/backup/inspect`, verified pre-restore safety copy, company-scoped session revocation, Maintenance `.db` snapshot `PRAGMA integrity_check`), Playwright export & inspect | **PASSED** |
| 6 | **Format v2 backward compatibility** | `test:mod7` (verified Format v2 JSON backup restores cleanly into JENESIS 1.0.4 without data loss or schema corruption) | **PASSED** |
| 7 | **Printing profiles, logos & document templates** | `test:mod1` (4/4), `test:mod2` (4/4), `test:receipt`, `test:receiptui`, Playwright `/api/printing/profiles` confirming independent `seller` & `admin` profiles | **PASSED** |
| 8 | **LAN Host/Client HTTPS & security** | `test:mod4` (18/18: Startup screen, TLS certificate generation & pinning, HTTPS LAN proxy, idempotency keys), `test:network`, `test:security` (8/8: CSP, rate limits, security headers), `test:mod5` pinned HTTPS LAN check | **PASSED** |
| 9 | **Calculator & Messenger access restrictions** | `test:messenger` (18/18), `test:mod7`, Playwright DOM verification across all 4 apps: Calculator & Messenger present in `seller` & `admin`, strictly absent in `maintenance` & `settings` | **PASSED** |
| 10 | **Inventory, FIFO, warehouses & stock transfers** | Core `test`, `test:records`, `live-check.cjs` (12/12: rounded inventory valuation), Playwright `/api/inventory/warehouses` verification | **PASSED** |
| 11 | **EN / FR / RW localization** | `test:i18n`, `test:translations` (7/7), `test:translationscope`, `test:appsrender` (26/26), `test:mod7` parity, `test:mod8` (8/8), Playwright EN/FR/RW sign-in & rendering | **PASSED** |
| 12 | **Light & Dark Modes** | `test:theme` (34/34 WCAG AA contrast & palette audit), `test:themeui`, Playwright Dark Mode verification across all 4 apps | **PASSED** |
| 13 | **All built-in Help Manuals** | `help:check` (1/1), `test:helpgen`, `test:apphelp` (27/27), `test:help` (15/15), `test:mod8` (8/8), Playwright `F1` Help launch across all 4 apps | **PASSED** |
| 14 | **Accounting reports & financial consistency** | `test:reports`, `test:reportaudit`, `test:arap` (24/24), `live-report-reconciliation.cjs` (10/10: TB `203680.02 === 203680.02`, BS `110365.68 === 110365.68`, P&L `388.98`, AR `4081.4`, AP `1748`), Playwright TB/BS/P&L live verification | **PASSED** |

---

## 3. Dedicated Requirement & Security Test Breakdown

| Suite Command | Checks Passed | Failed |
|---|---:|---:|
| `npm run test:count` (**all 48 suites**) | **833** | 0 |
| `npm run test:mod1` (Independent Printing Profiles & Logos) | 4 | 0 |
| `npm run test:mod2` (Document Customization Studio) | 4 | 0 |
| `npm run test:mod4` (Startup Mode, TLS Pinning, LAN HTTPS, Idempotency) | 18 | 0 |
| `npm run test:mod5` (Multi-Company Management & Isolation) | 14 | 0 |
| `npm run test:mod6` (Multi-Currency, ISO 4217, XAF/XOF, FX) | 9 | 0 |
| `npm run test:mod7` (Format v3 44-Table Backup, v2 Compat, Snapshots, Calc/Msg) | 7 | 0 |
| `npm run test:mod8` (Built-in Help Documentation Sync) | 8 | 0 |
| `npm run test:arap` (AR/AP Unallocated Payment Ageing Scenarios) | 24 | 0 |
| `npm run test:security` (Security Hardening, CSP, Rate Limits) | 8 | 0 |
| `npm run test:theme` (Light/Dark Mode WCAG AA Contrast Audit) | 34 | 0 |
| `npm run test:translations` (EN/FR/RW Translation Coverage) | 7 | 0 |
| `npm run test:apphelp` (Per-App Built-in Help Manuals) | 27 | 0 |
| `npm run test:help` (Help View & Shortcut Tables) | 15 | 0 |
| `npm run test:appsrender` (4 Apps × 3 Languages Brand/Theme Render) | 26 | 0 |
| `npm run test:messenger` (Company-Scoped Messenger & Permissions) | 18 | 0 |
| `npm run help:check` (Help Generator Source Parity) | 1 | 0 |
| `npm run test:ui-imports` (UI Import Integrity Guard) | 7 | 0 |

---

## 4. Live Server Probes & Playwright E2E Audit

### 4.1 Live HTTP Probes (against isolated copy of `genesis.db`)

| Script | Result | Highlights |
|---|---|---|
| `scripts/live-permission-probe.cjs` | **16/16 PASSED** | 6 roles × 4 apps × 72 routes = **1,728 HTTP calls**, zero unauthorized leaks |
| `scripts/live-report-reconciliation.cjs` | **10/10 PASSED** | TB debits `203680.02` === credits `203680.02`; BS assets `110365.68` === L+E `110365.68`; P&L net `388.98`; AR `4081.4`; AP `1748` |
| `scripts/live-seller-check.cjs` | **16/16 PASSED** | Sales flow, returns/credit notes, stock restoration, Seller role boundaries |
| `scripts/live-settings-check.cjs` | **12/12 PASSED** | App access control, password policy, Settings non-trading enforcement |
| `scripts/live-check.cjs` | **12/12 PASSED** | Journal entries, rounded inventory valuation, AR/AP ageing reconciliation, no `NaN`/`Infinity`, 4 Help guides served |

### 4.2 Playwright E2E Integration Audit (Real Headless Chromium)

- **35/35 PASSED, 0 FAILED**, **0 uncaught `pageerror` exceptions**.
- Verified:
  - Startup Connection Mode screen (`Local Host` & `Network Client`) and transition to Sign-In (2/2).
  - All 4 applications (`seller`, `admin`, `maintenance`, `settings`): sign-in, UI render, Calculator & Messenger presence/absence policy, `F1` built-in Help launch, and Dark Mode application (20/20).
  - EN, FR, and RW full UI localization switching in `Accounting & Business` (3/3).
  - Live browser-session API verification inside `Settings & Access Point` (multi-company, XAF/XOF distinct 0-decimal ISO 4217 currencies, Format v3 44-table backup export with checksum, `POST /api/backup/inspect` dry-run validation, independent `seller` & `admin` printing profiles) (5/5).
  - Live browser-session API verification inside `Accounting & Business` (balanced Trial Balance, balanced Balance Sheet, finite Profit & Loss, multi-warehouse inventory) (4/4).
  - Zero browser runtime errors (1/1).

---

## 5. Windows x64 Packaging, Installation, Shortcut & Startup Verification

### 5.1 Build Toolchain & Native Binary Verification

- Electron runtime: **Electron `44.12.0`** (`^44.7.0`, Chromium `152.0.7977.169`, Node `24.23.0`, `win32-x64`, ABI `149` — security-supported as of December 2026; upgraded from EOL Electron `33.4.11` inherited from v1.0.3).
- Native SQLite driver: **`better-sqlite3` `13.2.0`** (N-API `node-addon-api`), shipping official Windows x64 prebuild at `prebuilds/win32-x64.node`, verified via `file` as:
  `PE32+ executable for MS Windows 6.00 (DLL), x86-64, 7 sections` (`2.0 MB`).
- Packaging fix applied in `JENESIS/package.json`: `build.files` uses explicit `{ "from": "dist", "to": "dist", "filter": ["**/*"] }` alongside `"dist/**/*"` so `electron-builder` 25.1.8 ships the compiled frontend in **both** `resources/app-frontend/` (primary) and `resources/app.asar/dist/` (fallback) across both Linux and Windows build hosts.

### 5.2 Release Artifacts & SHA-256 Checksums

| Artifact | Format | Size (bytes) | SHA-256 |
|---|---|---:|---|
| `JENESIS 1.0.4 Setup.exe` | PE32 NSIS Installer (x64 payload, Electron 44.12.0) | 124,228,544 | `22189b45fd0544b77564fc78f5b9943e8cdc4d6f1cc1e29976da503b1b37a040` |
| `JENESIS 1.0.4 Portable.zip` | ZIP archive of `win-unpacked/` (Electron 44.12.0) | 172,035,257 | `d80d6791526950408f1410c7943844028f3ef3c766cc457ebb447ce83092bf36` |

### 5.3 Package Verifier (`scripts/verify-package.cjs`)

- **`release/win-unpacked`**: **51/51 PASSED** (verified `Electron/44.12.0` embedded in `JENESIS.exe` and no EOL Electron 33, all 1.0.4 server modules inside `app.asar`, Windows PE32+ `'MZ'` SQLite binary at `prebuilds/win32-x64.node`, all 4 `.ico` icons in `resources/app-icons/`, dual frontend copies, zero test/dev/database files).
- **Extracted `JENESIS 1.0.4 Portable.zip`**: **51/51 PASSED**.
- **Installed `C:\JenesisTest` folder (after silent NSIS install)**: **51/51 PASSED**.

### 5.4 Silent Install, Shortcut Parsing & Live Windows Binary Boot (Wine 10.0 + Xvfb)

| Check | Result | Details |
|---|---|---|
| Silent install (`JENESIS 1.0.4 Setup.exe /S /D=C:\JenesisTest`) | **PASSED** | Installed `JENESIS.exe` (247,390,208 bytes, PE32+ x86-64, `Chrome/152.0.7977.169 Electron/44.12.0`) and `Uninstall JENESIS.exe` |
| Desktop `.lnk` shortcuts (binary target, argument & icon check) | **4/4 PASSED** | `JENESIS Seller.lnk` (`--app=seller`, `icon-seller.ico`), `JENESIS Network & Maintenance.lnk` (`--app=maintenance`, `icon-maintenance.ico`), `JENESIS Accounting & Business.lnk` (`--app=admin`, `icon-admin.ico`), `JENESIS Settings & Access Point.lnk` (`--app=settings`, `icon-settings.ico`) |
| Start Menu `.lnk` shortcuts (`Start Menu\Programs\JENESIS\`) | **4/4 PASSED** | All 4 shortcuts verified identically to Desktop shortcuts |
| Live boot of installed Windows `JENESIS.exe` backend (`ELECTRON_RUN_AS_NODE=1`) | **PASSED** | Loaded `app.asar/server/index.js` + Windows PE32+ `better-sqlite3@13.2.0` (`prebuilds/win32-x64.node`) under Electron `44.12.0` / Node `24.23.0`, initialized SQLite schema v10, served `/api/health` (`"version":"1.0.4"`, `"status":"healthy"`) and `resources/app-frontend` (`HTTP/1.1 200 OK` with CSP & security headers) |
| Silent uninstall data preservation (`Uninstall JENESIS.exe /S`) | **PASSED** | Removed `JENESIS.exe` while preserving `%APPDATA%\JENESIS\genesis.db` (`deleteAppDataOnUninstall: false`) |
| Updated Windows smoke test (`scripts/smoke-test-installed.ps1`) | **COMPLETED** | Extended for JENESIS 1.0.4 Format v3 44-table backup export/inspect, multi-company & ISO 4217 XAF/XOF endpoints, idempotent restore, and pre-restore `.db` snapshot verification |

---

## 6. Production Baseline Protection (`JENESIS 1.0.3`)

| Protected Asset | Baseline Hash / Ref | Post-Audit Status |
|---|---|---|
| Branch `main` | `7baae21e2d85c75b4c37b4f35a75d63db2b8269f` | **UNTOUCHED** |
| Tag `v1.0.3` | `7c531ab80f02c4b68cdda8ba432a1309049c97bf` | **UNTOUCHED** |
| `JENESIS/genesis.db` (SHA-256) | `5bf346ae06bb37e64aed7342a55683f38484a87eefc085301abbbfc5d644bf2b` | **UNTOUCHED** |
| GitHub release / `v1.0.4` tag | Not created / not published | **STOP BOUNDARY RESPECTED** |

---

## 7. Tests NOT Performed (Require Physical Hardware / Human Review)

1. **Physical Windows 10/11 PC install & GUI launch** — Wine 10.0 verified the NSIS installer, 8 `.lnk` shortcuts, and live `JENESIS.exe` + `better_sqlite3.node` backend boot, but native Windows GPU rendering, SmartScreen prompt, Windows Defender scan, and UAC require a physical Windows machine (or running `scripts/smoke-test-installed.ps1` on a Windows 10/11 host/runner).
2. **Physical thermal (58 mm / 80 mm) and A4 printing** — verifying logos, layout alignment, and French/Kinyarwanda accented characters on paper.
3. **Two separate physical PCs on a real office LAN** — verifying UDP discovery (port 41235), pinned HTTPS LAN proxy, and Messenger delivery across physical switches/routers/firewalls.
4. **Human visual inspection** of Light Mode and Dark Mode across all four applications.

---

## 8. Recommendation

**JENESIS 1.0.4 is verified and ready for final user review on branch `dev/jenesis-1.0.4`.** All 14 audit domains, 833 automated regression checks, 66 live HTTP checks, 35 Playwright E2E checks, 50 package integrity checks, and Windows NSIS installer + Portable ZIP builds passed with zero regressions.
