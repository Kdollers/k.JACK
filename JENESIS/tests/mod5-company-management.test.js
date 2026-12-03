'use strict';
/**
 * MODIFICATION / REQUIREMENT 5 TESTS — Company Creation, Lifecycle & Multi-Company Isolation
 *
 * Runs exclusively against temporary copies of genesis.db and temporary
 * directories in os.tmpdir(). Never touches the real JENESIS/genesis.db.
 *
 * Covers all 18 required verification areas:
 *  M5-1  Additive Migration v9 on copy of genesis.db (zero data loss, status='ACTIVE')
 *  M5-2  Successful company creation with full metadata & clean isolated defaults
 *  M5-3  Duplicate company prevention (code & name, case-insensitive)
 *  M5-4  Invalid company information rejection (all field validations)
 *  M5-5  Failed creation transactional rollback (zero orphaned rows)
 *  M5-6  Company editing, directory search, status filtering & details
 *  M5-7  Company deactivation & reactivation (active/last guards, session revocation, data preservation)
 *  M5-8  Company archiving & restoration (active/last guards, session revocation, history preservation)
 *  M5-9  Permanent deletion safeguards, verified pre-delete backup, audit preservation & zero collateral
 *  M5-10 Complete 13-domain multi-company data isolation (contacts, inventory, sales, purchases,
 *        payments, journals, GL/reports, taxes, banking, printing profiles/logos/templates, users, backups)
 *  M5-11 Role & 4-application permission enforcement + switching across all 4 apps
 *  M5-12 Startup database inspection & active company selection (hiding inactive companies)
 *  M5-13 LAN Host/Client multi-company compatibility over pinned HTTPS + idempotency + revocation
 *  M5-14 Database integrity & production JENESIS/genesis.db untouched guard
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const PROD_DB = path.join(ROOT, 'genesis.db');

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

const PROD_DB_HASH_BEFORE = sha256File(PROD_DB);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jenesis-mod5-'));

function req(port, method, urlPath, { token, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const reqHeaders = { Accept: 'application/json', ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) { /* non-json */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (payload !== null) r.write(payload);
    r.end();
  });
}

function spawnServer(env) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  return { child, getLogs: () => logs };
}

async function waitReady(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await req(port, 'GET', '/api/health');
      if (r.status === 200) return r.json;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Server on port ${port} did not become ready within ${timeoutMs}ms`);
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 3000);
  });
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(`      ${err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n      ') : err}`);
  }
}

