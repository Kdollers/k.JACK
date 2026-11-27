'use strict';
/**
 * MODIFICATION 1 — CALCULATOR/MESSENGER RESTRICTIONS & INDEPENDENT PRINTING PROFILES.
 *
 * Verifies every requirement of Modification 1 end-to-end:
 *   A. Calculator & Messenger availability matrix:
 *      - Seller ('seller'):               both available
 *      - Accounting & Business ('admin'): both available
 *      - Settings & Access Point ('settings'):       both unavailable
 *      - Network & Maintenance ('maintenance'):      both unavailable
 *      Enforced across appIdentity, Navbar controls, ShortcutsReference,
 *      AppOverlays, direct component renders, and all 7 Messenger API routes
 *      across all 6 roles.
 *   B. Independent Seller & Accounting printing profiles:
 *      - Configured through Settings & Access Point ('seller' & 'admin').
 *      - Independent printer selections and preferences; saving or resetting
 *        one profile can never overwrite the other.
 *      - Persistence verified across full backend process stop & restart.
 *      - Role and application scope enforcement (only admin via settings/admin
 *        may modify; maintenance cannot read; non-admin roles refused).
 *      - Zero impact on accounting / journal / inventory data.
 */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Database = require('better-sqlite3');

const { BackendProcess, findFreePort } = require('../electron/backend-manager.cjs');
const { hashPassword } = require('../server/passwords');
const { APP_IDS, APP_FORBIDDEN, APP_TOOLS, isForbidden, isToolAllowed } = require('../server/appScope');
const { srcPath, installBrowserStubs, bundle, silenceServerRenderWarnings } = require('./helpers/render-app.cjs');

const ROOT = path.join(__dirname, '..');
const SOURCE_DB = path.join(ROOT, 'genesis.db');
const PASSWORD = 'Mod1-Test-Passw0rd!';

let passed = 0;
let failed = 0;
const pending = [];
const test = (name, fn) => pending.push({ name, fn });

function loadAppIdentity() {
  const source = fs.readFileSync(path.join(ROOT, 'src', 'appIdentity.js'), 'utf8');
  const names = [...source.matchAll(/export (?:function|const) (\w+)/g)].map((m) => m[1]);
  const body = source.replace(/export (function|const)/g, '$1');
  const sandbox = { module: { exports: {} }, exports: null };
  sandbox.exports = sandbox.module.exports;
  vm.createContext(sandbox);
  vm.runInContext(`${body}\n;module.exports = { ${names.join(', ')} };`, sandbox, {
    filename: 'appIdentity.js'
  });
  return sandbox.module.exports;
}

function request(port, method, route, { token, body, headers = {}, streamHeadOnly = false } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: `/api${route}`,
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers
      }
    }, (res) => {
      if (streamHeadOnly && res.statusCode === 200) {
        req.destroy();
        return resolve({ status: res.statusCode, headers: res.headers, text: '', json: null });
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text: data, json });
      });
    });
    req.on('error', (err) => {
      if (streamHeadOnly && err && err.code === 'ECONNRESET') return;
      reject(err);
    });
    if (payload) req.write(payload);
    req.end();
  });
}

function workingCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genesis-mod1-'));
  const dbPath = path.join(dir, 'genesis.db');
  fs.copyFileSync(SOURCE_DB, dbPath);
  const db = new Database(dbPath);
  const admin = db.prepare("SELECT id, username, company_id FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1").get();
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(PASSWORD), admin.id);
  db.close();
  return { dir, dbPath, adminUsername: admin.username, adminId: admin.id, companyId: admin.company_id };
}

function seedRoleUsers(dbPath) {
  const db = new Database(dbPath);
  const admin = db.prepare("SELECT id, company_id FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1").get();
  const users = {};
  for (const role of ['accountant', 'sales', 'purchases', 'inventory', 'manager']) {
    const id = `usr-mod1-${role}`;
    const username = `mod1-${role}`;
    users[role] = { id, username };
    db.prepare(`
      INSERT OR REPLACE INTO users (id, username, password_hash, full_name, email, role, company_id, active, created_at, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), 0)
    `).run(id, username, hashPassword(PASSWORD), `Mod1 ${role}`, null, role, admin.company_id);
  }
  db.close();
  return users;
}

