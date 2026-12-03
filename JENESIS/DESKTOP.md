# JENESIS Desktop (Windows) — Architecture, Packaging & Developer Guide

**Current version:** `1.0.4` (branch `dev/jenesis-1.0.4`)

This document describes the Windows desktop packaging of **JENESIS**: four independent desktop
applications (`seller`, `admin`, `maintenance`, `settings`) sharing one local SQLite database and
one accounting engine, packaged into an offline NSIS Windows installer (`JENESIS 1.0.4 Setup.exe`)
and a Portable ZIP (`JENESIS 1.0.4 Portable.zip`).

---

## 1. Architecture Overview

- **Desktop shell (`electron/`):** Electron `44.12.0` (`^44.7.0`, Chromium `152.0.7977.169` + Node `24.23.0`, ABI `149`).
  - `electron/main.cjs`: creates the native window for the requested `--app=<id>` mode (`seller`,
    `admin`, `maintenance`, `settings`), assigns per-app Windows App User Model IDs
    (`com.jenesis.accounting.<app>`) and per-app `.ico` icons, verifies the packaged frontend before
    showing the window, and manages lifecycle/logging (`%APPDATA%\JENESIS\logs\desktop.log`).
  - `electron/preload.cjs`: sandboxed preload bridge (`contextIsolation: true`, `nodeIntegration: false`,
    `sandbox: true`).
  - `electron/backend-manager.cjs`: spawns `server/index.js` using the packaged `JENESIS.exe` with
    `ELECTRON_RUN_AS_NODE=1` (no external Node.js installation required) and waits for `/api/health`.
  - `electron/data-location.cjs`: resolves `%APPDATA%\JENESIS`, adopts legacy `%APPDATA%\GENESIS`
    databases safely by copying and verifying, and creates `backups/` and `logs/`.
  - `electron/dist-location.cjs`: serves the frontend from `resources/app-frontend/` (primary,
    unpacked directory) with `resources/app.asar/dist/` as fallback so blank white screens never occur.
- **Backend (`server/`):** Express + `better-sqlite3` `13.2.0` (N-API Windows x64 prebuild shipped at
  `resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds/win32-x64.node`).
  - Includes startup configuration (`startupConfig.js`), TLS certificate generation & pinning
    (`tlsManager.js`), LAN HTTPS proxy (`lanProxy.js`), idempotency (`idempotency.js`), multi-company
    isolation (`companyManager.js`), ISO 4217 currency catalog & FX (`isoCurrencies.js`, `fx.js`),
    independent printing profiles & Document Customization Studio (`printingProfiles.js`,
    `documentTemplates.js`), Format v3 44-table backup & Format v2 compatibility (`backup.js`),
    app-scope enforcement (`appScope.js`), and double-entry accounting/FIFO/reporting engines.
