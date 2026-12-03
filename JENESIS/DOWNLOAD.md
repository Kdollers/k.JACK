# Download & Install JENESIS 1.0.4 (Windows)

**Four independent desktop applications in one installation, sharing one company database — offline,
self-contained, with no browser or command prompt required.**

> **Release status:** JENESIS `1.0.4` artifacts have been built and verified on branch
> `dev/jenesis-1.0.4` awaiting final release approval. Production JENESIS `1.0.3` (`main` / `v1.0.3`)
> remains untouched until publication is approved.

---

## 1. What is included in JENESIS 1.0.4

| Application Shortcut | Colour | Purpose |
|---|---|---|
| **JENESIS Seller** | Red | Fast counter sales, POS checkout, customers, stock lookup, and counter receipt printing. Includes Calculator and Messenger. No accounting ledger or financial reports. |
| **JENESIS Accounting & Business** | Blue | Complete business operations: sales, purchases, FIFO inventory & multi-warehouse stock transfers, banking, double-entry accounting, multi-currency FX & revaluation, and all financial reports. Includes Calculator and Messenger. |
| **JENESIS Network & Maintenance** | Green | Startup Host/Client mode, LAN HTTPS & TLS certificate pinning, service diagnostics, SQLite `.db` snapshots, integrity verification (`PRAGMA integrity_check`), and logs. No business screens; no Calculator; no Messenger. |
| **JENESIS Settings & Access Point** | Yellow | Multi-company management & isolation, 6 user roles & per-app permissions, tax rates, ISO 4217 currencies (with explicit `XAF` / `XOF` distinction), independent Seller & Accounting printing profiles, Document Customization Studio, Format v3 44-table backups & restoration, language (EN/FR/RW), and Light/Dark theme. No Calculator; no Messenger. |

### Highlights in 1.0.4
- **Independent Printing Profiles & Document Customization Studio** (separate profiles, logos, paper sizes, and templates for Seller vs Accounting & Business).
- **Startup Mode & Database Selection** (Local Host vs Network Client with pinned HTTPS LAN transport and `X-Idempotency-Key` protection).
- **Multi-Company Management & Isolation** (create, switch, deactivate, reactivate, and archive companies with strict session and data isolation).
- **Multi-Currency Accounting & ISO 4217 Catalog** (distinct `XAF` Central African CFA Franc and `XOF` West African CFA Franc with 0 decimals, base currency guards, exchange rates, FX gain/loss, and revaluation).
- **Format v3 Complete 44-Table Backup & Recovery** (dry-run inspection, verified pre-restore safety copies, company-scoped session sign-out, Maintenance `.db` integrity checks, and full **Format v2 backward compatibility**).
- **Synchronized Built-In Help Manuals** (`F1`) in English, French, and Kinyarwanda across all four apps.

---

## 2. Release Files & SHA-256 Checksums

| File | Size | SHA-256 |
|---|---|---|
| `JENESIS 1.0.4 Setup.exe` | 124,228,544 bytes (118.5 MiB) | `22189b45fd0544b77564fc78f5b9943e8cdc4d6f1cc1e29976da503b1b37a040` |
| `JENESIS 1.0.4 Portable.zip` | 172,035,257 bytes (164.1 MiB) | `d80d6791526950408f1410c7943844028f3ef3c766cc457ebb447ce83092bf36` |

*Packaged runtime:* Electron `44.12.0` (`^44.7.0`, Chromium `152.0.7977.169`, Node `24.23.0`) + `better-sqlite3` `13.2.0` (N-API).

Companion checksum files are generated alongside the artifacts:
- `JENESIS 1.0.4 Setup.exe.sha256`
- `JENESIS 1.0.4 Portable.zip.sha256`

---

## 3. Verify Your Download

Open PowerShell or Command Prompt in the folder where you saved the file and run:

```powershell
certutil -hashfile "JENESIS 1.0.4 Setup.exe" SHA256
```

or for the portable package:

```powershell
certutil -hashfile "JENESIS 1.0.4 Portable.zip" SHA256
```

Compare the printed hash against the SHA-256 value in Section 2 above.

---

## 4. Installing on Windows (Windows 10 / 11, 64-bit)

### Option A — Standard Installer (`JENESIS 1.0.4 Setup.exe`, recommended)