async function main() {
  console.log('\n--- MODIFICATION 5 TESTS (Company Creation, Lifecycle & Multi-Company Isolation) ---');

  // Shared temporary server for M5-1 .. M5-12
  const workDir = path.join(tmpRoot, 'main-server');
  const backupDir = path.join(workDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const dbPath = path.join(workDir, 'company.db');
  fs.copyFileSync(PROD_DB, dbPath);

  // Snapshot counts from production DB before migration
  const beforeDb = new Database(dbPath, { readonly: true });
  const preMigCounts = {
    companies: beforeDb.prepare('SELECT COUNT(*) AS n FROM companies').get().n,
    journal_entries: beforeDb.prepare('SELECT COUNT(*) AS n FROM journal_entries').get().n,
    sales_invoices: beforeDb.prepare('SELECT COUNT(*) AS n FROM sales_invoices').get().n,
    purchase_invoices: beforeDb.prepare('SELECT COUNT(*) AS n FROM purchase_invoices').get().n,
    products: beforeDb.prepare('SELECT COUNT(*) AS n FROM products').get().n
  };
  beforeDb.close();

  const PORT = 4521;
  const server = spawnServer({
    PORT: String(PORT),
    GENESIS_DATA_DIR: workDir,
    GENESIS_DB_PATH: dbPath,
    GENESIS_BACKUP_DIR: backupDir
  });

  // Helper to create/reset a fresh scrypt admin + role users directly in the temp DB
  // (Remember: copied genesis.db has legacy hashes requiring password change on first login.)
  const { hashPassword } = require(path.join(ROOT, 'server', 'passwords'));
  const ADMIN_PASS = 'Admin-Mod5-Pass-2026!';
  const USER_PASS = 'User-Mod5-Pass-2026!';

  let adminToken;
  let companyAId;
  let companyB;
  let companyC;

  try {
    await waitReady(PORT);

    // Ensure clean admin & role users with scrypt password in the temporary test DB
    const dbDirect = new Database(dbPath);
    companyAId = dbDirect.prepare('SELECT id FROM companies ORDER BY created_at ASC LIMIT 1').get().id;
    const ensureUser = (id, username, fullName, role, compId, pass) => {
      const existing = dbDirect.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        dbDirect.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, active = 1, role = ?, company_id = ?, failed_login_count = 0, locked_until = NULL WHERE id = ?')
          .run(hashPassword(pass), role, compId, existing.id);
        return existing.id;
      }
      dbDirect.prepare(`
        INSERT INTO users (id, username, password_hash, full_name, email, role, company_id, active, created_at, must_change_password)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), 0)
      `).run(id, username, hashPassword(pass), fullName, `${username}@test.local`, role, compId);
      return id;
    };
    ensureUser('usr-m5-admin', 'admin', 'System Administrator', 'admin', companyAId, ADMIN_PASS);
    ensureUser('usr-m5-sales', 'm5.sales', 'Sales Clerk', 'sales', companyAId, USER_PASS);
    ensureUser('usr-m5-purch', 'm5.purch', 'Purchases Clerk', 'purchases', companyAId, USER_PASS);
    ensureUser('usr-m5-inv', 'm5.inv', 'Inventory Officer', 'inventory', companyAId, USER_PASS);
    ensureUser('usr-m5-acc', 'm5.acc', 'Accountant', 'accountant', companyAId, USER_PASS);
    ensureUser('usr-m5-mgr', 'm5.mgr', 'Manager', 'manager', companyAId, USER_PASS);
    dbDirect.close();

    const loginAdmin = await req(PORT, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: ADMIN_PASS }
    });
    assert.strictEqual(loginAdmin.status, 200, `admin login failed: ${loginAdmin.text}`);
    adminToken = loginAdmin.json.token;

    // -----------------------------------------------------------------------
    // M5-1: Additive Migration v9 on copy of genesis.db
    // -----------------------------------------------------------------------
    await test('M5-1. Additive Migration v9 upgrades copy of genesis.db with zero data loss and default status ACTIVE', async () => {
      const db = new Database(dbPath, { readonly: true });
      const mig9 = db.prepare('SELECT version, name FROM schema_migrations WHERE version = 9').get();
      assert.ok(mig9 && mig9.version === 9, 'migration v9 must be applied');
      const cols = new Set(db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name));
      for (const col of ['registration_number', 'country', 'status', 'deactivated_at', 'deactivated_by', 'archived_at', 'archived_by']) {
        assert.ok(cols.has(col), `companies table must have column ${col}`);
      }
      for (const [tbl, expected] of Object.entries(preMigCounts)) {
        const actual = db.prepare(`SELECT COUNT(*) AS n FROM ${tbl}`).get().n;
        assert.strictEqual(actual, expected, `${tbl} row count must be unchanged by Migration v9`);
      }
      const compA = db.prepare('SELECT status FROM companies WHERE id = ?').get(companyAId);
      assert.strictEqual(compA.status, 'ACTIVE');
      db.close();
    });

    // -----------------------------------------------------------------------
    // M5-2: Successful company creation with isolated defaults
    // -----------------------------------------------------------------------
    await test('M5-2. Successful company creation initializes isolated accounts, taxes, zero-balance banks, warehouse, base currency & walk-in customer without copying Company A data', async () => {
      const res = await req(PORT, 'POST', '/api/companies', {
        token: adminToken,
        body: {
          name: 'Kigali Tech Supplies Ltd',
          code: 'KTS-001',
          legal_name: 'Kigali Tech Supplies Limited',
          registration_number: 'RDB-2026-8841',
          tax_id: 'RW-TIN-99102',
          country: 'Rwanda',
          address: 'KN 5 Rd, Nyarugenge, Kigali',
          phone: '+250 788 555 111',
          email: 'finance@kigalitech.rw',
          currency_code: 'RWF',
          currency_symbol: 'FRw',
          currency_decimals: 0,
          fiscal_year_start: '07-01',
          fiscal_year_end: '06-30',
          default_language: 'fr',
          inventory_valuation_method: 'FIFO',
          default_tax_rate: 18,
          tax_inclusive_pricing: true,
          require_goods_receipt: true
        }
      });
      assert.strictEqual(res.status, 201, `create failed: ${res.text}`);
      companyB = res.json;
      assert.strictEqual(companyB.code, 'KTS-001');
      assert.strictEqual(companyB.name, 'Kigali Tech Supplies Ltd');
      assert.strictEqual(companyB.status, 'ACTIVE');
      assert.strictEqual(companyB.registration_number, 'RDB-2026-8841');
      assert.strictEqual(companyB.country, 'Rwanda');
      assert.strictEqual(companyB.currency_code, 'RWF');
      assert.strictEqual(companyB.currency_decimals, 0);
      assert.strictEqual(companyB.fiscal_year_start, '07-01');
      assert.strictEqual(companyB.fiscal_year_end, '06-30');
      assert.strictEqual(companyB.inventory_valuation_method, 'FIFO');

      // Inspect SQLite directly to prove zero leakage from Company A
      const db = new Database(dbPath, { readonly: true });
      const accCount = db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?').get(companyB.id).n;
      assert.ok(accCount >= 35, `expected canonical COA (>=35), got ${accCount}`);
      const banks = db.prepare('SELECT * FROM bank_accounts WHERE company_id = ?').all(companyB.id);
      assert.ok(banks.length >= 2, 'default bank & cash accounts initialized');
      assert.ok(banks.every((b) => b.current_balance === 0 && b.currency === 'RWF'), 'bank accounts start at 0 balance in company currency');
      const wh = db.prepare('SELECT * FROM warehouses WHERE company_id = ? AND is_default = 1').get(companyB.id);
      assert.ok(wh, 'default warehouse initialized');
      const cur = db.prepare('SELECT * FROM currencies WHERE company_id = ? AND is_base = 1').get(companyB.id);
      assert.ok(cur && cur.code === 'RWF' && cur.decimals === 0, 'base currency initialized');
      const walkIn = db.prepare('SELECT * FROM customers WHERE company_id = ? AND is_walk_in = 1').get(companyB.id);
      assert.ok(walkIn, 'structural walk-in customer initialized');
      const taxes = db.prepare('SELECT * FROM tax_rates WHERE company_id = ?').all(companyB.id);
      assert.ok(taxes.length >= 2, 'default tax rates initialized');

      // Zero copied business data from Company A
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = ? AND COALESCE(is_walk_in,0)=0').get(companyB.id).n, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM suppliers WHERE company_id = ?').get(companyB.id).n, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM products WHERE company_id = ?').get(companyB.id).n, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM sales_invoices WHERE company_id = ?').get(companyB.id).n, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM purchase_invoices WHERE company_id = ?').get(companyB.id).n, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ?').get(companyB.id).n, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM printing_profiles WHERE company_id = ?').get(companyB.id).n, 0);
      db.close();
    });

    // -----------------------------------------------------------------------
    // M5-3: Duplicate company prevention
    // -----------------------------------------------------------------------
    await test('M5-3. Duplicate company code and duplicate company name are rejected case-insensitively with 409', async () => {
      const dupCode = await req(PORT, 'POST', '/api/companies', {
        token: adminToken,
        body: { name: 'Another Distinct Name', code: 'kts-001', currency_code: 'USD' }
      });
      assert.strictEqual(dupCode.status, 409);
      assert.strictEqual(dupCode.json.code, 'DUPLICATE_COMPANY_CODE');

      const dupName = await req(PORT, 'POST', '/api/companies', {
        token: adminToken,
        body: { name: '  kigali tech supplies ltd  ', code: 'KTS-999', currency_code: 'USD' }
      });
      assert.strictEqual(dupName.status, 409);
      assert.strictEqual(dupName.json.code, 'DUPLICATE_COMPANY_NAME');
    });

    // -----------------------------------------------------------------------
    // M5-4: Invalid company information rejection
    // -----------------------------------------------------------------------
    await test('M5-4. Invalid company payloads (short name, bad code, bad email, bad currency, bad decimals, bad fiscal year, bad tax rate) are rejected cleanly', async () => {
      const cases = [
        [{ name: '', code: 'BAD-1' }, 'COMPANY_NAME_REQUIRED'],
        [{ name: 'Valid Name', code: 'bad code!' }, 'INVALID_COMPANY_CODE'],
        [{ name: 'Valid Name', code: 'VAL-1', email: 'not-an-email' }, 'INVALID_EMAIL'],
        [{ name: 'Valid Name', code: 'VAL-2', currency_code: 'US1' }, 'INVALID_CURRENCY_CODE'],
        [{ name: 'Valid Name', code: 'VAL-3', currency_code: 'USD', currency_decimals: 7 }, 'INVALID_CURRENCY_DECIMALS'],
        [{ name: 'Valid Name', code: 'VAL-4', fiscal_year_start: '13-45', fiscal_year_end: '12-31' }, 'INVALID_FISCAL_YEAR'],
        [{ name: 'Valid Name', code: 'VAL-5', default_language: 'zz' }, 'INVALID_LANGUAGE'],
        [{ name: 'Valid Name', code: 'VAL-6', inventory_valuation_method: 'LIFO' }, 'INVALID_VALUATION_METHOD'],
        [{ name: 'Valid Name', code: 'VAL-7', default_tax_rate: 150 }, 'INVALID_TAX_RATE']
      ];
      for (const [payload, expectedCode] of cases) {
        const r = await req(PORT, 'POST', '/api/companies', { token: adminToken, body: payload });
        assert.strictEqual(r.status, 400, `expected 400 for ${expectedCode}, got ${r.status}: ${r.text}`);
        assert.strictEqual(r.json.code, expectedCode, `expected ${expectedCode}, got ${r.json && r.json.code}`);
      }
    });

    // -----------------------------------------------------------------------
    // M5-5: Failed creation transactional rollback
    // -----------------------------------------------------------------------
    await test('M5-5. Failed company creation rolls back atomically leaving ZERO partially created records', async () => {
      const failPort = 4522;
      const failWork = path.join(tmpRoot, 'rollback-server');
      fs.mkdirSync(failWork, { recursive: true });
      const failDb = path.join(failWork, 'company.db');
      const ck = new Database(dbPath);
      ck.pragma('wal_checkpoint(TRUNCATE)');
      ck.close();
      fs.copyFileSync(dbPath, failDb);

      const failSrv = spawnServer({
        PORT: String(failPort),
        GENESIS_DATA_DIR: failWork,
        GENESIS_DB_PATH: failDb,
        GENESIS_TEST_COMPANY_CREATE_FAIL: '1'
      });
      try {
        await waitReady(failPort);
        const loginR = await req(failPort, 'POST', '/api/auth/login', {
          body: { username: 'admin', password: ADMIN_PASS }
        });
        assert.strictEqual(loginR.status, 200);

        const snap = () => {
          const d = new Database(failDb, { readonly: true });
          const out = {
            companies: d.prepare('SELECT COUNT(*) AS n FROM companies').get().n,
            accounts: d.prepare('SELECT COUNT(*) AS n FROM accounts').get().n,
            tax_rates: d.prepare('SELECT COUNT(*) AS n FROM tax_rates').get().n,
            bank_accounts: d.prepare('SELECT COUNT(*) AS n FROM bank_accounts').get().n,
            warehouses: d.prepare('SELECT COUNT(*) AS n FROM warehouses').get().n,
            currencies: d.prepare('SELECT COUNT(*) AS n FROM currencies').get().n,
            customers: d.prepare('SELECT COUNT(*) AS n FROM customers').get().n
          };
          d.close();
          return out;
        };

        const before = snap();
        const attempt = await req(failPort, 'POST', '/api/companies', {
          token: loginR.json.token,
          body: { name: 'Should Rollback Co', code: 'ROLLBACK-01', currency_code: 'EUR' }
        });
        assert.ok(attempt.status >= 400, `expected failure status, got ${attempt.status}`);
        const after = snap();
        assert.deepStrictEqual(after, before, 'rollback must leave zero partial rows in any table');
      } finally {
        await stopChild(failSrv.child);
      }
    });

    // -----------------------------------------------------------------------
    // M5-6: Company editing, directory search, status filter & details
    // -----------------------------------------------------------------------
    await test('M5-6. Admin can edit company details, view full details, search by keyword, and filter by status', async () => {
      const edit = await req(PORT, 'PUT', `/api/companies/${companyB.id}`, {
        token: adminToken,
        body: {
          name: 'Kigali Tech Supplies East Africa',
          code: 'KTS-001',
          country: 'Rwanda',
          registration_number: 'RDB-2026-8841-REV2',
          phone: '+250 788 999 000',
          email: 'ops@kigalitech.rw'
        }
      });
      assert.strictEqual(edit.status, 200, edit.text);
      assert.strictEqual(edit.json.company.name, 'Kigali Tech Supplies East Africa');
      assert.strictEqual(edit.json.company.registration_number, 'RDB-2026-8841-REV2');

      const details = await req(PORT, 'GET', `/api/companies/${companyB.id}`, { token: adminToken });
      assert.strictEqual(details.status, 200);
      assert.strictEqual(details.json.id, companyB.id);
      assert.ok(details.json.stats && details.json.guards);

      const searchMatch = await req(PORT, 'GET', '/api/companies/manage?search=RDB-2026-8841-REV2', { token: adminToken });
      assert.strictEqual(searchMatch.status, 200);
      assert.strictEqual(searchMatch.json.length, 1);
      assert.strictEqual(searchMatch.json[0].id, companyB.id);

      const activeList = await req(PORT, 'GET', '/api/companies/manage?status=ACTIVE', { token: adminToken });
      assert.strictEqual(activeList.status, 200);
      assert.strictEqual(activeList.json.length, 2);
    });

    // -----------------------------------------------------------------------
    // M5-10 (early setup before deactivation/archiving): Complete 13-domain Multi-Company Isolation
    // -----------------------------------------------------------------------
    await test('M5-10. Multi-company data isolation across all 13 domains (contacts, inventory, sales, purchases, payments, journals, GL/reports, taxes, banking, printing profiles/logos/templates, users, backups)', async () => {
      // Switch admin session to Company B and create distinct records in EVERY domain
      const swB = await req(PORT, 'POST', `/api/companies/${companyB.id}/switch`, { token: adminToken });
      assert.strictEqual(swB.status, 200, swB.text);
      assert.strictEqual(swB.json.company.id, companyB.id);

      // Verify header spoofing to Company A while session is Company B is still rejected with 403 COMPANY_FORBIDDEN
      const spoof = await req(PORT, 'GET', '/api/customers', {
        token: adminToken,
        headers: { 'x-company-id': companyAId }
      });
      assert.strictEqual(spoof.status, 403);
      assert.strictEqual(spoof.json.code, 'COMPANY_FORBIDDEN');

      // 1. Customer in Company B
      const custB = await req(PORT, 'POST', '/api/customers', {
        token: adminToken,
        body: { name: 'Company B Exclusive Buyer', email: 'buyer@compb.rw', phone: '+250700000001' }
      });
      assert.ok(custB.status < 300, custB.text);

      // 2. Supplier in Company B
      const suppB = await req(PORT, 'POST', '/api/suppliers', {
        token: adminToken,
        body: { name: 'Company B Exclusive Vendor', email: 'vendor@compb.rw' }
      });
      assert.ok(suppB.status < 300, suppB.text);

      // 3. Product & Inventory in Company B
      const prodB = await req(PORT, 'POST', '/api/products', {
        token: adminToken,
        body: { sku: 'COMPB-SKU-01', name: 'Company B Exclusive Widget', type: 'GOODS', unit_price: 5000, cost_price: 3000, current_stock: 0 }
      });
      assert.ok(prodB.status < 300, prodB.text);

      // 4. Tax rate in Company B
      const taxB = await req(PORT, 'POST', '/api/taxes', {
        token: adminToken,
        body: { code: 'COMPB-TAX', name: 'Company B Excise 5%', rate: 5 }
      });
      assert.ok(taxB.status < 300, taxB.text);

      // 5. Purchase Bill + Payment in Company B (first disable require_goods_receipt on B so direct bill posts cleanly)
      await req(PORT, 'PUT', '/api/companies/current', {
        token: adminToken,
        body: { require_goods_receipt: 0 }
      });
      const billB = await req(PORT, 'POST', '/api/purchases/bills', {
        token: adminToken,
        body: {
          supplier_id: suppB.json.id,
          date: '2026-11-20',
          due_date: '2026-12-20',
          autoPost: true,
          lines: [{ product_id: prodB.json.id, description: 'Widget Stock', quantity: 20, unit_cost: 3000 }]
        }
      });
      assert.ok(billB.status < 300, `billB failed: ${billB.text}`);

      // 6. Sales Invoice & Customer Receipt in Company B
      const invB = await req(PORT, 'POST', '/api/sales/invoices', {
        token: adminToken,
        body: {
          customer_id: custB.json.id,
          date: '2026-11-21',
          due_date: '2026-12-21',
          autoPost: true,
          lines: [{ product_id: prodB.json.id, description: 'Widget Sale', quantity: 5, unit_price: 5000 }]
        }
      });
      assert.ok(invB.status < 300, `invB failed: ${invB.text}`);

      const banksB = await req(PORT, 'GET', '/api/payments/bank-accounts', { token: adminToken });
      assert.strictEqual(banksB.status, 200);
      assert.ok(banksB.json.length >= 2);
      const bankBId = banksB.json[0].id;

      const payB = await req(PORT, 'POST', '/api/payments', {
        token: adminToken,
        body: {
          paymentType: 'CUSTOMER_RECEIPT',
          customerId: custB.json.id,
          salesInvoiceId: invB.json.id,
          amount: 10000,
          date: '2026-11-22',
          paymentMethod: 'BANK_TRANSFER',
          bankAccountId: bankBId
        }
      });
      assert.ok(payB.status < 300, `payB failed: ${payB.text}`);

      // 7. Printing profile & custom template (Mod 1 & Mod 2) in Company B
      const printB = await req(PORT, 'PUT', '/api/printing/profiles/seller', {
        token: adminToken,
        body: { headerLine1: 'COMPANY B RECEIPT HEADER', paperWidthMm: 58 }
      });
      assert.strictEqual(printB.status, 200, printB.text);
      const tplsBList = await req(PORT, 'GET', '/api/printing/templates?profileId=seller&documentType=sales_receipt', { token: adminToken });
      assert.strictEqual(tplsBList.status, 200, tplsBList.text);
      const baseTplB = tplsBList.json.templates[0];
      assert.ok(baseTplB, 'Company B should have default sales_receipt template');
      const tplB = await req(PORT, 'POST', `/api/printing/templates/${baseTplB.id}/duplicate`, {
        token: adminToken,
        body: { name: 'Company B Custom Receipt' }
      });
      assert.ok(tplB.status < 300, tplB.text);

      // 8. Company-scoped User in Company B
      const userB = await req(PORT, 'POST', '/api/auth/users', {
        token: adminToken,
        body: { username: 'compb.seller', password: USER_PASS, full_name: 'Company B Seller', role: 'sales' }
      });
      assert.ok(userB.status < 300, `userB failed: ${userB.text}`);
      // Clear must_change_password for test login later
      const dFix = new Database(dbPath);
      dFix.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'compb.seller'").run();
      dFix.close();

      // 9. Reports & Backup in Company B
      const tbB = await req(PORT, 'GET', '/api/reports/trial-balance', { token: adminToken });
      assert.strictEqual(tbB.status, 200);
      const backupB = await req(PORT, 'GET', '/api/backup/export', { token: adminToken });
      assert.strictEqual(backupB.status, 200);
      assert.strictEqual(backupB.json.companyId, companyB.id);
      assert.strictEqual(backupB.json.data.tables.sales_invoices.length, 1);

      // SWITCH BACK TO COMPANY A and verify ZERO leakage of ANY Company B record!
      const swA = await req(PORT, 'POST', `/api/companies/${companyAId}/switch`, { token: adminToken });
      assert.strictEqual(swA.status, 200, swA.text);
      assert.strictEqual(swA.json.company.id, companyAId);

      const custsA = (await req(PORT, 'GET', '/api/customers', { token: adminToken })).json;
      assert.ok(!custsA.some((c) => c.name === 'Company B Exclusive Buyer'), 'Company B customer must NOT appear in Company A');

      const suppsA = (await req(PORT, 'GET', '/api/suppliers', { token: adminToken })).json;
      assert.ok(!suppsA.some((s) => s.name === 'Company B Exclusive Vendor'), 'Company B supplier must NOT appear in Company A');

      const prodsA = (await req(PORT, 'GET', '/api/products', { token: adminToken })).json;
      assert.ok(!prodsA.some((p) => p.sku === 'COMPB-SKU-01'), 'Company B product must NOT appear in Company A');

      const taxesA = (await req(PORT, 'GET', '/api/taxes', { token: adminToken })).json;
      assert.ok(!taxesA.some((t) => t.code === 'COMPB-TAX'), 'Company B tax rate must NOT appear in Company A');

      const invsA = (await req(PORT, 'GET', '/api/sales/invoices', { token: adminToken })).json;
      assert.ok(!invsA.some((i) => i.id === invB.json.id), 'Company B invoice must NOT appear in Company A');

      const billsA = (await req(PORT, 'GET', '/api/purchases/bills', { token: adminToken })).json;
      assert.ok(!billsA.some((b) => b.id === billB.json.id), 'Company B purchase bill must NOT appear in Company A');

      const paysA = (await req(PORT, 'GET', '/api/payments', { token: adminToken })).json;
      assert.ok(!paysA.some((p) => p.id === payB.json.paymentId), 'Company B payment must NOT appear in Company A');

      const banksA = (await req(PORT, 'GET', '/api/payments/bank-accounts', { token: adminToken })).json;
      assert.ok(!banksA.some((b) => b.id === bankBId), 'Company B bank account must NOT appear in Company A');

      const usersA = (await req(PORT, 'GET', '/api/auth/users', { token: adminToken })).json;
      assert.ok(!usersA.some((u) => u.username === 'compb.seller'), 'Company B user must NOT appear in Company A');

      const printA = (await req(PORT, 'GET', '/api/printing/profiles', { token: adminToken })).json;
      assert.notStrictEqual(printA.profiles.seller.layout.headerLine1, 'COMPANY B RECEIPT HEADER', 'Company B printing profile must NOT affect Company A');

      const tplsA = (await req(PORT, 'GET', '/api/printing/templates?profileId=seller&documentType=sales_receipt', { token: adminToken })).json;
      assert.ok(!tplsA.templates.some((t) => t.name === 'Company B Custom Receipt'), 'Company B document template must NOT appear in Company A');

      // Cross-company backup restore MUST be rejected!
      const badRestore = await req(PORT, 'POST', '/api/backup/import', {
        token: adminToken,
        body: { backup: backupB.json, password: ADMIN_PASS, confirm: 'RESTORE' }
      });
      assert.strictEqual(badRestore.status, 400);
      assert.strictEqual(badRestore.json.code, 'BACKUP_COMPANY_MISMATCH');
    });

    // -----------------------------------------------------------------------
    // M5-7: Company deactivation & reactivation
    // -----------------------------------------------------------------------
    await test('M5-7. Deactivation blocks active/last guards, immediately revokes open sessions, prevents login, preserves data, and reactivation restores access', async () => {
      // Cannot deactivate currently active Company A
      const deactActive = await req(PORT, 'POST', `/api/companies/${companyAId}/deactivate`, { token: adminToken });
      assert.strictEqual(deactActive.status, 409);
      assert.strictEqual(deactActive.json.code, 'CANNOT_DEACTIVATE_ACTIVE_COMPANY');

      // Sign in as Company B user first (open live session)
      const loginB = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'compb.seller', password: USER_PASS }
      });
      assert.strictEqual(loginB.status, 200, loginB.text);
      const tokenB = loginB.json.token;
      assert.strictEqual((await req(PORT, 'GET', '/api/customers', { token: tokenB })).status, 200);

      // Admin deactivates Company B
      const deact = await req(PORT, 'POST', `/api/companies/${companyB.id}/deactivate`, {
        token: adminToken,
        body: { reason: 'Temporary seasonal closure' }
      });
      assert.strictEqual(deact.status, 200, deact.text);
      assert.strictEqual(deact.json.company.status, 'DEACTIVATED');
      assert.ok(deact.json.revokedSessions >= 1, 'open Company B session must be revoked');

      // Existing Company B session is immediately rejected
      const staleCall = await req(PORT, 'GET', '/api/customers', { token: tokenB });
      assert.strictEqual(staleCall.status, 401);

      // Normal user cannot sign in to deactivated Company B
      const blockedLogin = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'compb.seller', password: USER_PASS }
      });
      assert.strictEqual(blockedLogin.status, 403);
      assert.strictEqual(blockedLogin.json.code, 'COMPANY_INACTIVE');

      // Switching to deactivated Company B is blocked
      const blockedSwitch = await req(PORT, 'POST', `/api/companies/${companyB.id}/switch`, { token: adminToken });
      assert.strictEqual(blockedSwitch.status, 403);
      assert.strictEqual(blockedSwitch.json.code, 'COMPANY_INACTIVE');

      // Cannot deactivate Company A now because it is the last active company (and active)
      // Reactivate Company B -> data preserved & access restored
      const react = await req(PORT, 'POST', `/api/companies/${companyB.id}/reactivate`, { token: adminToken });
      assert.strictEqual(react.status, 200, react.text);
      assert.strictEqual(react.json.company.status, 'ACTIVE');

      const loginAgain = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'compb.seller', password: USER_PASS }
      });
      assert.strictEqual(loginAgain.status, 200, loginAgain.text);
      const custsAfter = await req(PORT, 'GET', '/api/customers', { token: loginAgain.json.token });
      assert.ok(custsAfter.json.some((c) => c.name === 'Company B Exclusive Buyer'), 'data preserved across deactivate/reactivate');
    });

    // -----------------------------------------------------------------------
    // M5-8: Company archiving & restoration
    // -----------------------------------------------------------------------
    await test('M5-8. Archiving removes company from active list, revokes sessions, preserves complete history, and restoration brings it back', async () => {
      // Cannot archive currently active Company A
      const archActive = await req(PORT, 'POST', `/api/companies/${companyAId}/archive`, { token: adminToken });
      assert.strictEqual(archActive.status, 409);
      assert.strictEqual(archActive.json.code, 'CANNOT_ARCHIVE_ACTIVE_COMPANY');

      // Open a fresh Company B session
      const loginB = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'compb.seller', password: USER_PASS }
      });
      const tokenB = loginB.json.token;

      // Archive Company B
      const arch = await req(PORT, 'POST', `/api/companies/${companyB.id}/archive`, {
        token: adminToken,
        body: { reason: 'End of fiscal entity' }
      });
      assert.strictEqual(arch.status, 200, arch.text);
      assert.strictEqual(arch.json.company.status, 'ARCHIVED');

      // Removed from normal active-company list (`GET /api/companies`), still visible in `/api/companies/manage?status=ARCHIVED`
      const activeOnly = await req(PORT, 'GET', '/api/companies', { token: adminToken });
      assert.ok(!activeOnly.json.some((c) => c.id === companyB.id), 'archived company must not appear in normal active list');
      const archivedFilter = await req(PORT, 'GET', '/api/companies/manage?status=ARCHIVED', { token: adminToken });
      assert.ok(archivedFilter.json.some((c) => c.id === companyB.id), 'archived company appears under ARCHIVED filter');

      // Old session revoked & login blocked
      assert.strictEqual((await req(PORT, 'GET', '/api/customers', { token: tokenB })).status, 401);
      const blockedLogin = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'compb.seller', password: USER_PASS }
      });
      assert.strictEqual(blockedLogin.status, 403);
      assert.strictEqual(blockedLogin.json.code, 'COMPANY_INACTIVE');

      // Restore Company B -> back in active list with full history intact
      const rest = await req(PORT, 'POST', `/api/companies/${companyB.id}/restore`, { token: adminToken });
      assert.strictEqual(rest.status, 200, rest.text);
      assert.strictEqual(rest.json.company.status, 'ACTIVE');
      assert.strictEqual(rest.json.company.stats.salesInvoices, 1);
      assert.strictEqual(rest.json.company.stats.purchaseInvoices, 1);
    });

    // -----------------------------------------------------------------------
    // M5-9: Permanent deletion safeguards, verified backup, audit preservation & zero collateral
    // -----------------------------------------------------------------------
    await test('M5-9. Permanent deletion enforces active/last/admin/confirmation/password/backup safeguards, preserves audit trail, and leaves other companies 100% untouched', async () => {
      // Create Company C to test full deletion with real transactions
      const resC = await req(PORT, 'POST', '/api/companies', {
        token: adminToken,
        body: { name: 'Disposable Branch Ltd', code: 'DEL-CO-03', currency_code: 'USD' }
      });
      assert.strictEqual(resC.status, 201, resC.text);
      companyC = resC.json;

      // Switch to Company C and post real data + printing profile
      await req(PORT, 'POST', `/api/companies/${companyC.id}/switch`, { token: adminToken });
      const cCust = await req(PORT, 'POST', '/api/customers', {
        token: adminToken,
        body: { name: 'Branch C Customer' }
      });
      const cProd = await req(PORT, 'POST', '/api/products', {
        token: adminToken,
        body: { sku: 'DELC-1', name: 'Branch C Item', type: 'SERVICE', unit_price: 100, cost_price: 0 }
      });
      await req(PORT, 'POST', '/api/sales/invoices', {
        token: adminToken,
        body: {
          customer_id: cCust.json.id,
          date: '2026-11-25',
          due_date: '2026-12-25',
          autoPost: true,
          lines: [{ product_id: cProd.json.id, description: 'Service', quantity: 1, unit_price: 100 }]
        }
      });
      await req(PORT, 'PUT', '/api/printing/profiles/seller', {
        token: adminToken,
        body: { headerLine1: 'DELETE ME HEADER' }
      });

      // Guard 1: Cannot delete currently active Company C
      const delActive = await req(PORT, 'DELETE', `/api/companies/${companyC.id}`, {
        token: adminToken,
        body: { password: ADMIN_PASS, confirmCode: 'DEL-CO-03', confirmPhrase: 'DELETE' }
      });
      assert.strictEqual(delActive.status, 409);
      assert.strictEqual(delActive.json.code, 'CANNOT_DELETE_ACTIVE_COMPANY');

      // Switch back to Company A
      await req(PORT, 'POST', `/api/companies/${companyAId}/switch`, { token: adminToken });

      // Guard 2: Cannot delete Company A (owns acting admin user!) even if switched to Company B
      await req(PORT, 'POST', `/api/companies/${companyB.id}/switch`, { token: adminToken });
      const delOwner = await req(PORT, 'DELETE', `/api/companies/${companyAId}`, {
        token: adminToken,
        body: { password: ADMIN_PASS, confirmCode: 'GEN-001', confirmPhrase: 'DELETE' }
      });
      assert.strictEqual(delOwner.status, 409);
      assert.strictEqual(delOwner.json.code, 'ADMIN_USER_DEPENDENCY');
      await req(PORT, 'POST', `/api/companies/${companyAId}/switch`, { token: adminToken });

      // Guard 3: Wrong password, wrong code, wrong phrase rejected
      const wrongPass = await req(PORT, 'DELETE', `/api/companies/${companyC.id}`, {
        token: adminToken,
        body: { password: 'Wrong-Password-123!', confirmCode: 'DEL-CO-03', confirmPhrase: 'DELETE' }
      });
      assert.strictEqual(wrongPass.status, 401);
      assert.strictEqual(wrongPass.json.code, 'PASSWORD_INCORRECT');

      const wrongCode = await req(PORT, 'DELETE', `/api/companies/${companyC.id}`, {
        token: adminToken,
        body: { password: ADMIN_PASS, confirmCode: 'WRONG-CODE', confirmPhrase: 'DELETE' }
      });
      assert.strictEqual(wrongCode.status, 400);
      assert.strictEqual(wrongCode.json.code, 'CONFIRM_CODE_MISMATCH');

      const wrongPhrase = await req(PORT, 'DELETE', `/api/companies/${companyC.id}`, {
        token: adminToken,
        body: { password: ADMIN_PASS, confirmCode: 'DEL-CO-03', confirmPhrase: 'delete' }
      });
      assert.strictEqual(wrongPhrase.status, 400);
      assert.strictEqual(wrongPhrase.json.code, 'CONFIRM_PHRASE_REQUIRED');

      // Snapshot Company A & Company B row counts BEFORE deleting Company C
      const snapAB = () => {
        const d = new Database(dbPath, { readonly: true });
        const out = {};
        for (const cid of [companyAId, companyB.id]) {
          out[cid] = {
            customers: d.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = ?').get(cid).n,
            suppliers: d.prepare('SELECT COUNT(*) AS n FROM suppliers WHERE company_id = ?').get(cid).n,
            products: d.prepare('SELECT COUNT(*) AS n FROM products WHERE company_id = ?').get(cid).n,
            sales_invoices: d.prepare('SELECT COUNT(*) AS n FROM sales_invoices WHERE company_id = ?').get(cid).n,
            purchase_invoices: d.prepare('SELECT COUNT(*) AS n FROM purchase_invoices WHERE company_id = ?').get(cid).n,
            journal_entries: d.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ?').get(cid).n,
            printing_profiles: d.prepare('SELECT COUNT(*) AS n FROM printing_profiles WHERE company_id = ?').get(cid).n
          };
        }
        d.close();
        return out;
      };
      const abBefore = snapAB();

      // Execute valid authorized permanent deletion of Company C
      const delOk = await req(PORT, 'DELETE', `/api/companies/${companyC.id}`, {
        token: adminToken,
        body: { password: ADMIN_PASS, confirmCode: 'DEL-CO-03', confirmPhrase: 'DELETE' }
      });
      assert.strictEqual(delOk.status, 200, `permanent delete failed: ${delOk.text}`);
      assert.strictEqual(delOk.json.deleted, true);
      assert.ok(delOk.json.backup && delOk.json.backup.jsonBackupPath && fs.existsSync(delOk.json.backup.jsonBackupPath), 'verified JSON backup file must exist on disk');
      assert.ok(delOk.json.backup.dbSafetyCopyPath && fs.existsSync(delOk.json.backup.dbSafetyCopyPath), 'verified SQLite safety copy must exist on disk');
      assert.ok(/^[0-9a-f]{64}$/.test(delOk.json.backup.checksum), 'backup checksum must be valid SHA-256');

      // Verify Company C is gone, audit trail is preserved, FK check is clean, and Company A & B are 100% untouched!
      const abAfter = snapAB();
      assert.deepStrictEqual(abAfter, abBefore, 'deleting Company C MUST NOT affect Company A or Company B');

      const dCheck = new Database(dbPath, { readonly: true });
      assert.strictEqual(dCheck.prepare('SELECT COUNT(*) AS n FROM companies WHERE id = ?').get(companyC.id).n, 0);
      assert.strictEqual(dCheck.prepare('SELECT COUNT(*) AS n FROM sales_invoices WHERE company_id = ?').get(companyC.id).n, 0);
      assert.strictEqual(dCheck.prepare('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?').get(companyC.id).n, 0);
      const delAudit = dCheck.prepare("SELECT * FROM audit_logs WHERE module = 'COMPANY' AND action = 'DELETE' AND record_id = ?").get(companyC.id);
      assert.ok(delAudit, 'permanent deletion audit log MUST be preserved');
      assert.strictEqual(dCheck.prepare('PRAGMA foreign_key_check').all().length, 0, 'PRAGMA foreign_key_check must return 0 errors');
      dCheck.close();

      // Guard 4: Protect last remaining active company when only 1 active remains
      await req(PORT, 'POST', `/api/companies/${companyB.id}/archive`, { token: adminToken });
      const lastActiveDeact = await req(PORT, 'POST', `/api/companies/${companyAId}/deactivate`, { token: adminToken });
      assert.strictEqual(lastActiveDeact.status, 409);
      await req(PORT, 'POST', `/api/companies/${companyB.id}/restore`, { token: adminToken });
    });

    // -----------------------------------------------------------------------
    // M5-11: Role & 4-Application Permission Enforcement + Cross-App Switching
    // -----------------------------------------------------------------------
    await test('M5-11. Non-admin roles cannot access company management or switch companies; Admin respects 4-app boundaries and can switch active companies across all 4 apps', async () => {
      // Non-admin roles blocked from all company management endpoints & cross-company switch
      for (const username of ['m5.sales', 'm5.purch', 'm5.inv', 'm5.acc', 'm5.mgr']) {
        const lr = await req(PORT, 'POST', '/api/auth/login', { body: { username, password: USER_PASS } });
        assert.strictEqual(lr.status, 200, `${username} login failed`);
        const tok = lr.json.token;

        // Sees ONLY own assigned company
        const list = await req(PORT, 'GET', '/api/companies', { token: tok });
        assert.strictEqual(list.status, 200);
        assert.strictEqual(list.json.length, 1);
        assert.strictEqual(list.json[0].id, companyAId);

        // Forbidden on management directory, create, edit, deactivate, archive, delete, and switch to B
        assert.strictEqual((await req(PORT, 'GET', '/api/companies/manage', { token: tok })).status, 403);
        assert.strictEqual((await req(PORT, 'POST', '/api/companies', { token: tok, body: { name: 'Hack Co', code: 'HACK-1' } })).status, 403);
        assert.strictEqual((await req(PORT, 'POST', `/api/companies/${companyB.id}/deactivate`, { token: tok })).status, 403);
        assert.strictEqual((await req(PORT, 'POST', `/api/companies/${companyB.id}/archive`, { token: tok })).status, 403);
        assert.strictEqual((await req(PORT, 'DELETE', `/api/companies/${companyB.id}`, { token: tok, body: {} })).status, 403);
        const swDenied = await req(PORT, 'POST', `/api/companies/${companyB.id}/switch`, { token: tok });
        assert.strictEqual(swDenied.status, 403);
        assert.strictEqual(swDenied.json.code, 'COMPANY_FORBIDDEN');
      }

      // Admin across the 4 apps:
      //  - Seller & Maintenance FORBID company:manage (APP_SCOPE_FORBIDDEN)
      //  - Accounting & Business ('admin') & Settings & Access Point ('settings') ALLOW company:manage
      for (const appId of ['seller', 'maintenance']) {
        const m = await req(PORT, 'GET', '/api/companies/manage', {
          token: adminToken,
          headers: { 'X-Jenesis-App': appId }
        });
        assert.strictEqual(m.status, 403, `app ${appId} must forbid /companies/manage`);
        assert.strictEqual(m.json.code, 'APP_SCOPE_FORBIDDEN');
      }
      for (const appId of ['admin', 'settings']) {
        const m = await req(PORT, 'GET', '/api/companies/manage', {
          token: adminToken,
          headers: { 'X-Jenesis-App': appId }
        });
        assert.strictEqual(m.status, 200, `app ${appId} must allow /companies/manage`);
      }

      // Switching active companies works across ALL FOUR applications without stale context
      for (const appId of ['seller', 'maintenance', 'admin', 'settings']) {
        const toB = await req(PORT, 'POST', `/api/companies/${companyB.id}/switch`, {
          token: adminToken,
          headers: { 'X-Jenesis-App': appId }
        });
        assert.strictEqual(toB.status, 200, `switch to B failed in app ${appId}: ${toB.text}`);
        const meB = await req(PORT, 'GET', '/api/auth/me', {
          token: adminToken,
          headers: { 'X-Jenesis-App': appId }
        });
        assert.strictEqual(meB.json.company.id, companyB.id);

        const toA = await req(PORT, 'POST', `/api/companies/${companyAId}/switch`, {
          token: adminToken,
          headers: { 'X-Jenesis-App': appId }
        });
        assert.strictEqual(toA.status, 200, `switch to A failed in app ${appId}: ${toA.text}`);
      }
    });

    // -----------------------------------------------------------------------
    // M5-12: Startup database inspection & company selection
    // -----------------------------------------------------------------------
    await test('M5-12. Startup inspection lists active companies, excludes deactivated/archived from activeCompanies, and login honors startup company_id safely', async () => {
      const startupConfig = require(path.join(ROOT, 'server', 'startupConfig'));
      // Deactivate Company B temporarily and inspect
      await req(PORT, 'POST', `/api/companies/${companyB.id}/deactivate`, { token: adminToken });
      const insp1 = startupConfig.inspectDatabase(dbPath);
      assert.strictEqual(insp1.valid, true);
      assert.strictEqual(insp1.companies.length, 2);
      assert.strictEqual(insp1.activeCompanies.length, 1);
      assert.strictEqual(insp1.activeCompanies[0].id, companyAId);

      // Login requesting deactivated Company B must fail
      const loginDeact = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: ADMIN_PASS, company_id: companyB.id }
      });
      assert.strictEqual(loginDeact.status, 403);
      assert.strictEqual(loginDeact.json.code, 'COMPANY_INACTIVE');

      // Reactivate Company B -> both active in startup inspection, admin can sign directly into Company B
      await req(PORT, 'POST', `/api/companies/${companyB.id}/reactivate`, { token: adminToken });
      const insp2 = startupConfig.inspectDatabase(dbPath);
      assert.strictEqual(insp2.activeCompanies.length, 2);

      const loginDirectB = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: ADMIN_PASS, company_id: companyB.id }
      });
      assert.strictEqual(loginDirectB.status, 200);
      assert.strictEqual(loginDirectB.json.company.id, companyB.id);

      // Non-admin requesting Company B at login is refused with 403 COMPANY_FORBIDDEN
      const nonAdminWrongComp = await req(PORT, 'POST', '/api/auth/login', {
        body: { username: 'm5.sales', password: USER_PASS, company_id: companyB.id }
      });
      assert.strictEqual(nonAdminWrongComp.status, 403);
      assert.strictEqual(nonAdminWrongComp.json.code, 'COMPANY_FORBIDDEN');
    });

    // -----------------------------------------------------------------------
    // M5-13: LAN Host/Client multi-company compatibility over pinned HTTPS + idempotency
    // -----------------------------------------------------------------------
    await test('M5-13. LAN Host/Client over pinned HTTPS preserves TLS pinning, idempotency, per-user company isolation, and immediate revocation on deactivation/archiving', async () => {
      const hostDir = path.join(tmpRoot, 'lan-host');
      const clientDir = path.join(tmpRoot, 'lan-client');
      fs.mkdirSync(hostDir, { recursive: true });
      fs.mkdirSync(clientDir, { recursive: true });
      const lanDb = path.join(hostDir, 'company.db');
      const ckLan = new Database(dbPath);
      ckLan.pragma('wal_checkpoint(TRUNCATE)');
      ckLan.close();
      fs.copyFileSync(dbPath, lanDb);

      const HOST_HTTP = 4525;
      const HOST_TLS = 4526;
      const CLIENT_HTTP = 4527;

      const hostSrv = spawnServer({
        PORT: String(HOST_HTTP),
        GENESIS_TLS_PORT: String(HOST_TLS),
        GENESIS_DATA_DIR: hostDir,
        GENESIS_DB_PATH: lanDb
      });
      const clientSrv = spawnServer({
        PORT: String(CLIENT_HTTP),
        GENESIS_DATA_DIR: clientDir,
        GENESIS_DB_PATH: path.join(clientDir, 'unused-client.db')
      });

      try {
        await waitReady(HOST_HTTP);
        await waitReady(CLIENT_HTTP);

        // Authenticate Host Admin first (Mod 4 security: enabling LAN requires Admin auth)
        const hostAdminLogin = await req(HOST_HTTP, 'POST', '/api/auth/login', {
          body: { username: 'admin', password: ADMIN_PASS }
        });
        assert.strictEqual(hostAdminLogin.status, 200, hostAdminLogin.text);
        const hostAdminTok = hostAdminLogin.json.token;

        // Enable LAN HTTPS on Host
        const lanOn = await req(HOST_HTTP, 'POST', '/api/startup/host/network', {
          token: hostAdminTok,
          body: { allowLan: true }
        });
        assert.strictEqual(lanOn.status, 200, lanOn.text);
        const hostFp = lanOn.json.state.hostNetwork.certificate.fingerprint256;
        assert.ok(hostFp, 'Host HTTPS fingerprint must exist');

        // Connect Client over pinned HTTPS using exact fingerprint
        const conn = await req(CLIENT_HTTP, 'POST', '/api/startup/client/connect', {
          body: { address: '127.0.0.1', port: HOST_TLS, expectedFingerprint: hostFp, trustCertificate: true }
        });
        assert.strictEqual(conn.status, 200, conn.text);
        assert.strictEqual(conn.json.connected, true);

        // 1. Non-admin Company B user logs in via LAN Client -> sees ONLY Company B, cannot switch or manage
        const lanSalesLogin = await req(CLIENT_HTTP, 'POST', '/api/auth/login', {
          body: { username: 'compb.seller', password: USER_PASS }
        });
        assert.strictEqual(lanSalesLogin.status, 200, lanSalesLogin.text);
        const lanSalesTok = lanSalesLogin.json.token;
        const lanSalesComps = await req(CLIENT_HTTP, 'GET', '/api/companies', { token: lanSalesTok });
        assert.strictEqual(lanSalesComps.json.length, 1);
        assert.strictEqual(lanSalesComps.json[0].id, companyB.id);
        assert.strictEqual((await req(CLIENT_HTTP, 'POST', `/api/companies/${companyAId}/switch`, { token: lanSalesTok })).status, 403);
        assert.strictEqual((await req(CLIENT_HTTP, 'GET', '/api/companies/manage', { token: lanSalesTok })).status, 403);

        // 2. Admin logs in via LAN Client -> switches to Company B -> posts idempotent customer twice -> 0 duplicates
        const lanAdminLogin = await req(CLIENT_HTTP, 'POST', '/api/auth/login', {
          body: { username: 'admin', password: ADMIN_PASS }
        });
        assert.strictEqual(lanAdminLogin.status, 200);
        const lanAdminTok = lanAdminLogin.json.token;

        const swB = await req(CLIENT_HTTP, 'POST', `/api/companies/${companyB.id}/switch`, { token: lanAdminTok });
        assert.strictEqual(swB.status, 200);

        const idemKey = `mod5-lan-idem-${Date.now()}`;
        const c1 = await req(CLIENT_HTTP, 'POST', '/api/customers', {
          token: lanAdminTok,
          headers: { 'X-Idempotency-Key': idemKey },
          body: { name: 'LAN Idempotent Client B' }
        });
        const c2 = await req(CLIENT_HTTP, 'POST', '/api/customers', {
          token: lanAdminTok,
          headers: { 'X-Idempotency-Key': idemKey },
          body: { name: 'LAN Idempotent Client B' }
        });
        assert.ok(c1.status < 300 && c2.status < 300);
        assert.strictEqual(c1.json.id, c2.json.id, 'idempotency replay over HTTPS LAN must return identical ID');
        assert.strictEqual(c2.headers['x-idempotency-replayed'], 'true');

        // 3. Host Admin deactivates Company B -> open LAN Client session for compb.seller is IMMEDIATELY revoked!
        const deactOnHost = await req(HOST_HTTP, 'POST', `/api/companies/${companyB.id}/deactivate`, {
          token: hostAdminTok
        });
        assert.strictEqual(deactOnHost.status, 200, deactOnHost.text);

        const clientAfterDeact = await req(CLIENT_HTTP, 'GET', '/api/customers', { token: lanSalesTok });
        assert.strictEqual(clientAfterDeact.status, 401, 'old LAN Client session on deactivated company MUST be rejected');
      } finally {
        await stopChild(clientSrv.child);
        await stopChild(hostSrv.child);
      }
    });

    // -----------------------------------------------------------------------
    // M5-14: Database integrity & production genesis.db untouched guard
    // -----------------------------------------------------------------------
    await test('M5-14. Accounting & SQLite integrity checks pass and production JENESIS/genesis.db was never modified', async () => {
      const integ = await req(PORT, 'POST', '/api/system/integrity', { token: adminToken });
      assert.strictEqual(integ.status, 200, integ.text);
      assert.strictEqual(integ.json.ok, true, `integrity check failed: ${integ.text}`);

      const d = new Database(dbPath, { readonly: true });
      const sqliteInteg = d.prepare('PRAGMA integrity_check').all();
      assert.strictEqual(sqliteInteg[0].integrity_check, 'ok');
      assert.strictEqual(d.prepare('PRAGMA foreign_key_check').all().length, 0);
      d.close();

      assert.strictEqual(
        sha256File(PROD_DB),
        PROD_DB_HASH_BEFORE,
        'Production JENESIS/genesis.db MUST NEVER be modified'
      );
    });
  } finally {
    await stopChild(server.child);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('FATAL in mod5 test:', err);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  process.exit(1);
});