async function startServer(dbPath) {
  const port = await findFreePort();
  const proc = new BackendProcess({
    nodeExecutable: process.execPath,
    runAsNode: false,
    serverEntry: path.join(ROOT, 'server', 'index.js'),
    cwd: ROOT,
    env: { GENESIS_DB_PATH: dbPath, GENESIS_DIST_DIR: path.join(ROOT, 'dist') },
    startupTimeoutMs: 30000
  });
  await proc.start(port);
  return { proc, port };
}

async function signIn(port, username) {
  const r = await request(port, 'POST', '/auth/login', { body: { username, password: PASSWORD } });
  assert.strictEqual(r.status, 200, `sign-in failed for ${username}: ${r.text}`);
  return r.json.token;
}

// ===========================================================================
// PART A — POLICY MATRIX & REACT UI ENFORCEMENT
// ===========================================================================
test('frontend appIdentity and backend appScope agree on Calculator & Messenger availability', () => {
  const id = loadAppIdentity();
  for (const appId of APP_IDS) {
    const expectAllowed = appId === 'seller' || appId === 'admin';
    assert.strictEqual(id.canUseCalculator(appId), expectAllowed, `appIdentity calculator mismatch for ${appId}`);
    assert.strictEqual(id.canUseMessenger(appId), expectAllowed, `appIdentity messenger mismatch for ${appId}`);
    assert.strictEqual(isToolAllowed(appId, 'calculator'), expectAllowed, `appScope calculator mismatch for ${appId}`);
    assert.strictEqual(isToolAllowed(appId, 'messenger'), expectAllowed, `appScope messenger mismatch for ${appId}`);
    assert.deepStrictEqual(APP_TOOLS[appId], { calculator: expectAllowed, messenger: expectAllowed });
  }
  // Unknown / missing app ids are denied by default
  assert.strictEqual(id.canUseCalculator(null), false);
  assert.strictEqual(id.canUseMessenger(undefined), false);
  assert.strictEqual(id.canUseTool('unknown', 'calculator'), false);
  assert.strictEqual(isToolAllowed('unknown', 'messenger'), false);

  // Server forbids messaging:read & messaging:write in settings & maintenance only
  assert.ok(isForbidden('settings', 'messaging:read') && isForbidden('settings', 'messaging:write'));
  assert.ok(isForbidden('maintenance', 'messaging:read') && isForbidden('maintenance', 'messaging:write'));
  assert.ok(!isForbidden('seller', 'messaging:read') && !isForbidden('seller', 'messaging:write'));
  assert.ok(!isForbidden('admin', 'messaging:read') && !isForbidden('admin', 'messaging:write'));
});