1. Double-click **`JENESIS 1.0.4 Setup.exe`**.
2. Because the installer is not code-signed, Windows SmartScreen may show *"Windows protected your PC"*.
   Click **More info → Run anyway**.
3. Follow the setup wizard (choose your install folder or accept the default).
4. When installation completes, **four shortcuts** appear on your Desktop and in **Start Menu → JENESIS**:
   - **JENESIS Seller** (`--app=seller`)
   - **JENESIS Accounting & Business** (`--app=admin`)
   - **JENESIS Network & Maintenance** (`--app=maintenance`)
   - **JENESIS Settings & Access Point** (`--app=settings`)
5. Double-click any shortcut to launch. On first run, choose **This Computer (Host / Local Database)**
   or **Network Client (Connect to Host)**, then complete first-run setup or sign in.

### Option B — Portable Package (`JENESIS 1.0.4 Portable.zip`, no install)

1. Extract **`JENESIS 1.0.4 Portable.zip`** to any folder (Documents, Desktop, or USB drive).
2. Double-click **`JENESIS.exe`**, or create shortcuts passing `--app=seller`, `--app=admin`,
   `--app=maintenance`, or `--app=settings`.
3. Business data is stored in `%APPDATA%\JENESIS`, so portable and installed runs share the same
   database. To remove the portable build, simply delete the extracted folder.

### System Requirements
- Windows 10 or Windows 11, 64-bit (`x64`).
- Approximately 450 MB of free disk space.
- Works completely offline — no external Node.js, database server, or browser required.

---

## 5. Where Your Data Lives & How to Back It Up

| Data | Location |
|---|---|
| **Active company database** | `%APPDATA%\JENESIS\genesis.db` |
| **Pre-restore & manual backups** | `%APPDATA%\JENESIS\backups\` |
| **Application & backend logs** | `%APPDATA%\JENESIS\logs\desktop.log` and `backend-child.log` |
| **Startup & network settings** | `%APPDATA%\JENESIS\startup-config.json` and `network.json` |

- **Recommended daily backup:** open **JENESIS Settings & Access Point → Backup & Restore** and export
  a **Format v3 (44-table)** verified JSON backup. Before restoring, run **Inspect Backup** to confirm
  integrity without touching live data.
- **Full SQLite snapshots:** open **JENESIS Network & Maintenance** to create and verify (via SQLite
  `PRAGMA integrity_check`) binary `.db` snapshots.
- **Uninstall safety:** uninstalling JENESIS removes the program files and shortcuts while **leaving
  `%APPDATA%\JENESIS` untouched**.

---

## 6. Verification Summary & Known Limits

### Verified on this build
- **833/833** automated regression checks across 48 suites (0 failed, 0 crashed).
- **66/66** live server checks (including **1,728** HTTP calls in the 6-role × 4-app permission probe,
  report reconciliation, Seller, Settings, and general checks).
- **35/35** Playwright E2E checks in headless Chromium covering all 4 apps, Startup mode, EN/FR/RW,
  Light/Dark modes, Calculator/Messenger restrictions, multi-company, XAF/XOF, Format v3 backup/inspect,
  printing profiles, warehouses, and balanced financial reports.
- **51/51** package verification checks (`scripts/verify-package.cjs`) confirming security-supported
  Electron `44.12.0` runtime (not EOL Electron 33), Windows PE32+ x64 `better-sqlite3@13.2.0`
  (`prebuilds/win32-x64.node`), dual frontend directories, all 4 `.ico` files, and zero bundled databases/tests.
- **Silent installation, all 4 Desktop + 4 Start Menu `.lnk` shortcuts, Portable ZIP extraction, and
  live Windows `JENESIS.exe` backend boot** verified under Wine 10.0 + Xvfb.

### Not yet tested on physical hardware
- **Unsigned binary:** SmartScreen warns on first launch.
- **Physical Windows 10/11 PC:** Native Windows GUI/GPU rendering, Defender, SmartScreen, and UAC have
  not been exercised on physical Windows hardware yet for 1.0.4.
- **Physical printers:** 58 mm / 80 mm thermal and A4 output with logos and FR/RW accents are untested on
  physical printers.
- **Two physical PCs on a LAN:** Multi-machine LAN discovery, pinned HTTPS, and Messenger have been
  verified over local sockets, not across two separate physical PCs and routers.
- **Human visual inspection:** Automated contrast checks (34/34) passed; physical visual inspection of
  Light and Dark modes is recommended on first launch.
