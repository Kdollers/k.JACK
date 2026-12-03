'use strict';
/**
 * Requirement 7 — Complete Multi-Company & v10 Backup, Restore & Disaster Recovery Tests.
 *
 * Verifies:
 *   M7-1: Format v3 44-table export, dry-run inspection, and full round-trip restore
 *         (including multi-currency, FX revaluations, warehouses, stock levels, FIFO layers,
 *         goods receipts, stock transfers, cash sessions, printing profiles, logos & templates)
 *         WITH X-Idempotency-Key header (VACUUM INTO transaction-lock fix).
 *   M7-2: Backward-compatible Format v2 (v1.0.3, 28 tables) dry-run inspection & restoration
 *         into a v10 database (preserving v10 company config & zero FK violations).
 *   M7-3: Strict multi-company restore isolation (Company B untouched) & company-scoped
 *         session revocation (Company A sessions revoked, Company B sessions stay active).
 *   M7-4: Mod 4 configured backup directory integration across maintenance snapshots &
 *         pre-restore safety copies, PRAGMA integrity_check snapshot verification,
 *         corrupt snapshot detection, and strict path-traversal rejection.
 *   M7-5: Tampering, unbalanced journal, security-table injection & FK-failure atomic rollback.
 *   M7-6: 4-app boundary & RBAC enforcement across accounting/inventory/maintenance/settings
 *         and LAN Host consistency.
 *   M7-7: EN/FR/RW translation parity for all Requirement 7 backup & verification keys.
 *
 * All tests operate strictly on temporary databases in os.tmpdir(). The shipped
 * JENESIS/genesis.db is never modified (verified by SHA-256 before and after).
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const { BackendProcess, findFreePort } = require('../electron/backend-manager.cjs');
const {
  FORMAT_VERSION,
  LEGACY_FORMAT_VERSION,
  LEGACY_V2_TABLES,
  TABLES,
  EXCLUDED_SECURITY_TABLES,
  checksumOf,
  validateBackup,
  inspectBackup,
  verifySnapshotFile
} = require('../server/backup');
const { hashPassword } = require('../server/passwords');

const ROOT = path.join(__dirname, '..');
const SOURCE_DB = path.join(ROOT, 'genesis.db');
const ADMIN_PASS = 'Mod7-Admin-Passw0rd!';
const STAFF_PASS = 'Mod7-Staff-Passw0rd!';

let passed = 0;
let failed = 0;
const pending = [];
const test = (name, fn) => pending.push({ name, fn });

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function req(port, method, route, { token, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const r = http.request({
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
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) { /* non-JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text: data, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function copyWorkingDb(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `jenesis-mod7-${label}-`));
  const dbPath = path.join(dir, 'genesis.db');
  fs.copyFileSync(SOURCE_DB, dbPath);
  const db = new Database(dbPath);
  const admin = db.prepare("SELECT id, username, company_id FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1").get();
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(ADMIN_PASS), admin.id);
  db.close();
  return { dir, dbPath, adminUsername: admin.username, adminId: admin.id, companyId: admin.company_id };
}

async function startServer(dir, dbPath, extraEnv = {}) {
  const port = await findFreePort();
  const proc = new BackendProcess({
    nodeExecutable: process.execPath,
    runAsNode: false,
    serverEntry: path.join(ROOT, 'server', 'index.js'),
    cwd: ROOT,
    env: {
      GENESIS_DATA_DIR: dir,
      GENESIS_DB_PATH: dbPath,
      GENESIS_DIST_DIR: path.join(ROOT, 'dist'),
      ...extraEnv
    },
    startupTimeoutMs: 25000
  });
  await proc.start(port);
  return { proc, port };
}

async function signIn(port, username, password = ADMIN_PASS, appMode = null) {
  const headers = appMode ? { 'X-Jenesis-App': appMode } : {};
  const res = await req(port, 'POST', '/auth/login', { body: { username, password }, headers });
  assert.strictEqual(res.status, 200, `login failed for ${username}: ${res.text}`);
  return res.json;
}

// ---------------------------------------------------------------------------
// M7-1: Format v3 44-table export, dry-run inspection & full round-trip restore
//       WITH X-Idempotency-Key (VACUUM INTO transaction-lock fix)
// ---------------------------------------------------------------------------
test('M7-1: Format v3 covers all 44 company tables, inspects cleanly, and restores round-trip with X-Idempotency-Key', async () => {
  assert.strictEqual(FORMAT_VERSION, 3);
  assert.strictEqual(TABLES.length, 44, 'Format v3 must cover all 44 company-scoped tables');
  for (const forbidden of EXCLUDED_SECURITY_TABLES) {
    assert(!TABLES.some((t) => t.name === forbidden), `Security table ${forbidden} must never be in TABLES`);
  }

  const w = copyWorkingDb('v3-roundtrip');
  const { proc, port } = await startServer(w.dir, w.dbPath);
  try {
    let auth = await signIn(port, w.adminUsername);
    const token = auth.token;
    const companyId = w.companyId;

    // Seed rich v10 domain data directly via API & DB to exercise ALL v10 tables:
    // 1. Add EUR & XAF currencies + exchange rates
    const addCurr = await req(port, 'POST', '/fx/currencies', {
      token,
      body: { code: 'EUR', name: 'Euro', symbol: '€', decimal_places: 2 }
    });
    assert([200, 201, 409].includes(addCurr.status), `add EUR failed: ${addCurr.text}`);

    const addRate = await req(port, 'POST', '/fx/rates', {
      token,
      body: { fromCode: 'EUR', toCode: 'USD', rate: 1.095, effectiveDate: '2026-11-20', source: 'MOD7_TEST' }
    });
    assert([200, 201].includes(addRate.status), `add rate failed: ${addRate.text}`);

    // 2. Create a second warehouse, custom printing profile, logo, and document template
    const addWh = await req(port, 'POST', '/inventory/warehouses', {
      token,
      body: { name: 'Douala Annex Store', code: 'DLA-2', address: 'Bonanjo' }
    });
    assert([200, 201].includes(addWh.status), `add warehouse failed: ${addWh.text}`);
    const wh2Id = addWh.json.id || (addWh.json.warehouse && addWh.json.warehouse.id);
    assert(wh2Id, `warehouse id missing: ${addWh.text}`);

    const db = new Database(w.dbPath);
    try {
      const prod = db.prepare('SELECT id FROM products WHERE company_id = ? LIMIT 1').get(companyId);
      const acct = db.prepare('SELECT id FROM accounts WHERE company_id = ? LIMIT 1').get(companyId);
      const bank = db.prepare('SELECT id FROM bank_accounts WHERE company_id = ? LIMIT 1').get(companyId);
      const supp = db.prepare('SELECT id FROM suppliers WHERE company_id = ? LIMIT 1').get(companyId);
      const je = db.prepare('SELECT id FROM journal_entries WHERE company_id = ? LIMIT 1').get(companyId);
      const wh1 = db.prepare('SELECT id FROM warehouses WHERE company_id = ? AND id != ? LIMIT 1').get(companyId, wh2Id);

      // Stock level on warehouse 2 + FIFO layer
      db.prepare('INSERT OR REPLACE INTO stock_levels (product_id, warehouse_id, quantity) VALUES (?, ?, ?)')
        .run(prod.id, wh2Id, 42);
      db.prepare(`INSERT INTO fifo_stock_layers (id, company_id, product_id, warehouse_id, quantity_remaining, unit_cost, received_date, source_type, source_id)
        VALUES ('fifo-m7-1', ?, ?, ?, 42, 15.5, '2026-11-20', 'OPENING', 'ref-1')`)
        .run(companyId, prod.id, wh2Id);

      // Goods receipt + line
      db.prepare(`INSERT INTO goods_receipts (id, company_id, receipt_number, supplier_id, warehouse_id, date, status, total_quantity, total_value, notes)
        VALUES ('grn-m7-1', ?, 'GRN-M7-001', ?, ?, '2026-11-20', 'POSTED', 10, 155, 'Mod7 GRN')`)
        .run(companyId, supp.id, wh2Id);
      db.prepare(`INSERT INTO goods_receipt_lines (id, receipt_id, product_id, quantity_received, unit_cost, line_total, notes)
        VALUES ('grnl-m7-1', 'grn-m7-1', ?, 10, 15.5, 155, 'Mod7 GRN item')`)
        .run(prod.id);

      // Stock transfer + line
      db.prepare(`INSERT INTO stock_transfers (id, company_id, transfer_number, date, from_warehouse_id, to_warehouse_id, status, total_quantity, received_quantity, notes)
        VALUES ('trf-m7-1', ?, 'TRF-M7-001', '2026-11-21', ?, ?, 'COMPLETED', 5, 5, 'Mod7 transfer')`)
        .run(companyId, wh1.id, wh2Id);
      db.prepare(`INSERT INTO stock_transfer_lines (id, transfer_id, product_id, quantity, received_quantity, unit_cost)
        VALUES ('trfl-m7-1', 'trf-m7-1', ?, 5, 5, 15.5)`)
        .run(prod.id);

      // Cash session + count line
      db.prepare(`INSERT INTO cash_sessions (id, company_id, session_number, bank_account_id, opened_at, opening_amount, expected_amount, counted_amount, variance_amount, status)
        VALUES ('cs-m7-1', ?, 'CS-M7-001', ?, '2026-11-21T08:00:00Z', 100, 150, 150, 0, 'APPROVED')`)
        .run(companyId, bank.id);
      db.prepare(`INSERT INTO cash_count_lines (id, session_id, count_phase, denomination, unit_value, quantity, subtotal)
        VALUES ('csl-m7-1', 'cs-m7-1', 'CLOSING', '50 Note', 50, 3, 150)`)
        .run();

      // FX revaluation + line
      db.prepare(`INSERT INTO fx_revaluations (id, company_id, revaluation_number, revaluation_date, documents_count, total_gain, total_loss, notes, journal_entry_id)
        VALUES ('fxr-m7-1', ?, 'FXR-M7-001', '2026-11-22', 1, 1.5, 0, 'Mod7 FX reval', ?)`)
        .run(companyId, je.id);
      db.prepare(`INSERT INTO fx_revaluation_lines (id, revaluation_id, document_type, document_id, document_number, currency_code, previous_rate, new_rate, previous_base_balance, new_base_balance, difference)
        VALUES ('fxrl-m7-1', 'fxr-m7-1', 'BANK', ?, 'EUR-BANK-1', 'EUR', 1.08, 1.095, 108, 109.5, 1.5)`)
        .run(bank.id);

      // Printing profile, company logo, and document template
      db.prepare(`INSERT OR REPLACE INTO printing_profiles (company_id, profile_id, layout_json, updated_at)
        VALUES (?, 'mod7-thermal', '{"paperWidthMm":80,"footer":"Merci Mod7"}', '2026-11-22T00:00:00Z')`)
        .run(companyId);
      db.prepare(`INSERT OR REPLACE INTO printing_logos (company_id, profile_id, mime_type, filename, data_url, byte_size, updated_at)
        VALUES (?, 'mod7-thermal', 'image/png', 'mod7.png', 'data:image/png;base64,iVBORw0KGgo=', 16, '2026-11-22T00:00:00Z')`)
        .run(companyId);
      db.prepare(`INSERT INTO document_templates (id, company_id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at)
        VALUES ('tmpl-m7-1', ?, 'mod7-thermal', 'INVOICE', 'Mod7 Custom Invoice', 0, 0, '{"accent":"#1d4ed8","footer":"Mod7 Footer"}', '2026-11-22T00:00:00Z', '2026-11-22T00:00:00Z')`)
        .run(companyId);
    } finally {
      db.close();
    }

    // Export Format v3 backup
    const exp = await req(port, 'GET', '/backup/export', { token });
    assert.strictEqual(exp.status, 200, `export failed: ${exp.text}`);
    const backup = exp.json;
    assert.strictEqual(backup.formatVersion, 3);
    assert.strictEqual(backup.tableCount, 44);
    assert.strictEqual(Object.keys(backup.data.tables).length, 44);
    assert.strictEqual(backup.checksum, checksumOf(backup.data));
    for (const forbidden of EXCLUDED_SECURITY_TABLES) {
      assert(!Object.prototype.hasOwnProperty.call(backup.data.tables, forbidden), `Excluded table ${forbidden} found in export`);
    }
    assert(backup.rowCounts.exchange_rates >= 1);
    assert(backup.rowCounts.fx_revaluations >= 1);
    assert(backup.rowCounts.fx_revaluation_lines >= 1);
    assert(backup.rowCounts.goods_receipts >= 1);
    assert(backup.rowCounts.goods_receipt_lines >= 1);
    assert(backup.rowCounts.stock_transfers >= 1);
    assert(backup.rowCounts.stock_transfer_lines >= 1);
    assert(backup.rowCounts.cash_sessions >= 1);
    assert(backup.rowCounts.cash_count_lines >= 1);
    assert(backup.rowCounts.fifo_stock_layers >= 1);
    assert(backup.rowCounts.printing_profiles >= 1);
    assert(backup.rowCounts.printing_logos >= 1);
    assert(backup.rowCounts.document_templates >= 1);

    // Dry-run inspect endpoint
    const insp = await req(port, 'POST', '/backup/inspect', { token, body: { backup } });
    assert.strictEqual(insp.status, 200, `inspect failed: ${insp.text}`);
    assert.strictEqual(insp.json.ok, true);
    assert.strictEqual(insp.json.formatVersion, 3);
    assert.strictEqual(insp.json.isLegacyV2, false);
    assert.strictEqual(insp.json.checksumValid, true);
    assert.strictEqual(insp.json.companyMatches, true);
    assert.strictEqual(insp.json.tablesIncluded, 44);
    assert.strictEqual(insp.json.securityPolicy.excludesCredentials, true);
    assert.strictEqual(insp.json.securityPolicy.sessionRevocationScope, 'COMPANY_ONLY');

    // Capture Trial Balance & Balance Sheet before destructive mutation
    const tbBefore = await req(port, 'GET', '/reports/trial-balance', { token });
    const bsBefore = await req(port, 'GET', '/reports/balance-sheet', { token });
    assert.strictEqual(tbBefore.status, 200);
    assert.strictEqual(bsBefore.status, 200);

    // Destructively wipe v10 domain records from live DB to simulate disaster
    const dbMut = new Database(w.dbPath);
    try {
      dbMut.pragma('foreign_keys = OFF');
      for (const tbl of [
        'fx_revaluation_lines', 'fx_revaluations',
        'goods_receipt_lines', 'goods_receipts',
        'stock_transfer_lines', 'stock_transfers',
        'cash_count_lines', 'cash_sessions',
        'fifo_stock_layers', 'printing_profiles', 'printing_logos', 'document_templates'
      ]) {
        dbMut.prepare(`DELETE FROM ${tbl}`).run();
      }
      dbMut.prepare('DELETE FROM exchange_rates WHERE source = ?').run('MOD7_TEST');
      dbMut.prepare('DELETE FROM stock_levels WHERE warehouse_id = ?').run(wh2Id);
    } finally {
      dbMut.close();
    }

    // Restore WITH X-Idempotency-Key header (verifies VACUUM INTO transaction-lock fix!)
    const restoreRes = await req(port, 'POST', '/backup/import', {
      token,
      headers: { 'X-Idempotency-Key': `mod7-restore-${Date.now()}` },
      body: { backup, password: ADMIN_PASS, confirm: 'RESTORE' }
    });
    assert.strictEqual(restoreRes.status, 200, `restore with X-Idempotency-Key failed: ${restoreRes.text}`);
    assert.strictEqual(restoreRes.json.success, true);
    assert.strictEqual(restoreRes.json.formatVersion, 3);
    assert.strictEqual(restoreRes.json.sessionScope, 'COMPANY_ONLY');
    assert(restoreRes.json.safetyCopy && restoreRes.json.safetyCopy.startsWith('pre-restore-'));

    // Re-authenticate (old session was revoked) and verify every single v10 table came back!
    const oldCheck = await req(port, 'GET', '/auth/me', { token });
    assert.strictEqual(oldCheck.status, 401, 'Restoring admin session must be revoked');

    auth = await signIn(port, w.adminUsername);
    const dbVerify = new Database(w.dbPath, { readonly: true });
    try {
      assert.strictEqual(dbVerify.pragma('foreign_key_check').length, 0, '0 FK violations after v3 restore');
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM exchange_rates WHERE source = 'MOD7_TEST'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM fx_revaluations WHERE id = 'fxr-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM fx_revaluation_lines WHERE id = 'fxrl-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM goods_receipts WHERE id = 'grn-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM goods_receipt_lines WHERE id = 'grnl-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM stock_transfers WHERE id = 'trf-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM stock_transfer_lines WHERE id = 'trfl-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM cash_sessions WHERE id = 'cs-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM cash_count_lines WHERE id = 'csl-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare("SELECT COUNT(*) c FROM fifo_stock_layers WHERE id = 'fifo-m7-1'").get().c, 1);
      assert.strictEqual(dbVerify.prepare('SELECT quantity FROM stock_levels WHERE warehouse_id = ?').get(wh2Id).quantity, 42);
      assert.strictEqual(dbVerify.prepare("SELECT layout_json FROM printing_profiles WHERE profile_id = 'mod7-thermal'").get().layout_json, '{"paperWidthMm":80,"footer":"Merci Mod7"}');
      assert.strictEqual(dbVerify.prepare("SELECT mime_type FROM printing_logos WHERE profile_id = 'mod7-thermal'").get().mime_type, 'image/png');
      assert.strictEqual(dbVerify.prepare("SELECT name FROM document_templates WHERE id = 'tmpl-m7-1'").get().name, 'Mod7 Custom Invoice');
    } finally {
      dbVerify.close();
    }

    // Verify Trial Balance & Balance Sheet match pre-disaster figures exactly!
    const tbAfter = await req(port, 'GET', '/reports/trial-balance', { token: auth.token });
    const bsAfter = await req(port, 'GET', '/reports/balance-sheet', { token: auth.token });
    assert.deepStrictEqual(tbAfter.json.totals, tbBefore.json.totals, 'Trial Balance totals must match exactly after restore');
    assert.deepStrictEqual(bsAfter.json.totals, bsBefore.json.totals, 'Balance Sheet totals must match exactly after restore');
  } finally {
    await proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// M7-2: Backward-compatible Format v2 (v1.0.3, 28 tables) inspection & restore
// ---------------------------------------------------------------------------
test('M7-2: Real Format v2 (v1.0.3, 28-table) backup inspects with warning and restores cleanly into v10 DB', async () => {
  const w = copyWorkingDb('v2-compat');
  const { proc, port } = await startServer(w.dir, w.dbPath);
  try {
    let auth = await signIn(port, w.adminUsername);
    const token = auth.token;
    const companyId = w.companyId;

    // Export current v3 backup and synthesize an authentic v1.0.3 Format v2 backup (exact 28 LEGACY_V2_TABLES)
    const exp = await req(port, 'GET', '/backup/export', { token });
    const v3 = exp.json;
    const v2Tables = {};
    for (const t of LEGACY_V2_TABLES) {
      v2Tables[t.name] = v3.data.tables[t.name];
    }
    const v2Data = { company: v3.data.company, tables: v2Tables };
    const v2Backup = {
      formatVersion: LEGACY_FORMAT_VERSION,
      genesisVersion: '1.0.3',
      exportedAt: '2026-10-01T12:00:00.000Z',
      companyId,
      rowCounts: Object.fromEntries(LEGACY_V2_TABLES.map((t) => [t.name, v2Tables[t.name].length])),
      checksum: checksumOf(v2Data),
      data: v2Data
    };

    // validateBackup returns exact { ok: true }
    assert.deepStrictEqual(validateBackup(v2Backup, companyId), { ok: true });

    // inspectBackup flags isLegacyV2 + compatibility warning
    const insp = await req(port, 'POST', '/backup/inspect', { token, body: { backup: v2Backup } });
    assert.strictEqual(insp.status, 200);
    assert.strictEqual(insp.json.ok, true);
    assert.strictEqual(insp.json.formatVersion, 2);
    assert.strictEqual(insp.json.isLegacyV2, true);
    assert.strictEqual(insp.json.tablesIncluded, 28);
    assert(insp.json.warnings.some((x) => x.code === 'LEGACY_V2_FORMAT'));

    // Add a standalone v10 printing template (must be preserved by v2 restore)
    // AND add a new customer after the v2 snapshot (must disappear when v2 is restored!)
    const postV2Cust = await req(port, 'POST', '/customers', {
      token,
      body: { name: 'Post-V2 Temporary Customer' }
    });
    assert([200, 201].includes(postV2Cust.status));
    const dbMut = new Database(w.dbPath);
    try {
      dbMut.prepare(`INSERT INTO document_templates (id, company_id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at)
        VALUES ('tmpl-keep-v2', ?, 'default', 'INVOICE', 'Preserved V10 Template', 0, 0, '{}', '2026-11-22T00:00:00Z', '2026-11-22T00:00:00Z')`).run(companyId);
      assert.strictEqual(
        dbMut.prepare("SELECT COUNT(*) c FROM customers WHERE name = 'Post-V2 Temporary Customer'").get().c,
        1
      );
    } finally {
      dbMut.close();
    }

    // Restore Format v2 backup into v10 DB
    const res = await req(port, 'POST', '/backup/import', {
      token,
      body: { backup: v2Backup, password: ADMIN_PASS, confirm: 'RESTORE' }
    });
    assert.strictEqual(res.status, 200, `v2 restore failed: ${res.text}`);
    assert.strictEqual(res.json.formatVersion, 2);

    const dbAfter = new Database(w.dbPath, { readonly: true });
    try {
      assert.strictEqual(dbAfter.pragma('foreign_key_check').length, 0, '0 FK violations after v2 restore');
      assert.strictEqual(
        dbAfter.prepare("SELECT COUNT(*) c FROM customers WHERE name = 'Post-V2 Temporary Customer'").get().c,
        0,
        'Post-v2 customer must be rolled back by v2 restore'
      );
      assert.strictEqual(
        dbAfter.prepare("SELECT COUNT(*) c FROM document_templates WHERE id = 'tmpl-keep-v2'").get().c,
        1,
        'Standalone v10 document template must be preserved during v2 restore'
      );
      assert(dbAfter.prepare('SELECT COUNT(*) c FROM warehouses WHERE company_id = ?').get(companyId).c >= 1);
      assert(dbAfter.prepare('SELECT COUNT(*) c FROM currencies WHERE company_id = ?').get(companyId).c >= 1);
    } finally {
      dbAfter.close();
    }
  } finally {
    await proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// M7-3: Strict multi-company restore isolation & company-scoped session revocation
// ---------------------------------------------------------------------------
test('M7-3: Restoring Company A never alters Company B and revokes ONLY Company A sessions', async () => {
  const w = copyWorkingDb('multi-company');
  const { proc, port } = await startServer(w.dir, w.dbPath);
  try {
    const authA = await signIn(port, w.adminUsername);
    const tokenA_admin = authA.token;
    const companyA = w.companyId;

    // Create a second user on Company A (accountant)
    const mkAcctA = await req(port, 'POST', '/auth/users', {
      token: tokenA_admin,
      body: { username: 'acct_comp_a', full_name: 'Accountant A', role: 'accountant', password: STAFF_PASS }
    });
    assert([200, 201].includes(mkAcctA.status), `create acct A failed: ${mkAcctA.text}`);
    // Clear must_change_password for test login
    {
      const db = new Database(w.dbPath);
      db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'acct_comp_a'").run();
      db.close();
    }
    const tokenA_acct = (await signIn(port, 'acct_comp_a', STAFF_PASS)).token;

    // Create Company B via Mod 5 API
    const mkB = await req(port, 'POST', '/companies', {
      token: tokenA_admin,
      body: { name: 'Company Beta SARL', code: 'BETA', currency_code: 'XAF', currency_symbol: 'FCFA' }
    });
    assert([200, 201].includes(mkB.status), `create Company B failed: ${mkB.text}`);
    const companyB = mkB.json.company ? mkB.json.company.id : mkB.json.id;
    assert(companyB && companyB !== companyA);

    // Switch a second admin session onto Company B and create unique Company B customer & FX rate
    const authB = await signIn(port, w.adminUsername);
    const tokenB = authB.token;
    const swB = await req(port, 'POST', `/companies/${companyB}/switch`, { token: tokenB });
    assert.strictEqual(swB.status, 200, `switch to Company B failed: ${swB.text}`);

    const custB = await req(port, 'POST', '/customers', {
      token: tokenB,
      body: { name: 'Beta Exclusive Client', email: 'beta@example.com' }
    });
    assert([200, 201].includes(custB.status), `create customer on B failed: ${custB.text}`);
    const custBId = custB.json.id || (custB.json.customer && custB.json.customer.id);

    // Export Company A backup
    const expA = await req(port, 'GET', '/backup/export', { token: tokenA_admin });
    assert.strictEqual(expA.status, 200);
    const backupA = expA.json;

    // Cross-company guard 1: trying to restore Company A's backup while switched to Company B MUST fail
    const wrongTarget = await req(port, 'POST', '/backup/import', {
      token: tokenB,
      body: { backup: backupA, password: ADMIN_PASS, confirm: 'RESTORE' }
    });
    assert.strictEqual(wrongTarget.status, 400);
    assert.strictEqual(wrongTarget.json.code, 'BACKUP_COMPANY_MISMATCH');

    // Cross-company guard 2: injecting a Company B row into Company A's backup MUST fail validation
    const poisoned = JSON.parse(JSON.stringify(backupA));
    poisoned.data.tables.customers.push({
      id: 'poison-cust-b',
      company_id: companyB,
      name: 'Cross Company Poison'
    });
    poisoned.checksum = checksumOf(poisoned.data);
    assert.strictEqual(validateBackup(poisoned, companyA).code, 'BACKUP_COMPANY_MISMATCH');

    // Add a customer on Company A after export (should disappear after restore)
    const custAAfter = await req(port, 'POST', '/customers', {
      token: tokenA_admin,
      body: { name: 'Temp Post-Backup Alpha Client' }
    });
    assert([200, 201].includes(custAAfter.status));

    // Restore Company A's backup on Company A
    const resRestore = await req(port, 'POST', '/backup/import', {
      token: tokenA_admin,
      body: { backup: backupA, password: ADMIN_PASS, confirm: 'RESTORE' }
    });
    assert.strictEqual(resRestore.status, 200, `restore A failed: ${resRestore.text}`);
    assert.strictEqual(resRestore.json.sessionScope, 'COMPANY_ONLY');
    assert(resRestore.json.revokedSessions >= 2, 'Both Company A sessions (admin + accountant) must be revoked');

    // Verify Company A sessions are BOTH revoked (401)
    assert.strictEqual((await req(port, 'GET', '/auth/me', { token: tokenA_admin })).status, 401);
    assert.strictEqual((await req(port, 'GET', '/auth/me', { token: tokenA_acct })).status, 401);

    // Verify Company B session is STILL ALIVE (200) and Company B's data is 100% UNTOUCHED!
    const meB = await req(port, 'GET', '/auth/me', { token: tokenB });
    assert.strictEqual(meB.status, 200, `Company B session must remain active: ${meB.text}`);
    const listB = await req(port, 'GET', '/customers', { token: tokenB });
    assert.strictEqual(listB.status, 200);
    assert(listB.json.some((c) => c.id === custBId && c.name === 'Beta Exclusive Client'), 'Company B customer must remain untouched');

    // Verify Company A's post-backup temp customer is gone, while Accountant A account still signs in
    const reAuthAcct = await signIn(port, 'acct_comp_a', STAFF_PASS);
    assert(reAuthAcct.token, 'User credentials must remain intact after restore');
    const listA = await req(port, 'GET', '/customers', { token: reAuthAcct.token });
    assert(!listA.json.some((c) => c.name === 'Temp Post-Backup Alpha Client'), 'Post-backup Company A mutation must be rolled back');
  } finally {
    await proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// M7-4: Mod 4 custom backup folder + snapshot integrity verification + traversal block
// ---------------------------------------------------------------------------
test('M7-4: Custom Mod 4 backup folder receives maintenance & pre-restore snapshots, verifies integrity, and blocks traversal', async () => {
  const w = copyWorkingDb('custom-folder');
  const customBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jenesis-mod7-custom-bkp-'));
  const { proc, port } = await startServer(w.dir, w.dbPath);
  try {
    let auth = await signIn(port, w.adminUsername);
    const token = auth.token;

    // Configure Mod 4 custom backup folder
    const setLoc = await req(port, 'PUT', '/system/backup-location', {
      token,
      body: { path: customBackupDir }
    });
    assert.strictEqual(setLoc.status, 200, `set backup location failed: ${setLoc.text}`);

    // Create maintenance snapshot WITH X-Idempotency-Key
    const snap = await req(port, 'POST', '/system/backup', {
      token,
      headers: { 'X-Idempotency-Key': `mod7-snap-${Date.now()}` }
    });
    assert.strictEqual(snap.status, 200, `maintenance backup failed: ${snap.text}`);
    assert.strictEqual(snap.json.ok, true);
    assert.strictEqual(snap.json.integrity, 'ok');
    assert.strictEqual(snap.json.backupDirectory, customBackupDir);
    assert(fs.existsSync(path.join(customBackupDir, snap.json.file)), 'Maintenance snapshot must land in custom Mod 4 folder');

    // Verify snapshot via POST /api/system/backup/:filename/verify
    const ver = await req(port, 'POST', `/system/backup/${encodeURIComponent(snap.json.file)}/verify`, { token });
    assert.strictEqual(ver.status, 200, `verify snapshot failed: ${ver.text}`);
    assert.strictEqual(ver.json.ok, true);
    assert.strictEqual(ver.json.integrity, 'ok');
    assert.strictEqual(ver.json.foreignKeyViolations, 0);
    assert.strictEqual(ver.json.schemaVersion, 10);
    assert(ver.json.companyCount >= 1);
    assert(ver.json.sha256 && ver.json.sha256.length === 64);

    // Corrupt snapshot detection
    const corruptName = 'corrupt-test.db';
    fs.writeFileSync(path.join(customBackupDir, corruptName), 'NOT A VALID SQLITE DATABASE FILE');
    const verCorrupt = await req(port, 'POST', `/system/backup/${corruptName}/verify`, { token });
    assert.strictEqual(verCorrupt.status, 200);
    assert.strictEqual(verCorrupt.json.ok, false);
    assert.strictEqual(verCorrupt.json.code, 'SNAPSHOT_CORRUPT');

    // Path traversal & invalid filename rejection
    for (const evil of ['..%2Fgenesis.db', '..%5Cgenesis.db', 'not-a-db.txt', 'nested%2Ffile.db']) {
      const bad = await req(port, 'POST', `/system/backup/${evil}/verify`, { token });
      assert.strictEqual(bad.status, 400, `Expected 400 for traversal payload ${evil}, got ${bad.status}: ${bad.text}`);
      assert.strictEqual(bad.json.code, 'INVALID_FILENAME');
    }

    // Export & restore: verify pre-restore safety copy ALSO lands in customBackupDir!
    const exp = await req(port, 'GET', '/backup/export', { token });
    const rest = await req(port, 'POST', '/backup/import', {
      token,
      headers: { 'X-Idempotency-Key': `mod7-custom-restore-${Date.now()}` },
      body: { backup: exp.json, password: ADMIN_PASS, confirm: 'RESTORE' }
    });
    assert.strictEqual(rest.status, 200, `restore with custom folder failed: ${rest.text}`);
    assert.strictEqual(rest.json.safetyCopyDir, customBackupDir);
    const safetyPath = path.join(customBackupDir, rest.json.safetyCopy);
    assert(fs.existsSync(safetyPath), 'Pre-restore safety copy must land in Mod 4 custom folder');
    const safetyCheck = verifySnapshotFile(safetyPath);
    assert.strictEqual(safetyCheck.fileIntegrityOk, true);
  } finally {
    await proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
    fs.rmSync(customBackupDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// M7-5: Tampering, unbalanced ledger, security table injection & FK rollback
// ---------------------------------------------------------------------------
test('M7-5: Rejects tampered, unbalanced, security-table-injected, and FK-broken backups with full rollback', async () => {
  const w = copyWorkingDb('rollback');
  const { proc, port } = await startServer(w.dir, w.dbPath);
  try {
    const auth = await signIn(port, w.adminUsername);
    const token = auth.token;
    const exp = await req(port, 'GET', '/backup/export', { token });
    const good = exp.json;

    // 1. Tampered checksum
    const tampered = JSON.parse(JSON.stringify(good));
    tampered.data.company.name = 'Hacked Name';
    const r1 = await req(port, 'POST', '/backup/inspect', { token, body: { backup: tampered } });
    assert.strictEqual(r1.json.ok, false);
    assert.strictEqual(r1.json.code, 'BACKUP_CHECKSUM_MISMATCH');

    // 2. Disallowed security table injected
    const withUsers = JSON.parse(JSON.stringify(good));
    withUsers.data.tables.users = [{ id: 'evil', username: 'evil' }];
    withUsers.checksum = checksumOf(withUsers.data);
    const r2 = await req(port, 'POST', '/backup/inspect', { token, body: { backup: withUsers } });
    assert.strictEqual(r2.json.ok, false);
    assert.strictEqual(r2.json.code, 'BACKUP_INVALID');

    // 3. Unbalanced journal entry
    const unbalanced = JSON.parse(JSON.stringify(good));
    unbalanced.data.tables.journal_entry_lines[0].debit = Number(unbalanced.data.tables.journal_entry_lines[0].debit) + 999;
    unbalanced.checksum = checksumOf(unbalanced.data);
    const r3 = await req(port, 'POST', '/backup/inspect', { token, body: { backup: unbalanced } });
    assert.strictEqual(r3.json.ok, false);
    assert.strictEqual(r3.json.code, 'BACKUP_UNBALANCED');

    // 4. Broken FK inside valid-checksum backup must rollback atomically and preserve sessions
    const brokenFk = JSON.parse(JSON.stringify(good));
    brokenFk.data.tables.journal_entry_lines[0].account_id = 'nonexistent-account-id';
    brokenFk.checksum = checksumOf(brokenFk.data);
    const r4 = await req(port, 'POST', '/backup/import', {
      token,
      body: { backup: brokenFk, password: ADMIN_PASS, confirm: 'RESTORE' }
    });
    assert.strictEqual(r4.status, 400);
    assert.strictEqual(r4.json.code, 'BACKUP_FK_FAILED');
    // Session MUST still be active after failed restore!
    assert.strictEqual((await req(port, 'GET', '/auth/me', { token })).status, 200);
  } finally {
    await proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// M7-6: 4-app boundaries, RBAC & LAN Host mode consistency
// ---------------------------------------------------------------------------
test('M7-6: Enforces 4-app boundaries, RBAC permissions, and LAN Host consistency', async () => {
  const w = copyWorkingDb('rbac-apps');
  const { proc, port } = await startServer(w.dir, w.dbPath);
  try {
    const adminAccounting = (await signIn(port, w.adminUsername, ADMIN_PASS, 'admin')).token;
    const adminSettings = (await signIn(port, w.adminUsername, ADMIN_PASS, 'settings')).token;
    const adminMaintenance = (await signIn(port, w.adminUsername, ADMIN_PASS, 'maintenance')).token;
    const adminSeller = (await signIn(port, w.adminUsername, ADMIN_PASS, 'seller')).token;

    // Create accountant role to test non-admin RBAC denial
    await req(port, 'POST', '/auth/users', {
      token: adminAccounting,
      body: { username: 'acct_rbac', full_name: 'Accountant RBAC', role: 'accountant', password: STAFF_PASS }
    });
    {
      const db = new Database(w.dbPath);
      db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'acct_rbac'").run();
      db.close();
    }
    const acctToken = (await signIn(port, 'acct_rbac', STAFF_PASS, 'settings')).token;

    // Export backup (allowed in settings/admin, blocked in seller)
    const expOk = await req(port, 'GET', '/backup/export', { token: adminSettings, headers: { 'X-Jenesis-App': 'settings' } });
    assert.strictEqual(expOk.status, 200);
    const expSeller = await req(port, 'GET', '/backup/export', { token: adminSeller, headers: { 'X-Jenesis-App': 'seller' } });
    assert.strictEqual(expSeller.status, 403);

    // POST /backup/inspect: allowed in settings & admin (Admin); blocked in maintenance, seller, and accountant role
    assert.strictEqual((await req(port, 'POST', '/backup/inspect', {
      token: adminSettings, headers: { 'X-Jenesis-App': 'settings' }, body: { backup: expOk.json }
    })).status, 200);
    assert.strictEqual((await req(port, 'POST', '/backup/inspect', {
      token: adminAccounting, headers: { 'X-Jenesis-App': 'admin' }, body: { backup: expOk.json }
    })).status, 200);
    assert.strictEqual((await req(port, 'POST', '/backup/inspect', {
      token: adminMaintenance, headers: { 'X-Jenesis-App': 'maintenance' }, body: { backup: expOk.json }
    })).status, 403);
    assert.strictEqual((await req(port, 'POST', '/backup/inspect', {
      token: adminSeller, headers: { 'X-Jenesis-App': 'seller' }, body: { backup: expOk.json }
    })).status, 403);
    assert.strictEqual((await req(port, 'POST', '/backup/inspect', {
      token: acctToken, headers: { 'X-Jenesis-App': 'settings' }, body: { backup: expOk.json }
    })).status, 403);

    // Maintenance snapshot verify: allowed in maintenance & settings (Admin); blocked in seller & accountant
    const snap = await req(port, 'POST', '/system/backup', {
      token: adminMaintenance, headers: { 'X-Jenesis-App': 'maintenance' }
    });
    assert.strictEqual(snap.status, 200);
    const file = encodeURIComponent(snap.json.file);
    assert.strictEqual((await req(port, 'POST', `/system/backup/${file}/verify`, {
      token: adminMaintenance, headers: { 'X-Jenesis-App': 'maintenance' }
    })).status, 200);
    assert.strictEqual((await req(port, 'POST', `/system/backup/${file}/verify`, {
      token: adminSeller, headers: { 'X-Jenesis-App': 'seller' }
    })).status, 403);
    assert.strictEqual((await req(port, 'POST', `/system/backup/${file}/verify`, {
      token: acctToken, headers: { 'X-Jenesis-App': 'settings' }
    })).status, 403);

    // Enable LAN Host mode and verify backup inspect + snapshot verify succeed identically
    const lanRes = await req(port, 'POST', '/startup/host/network', {
      token: adminAccounting,
      body: { allowLan: true }
    });
    assert.strictEqual(lanRes.status, 200, `enable LAN failed: ${lanRes.text}`);
    const lanInspect = await req(port, 'POST', '/backup/inspect', {
      token: adminSettings, headers: { 'X-Jenesis-App': 'settings' }, body: { backup: expOk.json }
    });
    assert.strictEqual(lanInspect.status, 200);
    assert.strictEqual(lanInspect.json.ok, true);
  } finally {
    await proc.stop();
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// M7-7: EN/FR/RW translation parity
// ---------------------------------------------------------------------------
test('M7-7: EN/FR/RW translations have exact key parity for all Requirement 7 keys', () => {
  const langs = ['en', 'fr', 'rw'].map((l) => ({
    code: l,
    data: JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'i18n', `${l}.json`), 'utf8'))
  }));
  const requiredSettingsKeys = [
    'backup_format_v3_badge', 'backup_storage_folder', 'backup_inspecting',
    'backup_inspect_valid', 'backup_inspect_invalid', 'backup_format_label',
    'backup_format_v3', 'backup_format_v2', 'backup_exported_at',
    'backup_company_label', 'backup_checksum_label', 'backup_checksum_ok',
    'backup_checksum_fail', 'backup_tables_summary', 'backup_rows_total',
    'backup_legacy_v2_warning', 'backup_security_policy',
    'backup_group_accounting', 'backup_group_currencies', 'backup_group_sales',
    'backup_group_purchases', 'backup_group_banking', 'backup_group_inventory',
    'backup_group_printing'
  ];
  const requiredMaintenanceKeys = [
    'verify_snapshot', 'verifying_snapshot', 'snapshot_verified_ok',
    'snapshot_verified_fail', 'snapshot_schema', 'snapshot_companies',
    'snapshot_journals', 'snapshot_fk_errors'
  ];
  for (const { code, data } of langs) {
    for (const k of requiredSettingsKeys) {
      assert(typeof data.settings[k] === 'string' && data.settings[k].trim().length > 0, `Missing settings.${k} in ${code}`);
    }
    for (const k of requiredMaintenanceKeys) {
      assert(typeof data.maintenance[k] === 'string' && data.maintenance[k].trim().length > 0, `Missing maintenance.${k} in ${code}`);
    }
  }
});

(async () => {
  const beforeHash = sha256File(SOURCE_DB);
  console.log('--- REQUIREMENT 7: BACKUP, RESTORE & DISASTER RECOVERY TESTS ---');
  for (const { name, fn } of pending) {
    try {
      await fn();
      console.log(`✓ ${name}`);
      passed++;
    } catch (err) {
      console.error(`✗ ${name}\n   ${err.stack || err.message}`);
      failed++;
    }
  }
  const afterHash = sha256File(SOURCE_DB);
  assert.strictEqual(afterHash, beforeHash, 'Shipped genesis.db MUST NEVER be modified by tests');
  console.log(`--- ${passed} passed, ${failed} failed ---`);
  process.exit(failed > 0 ? 1 : 0);
})();