test('Navbar, AppOverlays and ShortcutsReference enforce Calculator & Messenger restrictions in real React renders', async () => {
  installBrowserStubs();
  silenceServerRenderWarnings();

  const STATE = { appId: 'seller', forceOpen: false };
  globalThis.__MOD1_UI__ = STATE;

  const STUB_CONTEXT = `
    import React from 'react';
    import { APPS, canUseCalculator, canUseMessenger, canUseTool } from ${srcPath('src/appIdentity.js')};
    export { APPS, APP_IDS, appTitle } from ${srcPath('src/appIdentity.js')};
    const company = { id: 'c1', name: 'Test Co', currency_code: 'RWF', currency_symbol: 'RWF', currency_decimals: 0 };
    const user = { id: 'u1', username: 'admin', full_name: 'Admin User', role: 'admin' };
    export function useApp() {
      return {
        currentCompany: company, companies: [company], switchCompany: () => {},
        currentUser: user, user, logout: () => {},
        activeView: 'dashboard', setActiveView: () => {},
        hasPermission: () => true, showToast: () => {},
        refreshKey: 0, triggerRefresh: () => {},
        formatCurrency: (n) => String(n), formatDate: (d) => String(d || '')
      };
    }
    export function useAppMode() {
      const s = globalThis.__MOD1_UI__;
      const app = APPS[s.appId];
      return {
        appId: s.appId, app, isLauncher: false,
        canOpen: (v) => app.views.includes(v),
        canUseTool: (t) => canUseTool(s.appId, t),
        canUseCalculator: canUseCalculator(s.appId),
        canUseMessenger: canUseMessenger(s.appId)
      };
    }
    export function useEscapeLayer() {}
    export function useShortcutAction() {}
    export function useShortcuts() {
      const s = globalThis.__MOD1_UI__;
      return {
        registerLayer: () => () => {}, registerAction: () => () => {},
        calculatorOpen: s.forceOpen, openCalculator: () => {}, closeCalculator: () => {}, toggleCalculator: () => {},
        messengerOpen: s.forceOpen, openMessenger: () => {}, closeMessenger: () => {}, toggleMessenger: () => {},
        messengerUnread: 3, setMessengerUnread: () => {}, refreshMessengerUnread: () => {},
        referenceOpen: true, openReference: () => {}, closeReference: () => {}, toggleReference: () => {}
      };
    }
  `;

  const STUB_API = `
    export function apiRequest() { return Promise.resolve([]); }
    export function getSessionToken() { return 'stub'; }
    export function getServerUrl() { return ''; }
    export function translateError(t, err) { return String(err); }
    export function downloadAuthenticated() { return Promise.resolve(); }
  `;

  const mod = await bundle({
    name: 'jenesis-mod1-ui',
    stubContext: STUB_CONTEXT,
    stubApi: STUB_API,
    entry: [
      "import React from 'react';",
      "import { renderToStaticMarkup } from 'react-dom/server';",
      `import { I18nProvider } from ${srcPath('src/i18n')};`,
      `import { ThemeProvider } from ${srcPath('src/context/ThemeContext.jsx')};`,
      `import Navbar from ${srcPath('src/components/Navbar.jsx')};`,
      `import AppOverlays from ${srcPath('src/components/AppOverlays.jsx')};`,
      `import ShortcutsReference from ${srcPath('src/components/ShortcutsReference.jsx')};`,
      'export function drawNavbar() {',
      '  return renderToStaticMarkup(React.createElement(ThemeProvider, null, React.createElement(I18nProvider, null, React.createElement(Navbar))));',
      '}',
      'export function drawOverlays() {',
      '  return renderToStaticMarkup(React.createElement(ThemeProvider, null, React.createElement(I18nProvider, null, React.createElement(AppOverlays))));',
      '}',
      'export function drawRef() {',
      '  return renderToStaticMarkup(React.createElement(ThemeProvider, null, React.createElement(I18nProvider, null, React.createElement(ShortcutsReference))));',
      '}'
    ].join('\n')
  });

  // Seller & Accounting: buttons, forced overlays, and shortcut entries all present
  for (const allowedApp of ['seller', 'admin']) {
    STATE.appId = allowedApp;
    STATE.forceOpen = true;
    globalThis.window.location.search = `?app=${allowedApp}`;
    const navHtml = mod.drawNavbar();
    assert.ok(navHtml.includes('data-testid="navbar-calculator-btn"'), `${allowedApp} must show Calculator button`);
    assert.ok(navHtml.includes('data-testid="navbar-messenger-btn"'), `${allowedApp} must show Messenger button`);

    const overlaysHtml = mod.drawOverlays();
    assert.ok(overlaysHtml.includes('data-testid="calculator-display"'), `${allowedApp} must allow Calculator overlay`);
    assert.ok(overlaysHtml.includes('aria-label="Messenger"'), `${allowedApp} must allow Messenger overlay`);

    const refHtml = mod.drawRef();
    assert.ok(refHtml.includes('Ctrl + Shift + K'), `${allowedApp} shortcut reference includes Calculator`);
    assert.ok(refHtml.includes('Ctrl + Shift + M'), `${allowedApp} shortcut reference includes Messenger`);
  }

  // Settings & Maintenance: buttons absent, forced overlays blocked, shortcut entries omitted
  for (const blockedApp of ['settings', 'maintenance']) {
    STATE.appId = blockedApp;
    STATE.forceOpen = true;
    globalThis.window.location.search = `?app=${blockedApp}`;
    const navHtml = mod.drawNavbar();
    assert.ok(!navHtml.includes('data-testid="navbar-calculator-btn"'), `${blockedApp} must NOT show Calculator button`);
    assert.ok(!navHtml.includes('data-testid="navbar-messenger-btn"'), `${blockedApp} must NOT show Messenger button`);

    const overlaysHtml = mod.drawOverlays();
    assert.ok(!overlaysHtml.includes('data-testid="calculator-display"'), `${blockedApp} must block Calculator overlay even if forced open`);
    assert.ok(!overlaysHtml.includes('aria-label="Messenger"'), `${blockedApp} must block Messenger overlay even if forced open`);

    const refHtml = mod.drawRef();
    assert.ok(!refHtml.includes('Ctrl + Shift + K'), `${blockedApp} shortcut reference must omit Calculator`);
    assert.ok(!refHtml.includes('Ctrl + Shift + M'), `${blockedApp} shortcut reference must omit Messenger`);
  }
});