- **NSIS Installer (`build/installer.nsh`):** creates and cleanly removes 4 Desktop shortcuts and
  4 Start Menu shortcuts (`$SMPROGRAMS\JENESIS\`) with per-app icons and `--app=<id>` arguments while
  preserving `%APPDATA%\JENESIS` on uninstall (`deleteAppDataOnUninstall: false`).

---

## 2. Building Locally

### Prerequisites
- Node.js 24 LTS (`>=22.0.0`, matching Electron `44.12.0`'s embedded Node `24.23.0`; run `npm ci` inside `JENESIS/`).
- On Windows 10/11 x64: `npm run desktop:dist` builds the frontend and Windows NSIS installer directly.
- On Linux x64 (cross-building Windows x64 artifacts): requires `wine` + `wine32:i386` and `zip`. Because `better-sqlite3@13.2.0` ships N-API `prebuilds/win32-x64.node` directly inside npm, no native Windows rebuild or binary swap is required.

### Build & Verification Commands

```bash
cd JENESIS

# 1. Verify Help manuals match JSON sources
npm run help:check

# 2. Run UI import checks and build production frontend
npm run build

# 3. Run full automated regression suite (48 suites, 833 checks)
npm run test:count

# 4. Build Windows x64 NSIS installer (on Windows)
npm run desktop:dist

# 5. Verify packaged win-unpacked directory (50 checks, including Win PE32+ better_sqlite3.node)
node scripts/verify-package.cjs release/win-unpacked

# 6. Create Portable ZIP from verified win-unpacked
# Windows PowerShell: Compress-Archive -Path release\win-unpacked\* -DestinationPath "release\JENESIS 1.0.4 Portable.zip"
# Linux: (cd release/win-unpacked && zip -qr "../JENESIS 1.0.4 Portable.zip" .)
```

### Windows Smoke Test (`scripts/smoke-test-installed.ps1`)

On a Windows 10/11 machine or GitHub Actions Windows runner:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/smoke-test-installed.ps1 -InstallerPath "release\JENESIS 1.0.4 Setup.exe"
```

Exercises silent install, Desktop & Start Menu shortcuts, loopback binding, frontend integrity,
unauthenticated API refusal, first-run setup, sign-in, balanced journal entry & Trial Balance,
**Format v3 44-table backup export & `POST /api/backup/inspect` dry-run**, **multi-company & ISO 4217
XAF/XOF endpoints**, graceful shutdown & relaunch persistence, **idempotent restore with verified
pre-restore safety copy & snapshot integrity check**, dual themes, all 4 apps side-by-side, and silent
uninstall keeping `%APPDATA%\JENESIS\genesis.db`.

---

## 3. Verified 1.0.4 Packaging Results

- **`release/JENESIS 1.0.4 Setup.exe`** — `124,228,544` bytes (118.5 MiB), PE32 NSIS installer wrapping
  x64 Electron `44.12.0` (`^44.7.0`, Chromium `152.0.7977.169`, Node `24.23.0`) + Windows x64 PE32+ `better-sqlite3@13.2.0` (`prebuilds/win32-x64.node`).
- **`release/JENESIS 1.0.4 Portable.zip`** — `172,035,257` bytes (164.1 MiB).
- **`node scripts/verify-package.cjs release/win-unpacked`** — **51/51 passed** (including Electron `44.12.0` runtime check, Windows PE
  `MZ` header verification on `prebuilds/win32-x64.node`, dual frontend verification in both
  `resources/app-frontend/` and `resources/app.asar/dist/`, all 4 app icons, all 1.0.4 server modules,
  and 0 bundled databases/tests/dev tools).
- **Silent install, 8 `.lnk` shortcuts & live Windows `JENESIS.exe` backend boot (Wine 10.0 + Xvfb):**
  all 4 Desktop shortcuts and all 4 Start Menu shortcuts verified at the binary `.lnk` level; installed
  Windows `JENESIS.exe` (Electron `44.12.0` / Node `24.23.0`) booted `app.asar/server/index.js` with `better-sqlite3@13.2.0` (`prebuilds/win32-x64.node`)
  and served `/api/health` (`version: "1.0.4"`) and `resources/app-frontend` live.

### Limits of Verification
- Code signing is not configured (`CSC_LINK` / `CSC_KEY_PASSWORD`), so Windows SmartScreen will display
  a warning on first execution.
- Physical Windows 10/11 PC testing (GPU rendering, Defender/SmartScreen, UAC), physical receipt/A4
  printers, and multi-PC physical LAN networks remain to be tested on physical hardware.
- Electron fuses are not yet configured.

### Diagnostics
Desktop and backend startup logs are written to:
- `%APPDATA%\JENESIS\logs\desktop.log`
- `%APPDATA%\JENESIS\logs\backend-child.log`

---

## 4. Backup & Restore Policy (Format v3)

- **Contents:** Exports all **44 company-scoped business tables** (company settings, printing profiles,
  logos, document templates, currencies & FX rates, chart of accounts, contacts, products, warehouses,
  FIFO layers, transfers, journal entries, sales, purchases, payments, stock counts, etc.). Never exports
  user passwords, active sessions, or cross-company data.
- **Export:** Requires `backup:export`. Produces **Format v3** JSON with a SHA-256 checksum.
- **Dry-Run Inspection:** `POST /api/backup/inspect` validates checksum, format version (v3 or v2),
  company ownership, table counts, and accounting invariants before restoring.
- **Backward Compatibility:** Verified **Format v2** backups from JENESIS 1.0.3 restore cleanly into
  JENESIS 1.0.4.
- **Restore:** Requires `backup:restore`, administrator password, and typed confirmation `RESTORE`.
  Writes a verified SQLite safety copy (`backups/pre-restore-*.db`) before mutating the database inside
  a single atomic transaction, then revokes sessions strictly for the restored company (`COMPANY_ONLY`).
- **Maintenance Snapshots:** `POST /api/system/backup/:filename/verify` validates `.db` snapshots using
  SQLite `PRAGMA integrity_check`.

---

## 5. Security Controls (Verified)

- **Authentication & Rate Limits:** Salted `scrypt` password hashing, brute-force sign-in limits
  (10 failures/account/15 min; 100/client/15 min), password-change limits, restore limits (5/hour),
  and general API rate limits returning HTTP `429` with `Retry-After`.
- **LAN Encryption & Pinning:** Optional LAN Host mode uses self-signed TLS certificates with client
  fingerprint pinning (`server/tlsManager.js`, `server/lanProxy.js`) and `X-Idempotency-Key` protection.
- **HTTP Security Headers:** Strict `Content-Security-Policy` (`default-src 'self'`, no external
  origins), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  and `Cache-Control: no-store` on API responses.
- **Electron Hardening:** Sandboxed renderer, context isolation enabled, Node integration disabled,
  navigation locked to the local backend origin, no `<webview>` or pop-ups.
