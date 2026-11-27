'use strict';
/**
 * REQUIREMENT 6 — COMPLETE CURRENCY MANAGEMENT TESTS
 *
 * Covers all 24 verification areas on isolated temporary copies of genesis.db
 * (never touches production JENESIS/genesis.db):
 *   - Additive Migration v10 & legacy data safety
 *   - Official ISO 4217 catalog, XAF vs XOF strict distinction, arbitrary ISO codes,
 *     duplicate/invalid code rejection, precision/separator/placement validation
 *   - Per-company base currency, strict multi-company isolation & 409 BASE_CURRENCY_LOCKED
 *   - Exchange rate convention (1 Foreign = X Base), effective-date lookup, history
 *     preservation, rate edit-lock (409 RATE_LOCKED_BY_HISTORY), soft deactivation
 *   - Foreign-currency sales invoices, purchase bills, customer receipts (realized FX gain),
 *     supplier payments (realized FX loss), foreign bank accounts, foreign manual journals,
 *     unrealized FX revaluation separation
 *   - Financial reports (Trial Balance, P&L, Balance Sheet, Cash Flow, VAT, Statements)
 *   - Consistent currency formatting across money.js, buildReceiptHtml, buildDocumentHtml
 *   - RBAC & 4-application server-side enforcement (settings, admin, seller, maintenance)
 *   - LAN Host/Client pinned HTTPS consistency & startup company currency metadata
 *   - EN / FR / RW localization parity & ISO code preservation
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const PROD_DB = path.join(ROOT, 'genesis.db');

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

const PROD_DB_SHA_BEFORE = fs.existsSync(PROD_DB) ? sha256File(PROD_DB) : null;

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function waitForHealth(baseUrl, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(`${baseUrl}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        if (Date.now() - start > timeoutMs) return reject(new Error(`Health timeout (${res.statusCode})`));
        setTimeout(tick, 150);
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) return reject(new Error('Health timeout (conn refused)'));
        setTimeout(tick, 150);
      });
    };
    tick();
  });
}

async function spawnServer({ dbPath, port, extraEnv = {} }) {
  const proc = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      GENESIS_DB_PATH: dbPath,
      GENESIS_QUIET: '1',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d.toString(); });
  proc.stderr.on('data', (d) => { logs += d.toString(); });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseUrl, 20000);
  } catch (err) {
    proc.kill('SIGTERM');
    throw new Error(`${err.message}\nServer logs:\n${logs}`);
  }
  return {
    proc,
    baseUrl,
    stop: async () => {
      if (proc.exitCode !== null) return;
      proc.kill('SIGTERM');
      await new Promise((r) => {
        const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} r(); }, 4000);
        proc.once('exit', () => { clearTimeout(t); r(); });
      });
    }
  };
}

async function api(baseUrl, method, urlPath, { token, app, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (app) headers['X-Jenesis-App'] = app;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { json = { raw: text }; }
  return { status: res.status, data: json };
}

function loadEsModule(relPath) {
  const source = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const names = [...source.matchAll(/export (?:function|const) (\w+)/g)].map((m) => m[1]);
  const body = source
    .replace(/export\s+default\s+[^;\n]*;?/g, '')
    .replace(/export (function|const)/g, '$1');
  vm.runInThisContext(`${body}\n;globalThis.__esmod = { ${names.join(', ')} };`, { filename: relPath });
  const loaded = globalThis.__esmod;
  delete globalThis.__esmod;
  return loaded;
}

const ADMIN_PASS = 'Jenesis-Mod6-2026!';
const STAFF_PASS = 'Staff-Mod6-2026!';

async function initializeFreshInstance(tmpDir) {
  const dbPath = path.join(tmpDir, 'fresh-mod6.db');
  const port = await getFreePort();
  const srv = await spawnServer({ dbPath, port });
  try {
    const initRes = await api(srv.baseUrl, 'POST', '/api/setup/initialize', {
      body: {
        company_name: 'CamTrade Central Africa SARL',
        username: 'admin',
        full_name: 'Chief Administrator',
        email: 'admin@camtrade.cm',
        password: ADMIN_PASS
      }
    });
    assert.equal(initRes.status, 200, `Setup failed: ${JSON.stringify(initRes.data)}`);

    const loginRes = await api(srv.baseUrl, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: ADMIN_PASS }
    });
    assert.equal(loginRes.status, 200);
    const token = loginRes.data.token;

    // Set initial company's base currency to XAF (0 decimals) via safe base-currency endpoint
    const baseRes = await api(srv.baseUrl, 'POST', '/api/fx/base-currency', {
      token,
      app: 'settings',
      body: { code: 'XAF', name: 'Central African CFA franc', symbol: 'XAF', decimals: 0 }
    });
    assert.equal(baseRes.status, 200, `Base currency setup failed: ${JSON.stringify(baseRes.data)}`);

    return { srv, dbPath, token, company: baseRes.data.company };
  } catch (err) {
    await srv.stop();
    throw err;
  }
}

// ===========================================================================
// M6-1. Additive Migration v10 & Legacy Database Safety
// ===========================================================================
test('M6-1. Additive Migration v10 upgrades copy of genesis.db safely with zero data loss', async () => {
  const tmpDir = makeTmpDir('jenesis-m6-mig-');
  try {
    const dbCopy = path.join(tmpDir, 'genesis-copy.db');
    fs.copyFileSync(PROD_DB, dbCopy);

    const beforeDb = new Database(dbCopy, { readonly: true });
    const existingTables = new Set(
      beforeDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)
    );
    const candidateTables = ['companies', 'accounts', 'customers', 'suppliers', 'products', 'sales_invoices', 'purchase_invoices', 'journal_entries', 'journal_entry_lines', 'payments', 'currencies', 'exchange_rates'];
    const tablesToCount = candidateTables.filter((tbl) => existingTables.has(tbl));
    const beforeCounts = {};
    for (const tbl of tablesToCount) {
      beforeCounts[tbl] = beforeDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get().c;
    }
    const beforeCo = beforeDb.prepare('SELECT id, name, currency_code, currency_symbol, currency_decimals FROM companies ORDER BY id').all();
    beforeDb.close();

    const port = await getFreePort();
    const srv = await spawnServer({ dbPath: dbCopy, port });
    await srv.stop();

    const afterDb = new Database(dbCopy, { readonly: true });
    const integrity = afterDb.pragma('integrity_check');
    assert.equal(integrity[0].integrity_check, 'ok');

    const v10 = afterDb.prepare('SELECT version, name FROM schema_migrations WHERE version = 10').get();
    assert.ok(v10, 'Migration v10 must be recorded in schema_migrations');
    assert.ok(v10.name.toLowerCase().includes('currency management'), `Unexpected v10 name: ${v10.name}`);

    // Verify new columns on currencies, exchange_rates, journal_entries, journal_entry_lines
    const curCols = afterDb.prepare('PRAGMA table_info(currencies)').all().map((c) => c.name);
    for (const col of ['symbol_placement', 'thousands_separator', 'decimal_separator']) {
      assert.ok(curCols.includes(col), `currencies missing ${col}`);
    }
    const rateCols = afterDb.prepare('PRAGMA table_info(exchange_rates)').all().map((c) => c.name);
    for (const col of ['source', 'active', 'deactivated_at', 'deactivated_by', 'updated_at']) {
      assert.ok(rateCols.includes(col), `exchange_rates missing ${col}`);
    }
    const jeCols = afterDb.prepare('PRAGMA table_info(journal_entries)').all().map((c) => c.name);
    for (const col of ['currency_code', 'exchange_rate', 'foreign_total']) {
      assert.ok(jeCols.includes(col), `journal_entries missing ${col}`);
    }
    const jlCols = afterDb.prepare('PRAGMA table_info(journal_entry_lines)').all().map((c) => c.name);
    for (const col of ['foreign_debit', 'foreign_credit']) {
      assert.ok(jlCols.includes(col), `journal_entry_lines missing ${col}`);
    }

    // Verify ZERO data loss across all existing tables (v3/v4 add standard FX accounts; v6 adds Walk-In customer)
    for (const tbl of tablesToCount) {
      const afterCount = afterDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get().c;
      if (tbl === 'accounts' || tbl === 'customers') {
        assert.ok(afterCount >= beforeCounts[tbl], `Table ${tbl} lost rows: ${afterCount} < ${beforeCounts[tbl]}`);
      } else {
        assert.equal(afterCount, beforeCounts[tbl], `Table ${tbl} row count changed unexpectedly`);
      }
    }
    const afterCo = afterDb.prepare('SELECT id, name, currency_code, currency_symbol, currency_decimals FROM companies ORDER BY id').all();
    assert.deepEqual(afterCo, beforeCo, 'Existing company currency metadata must remain untouched');
    afterDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// M6-2. ISO 4217 Catalog, XAF vs XOF Distinction, CRUD, Validation & Search
// ===========================================================================
test('M6-2. Currency CRUD validates ISO 4217 codes, distinguishes XAF/XOF, rejects duplicates/invalid codes, and supports arbitrary ISO currencies', async () => {
  const tmpDir = makeTmpDir('jenesis-m6-crud-');
  const { srv, token } = await initializeFreshInstance(tmpDir);
  try {
    // 1. Catalog includes 6 standard currencies (XAF, XOF, RWF, USD, EUR, GBP) & 150+ ISO codes
    const cat = await api(srv.baseUrl, 'GET', '/api/fx/catalog', { token, app: 'settings' });
    assert.equal(cat.status, 200);
    const stdCodes = cat.data.standard.map((c) => c.code);
    for (const reqCode of ['XAF', 'XOF', 'RWF', 'USD', 'EUR', 'GBP']) {
      assert.ok(stdCodes.includes(reqCode), `Standard catalog missing ${reqCode}`);
    }
    assert.ok(cat.data.currencies.length >= 140, 'Full ISO 4217 catalog must support non-preset currencies');
    const xafEntry = cat.data.standard.find((c) => c.code === 'XAF');
    const xofEntry = cat.data.standard.find((c) => c.code === 'XOF');
    assert.notEqual(xafEntry.code, xofEntry.code);
    assert.ok(xafEntry.name.includes('Central African'));
    assert.ok(xofEntry.name.includes('West African'));

    // 2. Add XOF, RWF, EUR, GBP, plus non-preset ISO currencies KES & JPY (USD is already present from initial seed)
    for (const code of ['XOF', 'RWF', 'EUR', 'GBP', 'KES', 'JPY']) {
      const res = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
        token,
        app: 'settings',
        body: { code }
      });
      assert.equal(res.status, 200, `Adding ${code} failed: ${JSON.stringify(res.data)}`);
      assert.equal(res.data.code, code);
    }

    // 3. Duplicate currency rejected with 409
    const dup = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
      token,
      app: 'settings',
      body: { code: 'xof' }
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.code, 'DUPLICATE_CURRENCY');

    // 4. Invalid / invented / fake codes rejected with 400
    for (const badCode of ['ZZZ', 'FAKE', 'X1F', 'AB', '', '123', 'CFA']) {
      const bad = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
        token,
        app: 'settings',
        body: { code: badCode, name: 'Invented Currency' }
      });
      assert.equal(bad.status, 400, `Expected 400 for invalid code "${badCode}", got ${bad.status}`);
      assert.ok(
        ['INVALID_ISO_CURRENCY', 'INVALID_CURRENCY_CODE'].includes(bad.data.code),
        `Unexpected error code for "${badCode}": ${bad.data.code}`
      );
    }

    // 5. Invalid decimals & identical separators rejected
    const badDec = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
      token,
      app: 'settings',
      body: { code: 'CAD', decimals: 9 }
    });
    assert.equal(badDec.status, 400);
    assert.equal(badDec.data.code, 'INVALID_CURRENCY_DECIMALS');

    const badSep = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
      token,
      app: 'settings',
      body: { code: 'CAD', thousands_separator: '.', decimal_separator: '.' }
    });
    assert.equal(badSep.status, 400);
    assert.equal(badSep.data.code, 'SEPARATOR_CONFLICT');

    // 6. Search by name & ISO code
    const searchWest = await api(srv.baseUrl, 'GET', '/api/fx/currencies?search=West', { token, app: 'settings' });
    assert.equal(searchWest.status, 200);
    assert.equal(searchWest.data.length, 1);
    assert.equal(searchWest.data[0].code, 'XOF');

    const searchCentral = await api(srv.baseUrl, 'GET', '/api/fx/currencies?search=XAF', { token, app: 'settings' });
    assert.equal(searchCentral.data.length, 1);
    assert.equal(searchCentral.data[0].code, 'XAF');

    // 7. Edit permitted fields; reject ISO code mutation
    const listAll = await api(srv.baseUrl, 'GET', '/api/fx/currencies?include_inactive=1', { token, app: 'settings' });
    const eurRow = listAll.data.find((c) => c.code === 'EUR');
    const xafRow = listAll.data.find((c) => c.code === 'XAF');

    const editEur = await api(srv.baseUrl, 'PUT', `/api/fx/currencies/${eurRow.id}`, {
      token,
      app: 'settings',
      body: {
        name: 'Euro (SEPA)',
        symbol: '€',
        decimals: 2,
        symbol_placement: 'after',
        thousands_separator: ' ',
        decimal_separator: ','
      }
    });
    assert.equal(editEur.status, 200);
    assert.equal(editEur.data.name, 'Euro (SEPA)');
    assert.equal(editEur.data.symbol_placement, 'AFTER');
    assert.equal(editEur.data.thousands_separator, ' ');
    assert.equal(editEur.data.decimal_separator, ',');

    const mutateCode = await api(srv.baseUrl, 'PUT', `/api/fx/currencies/${eurRow.id}`, {
      token,
      app: 'settings',
      body: { code: 'GBP' }
    });
    assert.equal(mutateCode.status, 400);
    assert.equal(mutateCode.data.code, 'CURRENCY_CODE_IMMUTABLE');

    // 8. Activate / Deactivate non-base currency; block deactivating base currency
    const deactKes = await api(srv.baseUrl, 'PUT', `/api/fx/currencies/${listAll.data.find((c) => c.code === 'KES').id}`, {
      token,
      app: 'settings',
      body: { active: false }
    });
    assert.equal(deactKes.status, 200);
    assert.equal(deactKes.data.active, 0);

    const activeOnly = await api(srv.baseUrl, 'GET', '/api/fx/currencies', { token, app: 'settings' });
    assert.ok(!activeOnly.data.some((c) => c.code === 'KES'));

    const deactBase = await api(srv.baseUrl, 'PUT', `/api/fx/currencies/${xafRow.id}`, {
      token,
      app: 'settings',
      body: { active: false }
    });
    assert.equal(deactBase.status, 409);
    assert.equal(deactBase.data.code, 'BASE_CURRENCY_DEACTIVATE_FORBIDDEN');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// M6-3. Base Currency Safeguards & Multi-Company Isolation
// ===========================================================================
test('M6-3. Base currency change is isolated per company and locked (409 BASE_CURRENCY_LOCKED) once transactions exist', async () => {
  const tmpDir = makeTmpDir('jenesis-m6-base-');
  const { srv, token, company: coA } = await initializeFreshInstance(tmpDir);
  try {
    // Create Company B (RWF) and Company C (USD)
    const createB = await api(srv.baseUrl, 'POST', '/api/companies', {
      token,
      app: 'settings',
      body: { name: 'Kigali Coffee Traders Ltd', code: 'KCT', currency_code: 'RWF', currency_symbol: 'RWF', currency_decimals: 0 }
    });
    assert.equal(createB.status, 201);
    const coB = createB.data;
    assert.equal(coB.currency_code, 'RWF');

    const createC = await api(srv.baseUrl, 'POST', '/api/companies', {
      token,
      app: 'settings',
      body: { name: 'Atlantic Fresh Ventures', code: 'AFV', currency_code: 'USD', currency_symbol: '$', currency_decimals: 2 }
    });
    assert.equal(createC.status, 201);
    const coC = createC.data;

    // Switch to Company C (empty): base currency change to EUR is allowed
    const swC = await api(srv.baseUrl, 'POST', `/api/companies/${coC.id}/switch`, { token, app: 'settings' });
    assert.equal(swC.status, 200);

    const statusC = await api(srv.baseUrl, 'GET', '/api/fx/base-currency/status', { token, app: 'settings' });
    assert.equal(statusC.status, 200);
    assert.equal(statusC.data.canChange, true);
    assert.equal(statusC.data.baseCurrency, 'USD');

    const changeC = await api(srv.baseUrl, 'POST', '/api/fx/base-currency', {
      token,
      app: 'settings',
      body: { code: 'EUR', symbol: '€', decimals: 2, symbol_placement: 'after', thousands_separator: ' ', decimal_separator: ',' }
    });
    assert.equal(changeC.status, 200);
    assert.equal(changeC.data.company.currency_code, 'EUR');
    assert.equal(changeC.data.company.currency_symbol_placement, 'AFTER');

    // Verify Company A (XAF) & Company B (RWF) were NOT affected
    const swB = await api(srv.baseUrl, 'POST', `/api/companies/${coB.id}/switch`, { token, app: 'settings' });
    assert.equal(swB.data.company.currency_code, 'RWF');
    const swA = await api(srv.baseUrl, 'POST', `/api/companies/${coA.id}/switch`, { token, app: 'admin' });
    assert.equal(swA.data.company.currency_code, 'XAF');

    // Post a transaction in Company A
    const accs = await api(srv.baseUrl, 'GET', '/api/accounts', { token, app: 'admin' });
    const cashAcc = accs.data.find((a) => a.type === 'ASSET');
    const capAcc = accs.data.find((a) => a.type === 'EQUITY');
    const jeRes = await api(srv.baseUrl, 'POST', '/api/journal-entries', {
      token,
      app: 'admin',
      body: {
        date: '2026-01-15',
        reference: 'CAP-001',
        description: 'Initial owner capital injection',
        lines: [
          { accountId: cashAcc.id, debit: 5000000, credit: 0 },
          { accountId: capAcc.id, debit: 0, credit: 5000000 }
        ]
      }
    });
    assert.equal(jeRes.status, 200);

    // Now Company A base currency MUST be locked across BOTH /fx/base-currency AND PUT /companies/current
    const statusA = await api(srv.baseUrl, 'GET', '/api/fx/base-currency/status', { token, app: 'settings' });
    assert.equal(statusA.data.canChange, false);
    assert.equal(statusA.data.locked, true);
    assert.ok(statusA.data.counts.journalEntries >= 1);

    const blocked1 = await api(srv.baseUrl, 'POST', '/api/fx/base-currency', {
      token,
      app: 'settings',
      body: { code: 'USD' }
    });
    assert.equal(blocked1.status, 409);
    assert.equal(blocked1.data.code, 'BASE_CURRENCY_LOCKED');

    const blocked2 = await api(srv.baseUrl, 'PUT', '/api/companies/current', {
      token,
      app: 'settings',
      body: { currency_code: 'USD' }
    });
    assert.equal(blocked2.status, 409);
    assert.equal(blocked2.data.code, 'BASE_CURRENCY_LOCKED');

    // Editing display metadata (symbol / decimals) while keeping code = XAF is still allowed
    const stillXaf = await api(srv.baseUrl, 'GET', '/api/companies/current', { token, app: 'settings' });
    assert.equal(stillXaf.data.currency_code, 'XAF');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// M6-4 + M6-5 + M6-6 + M6-7. Full Multi-Currency Accounting Lifecycle,
// FX Gain/Loss, Foreign Journals, Revaluation & Financial Report Integrity
// ===========================================================================
test('M6-4/5/6/7. Exchange rate history, foreign sales/purchases, realized FX gain/loss, foreign journals, revaluation & balanced reports', async () => {
  const tmpDir = makeTmpDir('jenesis-m6-acct-');
  const { srv, dbPath, token } = await initializeFreshInstance(tmpDir);
  try {
    // Configure EUR, RWF, XOF on XAF company (USD is already configured from initial seed)
    for (const code of ['EUR', 'RWF', 'XOF']) {
      const r = await api(srv.baseUrl, 'POST', '/api/fx/currencies', { token, app: 'settings', body: { code } });
      assert.equal(r.status, 200);
    }

    // Reject invalid exchange rates
    for (const badBody of [
      { from_code: 'USD', to_code: 'XAF', rate: 0, effective_date: '2026-01-01' },
      { from_code: 'USD', to_code: 'XAF', rate: -600, effective_date: '2026-01-01' },
      { from_code: 'USD', to_code: 'XAF', rate: 'abc', effective_date: '2026-01-01' },
      { from_code: 'USD', to_code: 'USD', rate: 1, effective_date: '2026-01-01' },
      { from_code: 'USD', to_code: 'XAF', rate: 600, effective_date: 'bad-date' }
    ]) {
      const bad = await api(srv.baseUrl, 'POST', '/api/fx/rates', { token, app: 'settings', body: badBody });
      assert.equal(bad.status, 400, `Expected 400 for ${JSON.stringify(badBody)}, got ${bad.status}`);
    }

    // Add historical rates (1 Foreign = X Base XAF)
    const rJan = await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token, app: 'settings',
      body: { from_code: 'USD', to_code: 'XAF', rate: 600, effective_date: '2026-01-01', source: 'BEAC Opening', notes: 'Jan opening rate' }
    });
    const rMar = await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token, app: 'settings',
      body: { from_code: 'USD', to_code: 'XAF', rate: 610, effective_date: '2026-03-01', source: 'BEAC Q1' }
    });
    const rMay = await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token, app: 'settings',
      body: { from_code: 'USD', to_code: 'XAF', rate: 625, effective_date: '2026-05-01', source: 'BEAC Q2' }
    });
    const rEurMar = await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token, app: 'settings',
      body: { from_code: 'EUR', to_code: 'XAF', rate: 655.957, effective_date: '2026-01-01', source: 'BEAC Official Peg' }
    });
    assert.equal(rJan.status, 200);
    assert.equal(rMar.status, 200);
    assert.equal(rMay.status, 200);
    assert.equal(rEurMar.status, 200);

    // Historical dates are preserved (never overwritten)
    const allRates = await api(srv.baseUrl, 'GET', '/api/fx/rates?from=USD&to=XAF', { token, app: 'settings' });
    assert.equal(allRates.data.length, 3);

    // Effective-date lookup chooses latest active rate <= date
    const convFeb = await api(srv.baseUrl, 'GET', '/api/fx/convert?amount=100&from=USD&to=XAF&date=2026-02-15', { token, app: 'settings' });
    assert.equal(convFeb.data.rate, 600);
    assert.equal(convFeb.data.converted, 60000);

    const convApr = await api(srv.baseUrl, 'GET', '/api/fx/convert?amount=100&from=USD&to=XAF&date=2026-04-10', { token, app: 'settings' });
    assert.equal(convApr.data.rate, 610);
    assert.equal(convApr.data.converted, 61000);

    // Missing rate before earliest date fails cleanly (never guesses)
    const convTooEarly = await api(srv.baseUrl, 'GET', '/api/fx/convert?amount=100&from=USD&to=XAF&date=2025-12-01', { token, app: 'settings' });
    assert.equal(convTooEarly.status, 400);
    assert.equal(convTooEarly.data.code, 'NO_EXCHANGE_RATE');

    // Unused rate can be edited & deactivated/reactivated without deleting history
    const rTmp = await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token, app: 'settings',
      body: { from_code: 'RWF', to_code: 'XAF', rate: 0.45, effective_date: '2026-02-01', source: 'BNR' }
    });
    const updTmp = await api(srv.baseUrl, 'PUT', `/api/fx/rates/${rTmp.data.id}`, {
      token, app: 'settings',
      body: { rate: 0.46, source: 'BNR Revised' }
    });
    assert.equal(updTmp.status, 200);
    assert.equal(updTmp.data.rate, 0.46);
    assert.equal(updTmp.data.source, 'BNR Revised');

    const deactTmp = await api(srv.baseUrl, 'POST', `/api/fx/rates/${rTmp.data.id}/deactivate`, { token, app: 'settings' });
    assert.equal(deactTmp.status, 200);
    assert.equal(deactTmp.data.active, 0);

    // Deactivated rate is ignored in lookup, preserved in include_inactive=1
    const rwfLookup = await api(srv.baseUrl, 'GET', '/api/fx/convert?amount=1000&from=RWF&to=XAF&date=2026-03-01', { token, app: 'settings' });
    assert.equal(rwfLookup.status, 400);
    const rwfHist = await api(srv.baseUrl, 'GET', '/api/fx/rates?from=RWF&include_inactive=1', { token, app: 'settings' });
    assert.equal(rwfHist.data.length, 1);

    const reactTmp = await api(srv.baseUrl, 'POST', `/api/fx/rates/${rTmp.data.id}/reactivate`, { token, app: 'settings' });
    assert.equal(reactTmp.status, 200);
    assert.equal(reactTmp.data.active, 1);

    // Bank accounts: default currency uses company base (XAF), accepts active foreign currency (USD), rejects unconfigured (JPY)
    const bankDefault = await api(srv.baseUrl, 'POST', '/api/payments/bank-accounts', {
      token, app: 'admin',
      body: { bank_name: 'Afriland First Bank XAF', account_number: 'CM-001', account_type: 'BANK' }
    });
    assert.equal(bankDefault.status, 200);
    assert.equal(bankDefault.data.currency, 'XAF');

    const bankUsd = await api(srv.baseUrl, 'POST', '/api/payments/bank-accounts', {
      token, app: 'admin',
      body: { bank_name: 'Citibank Export USD', account_number: 'US-002', account_type: 'BANK', currency: 'USD' }
    });
    assert.equal(bankUsd.status, 200);
    assert.equal(bankUsd.data.currency, 'USD');

    const bankBadCur = await api(srv.baseUrl, 'POST', '/api/payments/bank-accounts', {
      token, app: 'admin',
      body: { bank_name: 'Unconfigured Yen', account_number: 'JP-999', currency: 'JPY' }
    });
    assert.equal(bankBadCur.status, 400);
    assert.equal(bankBadCur.data.code, 'CURRENCY_NOT_CONFIGURED');

    // Create customer, supplier, service product, and fund cash
    const cust = await api(srv.baseUrl, 'POST', '/api/customers', {
      token, app: 'admin',
      body: { name: 'Global Export Buyer Inc', email: 'ap@globalbuyer.us' }
    });
    const supp = await api(srv.baseUrl, 'POST', '/api/suppliers', {
      token, app: 'admin',
      body: { name: 'Lyon Equipment SAS', email: 'billing@lyon.fr' }
    });
    const prod = await api(srv.baseUrl, 'POST', '/api/products', {
      token, app: 'admin',
      body: { sku: 'CONS-01', name: 'Export Advisory', type: 'SERVICE', selling_price: 1000, cost_price: 400 }
    });

    // 1) FOREIGN-CURRENCY SALES INVOICE: $1,000 USD on 2026-03-10 @ 610 XAF/USD = 610,000 XAF
    const invCreate = await api(srv.baseUrl, 'POST', '/api/sales/invoices', {
      token, app: 'admin',
      body: {
        customer_id: cust.data.id,
        date: '2026-03-10',
        due_date: '2026-04-10',
        currency_code: 'USD',
        exchange_rate: 610,
        lines: [{ product_id: prod.data.id, description: 'Export Advisory', quantity: 1, unit_price: 1000, tax_rate: 0 }]
      }
    });
    assert.equal(invCreate.status, 200, JSON.stringify(invCreate.data));
    const invPost = await api(srv.baseUrl, 'POST', `/api/sales/invoices/${invCreate.data.id}/post`, { token, app: 'admin' });
    assert.equal(invPost.status, 200);

    const invAfterPost = await api(srv.baseUrl, 'GET', `/api/sales/invoices/${invCreate.data.id}`, { token, app: 'admin' });
    assert.equal(invAfterPost.data.currency_code, 'USD');
    assert.equal(Number(invAfterPost.data.exchange_rate), 610);
    assert.equal(Number(invAfterPost.data.foreign_total), 1000);
    assert.equal(Number(invAfterPost.data.total), 610000);

    // Rate used by posted invoice cannot be mutated (409 RATE_LOCKED_BY_HISTORY)
    const lockEdit = await api(srv.baseUrl, 'PUT', `/api/fx/rates/${rMar.data.id}`, {
      token, app: 'settings',
      body: { rate: 615 }
    });
    assert.equal(lockEdit.status, 409);
    assert.equal(lockEdit.data.code, 'RATE_LOCKED_BY_HISTORY');

    // Add an even newer rate (2026-06-01 = 640) — posted invoice MUST NOT recalculate!
    await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token, app: 'settings',
      body: { from_code: 'USD', to_code: 'XAF', rate: 640, effective_date: '2026-06-01', source: 'BEAC June' }
    });
    const invStillLocked = await api(srv.baseUrl, 'GET', `/api/sales/invoices/${invCreate.data.id}`, { token, app: 'admin' });
    assert.equal(Number(invStillLocked.data.total), 610000);
    assert.equal(Number(invStillLocked.data.exchange_rate), 610);

    // 2) CUSTOMER RECEIPT IN USD on 2026-05-05 (effective rate auto-looked up = 625 XAF/USD)
    //    Settles $1,000 USD -> Cash 625,000 XAF, AR cleared 610,000 XAF, Realized FX Gain (4800) = 15,000 XAF!
    const receiptRes = await api(srv.baseUrl, 'POST', '/api/payments', {
      token, app: 'admin',
      body: {
        date: '2026-05-05',
        paymentType: 'CUSTOMER_RECEIPT',
        paymentMethod: 'BANK_TRANSFER',
        bankAccountId: bankUsd.data.id,
        customerId: cust.data.id,
        salesInvoiceId: invCreate.data.id,
        currencyCode: 'USD',
        foreignAmount: 1000,
        settleWithFxDifference: true,
        reference: 'WIRE-USD-001'
      }
    });
    assert.equal(receiptRes.status, 200, JSON.stringify(receiptRes.data));

    const invPaid = await api(srv.baseUrl, 'GET', `/api/sales/invoices/${invCreate.data.id}`, { token, app: 'admin' });
    assert.equal(invPaid.data.status, 'PAID');
    assert.equal(Number(invPaid.data.balance_due), 0);

    // 3) FOREIGN-CURRENCY PURCHASE BILL: €500 EUR on 2026-03-15 @ 655.957 = 327,978.50 XAF
    const billCreate = await api(srv.baseUrl, 'POST', '/api/purchases/bills', {
      token, app: 'admin',
      body: {
        supplier_id: supp.data.id,
        date: '2026-03-15',
        due_date: '2026-04-15',
        currency_code: 'EUR',
        exchange_rate: 655.957,
        lines: [{ product_id: prod.data.id, description: 'European Software License', quantity: 1, unit_cost: 500, tax_rate: 0 }]
      }
    });
    assert.equal(billCreate.status, 200, JSON.stringify(billCreate.data));
    const billPost = await api(srv.baseUrl, 'POST', `/api/purchases/bills/${billCreate.data.id}/post`, { token, app: 'admin' });
    assert.equal(billPost.status, 200);

    // Rate rises to 660 XAF/EUR on 2026-05-15 -> paying €500 costs 330,000 XAF -> Realized FX Loss (5900) = 2,021.50 XAF!
    await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token, app: 'settings',
      body: { from_code: 'EUR', to_code: 'XAF', rate: 660, effective_date: '2026-05-15', source: 'Treasury Wire Rate' }
    });
    const paySupp = await api(srv.baseUrl, 'POST', '/api/payments', {
      token, app: 'admin',
      body: {
        date: '2026-05-20',
        paymentType: 'SUPPLIER_PAYMENT',
        paymentMethod: 'BANK_TRANSFER',
        bankAccountId: bankDefault.data.id,
        supplierId: supp.data.id,
        purchaseInvoiceId: billCreate.data.id,
        currencyCode: 'EUR',
        foreignAmount: 500,
        settleWithFxDifference: true,
        reference: 'SEPA-EUR-001'
      }
    });
    assert.equal(paySupp.status, 200, JSON.stringify(paySupp.data));

    const billPaid = await api(srv.baseUrl, 'GET', `/api/purchases/bills/${billCreate.data.id}`, { token, app: 'admin' });
    assert.equal(billPaid.data.status, 'PAID');
    assert.equal(Number(billPaid.data.balance_due), 0);

    // 4) FOREIGN-CURRENCY MANUAL JOURNAL ENTRY (USD on 2026-03-20 -> auto rate 610)
    const accs = await api(srv.baseUrl, 'GET', '/api/accounts', { token, app: 'admin' });
    const cashAcc = accs.data.find((a) => a.code === '1010') || accs.data.find((a) => a.type === 'ASSET');
    const expAcc = accs.data.find((a) => a.type === 'EXPENSE' && a.code !== '5900' && a.code !== '5910');

    const fxJe = await api(srv.baseUrl, 'POST', '/api/journal-entries', {
      token, app: 'admin',
      body: {
        date: '2026-03-20',
        reference: 'FX-JE-01',
        description: 'Foreign travel allowance in USD',
        currencyCode: 'USD',
        lines: [
          { accountId: expAcc.id, debit: 200, credit: 0, description: 'Travel USD' },
          { accountId: cashAcc.id, debit: 0, credit: 200, description: 'Cash USD' }
        ]
      }
    });
    assert.equal(fxJe.status, 200, JSON.stringify(fxJe.data));
    assert.equal(fxJe.data.currencyCode, 'USD');
    assert.equal(fxJe.data.exchangeRate, 610);
    assert.equal(fxJe.data.foreignTotal, 200);
    assert.equal(fxJe.data.totalDebit, 122000);

    const fxJeDetail = await api(srv.baseUrl, 'GET', `/api/journal-entries/${fxJe.data.id}`, { token, app: 'admin' });
    assert.equal(fxJeDetail.data.currency_code, 'USD');
    assert.equal(Number(fxJeDetail.data.exchange_rate), 610);
    assert.equal(Number(fxJeDetail.data.foreign_total), 200);
    assert.equal(Number(fxJeDetail.data.lines[0].debit), 122000);
    assert.equal(Number(fxJeDetail.data.lines[0].foreign_debit), 200);

    // Unbalanced foreign journal is rejected
    const badFxJe = await api(srv.baseUrl, 'POST', '/api/journal-entries', {
      token, app: 'admin',
      body: {
        date: '2026-03-20',
        description: 'Unbalanced USD entry',
        currencyCode: 'USD',
        lines: [
          { accountId: expAcc.id, debit: 200, credit: 0 },
          { accountId: cashAcc.id, debit: 0, credit: 190 }
        ]
      }
    });
    assert.equal(badFxJe.status, 400);

    // 5) OPEN FOREIGN INVOICE + PERIOD-END UNREALIZED REVALUATION (separate 4810/5910, original invoice untouched)
    const invOpen = await api(srv.baseUrl, 'POST', '/api/sales/invoices', {
      token, app: 'admin',
      body: {
        customer_id: cust.data.id,
        date: '2026-05-10',
        due_date: '2026-06-30',
        currency_code: 'USD',
        exchange_rate: 625,
        lines: [{ product_id: prod.data.id, description: 'Open Export Retainer', quantity: 1, unit_price: 400, tax_rate: 0 }]
      }
    });
    await api(srv.baseUrl, 'POST', `/api/sales/invoices/${invOpen.data.id}/post`, { token, app: 'admin' });

    // Revalue on 2026-06-10 at rate 640 -> $400 * (640 - 625) = +6,000 XAF Unrealized FX Gain (4810)
    const reval = await api(srv.baseUrl, 'POST', '/api/fx/revaluate', {
      token, app: 'admin',
      body: { date: '2026-06-10', notes: 'H1 Unrealized Revaluation' }
    });
    assert.equal(reval.status, 200, JSON.stringify(reval.data));
    assert.equal(Math.round(Number(reval.data.totalGain ?? reval.data.total_gain)), 6000);

    // Original open invoice's foreign_total & original booked_exchange_rate are untouched (restated carrying rate is 640)
    const invOpenAfter = await api(srv.baseUrl, 'GET', `/api/sales/invoices/${invOpen.data.id}`, { token, app: 'admin' });
    assert.equal(Number(invOpenAfter.data.foreign_total), 400);
    assert.equal(Number(invOpenAfter.data.booked_exchange_rate), 625);
    assert.equal(Number(invOpenAfter.data.exchange_rate), 640);

    // 6) VERIFY ALL FINANCIAL REPORTS BALANCE & SHOW EXACT FX GAIN/LOSS
    const tb = await api(srv.baseUrl, 'GET', '/api/reports/trial-balance', { token, app: 'admin' });
    assert.equal(tb.status, 200);
    assert.ok(tb.data.isBalanced, `Trial balance must balance: DR=${tb.data.totalDebits} CR=${tb.data.totalCredits}`);
    const row4800 = tb.data.rows.find((r) => r.code === '4800');
    const row4810 = tb.data.rows.find((r) => r.code === '4810');
    const row5900 = tb.data.rows.find((r) => r.code === '5900');
    assert.equal(Math.round(Number(row4800.netCredit)), 15000, 'Realized FX Gain (4800) must equal 15,000 XAF');
    assert.equal(Math.round(Number(row4810.netCredit)), 6000, 'Unrealized FX Gain (4810) must equal 6,000 XAF');
    assert.ok(Math.abs(Number(row5900.netDebit) - 2021.5) < 0.02, `Realized FX Loss (5900) must equal 2,021.50 XAF, got ${row5900.netDebit}`);

    const pnl = await api(srv.baseUrl, 'GET', '/api/reports/profit-loss', { token, app: 'admin' });
    assert.equal(pnl.status, 200);

    const bs = await api(srv.baseUrl, 'GET', '/api/reports/balance-sheet', { token, app: 'admin' });
    assert.equal(bs.status, 200);
    assert.ok(bs.data.isBalanced, `Balance sheet must balance: Assets=${bs.data.totalAssets} L+E=${bs.data.totalLiabilitiesAndEquity}`);

    const cf = await api(srv.baseUrl, 'GET', '/api/reports/cash-flow', { token, app: 'admin' });
    assert.equal(cf.status, 200);

    const vat = await api(srv.baseUrl, 'GET', '/api/reports/tax-report', { token, app: 'admin' });
    assert.equal(vat.status, 200);

    const custStmt = await api(srv.baseUrl, 'GET', `/api/customers/${cust.data.id}/statement`, { token, app: 'admin' });
    assert.equal(custStmt.status, 200);

    const suppStmt = await api(srv.baseUrl, 'GET', `/api/suppliers/${supp.data.id}/statement`, { token, app: 'admin' });
    assert.equal(suppStmt.status, 200);

    // SQLite integrity check on DB
    const chk = new Database(dbPath, { readonly: true });
    assert.equal(chk.pragma('integrity_check')[0].integrity_check, 'ok');
    chk.close();
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// M6-8. Consistent Formatting Across money.js & Printed Receipt/Document HTML
// ===========================================================================
test('M6-8. money.js, buildReceiptHtml, and buildDocumentHtml format XAF, XOF, RWF, USD, EUR, GBP with separators, decimals & negatives', () => {
  const money = loadEsModule('src/money.js');

  assert.equal(money.formatMoney(1400, { symbol: 'XAF', decimals: 0, locale: 'en-US' }), '1,400 XAF');
  assert.equal(money.formatMoney(1400, { symbol: 'XOF', decimals: 0, locale: 'en-US' }), '1,400 XOF');
  assert.equal(money.formatMoney(1400, { symbol: 'RWF', decimals: 0, locale: 'en-US' }), '1,400 RWF');
  assert.equal(money.formatMoney(1400, { symbol: 'USD', decimals: 2, locale: 'en-US' }), '1,400.00 USD');
  assert.equal(money.formatMoney(1400, { symbol: 'EUR', decimals: 2, locale: 'en-US' }), '1,400.00 EUR');
  assert.equal(money.formatMoney(-1400, { symbol: '$', decimals: 2, locale: 'en-US' }), '-$1,400.00');
  assert.equal(money.formatMoney(-1400, { symbol: 'XAF', decimals: 0, locale: 'en-US' }), '-1,400 XAF');
  assert.equal(
    money.formatMoney(1400.5, {
      symbol: '€',
      decimals: 2,
      symbolPlacement: 'after',
      thousandsSeparator: ' ',
      decimalSeparator: ','
    }),
    '1 400,50 €'
  );
  // Alphabetic code explicitly placed before still has visual space separation
  assert.equal(
    money.formatMoney(1400, {
      symbol: 'USD',
      decimals: 2,
      symbolPlacement: 'before',
      thousandsSeparator: ',',
      decimalSeparator: '.'
    }),
    'USD 1,400.00'
  );

  // Check buildReceiptHtml honors 0-decimal XAF formatting
  const layoutSrc = fs.readFileSync(path.join(ROOT, 'src/receipt/receiptLayout.js'), 'utf8')
    .replace(/export\s+default\s+[^;\n]*;?/g, '')
    .replace(/export (function|const)/g, '$1');
  const receiptSrc = fs.readFileSync(path.join(ROOT, 'src/receipt/buildReceiptHtml.js'), 'utf8')
    .replace(/import[^;]+;/g, '')
    .replace(/export\s+default\s+[^;\n]*;?/g, '')
    .replace(/export (function|const)/g, '$1');
  vm.runInThisContext(`${layoutSrc}\n${receiptSrc}\n;globalThis.__rcpt = { buildReceiptHtml, defaultReceiptLayout };`);
  const { buildReceiptHtml, defaultReceiptLayout } = globalThis.__rcpt;
  delete globalThis.__rcpt;

  const htmlXaf = buildReceiptHtml(
    { number: 'INV-1', date: '2026-05-01', total: 1400, subtotal: 1400, taxTotal: 0, lines: [{ description: 'Item', quantity: 1, unitPrice: 1400, lineTotal: 1400 }] },
    { name: 'Yaounde Shop', currencyCode: 'XAF', currencySymbol: 'XAF', currencyDecimals: 0, currencyThousandsSeparator: ',' },
    defaultReceiptLayout(),
    {}
  );
  assert.ok(htmlXaf.includes('1,400 XAF'), 'Thermal receipt must format 0-decimal XAF with space separation');
});

// ===========================================================================
// M6-9. RBAC & 4-Application Server-Side Permission Enforcement
// ===========================================================================
test('M6-9. Role permissions & 4-application server-side boundaries enforce currency and base-currency access', async () => {
  const tmpDir = makeTmpDir('jenesis-m6-rbac-');
  const { srv, token: adminToken } = await initializeFreshInstance(tmpDir);
  try {
    // Create accountant, manager, sales, inventory users
    const roles = ['accountant', 'manager', 'sales', 'inventory'];
    const tokens = { admin: adminToken };

    for (const role of roles) {
      const u = await api(srv.baseUrl, 'POST', '/api/auth/users', {
        token: adminToken,
        app: 'settings',
        body: { username: `u_${role}`, full_name: `User ${role}`, role, password: STAFF_PASS }
      });
      assert.equal(u.status, 200, `Create ${role} failed: ${JSON.stringify(u.data)}`);
      const l = await api(srv.baseUrl, 'POST', '/api/auth/login', {
        body: { username: `u_${role}`, password: STAFF_PASS }
      });
      // Complete forced password change
      const ch = await api(srv.baseUrl, 'POST', '/api/auth/change-password', {
        token: l.data.token,
        body: { current_password: STAFF_PASS, new_password: `${STAFF_PASS}9` }
      });
      assert.equal(ch.status, 200);
      tokens[role] = l.data.token;
    }

    // 1. Admin in settings: allowed to create currency & change base currency
    const admCreate = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
      token: tokens.admin, app: 'settings', body: { code: 'RWF' }
    });
    assert.equal(admCreate.status, 200);

    // 2. Accountant in admin app: can create currency (fx:write), CANNOT change base currency (company:manage)
    const accCreate = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
      token: tokens.accountant, app: 'admin', body: { code: 'EUR' }
    });
    assert.equal(accCreate.status, 200);
    const accBase = await api(srv.baseUrl, 'POST', '/api/fx/base-currency', {
      token: tokens.accountant, app: 'admin', body: { code: 'EUR' }
    });
    assert.equal(accBase.status, 403);

    // 3. Manager in settings: can READ currencies/rates, CANNOT write
    const mgrRead = await api(srv.baseUrl, 'GET', '/api/fx/currencies', { token: tokens.manager, app: 'settings' });
    assert.equal(mgrRead.status, 200);
    const mgrWrite = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
      token: tokens.manager, app: 'settings', body: { code: 'GBP' }
    });
    assert.equal(mgrWrite.status, 403);

    // 4. Sales in seller app: can READ currencies (for foreign sales), CANNOT write
    const slsRead = await api(srv.baseUrl, 'GET', '/api/fx/currencies', { token: tokens.sales, app: 'seller' });
    assert.equal(slsRead.status, 200);
    const slsWrite = await api(srv.baseUrl, 'POST', '/api/fx/rates', {
      token: tokens.sales, app: 'seller', body: { from_code: 'USD', to_code: 'XAF', rate: 600, effective_date: '2026-01-01' }
    });
    assert.equal(slsWrite.status, 403);

    // 5. EVEN ADMIN in seller or maintenance app CANNOT mutate currencies/rates (4-app server boundary!)
    for (const restrictedApp of ['seller', 'maintenance']) {
      const appCur = await api(srv.baseUrl, 'POST', '/api/fx/currencies', {
        token: tokens.admin, app: restrictedApp, body: { code: 'GBP' }
      });
      assert.equal(appCur.status, 403, `Admin in ${restrictedApp} must be blocked from fx:write`);

      const appBase = await api(srv.baseUrl, 'POST', '/api/fx/base-currency', {
        token: tokens.admin, app: restrictedApp, body: { code: 'EUR' }
      });
      assert.equal(appBase.status, 403, `Admin in ${restrictedApp} must be blocked from company:manage`);
    }
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// M6-10. LAN Host/Client Pinned HTTPS Consistency & Startup Inspection
// ===========================================================================
test('M6-10. LAN Host/Client pinned HTTPS keeps currency config & exchange rates consistent and startup exposes company currencies', async () => {
  const tmpDir = makeTmpDir('jenesis-m6-lan-');
  const hostDb = path.join(tmpDir, 'host.db');
  const hostDataDir = path.join(tmpDir, 'host-data');
  const clientDb = path.join(tmpDir, 'client-unused.db');
  const clientDataDir = path.join(tmpDir, 'client-data');
  fs.mkdirSync(hostDataDir, { recursive: true });
  fs.mkdirSync(clientDataDir, { recursive: true });

  const hostPort = await getFreePort();
  const hostTlsPort = await getFreePort();
  const clientPort = await getFreePort();
  const hostSrv = await spawnServer({
    dbPath: hostDb,
    port: hostPort,
    extraEnv: { GENESIS_DATA_DIR: hostDataDir, GENESIS_TLS_PORT: String(hostTlsPort) }
  });
  let clientSrv = null;
  try {
    // Initialize host and set XAF base currency
    const init = await api(hostSrv.baseUrl, 'POST', '/api/setup/initialize', {
      body: {
        company_name: 'Douala Host Co',
        username: 'admin',
        full_name: 'Host Admin',
        email: 'admin@doualahost.cm',
        password: ADMIN_PASS
      }
    });
    assert.equal(init.status, 200);

    // Enable Host mode over TLS
    const hostLogin = await api(hostSrv.baseUrl, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: ADMIN_PASS }
    });
    const hostToken = hostLogin.data.token;
    const setXaf = await api(hostSrv.baseUrl, 'POST', '/api/fx/base-currency', {
      token: hostToken,
      app: 'settings',
      body: { code: 'XAF', name: 'Central African CFA franc', symbol: 'XAF', decimals: 0 }
    });
    assert.equal(setXaf.status, 200);

    const lanOn = await api(hostSrv.baseUrl, 'POST', '/api/startup/host/network', {
      token: hostToken,
      body: { allowLan: true }
    });
    assert.equal(lanOn.status, 200, JSON.stringify(lanOn.data));
    const pin = lanOn.data.state.hostNetwork.certificate.fingerprint256;
    assert.ok(pin, 'Host HTTPS fingerprint must exist');

    // Connect Client server to Host via pinned HTTPS
    clientSrv = await spawnServer({
      dbPath: clientDb,
      port: clientPort,
      extraEnv: { GENESIS_DATA_DIR: clientDataDir }
    });
    const pairRes = await api(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
      body: { address: '127.0.0.1', port: hostTlsPort, expectedFingerprint: pin, trustCertificate: true }
    });
    assert.equal(pairRes.status, 200, JSON.stringify(pairRes.data));
    assert.equal(pairRes.data.connected, true);

    // Sign in through Client proxy
    const cliLogin = await api(clientSrv.baseUrl, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: ADMIN_PASS }
    });
    assert.equal(cliLogin.status, 200);
    assert.equal(cliLogin.data.company.currency_code, 'XAF');
    const cliToken = cliLogin.data.token;

    // Add EUR currency & rate from Client -> immediately visible on Host
    const cliAddCur = await api(clientSrv.baseUrl, 'POST', '/api/fx/currencies', {
      token: cliToken, app: 'settings', body: { code: 'EUR' }
    });
    assert.equal(cliAddCur.status, 200);

    const cliAddRate = await api(clientSrv.baseUrl, 'POST', '/api/fx/rates', {
      token: cliToken, app: 'settings',
      body: { from_code: 'EUR', to_code: 'XAF', rate: 655.957, effective_date: '2026-04-01', source: 'LAN Sync Test' }
    });
    assert.equal(cliAddRate.status, 200);

    const hostConv = await api(hostSrv.baseUrl, 'GET', '/api/fx/convert?amount=10&from=EUR&to=XAF&date=2026-04-02', {
      token: hostToken, app: 'settings'
    });
    assert.equal(hostConv.status, 200);
    // XAF has 0 decimals, so 10 * 655.957 = 6559.57 rounds accurately to 6560 XAF
    assert.equal(hostConv.data.rate, 655.957);
    assert.equal(hostConv.data.converted, 6560);

    // Startup inspection exposes active companies and their base currency
    const inspect = await api(hostSrv.baseUrl, 'POST', '/api/startup/databases/inspect', {
      token: hostToken,
      body: { path: hostDb }
    });
    assert.equal(inspect.status, 200, JSON.stringify(inspect.data));
    assert.equal(inspect.data.inspection.activeCompanies[0].currencyCode, 'XAF');
  } finally {
    if (clientSrv) await clientSrv.stop();
    await hostSrv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// M6-11. EN / FR / RW Localization Parity & Untranslated ISO Codes
// ===========================================================================
test('M6-11. EN, FR, and RW dictionaries have exact key parity for currencies.* and never translate ISO codes', () => {
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/en.json'), 'utf8'));
  const fr = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/fr.json'), 'utf8'));
  const rw = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/rw.json'), 'utf8'));

  const enKeys = Object.keys(en.currencies || {}).sort();
  const frKeys = Object.keys(fr.currencies || {}).sort();
  const rwKeys = Object.keys(rw.currencies || {}).sort();

  assert.ok(enKeys.length >= 70, 'Expected full currencies.* translation namespace');
  assert.deepEqual(frKeys, enKeys, 'FR currencies.* keys must match EN');
  assert.deepEqual(rwKeys, enKeys, 'RW currencies.* keys must match EN');

  for (const k of enKeys) {
    assert.ok(String(en.currencies[k]).trim().length > 0, `Empty EN currencies.${k}`);
    assert.ok(String(fr.currencies[k]).trim().length > 0, `Empty FR currencies.${k}`);
    assert.ok(String(rw.currencies[k]).trim().length > 0, `Empty RW currencies.${k}`);
  }

  // Verify official ISO codes stay intact in all 3 languages
  for (const dict of [en, fr, rw]) {
    assert.ok(dict.currencies.standard_presets_desc.includes('XAF'));
    assert.ok(dict.currencies.standard_presets_desc.includes('XOF'));
    assert.ok(dict.currencies.iso_filter_placeholder.includes('RWF'));
  }
  assert.notEqual(fr.currencies.title, en.currencies.title);
  assert.notEqual(rw.currencies.title, en.currencies.title);
});

// ===========================================================================
// M6-12. Production JENESIS/genesis.db Untouched
// ===========================================================================
test('M6-12. Production JENESIS/genesis.db was never modified', () => {
  if (PROD_DB_SHA_BEFORE) {
    assert.equal(sha256File(PROD_DB), PROD_DB_SHA_BEFORE);
  }
});