// ===========================================================================
// PART A & B — LIVE HTTP SERVER TESTS (ALL ROLES, APPS, RESTART PERSISTENCE)
// ===========================================================================
test('Messenger API endpoints are enforced across all 6 roles and all 4 applications', async () => {
  const w = workingCopy();
  const { proc, port } = await startServer(w.dbPath);
  try {
    const roleUsers = seedRoleUsers(w.dbPath);
    const tokens = {
      admin: await signIn(port, w.adminUsername),
      accountant: await signIn(port, roleUsers.accountant.username),
      sales: await signIn(port, roleUsers.sales.username),
      purchases: await signIn(port, roleUsers.purchases.username),
      inventory: await signIn(port, roleUsers.inventory.username),
      manager: await signIn(port, roleUsers.manager.username)
    };
    const peerId = roleUsers.sales.id;

    // 1. Settings & Maintenance MUST refuse EVERY Messenger route for EVERY role (including admin)
    for (const blockedApp of ['settings', 'maintenance']) {
      for (const [role, token] of Object.entries(tokens)) {
        const headers = { 'X-JENESIS-App': blockedApp };
        const checks = [
          await request(port, 'GET', '/messenger/users', { token, headers }),
          await request(port, 'GET', '/messenger/conversations', { token, headers }),
          await request(port, 'GET', '/messenger/unread', { token, headers }),
          await request(port, 'GET', `/messenger/messages?peerId=${encodeURIComponent(peerId)}`, { token, headers }),
          await request(port, 'POST', '/messenger/messages', { token, headers, body: { recipientId: peerId, body: 'blocked' } }),
          await request(port, 'POST', `/messenger/conversations/${encodeURIComponent(peerId)}/read`, { token, headers }),
          await request(port, 'GET', '/messenger/stream', { token, headers, streamHeadOnly: true })
        ];
        for (const r of checks) {
          assert.strictEqual(r.status, 403, `${role} in ${blockedApp} must be refused (got ${r.status}: ${r.text})`);
        }
      }
    }

    // 2. Seller & Accounting & Business keep full Messenger functionality
    const sellerSend = await request(port, 'POST', '/messenger/messages', {
      token: tokens.sales,
      headers: { 'X-JENESIS-App': 'seller' },
      body: { recipientId: w.adminId, body: 'Counter check-in from Seller' }
    });
    assert.strictEqual(sellerSend.status, 200, `Seller must send messages: ${sellerSend.text}`);

    const adminRead = await request(port, 'GET', `/messenger/messages?peerId=${encodeURIComponent(peerId)}`, {
      token: tokens.admin,
      headers: { 'X-JENESIS-App': 'admin' }
    });
    assert.strictEqual(adminRead.status, 200, `Accounting & Business must read messages: ${adminRead.text}`);
    assert.ok(adminRead.json.some((m) => m.body === 'Counter check-in from Seller'));

    const adminStream = await request(port, 'GET', '/messenger/stream', {
      token: tokens.admin,
      headers: { 'X-JENESIS-App': 'admin' },
      streamHeadOnly: true
    });
    assert.strictEqual(adminStream.status, 200, 'SSE stream works in Accounting & Business');

    const sellerStream = await request(port, 'GET', '/messenger/stream', {
      token: tokens.sales,
      headers: { 'X-JENESIS-App': 'seller' },
      streamHeadOnly: true
    });
    assert.strictEqual(sellerStream.status, 200, 'SSE stream works in Seller');
  } finally {
    await proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

test('Independent Seller & Accounting printing profiles save independently, survive full service restart, and enforce RBAC', async () => {
  const w = workingCopy();
  let srv = await startServer(w.dbPath);
  try {
    const roleUsers = seedRoleUsers(w.dbPath);
    const adminToken = await signIn(srv.port, w.adminUsername);
    const salesToken = await signIn(srv.port, roleUsers.sales.username);
    const accountantToken = await signIn(srv.port, roleUsers.accountant.username);
    const managerToken = await signIn(srv.port, roleUsers.manager.username);

    // Baseline journal count — printing config must NEVER alter accounting
    const dbBefore = new Database(w.dbPath, { readonly: true });
    const journalsBefore = dbBefore.prepare('SELECT COUNT(*) AS n FROM journal_entries').get().n;
    const invoicesBefore = dbBefore.prepare('SELECT COUNT(*) AS n FROM sales_invoices').get().n;
    const migV7 = dbBefore.prepare('SELECT version FROM schema_migrations WHERE version = 7').get();
    dbBefore.close();
    assert.ok(migV7, 'Migration v7 (printing_profiles) must be applied');

    // 1. Save Seller profile from Settings & Access Point
    const sellerSave = await request(srv.port, 'PUT', '/printing/profiles/seller', {
      token: adminToken,
      headers: { 'X-JENESIS-App': 'settings' },
      body: {
        layout: {
          printerName: 'EPSON TM-T88V Counter',
          paper: '58mm',
          fontSize: 9,
          fontFamily: 'monospace',
          bold: true,
          title: 'TILL RECEIPT',
          footerMessage: 'Murakoze kugura!',
          copies: 2,
          show: { cutLine: true, email: false }
        }
      }
    });
    assert.strictEqual(sellerSave.status, 200, `Seller profile save failed: ${sellerSave.text}`);
    assert.strictEqual(sellerSave.json.profileId, 'seller');
    assert.strictEqual(sellerSave.json.saved, true);
    assert.strictEqual(sellerSave.json.layout.printerName, 'EPSON TM-T88V Counter');
    assert.strictEqual(sellerSave.json.layout.paper, '58mm');

    // 2. Verify Accounting profile was NOT modified by saving Seller profile
    const adminCheck1 = await request(srv.port, 'GET', '/printing/profiles/admin', {
      token: adminToken,
      headers: { 'X-JENESIS-App': 'settings' }
    });
    assert.strictEqual(adminCheck1.status, 200);
    assert.strictEqual(adminCheck1.json.saved, false, 'Accounting profile must remain untouched');
    assert.strictEqual(adminCheck1.json.layout.paper, 'A4', 'Accounting default paper remains A4');
    assert.strictEqual(adminCheck1.json.layout.printerName, null);

    // 3. Save Accounting & Business profile independently
    const adminSave = await request(srv.port, 'PUT', '/printing/profiles/admin', {
      token: adminToken,
      headers: { 'X-JENESIS-App': 'settings' },
      body: {
        layout: {
          printerName: 'HP LaserJet Pro Office',
          paper: 'A4',
          fontSize: 11,
          fontFamily: 'serif',
          bold: false,
          marginTopMm: 15,
          marginLeftMm: 12,
          align: 'left',
          title: 'OFFICIAL TAX INVOICE',
          footerMessage: 'Payable under 30 days',
          copies: 1,
          show: { cutLine: false, taxBreakdown: true }
        }
      }
    });
    assert.strictEqual(adminSave.status, 200, `Accounting profile save failed: ${adminSave.text}`);
    assert.strictEqual(adminSave.json.layout.printerName, 'HP LaserJet Pro Office');
    assert.strictEqual(adminSave.json.layout.fontFamily, 'serif');

    // 4. Verify Seller profile was NOT overwritten by saving Accounting profile
    const sellerCheck = await request(srv.port, 'GET', '/printing/profiles/seller', {
      token: salesToken,
      headers: { 'X-JENESIS-App': 'seller' }
    });
    assert.strictEqual(sellerCheck.status, 200);
    assert.strictEqual(sellerCheck.json.layout.printerName, 'EPSON TM-T88V Counter');
    assert.strictEqual(sellerCheck.json.layout.paper, '58mm');
    assert.strictEqual(sellerCheck.json.layout.title, 'TILL RECEIPT');
    assert.strictEqual(sellerCheck.json.layout.copies, 2);

    // 5. RBAC & App-scope protection
    for (const [label, token, app] of [
      ['sales role in seller', salesToken, 'seller'],
      ['accountant role in admin', accountantToken, 'admin'],
      ['manager role (read-only) in settings', managerToken, 'settings'],
      ['admin role inside seller app', adminToken, 'seller'],
      ['admin role inside maintenance app', adminToken, 'maintenance']
    ]) {
      const refused = await request(srv.port, 'PUT', '/printing/profiles/seller', {
        token,
        headers: { 'X-JENESIS-App': app },
        body: { layout: { paper: 'A4', title: 'HIJACKED' } }
      });
      assert.strictEqual(refused.status, 403, `${label} must be refused write access (got ${refused.status})`);
    }

    // Maintenance app cannot even read printing profiles
    const maintRead = await request(srv.port, 'GET', '/printing/profiles', {
      token: adminToken,
      headers: { 'X-JENESIS-App': 'maintenance' }
    });
    assert.strictEqual(maintRead.status, 403, 'Maintenance must not read printing profiles');

    // Invalid profile id returns 400
    const badProfile = await request(srv.port, 'PUT', '/printing/profiles/maintenance', {
      token: adminToken,
      headers: { 'X-JENESIS-App': 'settings' },
      body: { layout: { paper: '80mm' } }
    });
    assert.strictEqual(badProfile.status, 400);
    assert.strictEqual(badProfile.json.code, 'INVALID_PRINTING_PROFILE');

    // 6. FULL SERVICE RESTART: stop backend completely and start a fresh process
    await srv.proc.stop();
    srv = await startServer(w.dbPath);

    const freshAdmin = await signIn(srv.port, w.adminUsername);
    const freshSales = await signIn(srv.port, roleUsers.sales.username);
    const freshAccountant = await signIn(srv.port, roleUsers.accountant.username);

    const afterRestartSeller = await request(srv.port, 'GET', '/printing/profiles/seller', {
      token: freshSales,
      headers: { 'X-JENESIS-App': 'seller' }
    });
    assert.strictEqual(afterRestartSeller.status, 200);
    assert.strictEqual(afterRestartSeller.json.saved, true);
    assert.strictEqual(afterRestartSeller.json.layout.printerName, 'EPSON TM-T88V Counter');
    assert.strictEqual(afterRestartSeller.json.layout.paper, '58mm');
    assert.strictEqual(afterRestartSeller.json.layout.fontSize, 9);
    assert.strictEqual(afterRestartSeller.json.layout.title, 'TILL RECEIPT');
    assert.strictEqual(afterRestartSeller.json.layout.footerMessage, 'Murakoze kugura!');
    assert.strictEqual(afterRestartSeller.json.layout.copies, 2);

    const afterRestartAdmin = await request(srv.port, 'GET', '/printing/profiles/admin', {
      token: freshAccountant,
      headers: { 'X-JENESIS-App': 'admin' }
    });
    assert.strictEqual(afterRestartAdmin.status, 200);
    assert.strictEqual(afterRestartAdmin.json.saved, true);
    assert.strictEqual(afterRestartAdmin.json.layout.printerName, 'HP LaserJet Pro Office');
    assert.strictEqual(afterRestartAdmin.json.layout.paper, 'A4');
    assert.strictEqual(afterRestartAdmin.json.layout.fontFamily, 'serif');
    assert.strictEqual(afterRestartAdmin.json.layout.marginTopMm, 15);
    assert.strictEqual(afterRestartAdmin.json.layout.title, 'OFFICIAL TAX INVOICE');
    assert.strictEqual(afterRestartAdmin.json.layout.footerMessage, 'Payable under 30 days');

    // 7. Resetting Seller profile must leave Accounting profile untouched
    const resetSeller = await request(srv.port, 'POST', '/printing/profiles/seller/reset', {
      token: freshAdmin,
      headers: { 'X-JENESIS-App': 'settings' }
    });
    assert.strictEqual(resetSeller.status, 200);
    assert.strictEqual(resetSeller.json.saved, false);
    assert.strictEqual(resetSeller.json.layout.paper, '80mm');
    assert.strictEqual(resetSeller.json.layout.printerName, null);

    const adminStillIntact = await request(srv.port, 'GET', '/printing/profiles/admin', {
      token: freshAdmin,
      headers: { 'X-JENESIS-App': 'settings' }
    });
    assert.strictEqual(adminStillIntact.status, 200);
    assert.strictEqual(adminStillIntact.json.saved, true);
    assert.strictEqual(adminStillIntact.json.layout.printerName, 'HP LaserJet Pro Office');
    assert.strictEqual(adminStillIntact.json.layout.title, 'OFFICIAL TAX INVOICE');

    // 8. Accounting & sales tables completely untouched
    const dbAfter = new Database(w.dbPath, { readonly: true });
    assert.strictEqual(dbAfter.prepare('SELECT COUNT(*) AS n FROM journal_entries').get().n, journalsBefore);
    assert.strictEqual(dbAfter.prepare('SELECT COUNT(*) AS n FROM sales_invoices').get().n, invoicesBefore);
    dbAfter.close();
  } finally {
    if (srv && srv.proc) await srv.proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

// ===========================================================================
// RUNNER
// ===========================================================================
(async () => {
  console.log('--- MODIFICATION 1 TESTS (Calculator/Messenger Restrictions & Independent Printing Profiles) ---');
  for (const { name, fn } of pending) {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`  ✗ ${name}\n      ${err && err.stack ? err.stack : err}`);
    }
  }
  console.log(`\n--- ${passed} passed, ${failed} failed ---`);
  process.exit(failed > 0 ? 1 : 0);
})();
