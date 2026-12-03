/**
 * Modification 4 — Startup Database Selection, Backup Destination & LAN Host/Client Tests
 *
 * All tests run strictly against temporary SQLite databases and temporary
 * directories in os.tmpdir(). The production JENESIS/genesis.db is never
 * touched.
 */

'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const Database = require('better-sqlite3');

const { runMigrations, MIGRATIONS } = require('../server/migrations');
const LATEST_VERSION = MIGRATIONS.reduce((m, x) => Math.max(m, x.version), 0);
const startupConfig = require('../server/startupConfig');
const lanProxy = require('../server/lanProxy');
const idempotency = require('../server/idempotency');
const backupMod = require('../server/backup');
const { getDb, initDb, closeDb, switchDatabase, getActiveDbPath, getBackupDir } = require('../server/db');

let passed = 0;
let failed = 0;
let templateDbPath = null;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`      ${err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n      ') : err}`);
    failed++;
  }
}

function makeTempDir(prefix = 'jenesis-mod4-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function ensureTemplateDb(rootTmp) {
  if (templateDbPath && fs.existsSync(templateDbPath)) return templateDbPath;
  const tplDir = path.join(rootTmp, '_template');
  fs.mkdirSync(tplDir, { recursive: true });
  templateDbPath = path.join(tplDir, 'template.db');
  execFileSync(
    process.execPath,
    ['-e', "const { getDb, closeDb } = require('./server/db'); getDb(); closeDb();"],
    {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, GENESIS_DB_PATH: templateDbPath, GENESIS_DATA_DIR: tplDir },
      stdio: 'pipe'
    }
  );
  return templateDbPath;
}

function createValidCompanyDb(rootTmp, dbPath, { companyName = 'Test Company', email = 'info@test.example', sku = 'SKU-001', stock = 50, price = 1000 } = {}) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(ensureTemplateDb(rootTmp), dbPath);
  const db = new Database(dbPath);
  try {
    const existing = db.prepare('SELECT id FROM companies ORDER BY created_at ASC LIMIT 1').get();
    const companyId = existing ? existing.id : 'comp-default';
    if (existing) {
      db.prepare('UPDATE companies SET name = ?, legal_name = ?, email = ? WHERE id = ?').run(companyName, companyName, email, companyId);
    } else {
      db.prepare(`
        INSERT INTO companies (id, code, name, legal_name, email, currency_code, currency_symbol, currency_decimals, created_at, updated_at)
        VALUES (?, 'COMP-1', ?, ?, ?, 'RWF', 'RWF', 0, datetime('now'), datetime('now'))
      `).run(companyId, companyName, companyName, email);
    }
    const prod = db.prepare('SELECT id FROM products WHERE sku = ?').get(sku);
    if (!prod) {
      const salesAcc = db.prepare("SELECT id FROM accounts WHERE code LIKE '4%' ORDER BY code LIMIT 1").get();
      const cogsAcc = db.prepare("SELECT id FROM accounts WHERE code LIKE '5%' ORDER BY code LIMIT 1").get();
      const invAcc = db.prepare("SELECT id FROM accounts WHERE code = '1200' OR name LIKE '%Inventory%' LIMIT 1").get();
      db.prepare(`
        INSERT INTO products (id, company_id, sku, name, category, type, unit, cost_price, selling_price, min_stock_level, current_stock, sales_account_id, cogs_account_id, inventory_account_id, active, created_at)
        VALUES (?, ?, ?, ?, 'General', 'product', 'pcs', ?, ?, 5, ?, ?, ?, ?, 1, datetime('now'))
      `).run(
        `prod-${sku.toLowerCase()}`,
        companyId,
        sku,
        `${companyName} Product`,
        Math.round(price * 0.6),
        price,
        stock,
        salesAcc ? salesAcc.id : null,
        cogsAcc ? cogsAcc.id : null,
        invAcc ? invAcc.id : null
      );
    }
      const cust = db.prepare('SELECT id FROM customers WHERE is_walk_in = 0 LIMIT 1').get();
    if (!cust) {
      db.prepare(`
        INSERT INTO customers (id, company_id, code, name, email, phone, address, credit_limit, current_balance, active, is_walk_in, created_at)
        VALUES ('cust-test-1', ?, 'CUST-001', ?, 'client@example.com', '0780000001', 'Kigali', 500000, 0, 1, 0, datetime('now'))
      `).run(companyId, `${companyName} Customer`);
    }
  } finally {
    db.close();
  }
  return dbPath;
}

function requestJson(baseUrl, method, urlPath, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, baseUrl);
    const payload = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method,
      headers: {
        Accept: 'application/json',
        ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...headers
      },
      timeout: 15000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, json, text });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function spawnServerProcess({ port, dbPath, dataDir, extraEnv = {} }) {
  return new Promise((resolve, reject) => {
    const serverScript = path.join(__dirname, '..', 'server', 'index.js');
    const child = spawn(process.execPath, [serverScript], {
      cwd: path.join(__dirname, '..'),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        GENESIS_PORT: String(port),
        GENESIS_HOST: '127.0.0.1',
        GENESIS_DB_PATH: dbPath,
        GENESIS_DATA_DIR: dataDir,
        GENESIS_LOG_FILE: path.join(dataDir, 'logs', 'server.log'),
        ...extraEnv
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let logs = '';
    child.stdout.on('data', (d) => { logs += d.toString(); });
    child.stderr.on('data', (d) => { logs += d.toString(); });

    const baseUrl = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 15000;
    const poll = async () => {
      if (child.exitCode !== null) {
        return reject(new Error(`Server exited early (${child.exitCode}): ${logs}`));
      }
      try {
        const r = await requestJson(baseUrl, 'GET', '/api/health');
        if (r.status === 200 && r.json && r.json.status === 'healthy') {
          return resolve({
            child,
            baseUrl,
            port,
            stop: () => new Promise((done) => {
              if (child.exitCode !== null) return done();
              child.once('exit', () => done());
              child.kill('SIGTERM');
              setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} done(); }, 3000);
            })
          });
        }
      } catch (_) {}
      if (Date.now() > deadline) {
        try { child.kill('SIGKILL'); } catch (_) {}
        return reject(new Error(`Server failed to become ready on ${baseUrl}: ${logs}`));
      }
      setTimeout(poll, 120);
    };
    poll();
  });
}

async function setupAndLogin(baseUrl, { companyName = 'Host Corp', username = 'admin', password = 'AdminPassword#2026' } = {}) {
  const status = await requestJson(baseUrl, 'GET', '/api/setup/status');
  if (status.json && status.json.needsSetup) {
    const setup = await requestJson(baseUrl, 'POST', '/api/setup/initialize', {
      body: {
        company_name: companyName,
        full_name: 'System Administrator',
        email: 'admin@hostcorp.rw',
        username,
        password
      }
    });
    assert.ok(setup.status === 200 || setup.status === 201, `setup failed (${setup.status}): ${setup.text}`);
    if (setup.json && setup.json.token) {
      return { token: setup.json.token, user: setup.json.user };
    }
  }
  const login = await requestJson(baseUrl, 'POST', '/api/auth/login', {
    body: { username, password }
  });
  assert.strictEqual(login.status, 200, `login failed: ${login.text}`);
  return { token: login.json.token, user: login.json.user };
}

(async () => {
  console.log('\n--- MODIFICATION 4 TESTS (Startup DB Selection, Backup Location & LAN Host/Client) ---');
  const rootTmp = makeTempDir('jenesis-mod4-suite-');
  const spawned = [];

  try {
    // =========================================================================
    // A. DATABASE SELECTION & READ-ONLY VALIDATION
    // =========================================================================

    await test('A1. Valid JENESIS DB passes read-only validation without modifying file hash', async () => {
      const dbPath = createValidCompanyDb(rootTmp, path.join(rootTmp, 'a1', 'alpha.db'), { companyName: 'Alpha Trading Ltd' });
      const beforeHash = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');

      const report = startupConfig.inspectDatabase(dbPath);
      const afterHash = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');

      assert.strictEqual(report.valid, true, `expected valid DB, got ${JSON.stringify(report)}`);
      assert.strictEqual(report.primaryCompany && report.primaryCompany.name, 'Alpha Trading Ltd');
      assert.strictEqual(report.schemaVersion, LATEST_VERSION);
      assert.strictEqual(report.supportedVersion, LATEST_VERSION);
      assert.strictEqual(beforeHash, afterHash, 'read-only inspection must never alter database bytes');
    });

    await test('A2. Missing DB file, directory path, non-SQLite file, non-JENESIS DB, corrupted DB are rejected without creating any file', async () => {
      const dir = path.join(rootTmp, 'a2');
      fs.mkdirSync(dir, { recursive: true });

      // Missing file
      const missingPath = path.join(dir, 'does-not-exist.db');
      const rMissing = startupConfig.inspectDatabase(missingPath);
      assert.strictEqual(rMissing.valid, false);
      assert.strictEqual(rMissing.code, 'DB_NOT_FOUND');
      assert.strictEqual(fs.existsSync(missingPath), false, 'must NEVER auto-create a missing DB');

      // Directory instead of file
      const rDir = startupConfig.inspectDatabase(dir);
      assert.strictEqual(rDir.valid, false);
      assert.strictEqual(rDir.code, 'DB_NOT_A_FILE');

      // Plain text / non-SQLite file
      const textFile = path.join(dir, 'not-a-db.db');
      fs.writeFileSync(textFile, 'hello world not sqlite content', 'utf8');
      const rText = startupConfig.inspectDatabase(textFile);
      assert.strictEqual(rText.valid, false);
      assert.strictEqual(rText.code, 'DB_INVALID_FORMAT');

      // Valid SQLite file that is NOT a JENESIS database
      const otherSqlite = path.join(dir, 'other-app.db');
      const odb = new Database(otherSqlite);
      odb.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes (body) VALUES ('x');");
      odb.close();
      const rOther = startupConfig.inspectDatabase(otherSqlite);
      assert.strictEqual(rOther.valid, false);
      assert.strictEqual(rOther.code, 'DB_NOT_JENESIS');

      // Corrupted SQLite file (valid header, garbage payload)
      const corruptDb = path.join(dir, 'corrupt.db');
      const validSample = createValidCompanyDb(rootTmp, path.join(dir, 'sample.db'), { companyName: 'Sample' });
      const buf = fs.readFileSync(validSample);
      // Corrupt interior page bytes while keeping SQLite magic header intact
      for (let i = 4096; i < Math.min(buf.length, 8192); i++) buf[i] = 0xff;
      fs.writeFileSync(corruptDb, buf);
      const rCorrupt = startupConfig.inspectDatabase(corruptDb);
      assert.strictEqual(rCorrupt.valid, false);
      assert.ok(['DB_CORRUPTED', 'DB_INVALID_FORMAT', 'DB_NOT_JENESIS'].includes(rCorrupt.code), `unexpected code: ${rCorrupt.code}`);
    });

    await test('A3. Unsupported future schema version is rejected without running migrations or altering DB', async () => {
      const dbPath = createValidCompanyDb(rootTmp, path.join(rootTmp, 'a3', 'future.db'), { companyName: 'Future Corp' });
      const db = new Database(dbPath);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, datetime('now'))").run(LATEST_VERSION + 25, 'future_incompatible_schema');
      db.close();

      const beforeHash = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
      const report = startupConfig.inspectDatabase(dbPath);
      const afterHash = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');

      assert.strictEqual(report.valid, false);
      assert.strictEqual(report.code, 'DB_UNSUPPORTED_VERSION');
      assert.strictEqual(report.schemaVersion, LATEST_VERSION + 25);
      assert.strictEqual(beforeHash, afterHash, 'unsupported DB must never be modified');
    });

    await test('A4. Inaccessible / read-only DB file is caught cleanly (where OS enforces permissions)', async () => {
      const dbPath = createValidCompanyDb(rootTmp, path.join(rootTmp, 'a4', 'ro.db'), { companyName: 'ReadOnly Corp' });
      fs.chmodSync(dbPath, 0o444);
      try {
        const report = startupConfig.inspectDatabase(dbPath);
        // When running as root (uid 0) inside containers, accessSync(W_OK) may still succeed; handle both cleanly
        if (typeof process.getuid === 'function' && process.getuid() === 0) {
          assert.strictEqual(typeof report.valid, 'boolean');
        } else {
          assert.strictEqual(report.valid, false);
          assert.strictEqual(report.code, 'DB_READONLY');
        }
      } finally {
        fs.chmodSync(dbPath, 0o644);
      }
    });

    await test('A5. Switching between two company databases isolates data completely and never mixes records', async () => {
      const dataDir = path.join(rootTmp, 'a5-data');
      fs.mkdirSync(dataDir, { recursive: true });
      const dbA = createValidCompanyDb(rootTmp, path.join(dataDir, 'company-a.db'), { companyName: 'Kigali Foods SARL' });
      const dbB = createValidCompanyDb(rootTmp, path.join(dataDir, 'company-b.db'), { companyName: 'Butare Hardware Ltd' });

      const port = await getFreePort();
      const srv = await spawnServerProcess({ port, dbPath: dbA, dataDir });
      spawned.push(srv);

      // Select DB A
      const selA = await requestJson(srv.baseUrl, 'POST', '/api/startup/databases/select', { body: { path: dbA } });
      assert.strictEqual(selA.status, 200, `select A failed: ${selA.text}`);
      assert.strictEqual(selA.json.database.primaryCompany.name, 'Kigali Foods SARL');

      const healthA = await requestJson(srv.baseUrl, 'GET', '/api/health');
      assert.strictEqual(healthA.json.companyName, 'Kigali Foods SARL');

      // Select DB B
      const selB = await requestJson(srv.baseUrl, 'POST', '/api/startup/databases/select', { body: { path: dbB } });
      assert.strictEqual(selB.status, 200, `select B failed: ${selB.text}`);
      assert.strictEqual(selB.json.database.primaryCompany.name, 'Butare Hardware Ltd');

      const healthB = await requestJson(srv.baseUrl, 'GET', '/api/health');
      assert.strictEqual(healthB.json.companyName, 'Butare Hardware Ltd');

      // Selecting an invalid file is rejected while keeping DB B active and untouched
      const badSel = await requestJson(srv.baseUrl, 'POST', '/api/startup/databases/select', {
        body: { path: path.join(dataDir, 'missing.db') }
      });
      assert.strictEqual(badSel.status, 400);
      assert.strictEqual(badSel.json.code, 'DB_NOT_FOUND');

      const healthStillB = await requestJson(srv.baseUrl, 'GET', '/api/health');
      assert.strictEqual(healthStillB.json.companyName, 'Butare Hardware Ltd');

      await srv.stop();
    });

    // =========================================================================
    // B. BACKUP LOCATION VALIDATION, PERSISTENCE & NO-AUTO-RESTORE SAFETY
    // =========================================================================

    await test('B1. Backup destination validates writability, rejects invalid/file/missing paths, persists across restart, and never auto-restores', async () => {
      const dataDir = path.join(rootTmp, 'b1-data');
      const customBackupDir = path.join(rootTmp, 'b1-external-backups');
      fs.mkdirSync(dataDir, { recursive: true });
      fs.mkdirSync(customBackupDir, { recursive: true });
      const dbPath = createValidCompanyDb(rootTmp, path.join(dataDir, 'main.db'), { companyName: 'Safe Backup Co' });

      // Put a decoy backup file inside customBackupDir to verify selecting it or its folder NEVER restores
      const decoyBackupFile = path.join(customBackupDir, 'old-backup.json');
      fs.writeFileSync(decoyBackupFile, JSON.stringify({ company: 'OVERWRITTEN' }), 'utf8');

      const port1 = await getFreePort();
      const srv1 = await spawnServerProcess({ port: port1, dbPath, dataDir });
      spawned.push(srv1);

      // Missing folder -> rejected
      const rMissing = await requestJson(srv1.baseUrl, 'POST', '/api/startup/backup-location', {
        body: { path: path.join(rootTmp, 'no-such-backup-dir') }
      });
      assert.strictEqual(rMissing.status, 400);
      assert.strictEqual(rMissing.json.code, 'BACKUP_DIR_NOT_FOUND');

      // Selecting a backup FILE instead of a folder -> rejected & NEVER restores
      const rFile = await requestJson(srv1.baseUrl, 'POST', '/api/startup/backup-location', {
        body: { path: decoyBackupFile }
      });
      assert.strictEqual(rFile.status, 400);
      assert.strictEqual(rFile.json.code, 'BACKUP_DIR_NOT_DIRECTORY');

      // Selecting valid writable backup folder -> succeeds & persists
      const rOk = await requestJson(srv1.baseUrl, 'POST', '/api/startup/backup-location', {
        body: { path: customBackupDir }
      });
      assert.strictEqual(rOk.status, 200);
      assert.strictEqual(path.resolve(rOk.json.backup.effectivePath), path.resolve(customBackupDir));

      // Verify company DB is completely untouched (no auto-restore)
      const h1 = await requestJson(srv1.baseUrl, 'GET', '/api/health');
      assert.strictEqual(h1.json.companyName, 'Safe Backup Co');

      // Restart server and verify backup destination persisted
      await srv1.stop();
      const port2 = await getFreePort();
      const srv2 = await spawnServerProcess({ port: port2, dbPath, dataDir });
      spawned.push(srv2);

      const stateAfterRestart = await requestJson(srv2.baseUrl, 'GET', '/api/startup/state');
      assert.strictEqual(stateAfterRestart.status, 200);
      assert.strictEqual(path.resolve(stateAfterRestart.json.backup.effectivePath), path.resolve(customBackupDir));
      assert.strictEqual(stateAfterRestart.json.backup.validation.valid, true);

      // Authenticated admin creates backup -> saved inside customBackupDir (distinct from active DB dir!)
      const { token } = await setupAndLogin(srv2.baseUrl, { companyName: 'Safe Backup Co' });
      const bkpRes = await requestJson(srv2.baseUrl, 'POST', '/api/system/backup', {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(bkpRes.status, 200, `backup failed: ${bkpRes.text}`);
      assert.strictEqual(path.resolve(path.dirname(bkpRes.json.path)), path.resolve(customBackupDir));
      assert.strictEqual(fs.existsSync(bkpRes.json.path), true);
      assert.notStrictEqual(path.resolve(bkpRes.json.path), path.resolve(dbPath));

      // Verify authorized restore workflow: tampered backup MUST fail and preserve live DB
      const exp = await requestJson(srv2.baseUrl, 'GET', '/api/backup/export', {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(exp.status, 200);
      const validExport = exp.json;

      // Mutate a customer on live DB so we can verify failed restore keeps live DB and authorized restore rolls back
      const custCreate = await requestJson(srv2.baseUrl, 'POST', '/api/customers', {
        headers: { Authorization: `Bearer ${token}` },
        body: { name: 'Live After Export Customer', email: 'live@example.com' }
      });
      assert.ok(custCreate.status === 200 || custCreate.status === 201, `customer create failed: ${custCreate.text}`);

      // 1) Wrong confirmation -> rejected, live customer preserved
      const badConfirm = await requestJson(srv2.baseUrl, 'POST', '/api/backup/import', {
        headers: { Authorization: `Bearer ${token}` },
        body: { backup: validExport, password: 'AdminPassword#2026', confirm: 'YES' }
      });
      assert.strictEqual(badConfirm.status, 400);

      // 2) Tampered checksum -> rejected, live customer preserved
      const tampered = JSON.parse(JSON.stringify(validExport));
      tampered.checksum = '0'.repeat(64);
      const badSum = await requestJson(srv2.baseUrl, 'POST', '/api/backup/import', {
        headers: { Authorization: `Bearer ${token}` },
        body: { backup: tampered, password: 'AdminPassword#2026', confirm: 'RESTORE' }
      });
      assert.strictEqual(badSum.status, 400);

      const custsStillThere = await requestJson(srv2.baseUrl, 'GET', '/api/customers', {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.ok(custsStillThere.json.some((c) => c.name === 'Live After Export Customer'), 'failed restore must preserve live DB');

      // 3) Authorized restore with valid checksum + admin password + RESTORE succeeds and creates pre-restore safety backup in customBackupDir
      const goodRestore = await requestJson(srv2.baseUrl, 'POST', '/api/backup/import', {
        headers: { Authorization: `Bearer ${token}` },
        body: { backup: validExport, password: 'AdminPassword#2026', confirm: 'RESTORE' }
      });
      assert.strictEqual(goodRestore.status, 200, `authorized restore failed: ${goodRestore.text}`);
      assert.ok(goodRestore.json.safetyCopy, 'expected pre-restore safetyCopy filename');
      assert.strictEqual(
        fs.existsSync(path.join(customBackupDir, goodRestore.json.safetyCopy)),
        true,
        'pre-restore safety copy must be saved in the configured backup directory'
      );

      await srv2.stop();
    });

    // =========================================================================
    // C. HOST / CLIENT LAN CONNECTION, AUTH, CONCURRENCY, IDEMPOTENCY & RECOVERY
    // =========================================================================

    await test('C1. Host LAN toggle gates external access live, Client connects via API proxy without creating local DB, enforces auth & roles', async () => {
      const hostDataDir = path.join(rootTmp, 'c1-host-data');
      const clientDataDir = path.join(rootTmp, 'c1-client-data');
      fs.mkdirSync(hostDataDir, { recursive: true });
      fs.mkdirSync(clientDataDir, { recursive: true });

      const hostDb = createValidCompanyDb(rootTmp, path.join(hostDataDir, 'host-company.db'), {
        companyName: 'Central Host Enterprise',
        sku: 'HOST-ITEM-1',
        stock: 100,
        price: 2500
      });
      // Client has its own separate default local DB path that must NEVER be written during client mode
      const clientLocalDb = path.join(clientDataDir, 'unused-client-local.db');

      const hostPort = await getFreePort();
      const clientPort = await getFreePort();

      const hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      const clientSrv = await spawnServerProcess({ port: clientPort, dbPath: clientLocalDb, dataDir: clientDataDir });
      spawned.push(hostSrv, clientSrv);

      // Setup host admin + cashier users
      const hostAuth = await setupAndLogin(hostSrv.baseUrl, { companyName: 'Central Host Enterprise' });
      const cashierRes = await requestJson(hostSrv.baseUrl, 'POST', '/api/auth/users', {
        headers: { Authorization: `Bearer ${hostAuth.token}` },
        body: {
          username: 'cashier1',
          full_name: 'Counter Cashier',
          email: 'cashier1@hostcorp.rw',
          role: 'sales',
          password: 'CashierPass#2026'
        }
      });
      assert.ok(cashierRes.status === 200 || cashierRes.status === 201, `create cashier failed: ${cashierRes.text}`);

      // 1) Host LAN access is OFF by default -> client probe MUST fail (TLS port closed + HTTP proxy 403 LAN_ACCESS_DISABLED)
      const testOffHttp = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: { address: '127.0.0.1', port: hostPort, protocol: 'http:', allowInsecureHttp: true }
      });
      assert.strictEqual(testOffHttp.status, 400);
      assert.strictEqual(testOffHttp.json.code, 'LAN_ACCESS_DISABLED');

      // 2) Turn ON Host LAN access live via startup endpoint -> starts built-in HTTPS TLS server & certificate
      const lanOn = await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/network', {
        body: { allowLan: true }
      });
      assert.strictEqual(lanOn.status, 200);
      assert.strictEqual(lanOn.json.allowLan, true);
      assert.strictEqual(lanOn.json.tlsActive, true, 'Host HTTPS TLS listener must be active');
      const hostTlsPort = lanOn.json.tlsPort;
      const hostFingerprint = lanOn.json.certificate && lanOn.json.certificate.fingerprint256;
      assert.ok(hostTlsPort > 0, 'Host must expose active TLS port');
      assert.ok(hostFingerprint && hostFingerprint.length === 95, `expected formatted SHA-256 fingerprint, got ${hostFingerprint}`);

      // 2b) Remote/client plain-HTTP attempt is rejected with 426 LAN_HTTPS_REQUIRED (no silent downgrade!)
      const httpRejected = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: { address: '127.0.0.1', port: hostPort, protocol: 'http:', allowInsecureHttp: true }
      });
      assert.strictEqual(httpRejected.status, 400);
      assert.strictEqual(httpRejected.json.code, 'LAN_HTTPS_REQUIRED');

      // 3) Reject bad host details (invalid port, wrong fingerprint, untrusted cert, non-JENESIS server)
      const badPort = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: { address: '127.0.0.1', port: 99999 }
      });
      assert.strictEqual(badPort.status, 400);
      assert.strictEqual(badPort.json.code, 'HOST_PORT_INVALID');

      const untrusted = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: { address: '127.0.0.1', port: hostTlsPort }
      });
      assert.strictEqual(untrusted.status, 400);
      assert.strictEqual(untrusted.json.code, 'TLS_UNTRUSTED_CERT');
      assert.strictEqual(untrusted.json.certificate.fingerprint256, hostFingerprint);

      const wrongFp = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: {
          address: '127.0.0.1',
          port: hostTlsPort,
          expectedFingerprint: 'AA:'.repeat(31) + 'AA'
        }
      });
      assert.strictEqual(wrongFp.status, 400);
      assert.strictEqual(wrongFp.json.code, 'TLS_FINGERPRINT_MISMATCH');

      const nonJenesisPort = await getFreePort();
      const decoyServer = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Not JENESIS');
      });
      await new Promise((r) => decoyServer.listen(nonJenesisPort, '127.0.0.1', r));
      try {
        const badHost = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
          body: { address: '127.0.0.1', port: nonJenesisPort, protocol: 'http:', allowInsecureHttp: true }
        });
        assert.strictEqual(badHost.status, 400);
        assert.strictEqual(badHost.json.code, 'NOT_JENESIS_HOST');
      } finally {
        await new Promise((r) => decoyServer.close(r));
      }

      // 4) Client tests & connects to Host over encrypted HTTPS with verified SHA-256 fingerprint
      const testOn = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: { address: '127.0.0.1', port: hostTlsPort, expectedFingerprint: hostFingerprint }
      });
      assert.strictEqual(testOn.status, 200, `client HTTPS test failed: ${testOn.text}`);
      assert.strictEqual(testOn.json.ok, true);
      assert.strictEqual(testOn.json.encrypted, true);
      assert.strictEqual(testOn.json.hostInfo.companyName, 'Central Host Enterprise');

      const connRes = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
        body: { address: '127.0.0.1', port: hostTlsPort, expectedFingerprint: hostFingerprint, trustCertificate: true }
      });
      assert.strictEqual(connRes.status, 200, `client HTTPS connect failed: ${connRes.text}`);
      assert.strictEqual(connRes.json.connected, true);
      assert.strictEqual(connRes.json.encrypted, true);
      assert.strictEqual(connRes.json.hostInfo.companyName, 'Central Host Enterprise');

      // 5) Unauthorized client request to protected endpoint is refused by Host (401)
      const unauth = await requestJson(clientSrv.baseUrl, 'GET', '/api/customers');
      assert.strictEqual(unauth.status, 401);

      // 6) Client cannot reach host's /api/startup/* endpoints via HTTPS (loopback-only enforcement)
      const https = require('https');
      const directHostStartup = await new Promise((resolve, reject) => {
        const req = https.request({
          hostname: '127.0.0.1',
          port: hostTlsPort,
          path: '/api/startup/state',
          method: 'GET',
          headers: { Accept: 'application/json', 'x-jenesis-client-proxy': '1' },
          agent: new lanProxy.PinnedHttpsAgent(hostFingerprint)
        }, (res) => {
          let text = '';
          res.on('data', (c) => { text += c; });
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end();
      });
      assert.strictEqual(directHostStartup.status, 403);
      assert.strictEqual(directHostStartup.json.code, 'LOCAL_ONLY_ENDPOINT');

      // 7) Sales user logs in through Client proxy, completes required initial password change,
      //    is allowed to read products, and is REFUSED admin backup-location update (403)
      const cashierLogin = await requestJson(clientSrv.baseUrl, 'POST', '/api/auth/login', {
        body: { username: 'cashier1', password: 'CashierPass#2026' }
      });
      assert.strictEqual(cashierLogin.status, 200, `cashier login failed: ${cashierLogin.text}`);
      let cashierToken = cashierLogin.json.token;
      if (cashierLogin.json.user && cashierLogin.json.user.must_change_password) {
        const chg = await requestJson(clientSrv.baseUrl, 'POST', '/api/auth/change-password', {
          headers: { Authorization: `Bearer ${cashierToken}` },
          body: { current_password: 'CashierPass#2026', new_password: 'CashierNewPass#2026' }
        });
        assert.strictEqual(chg.status, 200, `change-password failed: ${chg.text}`);
        if (chg.json && chg.json.token) cashierToken = chg.json.token;
      }

      const cashierProducts = await requestJson(clientSrv.baseUrl, 'GET', '/api/products', {
        headers: { Authorization: `Bearer ${cashierToken}` }
      });
      assert.strictEqual(cashierProducts.status, 200, `cashier products failed: ${cashierProducts.text}`);
      assert.ok(cashierProducts.json.some((p) => p.sku === 'HOST-ITEM-1'));

      const cashierBackupDenied = await requestJson(clientSrv.baseUrl, 'PUT', '/api/system/backup-location', {
        headers: { Authorization: `Bearer ${cashierToken}` },
        body: { path: hostDataDir }
      });
      assert.strictEqual(cashierBackupDenied.status, 403);

      // 8) Verify Client never wrote a local company database while operating in Client mode
      const localDbHashBefore = fs.existsSync(clientLocalDb)
        ? crypto.createHash('sha256').update(fs.readFileSync(clientLocalDb)).digest('hex')
        : null;

      const adminViaClient = await requestJson(clientSrv.baseUrl, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'AdminPassword#2026' }
      });
      assert.strictEqual(adminViaClient.status, 200);

      const newCust = await requestJson(clientSrv.baseUrl, 'POST', '/api/customers', {
        headers: { Authorization: `Bearer ${adminViaClient.json.token}` },
        body: { name: 'Created From Client PC', email: 'c@pc.rw' }
      });
      assert.ok(newCust.status === 200 || newCust.status === 201, `client customer create failed: ${newCust.text}`);

      const localDbHashAfter = fs.existsSync(clientLocalDb)
        ? crypto.createHash('sha256').update(fs.readFileSync(clientLocalDb)).digest('hex')
        : null;
      assert.strictEqual(localDbHashBefore, localDbHashAfter, 'Client mode must NEVER write to local SQLite DB');

      // Confirm Host DB received the record directly
      const hostCusts = await requestJson(hostSrv.baseUrl, 'GET', '/api/customers', {
        headers: { Authorization: `Bearer ${hostAuth.token}` }
      });
      assert.ok(hostCusts.json.some((c) => c.name === 'Created From Client PC'));

      await clientSrv.stop();
      await hostSrv.stop();
    });

    await test('C2. Multiple concurrent clients execute simultaneous sales on Host cleanly + Idempotency prevents duplicate postings', async () => {
      const hostDataDir = path.join(rootTmp, 'c2-host');
      const client1Dir = path.join(rootTmp, 'c2-client1');
      const client2Dir = path.join(rootTmp, 'c2-client2');
      fs.mkdirSync(hostDataDir, { recursive: true });
      fs.mkdirSync(client1Dir, { recursive: true });
      fs.mkdirSync(client2Dir, { recursive: true });

      const hostDb = createValidCompanyDb(rootTmp, path.join(hostDataDir, 'concurrent.db'), {
        companyName: 'Multi-Counter Store',
        sku: 'CONC-1',
        stock: 50,
        price: 1000
      });

      const hostPort = await getFreePort();
      const c1Port = await getFreePort();
      const c2Port = await getFreePort();

      const hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      const c1Srv = await spawnServerProcess({ port: c1Port, dbPath: path.join(client1Dir, 'c1.db'), dataDir: client1Dir });
      const c2Srv = await spawnServerProcess({ port: c2Port, dbPath: path.join(client2Dir, 'c2.db'), dataDir: client2Dir });
      spawned.push(hostSrv, c1Srv, c2Srv);

      const hostAuth = await setupAndLogin(hostSrv.baseUrl, { companyName: 'Multi-Counter Store' });
      const hostLanOn = await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/network', { body: { allowLan: true } });
      assert.strictEqual(hostLanOn.status, 200);
      const hostTlsPort = hostLanOn.json.tlsPort;
      const hostFp = hostLanOn.json.certificate.fingerprint256;

      // Connect both clients to Host over encrypted HTTPS with verified SHA-256 fingerprint
      assert.strictEqual((await requestJson(c1Srv.baseUrl, 'POST', '/api/startup/client/connect', {
        body: { address: '127.0.0.1', port: hostTlsPort, expectedFingerprint: hostFp, trustCertificate: true }
      })).status, 200);
      assert.strictEqual((await requestJson(c2Srv.baseUrl, 'POST', '/api/startup/client/connect', {
        body: { address: '127.0.0.1', port: hostTlsPort, expectedFingerprint: hostFp, trustCertificate: true }
      })).status, 200);

      const login1 = await requestJson(c1Srv.baseUrl, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'AdminPassword#2026' } });
      const login2 = await requestJson(c2Srv.baseUrl, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'AdminPassword#2026' } });
      const t1 = login1.json.token;
      const t2 = login2.json.token;

      // Create a tracked inventory product via real API so warehouse stock ledger is initialized
      const createdProd = await requestJson(hostSrv.baseUrl, 'POST', '/api/products', {
        headers: { Authorization: `Bearer ${hostAuth.token}` },
        body: {
          sku: 'CONC-LIVE-1',
          name: 'Concurrent Tracked Item',
          category: 'General',
          type: 'GOODS',
          unit: 'pcs',
          cost_price: 600,
          selling_price: 1000,
          current_stock: 50,
          min_stock_level: 5
        }
      });
      assert.ok(createdProd.status === 200 || createdProd.status === 201, `create product failed: ${createdProd.text}`);

      const prods = await requestJson(hostSrv.baseUrl, 'GET', '/api/products', { headers: { Authorization: `Bearer ${hostAuth.token}` } });
      const custs = await requestJson(hostSrv.baseUrl, 'GET', '/api/customers', { headers: { Authorization: `Bearer ${hostAuth.token}` } });
      const product = prods.json.find((p) => p.sku === 'CONC-LIVE-1');
      const customer = custs.json[0];
      assert.ok(product && customer);

      // Fire 6 concurrent sales (3 from Client 1, 3 from Client 2), each selling qty=2 (total 12 units)
      const today = new Date().toISOString().slice(0, 10);
      const makeSale = (baseUrl, token, key) => requestJson(baseUrl, 'POST', '/api/sales/invoices', {
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': key },
        body: {
          customer_id: customer.id,
          date: today,
          due_date: today,
          autoPost: true,
          settle: true,
          payment_method: 'CASH',
          lines: [{ product_id: product.id, description: product.name, quantity: 2, unit_price: 1000 }]
        }
      });

      const results = await Promise.all([
        makeSale(c1Srv.baseUrl, t1, 'idem-c1-1'),
        makeSale(c2Srv.baseUrl, t2, 'idem-c2-1'),
        makeSale(c1Srv.baseUrl, t1, 'idem-c1-2'),
        makeSale(c2Srv.baseUrl, t2, 'idem-c2-2'),
        makeSale(c1Srv.baseUrl, t1, 'idem-c1-3'),
        makeSale(c2Srv.baseUrl, t2, 'idem-c2-3')
      ]);

      for (const r of results) {
        assert.ok(r.status === 200 || r.status === 201, `concurrent sale failed (${r.status}): ${r.text}`);
      }

      // Replay the exact same X-Idempotency-Key after an "interruption" -> MUST NOT duplicate invoice or stock!
      const replay = await makeSale(c1Srv.baseUrl, t1, 'idem-c1-1');
      assert.ok(replay.status === 200 || replay.status === 201);
      assert.strictEqual(replay.headers['x-idempotency-replayed'], 'true');
      assert.strictEqual(replay.json.id, results[0].json.id, 'idempotent replay must return original invoice ID');

      // Verify exact stock: 50 - (6 * 2) = 38 (NOT 36!)
      const prodsAfter = await requestJson(hostSrv.baseUrl, 'GET', '/api/products', { headers: { Authorization: `Bearer ${hostAuth.token}` } });
      const prodAfter = prodsAfter.json.find((p) => p.sku === 'CONC-LIVE-1');
      assert.strictEqual(Number(prodAfter.current_stock), 38, `expected stock 38, got ${prodAfter.current_stock}`);

      // Verify Host SQLite integrity & balanced journals
      const integrity = await requestJson(hostSrv.baseUrl, 'POST', '/api/system/integrity', {
        headers: { Authorization: `Bearer ${hostAuth.token}` }
      });
      assert.strictEqual(integrity.status, 200);
      assert.strictEqual(integrity.json.ok, true);

      await c1Srv.stop();
      await c2Srv.stop();
      await hostSrv.stop();
    });

    await test('C3. Host shutdown mid-session triggers HOST_DISCONNECTED on Client (never local DB fallback) and recovers cleanly on Host restart', async () => {
      const hostDataDir = path.join(rootTmp, 'c3-host');
      const clientDataDir = path.join(rootTmp, 'c3-client');
      fs.mkdirSync(hostDataDir, { recursive: true });
      fs.mkdirSync(clientDataDir, { recursive: true });

      const hostDb = createValidCompanyDb(rootTmp, path.join(hostDataDir, 'recovery.db'), { companyName: 'Recovery Corp' });
      const clientLocalDb = path.join(clientDataDir, 'should-never-exist.db');

      const hostPort = await getFreePort();
      const clientPort = await getFreePort();

      let hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      const clientSrv = await spawnServerProcess({ port: clientPort, dbPath: clientLocalDb, dataDir: clientDataDir });
      spawned.push(hostSrv, clientSrv);

      await setupAndLogin(hostSrv.baseUrl, { companyName: 'Recovery Corp' });
      const hostTlsPort = await getFreePort();
      const lanOnC3 = await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/network', {
        body: { allowLan: true, tlsPort: hostTlsPort }
      });
      assert.strictEqual(lanOnC3.status, 200);
      const hostFpC3 = lanOnC3.json.certificate.fingerprint256;

      // Client connects over encrypted HTTPS and logs in
      assert.strictEqual((await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
        body: { address: '127.0.0.1', port: hostTlsPort, expectedFingerprint: hostFpC3, trustCertificate: true }
      })).status, 200);

      const loginRes = await requestJson(clientSrv.baseUrl, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'AdminPassword#2026' }
      });
      assert.strictEqual(loginRes.status, 200);
      const token = loginRes.json.token;

      // Remove clientLocalDb if server startup created an initial default before client mode was entered,
      // then verify mid-session disconnect NEVER recreates it!
      if (fs.existsSync(clientLocalDb)) fs.unlinkSync(clientLocalDb);

      // Simulate Host going offline mid-session
      await hostSrv.stop();

      // Client tries to post a transaction while host is offline -> MUST fail with 503 HOST_UNREACHABLE/HOST_DISCONNECTED!
      const duringOutage = await requestJson(clientSrv.baseUrl, 'POST', '/api/customers', {
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'outage-key-1' },
        body: { name: 'Should Not Succeed Offline' }
      });
      assert.strictEqual(duringOutage.status, 503);
      assert.ok(
        duringOutage.json.code === 'HOST_DISCONNECTED' || duringOutage.json.code === 'HOST_UNREACHABLE',
        `expected disconnect error, got ${duringOutage.text}`
      );

      // Client connection-status reports disconnected
      const connLost = await requestJson(clientSrv.baseUrl, 'GET', '/api/startup/connection-status');
      assert.strictEqual(connLost.status, 200);
      assert.strictEqual(connLost.json.mode, 'client');
      assert.strictEqual(connLost.json.connected, false);

      // Client NEVER created a fallback local SQLite database during outage!
      assert.strictEqual(fs.existsSync(clientLocalDb), false, 'Client MUST NEVER create a local DB when host is offline');

      // Host comes back online on the same dataDir -> automatically reloads same TLS cert & tlsPort!
      hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      spawned.push(hostSrv);

      // Client connection-status automatically sees host is back over pinned HTTPS!
      const connRecovered = await requestJson(clientSrv.baseUrl, 'GET', '/api/startup/connection-status');
      assert.strictEqual(connRecovered.status, 200);
      assert.strictEqual(connRecovered.json.connected, true);
      assert.strictEqual(connRecovered.json.encrypted, true);
      assert.strictEqual(connRecovered.json.hostInfo && connRecovered.json.hostInfo.companyName, 'Recovery Corp');

      // Re-authenticate or reuse token on recovered Host and post cleanly
      const reLogin = await requestJson(clientSrv.baseUrl, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'AdminPassword#2026' }
      });
      assert.strictEqual(reLogin.status, 200);
      const afterRecovery = await requestJson(clientSrv.baseUrl, 'POST', '/api/customers', {
        headers: { Authorization: `Bearer ${reLogin.json.token}` },
        body: { name: 'Posted After Recovery' }
      });
      assert.ok(afterRecovery.status === 200 || afterRecovery.status === 201, `post after recovery failed: ${afterRecovery.text}`);

      await clientSrv.stop();
      await hostSrv.stop();
    });

    // =========================================================================
    // D. STARTUP REQUIREMENT & SOURCE INVARIANTS
    // =========================================================================

    await test('D1. AppContext always requires Startup Screen on fresh launch (never auto-skips to Login)', async () => {
      const appCtx = fs.readFileSync(path.join(__dirname, '..', 'src', 'context', 'AppContext.jsx'), 'utf8');
      assert.ok(appCtx.includes("'startup'"), 'AppContext must start in startup state');
      assert.ok(appCtx.includes('jenesis_startup_confirmed'), 'AppContext must gate boot on per-session startup confirmation');
      assert.ok(appCtx.includes('confirmStartup'), 'AppContext must expose confirmStartup');
      assert.ok(appCtx.includes('returnToStartup'), 'AppContext must expose returnToStartup');

      const appJsx = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.jsx'), 'utf8');
      assert.ok(appJsx.includes("authState === 'startup'"), 'App.jsx must render StartupScreen when authState is startup');
      assert.ok(appJsx.includes('<ConnectionBanner />'), 'App.jsx must mount ConnectionBanner');
    });

    await test('D2. Idempotency middleware rejects concurrent duplicate in-flight requests with 409 IDEMPOTENCY_IN_PROGRESS', async () => {
      const idemDir = path.join(rootTmp, 'd2-idem');
      fs.mkdirSync(idemDir, { recursive: true });
      const store = idempotency.createIdempotencyStore({ dataDir: idemDir });
      try {
        const mw = store.middleware(() => '/tmp/test.db');

        let nextCalls = 0;
        let finishFirst;
        const req1 = {
          method: 'POST',
          originalUrl: '/api/invoices',
          user: { id: 1 },
          headers: { 'x-idempotency-key': 'same-flight-key' },
          get: (h) => (h.toLowerCase() === 'x-idempotency-key' ? 'same-flight-key' : undefined)
        };
        const res1 = {
          statusCode: 201,
          headers: {},
          on() {},
          setHeader(k, v) { this.headers[k] = v; },
          json(body) { this.body = body; return this; }
        };

        mw(req1, res1, () => {
          nextCalls++;
          finishFirst = () => res1.json({ id: 42 });
        });

        // Second request with same key while first is still in flight
        let secondStatus = null;
        let secondBody = null;
        const req2 = { ...req1 };
        const res2 = {
          status(code) { secondStatus = code; return this; },
          json(body) { secondBody = body; return this; }
        };
        mw(req2, res2, () => { nextCalls++; });

        assert.strictEqual(nextCalls, 1);
        assert.strictEqual(secondStatus, 409);
        assert.strictEqual(secondBody.code, 'IDEMPOTENCY_IN_PROGRESS');

        // Complete first request, then third request replays cached response
        finishFirst();
        let replayStatus = null;
        let replayBody = null;
        const replayHeaders = {};
        const res3 = {
          setHeader(k, v) { replayHeaders[k] = v; },
          set(k, v) { replayHeaders[k] = v; },
          status(code) { replayStatus = code; return this; },
          json(body) { replayBody = body; return this; }
        };
        mw(req2, res3, () => { nextCalls++; });
        assert.strictEqual(nextCalls, 1);
        assert.strictEqual(replayStatus, 201);
        assert.strictEqual(replayHeaders['X-Idempotency-Replayed'], 'true');
        assert.strictEqual(replayBody.id, 42);
      } finally {
        store.close();
      }
    });

    // =========================================================================
    // E. SECURITY & IDEMPOTENCY CORRECTION VERIFICATION (IDEM-1, IDEM-2, SEC-1)
    // =========================================================================

    await test('E1 (IDEM-1). Persistent sidecar SQLite idempotency survives full Host shutdown & restart with ZERO duplicate invoices, journals, or stock deductions', async () => {
      const hostDataDir = path.join(rootTmp, 'e1-idem-restart');
      fs.mkdirSync(hostDataDir, { recursive: true });
      const hostDb = createValidCompanyDb(rootTmp, path.join(hostDataDir, 'idem-restart.db'), {
        companyName: 'Restart Proof Co',
        sku: 'RST-1',
        stock: 40,
        price: 2500
      });

      const hostPort = await getFreePort();
      let hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      spawned.push(hostSrv);

      const auth = await setupAndLogin(hostSrv.baseUrl, { companyName: 'Restart Proof Co' });

      // Create tracked inventory product via API
      const prodRes = await requestJson(hostSrv.baseUrl, 'POST', '/api/products', {
        headers: { Authorization: `Bearer ${auth.token}` },
        body: {
          sku: 'RST-LIVE-1',
          name: 'Restart Tracked Product',
          category: 'General',
          type: 'GOODS',
          unit: 'pcs',
          cost_price: 1500,
          selling_price: 2500,
          current_stock: 40,
          min_stock_level: 5
        }
      });
      assert.ok(prodRes.status === 200 || prodRes.status === 201, `create product failed: ${prodRes.text}`);

      const prods = await requestJson(hostSrv.baseUrl, 'GET', '/api/products', { headers: { Authorization: `Bearer ${auth.token}` } });
      const custs = await requestJson(hostSrv.baseUrl, 'GET', '/api/customers', { headers: { Authorization: `Bearer ${auth.token}` } });
      const prod = prods.json.find((p) => p.sku === 'RST-LIVE-1');
      const cust = custs.json[0];
      assert.ok(prod && cust);

      const today = new Date().toISOString().slice(0, 10);
      const saleBody = {
        customer_id: cust.id,
        date: today,
        due_date: today,
        autoPost: true,
        settle: true,
        payment_method: 'CASH',
        lines: [{ product_id: prod.id, description: prod.name, quantity: 3, unit_price: 2500 }]
      };

      const idemKey = 'idem-survives-host-restart-001';
      const firstSale = await requestJson(hostSrv.baseUrl, 'POST', '/api/sales/invoices', {
        headers: { Authorization: `Bearer ${auth.token}`, 'X-Idempotency-Key': idemKey },
        body: saleBody
      });
      assert.ok(firstSale.status === 200 || firstSale.status === 201, `first sale failed: ${firstSale.text}`);
      const originalInvoiceId = firstSale.json.id;

      // Verify sidecar idempotency.db exists OUTSIDE the company DB and company schema has NO idempotency table
      const sidecarPath = path.join(hostDataDir, 'idempotency.db');
      assert.ok(fs.existsSync(sidecarPath), 'sidecar idempotency.db must exist in dataDir');
      const companyDbCheck = new Database(hostDb, { readonly: true });
      const companyTables = companyDbCheck.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
      companyDbCheck.close();
      assert.ok(!companyTables.includes('idempotency_records'), 'company accounting DB schema must NOT be modified');

      // FULL HOST SHUTDOWN & RESTART!
      await hostSrv.stop();
      hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      spawned.push(hostSrv);

      const reAuth = await requestJson(hostSrv.baseUrl, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'AdminPassword#2026' }
      });
      assert.strictEqual(reAuth.status, 200);

      // Retry exact same sale with same X-Idempotency-Key AFTER Host restart!
      const retriedAfterRestart = await requestJson(hostSrv.baseUrl, 'POST', '/api/sales/invoices', {
        headers: { Authorization: `Bearer ${reAuth.json.token}`, 'X-Idempotency-Key': idemKey },
        body: saleBody
      });
      assert.ok(retriedAfterRestart.status === 200 || retriedAfterRestart.status === 201, `retry failed: ${retriedAfterRestart.text}`);
      assert.strictEqual(retriedAfterRestart.headers['x-idempotency-replayed'], 'true', 'retry after restart MUST replay cached response');
      assert.strictEqual(retriedAfterRestart.json.id, originalInvoiceId, 'retry after restart MUST return original invoice ID');

      // Send a genuinely DIFFERENT transaction with a NEW key -> MUST execute normally!
      const secondSale = await requestJson(hostSrv.baseUrl, 'POST', '/api/sales/invoices', {
        headers: { Authorization: `Bearer ${reAuth.json.token}`, 'X-Idempotency-Key': 'idem-genuinely-new-002' },
        body: saleBody
      });
      assert.ok(secondSale.status === 200 || secondSale.status === 201);
      assert.notStrictEqual(secondSale.json.id, originalInvoiceId, 'new key must create distinct invoice');
      assert.notStrictEqual(secondSale.headers['x-idempotency-replayed'], 'true');

      // Confirm exact counts: 2 invoices (NOT 3), stock = 40 - 6 = 34 (NOT 31!)
      const dbInspect = new Database(hostDb, { readonly: true });
      const invCount = dbInspect.prepare('SELECT COUNT(*) AS c FROM sales_invoices').get().c;
      const stockAfter = dbInspect.prepare('SELECT current_stock FROM products WHERE id = ?').get(prod.id).current_stock;
      dbInspect.close();
      assert.strictEqual(invCount, 2, `expected exactly 2 sales invoices, got ${invCount}`);
      assert.strictEqual(Number(stockAfter), 34, `expected stock 34 (40 - 3 - 3), got ${stockAfter}`);

      await hostSrv.stop();
    });

    await test('E2 (IDEM-1). Crash-interrupted in-flight idempotency records are never falsely replayed and TTL pruning works safely', async () => {
      const idemDir = path.join(rootTmp, 'e2-idem-crash');
      fs.mkdirSync(idemDir, { recursive: true });
      const dbFile = path.join(idemDir, 'idempotency.db');

      // Seed a stale in_flight record owned by a dead PID + an expired completed record
      const store1 = idempotency.createIdempotencyStore({ dataDir: idemDir, ttlMs: 5000 });
      store1.close();

      const rawDb = new Database(dbFile);
      const now = Date.now();
      rawDb.prepare(`
        INSERT INTO idempotency_entries (
          composite_key, db_scope, user_id, method, url, idem_key,
          state, status_code, response_json, created_at, expires_at, process_pid
        ) VALUES ('/tmp/co.db|1|POST|/api/sales/invoices|crashed-key', '/tmp/co.db', '1', 'POST', '/api/sales/invoices', 'crashed-key',
          'in_flight', NULL, NULL, ?, ?, 999999)
      `).run(now - 2000, now + 60000);
      rawDb.prepare(`
        INSERT INTO idempotency_entries (
          composite_key, db_scope, user_id, method, url, idem_key,
          state, status_code, response_json, created_at, expires_at, process_pid
        ) VALUES ('/tmp/co.db|1|POST|/api/sales/invoices|expired-key', '/tmp/co.db', '1', 'POST', '/api/sales/invoices', 'expired-key',
          'completed', 201, '{"id":"old"}', ?, ?, 1)
      `).run(now - 900000, now - 1000);
      rawDb.close();

      // Re-open store (simulating fresh Host boot after crash) -> stale in_flight & expired rows MUST be cleaned!
      const store2 = idempotency.createIdempotencyStore({ dataDir: idemDir, ttlMs: 5000 });
      try {
        const mw = store2.middleware(() => '/tmp/co.db');
        let executed = 0;
        const makeReq = (key) => ({
          method: 'POST',
          originalUrl: '/api/sales/invoices',
          user: { id: 1 },
          headers: { 'x-idempotency-key': key },
          get: (h) => (h.toLowerCase() === 'x-idempotency-key' ? key : undefined)
        });
        const makeRes = () => ({
          statusCode: 201,
          body: null,
          headers: {},
          on() {},
          setHeader(k, v) { this.headers[k] = v; },
          status(c) { this.statusCode = c; return this; },
          json(b) { this.body = b; return this; }
        });

        // Crashed key must NOT be replayed or blocked — it executes cleanly now!
        const resCrashed = makeRes();
        mw(makeReq('crashed-key'), resCrashed, () => {
          executed++;
          resCrashed.json({ id: 'fresh-after-crash' });
        });
        assert.strictEqual(executed, 1);
        assert.strictEqual(resCrashed.body.id, 'fresh-after-crash');
        assert.strictEqual(resCrashed.headers['X-Idempotency-Replayed'], undefined);

        // Expired key must NOT replay '{"id":"old"}' — executes cleanly as new!
        const resExpired = makeRes();
        mw(makeReq('expired-key'), resExpired, () => {
          executed++;
          resExpired.json({ id: 'fresh-after-expiry' });
        });
        assert.strictEqual(executed, 2);
        assert.strictEqual(resExpired.body.id, 'fresh-after-expiry');
      } finally {
        store2.close();
      }
    });

    await test('E3 (IDEM-2). Frontend connectionMonitor reuses identical X-Idempotency-Key across retries & reloads, isolates different transactions, and clears on confirmation/logout', async () => {
      // Load ESM helper via dynamic import() with mocked sessionStorage
      const storage = new Map();
      global.sessionStorage = {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); },
        removeItem: (k) => { storage.delete(k); }
      };

      const { pathToFileURL } = require('url');
      const cm = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'services', 'connectionMonitor.js')).href);

      cm.clearAllPendingKeys();

      // 1) Identical (method, url, payload) reuses EXACT same key across timeout/disconnect retries (even with reordered JSON keys)
      const p1 = cm.getOrCreatePendingKey('POST', '/api/sales/invoices', JSON.stringify({ customer_id: 'c1', total: 5000 }));
      const p1Retry = cm.getOrCreatePendingKey('POST', '/api/sales/invoices', JSON.stringify({ total: 5000, customer_id: 'c1' }));
      assert.strictEqual(p1.key, p1Retry.key, 'retry of identical payload must reuse exact same key');
      assert.strictEqual(p1Retry.reused, true);

      // 2) Different payload or different endpoint MUST get a distinct key (never inherit an earlier key!)
      const p2 = cm.getOrCreatePendingKey('POST', '/api/sales/invoices', JSON.stringify({ customer_id: 'c1', total: 6000 }));
      const p3 = cm.getOrCreatePendingKey('POST', '/api/purchases/bills', JSON.stringify({ customer_id: 'c1', total: 5000 }));
      assert.notStrictEqual(p1.key, p2.key, 'different amount must receive a new key');
      assert.notStrictEqual(p1.key, p3.key, 'different endpoint must receive a new key');

      // 3) Preserved on transient failures, cleared on confirmed 2xx / deterministic 4xx
      assert.strictEqual(cm.shouldPreserveIdempotencyKey(0, 'CONNECTION_TIMEOUT'), true);
      assert.strictEqual(cm.shouldPreserveIdempotencyKey(503, 'HOST_DISCONNECTED'), true);
      assert.strictEqual(cm.shouldPreserveIdempotencyKey(409, 'IDEMPOTENCY_IN_PROGRESS'), true);
      assert.strictEqual(cm.shouldPreserveIdempotencyKey(201, null), false);
      assert.strictEqual(cm.shouldPreserveIdempotencyKey(400, 'VALIDATION_ERROR'), false);
      assert.strictEqual(cm.shouldPreserveIdempotencyKey(403, 'FORBIDDEN'), false);

      // 4) After confirmed response clears the key, a subsequent identical transaction gets a brand-new key
      cm.clearPendingKey(p1.fingerprint);
      const p1New = cm.getOrCreatePendingKey('POST', '/api/sales/invoices', JSON.stringify({ customer_id: 'c1', total: 5000 }));
      assert.notStrictEqual(p1.key, p1New.key, 'new transaction after confirmation must get a fresh key');

      // 5) Logout clears all pending keys
      cm.clearAllPendingKeys();
      const afterLogout = cm.getOrCreatePendingKey('POST', '/api/purchases/bills', JSON.stringify({ customer_id: 'c1', total: 5000 }));
      assert.notStrictEqual(p3.key, afterLogout.key, 'logout must clear all pending keys');

      // 6) Auth/setup paths never attach idempotency keys
      assert.strictEqual(cm.isRetryableIdempotencyPath('/api/auth/login'), false);
      assert.strictEqual(cm.isRetryableIdempotencyPath('/api/setup/initialize'), false);
      assert.strictEqual(cm.isRetryableIdempotencyPath('/api/sales/invoices'), true);
      assert.strictEqual(cm.isRetryableIdempotencyPath('/api/purchases/bills'), true);
      assert.strictEqual(cm.isRetryableIdempotencyPath('/api/payments'), true);
      assert.strictEqual(cm.isRetryableIdempotencyPath('/api/inventory/adjustments'), true);

      delete global.sessionStorage;
    });

    await test('E4 (SEC-1). Changed Host TLS certificate blocks client requests immediately with TLS_CERT_CHANGED, blocks HTTPS->HTTP downgrade, and supports explicit legacy HTTP opt-in', async () => {
      const hostDataDir = path.join(rootTmp, 'e4-tls-host');
      const clientDataDir = path.join(rootTmp, 'e4-tls-client');
      const legacyClientDir = path.join(rootTmp, 'e4-legacy-client');
      fs.mkdirSync(hostDataDir, { recursive: true });
      fs.mkdirSync(clientDataDir, { recursive: true });
      fs.mkdirSync(legacyClientDir, { recursive: true });

      const hostDb = createValidCompanyDb(rootTmp, path.join(hostDataDir, 'tls-host.db'), { companyName: 'TLS Verified Corp' });
      const hostPort = await getFreePort();
      const clientPort = await getFreePort();
      const legacyClientPort = await getFreePort();

      const hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      const clientSrv = await spawnServerProcess({ port: clientPort, dbPath: path.join(clientDataDir, 'c.db'), dataDir: clientDataDir });
      const legacySrv = await spawnServerProcess({ port: legacyClientPort, dbPath: path.join(legacyClientDir, 'l.db'), dataDir: legacyClientDir });
      spawned.push(hostSrv, clientSrv, legacySrv);

      await setupAndLogin(hostSrv.baseUrl, { companyName: 'TLS Verified Corp' });
      const lanOn = await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/network', { body: { allowLan: true } });
      assert.strictEqual(lanOn.status, 200);
      const tlsPort = lanOn.json.tlsPort;
      const fp1 = lanOn.json.certificate.fingerprint256;

      // 1) Client trusts & connects over encrypted HTTPS
      const conn1 = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
        body: { address: '127.0.0.1', port: tlsPort, expectedFingerprint: fp1, trustCertificate: true }
      });
      assert.strictEqual(conn1.status, 200);
      assert.strictEqual(conn1.json.encrypted, true);

      const login1 = await requestJson(clientSrv.baseUrl, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'AdminPassword#2026' }
      });
      assert.strictEqual(login1.status, 200);

      // 2) Anti-downgrade: attempting plain HTTP to a previously pinned HTTPS address MUST be blocked with TLS_DOWNGRADE_BLOCKED!
      const downgradeAttempt = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: { address: '127.0.0.1', port: hostPort, protocol: 'http:', allowInsecureHttp: true }
      });
      assert.strictEqual(downgradeAttempt.status, 400);
      assert.strictEqual(downgradeAttempt.json.code, 'TLS_DOWNGRADE_BLOCKED');

      // 3) Host regenerates its TLS certificate -> fingerprint changes!
      const regen = await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/tls/regenerate');
      assert.strictEqual(regen.status, 200);
      const fp2 = regen.json.certificate.fingerprint256;
      assert.notStrictEqual(fp1, fp2, 'regenerated certificate must have a new SHA-256 fingerprint');

      // 4) Client proxy IMMEDIATELY refuses authenticated API call BEFORE transmitting credentials/data!
      const blockedAfterChange = await requestJson(clientSrv.baseUrl, 'GET', '/api/customers', {
        headers: { Authorization: `Bearer ${login1.json.token}` }
      });
      assert.strictEqual(blockedAfterChange.status, 503);
      assert.strictEqual(blockedAfterChange.json.code, 'TLS_CERT_CHANGED');

      // 5) Connection status reports certChanged: true with both old & new fingerprints
      const statusChanged = await requestJson(clientSrv.baseUrl, 'GET', '/api/startup/connection-status');
      assert.strictEqual(statusChanged.status, 200);
      assert.strictEqual(statusChanged.json.connected, false);
      assert.strictEqual(statusChanged.json.code, 'TLS_CERT_CHANGED');
      assert.strictEqual(statusChanged.json.certChanged, true);
      assert.strictEqual(statusChanged.json.pinnedFingerprint, fp1);
      assert.strictEqual(statusChanged.json.certificate.fingerprint256, fp2);

      // 6) Plain reconnect without explicit changed-cert approval is STILL refused!
      const refuseSilentRebind = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
        body: { address: '127.0.0.1', port: tlsPort, trustCertificate: true }
      });
      assert.strictEqual(refuseSilentRebind.status, 400);
      assert.strictEqual(refuseSilentRebind.json.code, 'TLS_CERT_CHANGED');

      // 7) Explicit administrator-confirmed approval with new fingerprint succeeds & updates pin!
      const approvedChange = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
        body: {
          address: '127.0.0.1',
          port: tlsPort,
          expectedFingerprint: fp2,
          trustChangedCertificate: true
        }
      });
      assert.strictEqual(approvedChange.status, 200);
      assert.strictEqual(approvedChange.json.connected, true);

      const afterReapprove = await requestJson(clientSrv.baseUrl, 'GET', '/api/customers', {
        headers: { Authorization: `Bearer ${login1.json.token}` }
      });
      assert.strictEqual(afterReapprove.status, 200);

      // 8) Explicit legacy HTTP opt-in (for isolated trusted LAN testing) works ONLY when BOTH Host & unpinned Client explicitly opt in
      const hostLegacyOn = await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/network', {
        body: { allowLan: true, allowInsecureHttpLan: true }
      });
      assert.strictEqual(hostLegacyOn.status, 200);
      assert.strictEqual(hostLegacyOn.json.allowInsecureHttpLan, true);

      const legacyTest = await requestJson(legacySrv.baseUrl, 'POST', '/api/startup/client/test', {
        body: { address: '127.0.0.1', port: hostPort, protocol: 'http:', allowInsecureHttp: true }
      });
      assert.strictEqual(legacyTest.status, 200, `explicit legacy HTTP test failed: ${legacyTest.text}`);
      assert.strictEqual(legacyTest.json.encrypted, false);

      await legacySrv.stop();
      await clientSrv.stop();
      await hostSrv.stop();
    });

    await test('E5 (CHECK 1). Real SIGKILL crash-window safety: crash AFTER business commit & BEFORE sidecar write recovers safely with ZERO duplicate invoices, bills, payments, journals, or stock movements; crash BEFORE commit rolls back cleanly', async () => {
      const hostDataDir = path.join(rootTmp, 'e5-crash-window');
      fs.mkdirSync(hostDataDir, { recursive: true });
      const hostDb = createValidCompanyDb(rootTmp, path.join(hostDataDir, 'crash.db'), {
        companyName: 'Crash Window Proof Ltd',
        sku: 'CRW-0',
        stock: 100,
        price: 1000
      });

      const hostPort = await getFreePort();
      let hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      spawned.push(hostSrv);

      const auth = await setupAndLogin(hostSrv.baseUrl, { companyName: 'Crash Window Proof Ltd' });
      const custRes = await requestJson(hostSrv.baseUrl, 'POST', '/api/customers', {
        headers: { Authorization: `Bearer ${auth.token}` },
        body: { name: 'Crash Buyer', email: 'buyer@cw.rw' }
      });
      const suppRes = await requestJson(hostSrv.baseUrl, 'POST', '/api/suppliers', {
        headers: { Authorization: `Bearer ${auth.token}` },
        body: { name: 'Crash Supplier', email: 'supp@cw.rw' }
      });
      const prodRes = await requestJson(hostSrv.baseUrl, 'POST', '/api/products', {
        headers: { Authorization: `Bearer ${auth.token}` },
        body: {
          sku: 'CRW-LIVE-1',
          name: 'Crash Tracked Item',
          category: 'General',
          type: 'GOODS',
          unit: 'pcs',
          cost_price: 500,
          selling_price: 1000,
          current_stock: 100,
          min_stock_level: 5
        }
      });
      const whs = await requestJson(hostSrv.baseUrl, 'GET', '/api/inventory/warehouses', { headers: { Authorization: `Bearer ${auth.token}` } });
      const banks = await requestJson(hostSrv.baseUrl, 'GET', '/api/payments/bank-accounts', { headers: { Authorization: `Bearer ${auth.token}` } });
      assert.ok(custRes.status < 300 && suppRes.status < 300 && prodRes.status < 300 && banks.json.length > 0);

      const custId = custRes.json.id;
      const suppId = suppRes.json.id;
      const prodId = prodRes.json.id;
      const whId = whs.json[0].id;
      const bankId = banks.json[0].id;
      const today = new Date().toISOString().slice(0, 10);

      const readCounts = () => {
        const db = new Database(hostDb, { readonly: true });
        try {
          return {
            sales: db.prepare('SELECT COUNT(*) AS c FROM sales_invoices').get().c,
            bills: db.prepare('SELECT COUNT(*) AS c FROM purchase_invoices').get().c,
            payments: db.prepare('SELECT COUNT(*) AS c FROM payments').get().c,
            journals: db.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c,
            movements: db.prepare('SELECT COUNT(*) AS c FROM inventory_movements').get().c,
            stock: Number(db.prepare('SELECT current_stock FROM products WHERE id = ?').get(prodId).current_stock)
          };
        } finally {
          db.close();
        }
      };

      const sidecarDbPath = path.join(hostDataDir, 'idempotency.db');

      // Helper: spawn Host with a specific crash-point, fire a request that triggers SIGKILL, wait for SIGKILL exit
      const fireAndCrash = async (crashStage, method, urlPath, idemKey, body) => {
        await hostSrv.stop();
        hostSrv = await spawnServerProcess({
          port: hostPort,
          dbPath: hostDb,
          dataDir: hostDataDir,
          extraEnv: { GENESIS_TEST_CRASH_POINT: crashStage }
        });
        spawned.push(hostSrv);
        const login = await requestJson(hostSrv.baseUrl, 'POST', '/api/auth/login', {
          body: { username: 'admin', password: 'AdminPassword#2026' }
        });
        assert.strictEqual(login.status, 200);

        const exitPromise = new Promise((resolve) => {
          hostSrv.child.once('exit', (code, signal) => resolve({ code, signal }));
        });

        let reqFailed = false;
        try {
          await requestJson(hostSrv.baseUrl, method, urlPath, {
            headers: {
              Authorization: `Bearer ${login.json.token}`,
              'X-Idempotency-Key': idemKey,
              'x-jenesis-test-crash': crashStage
            },
            body
          });
        } catch (_) {
          reqFailed = true;
        }
        const exitInfo = await exitPromise;
        assert.strictEqual(reqFailed, true, `client request must fail when host is SIGKILLed at ${crashStage}`);
        assert.strictEqual(exitInfo.signal, 'SIGKILL', `host must die via SIGKILL at ${crashStage}`);
      };

      const restartCleanAndLogin = async () => {
        hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
        spawned.push(hostSrv);
        const login = await requestJson(hostSrv.baseUrl, 'POST', '/api/auth/login', {
          body: { username: 'admin', password: 'AdminPassword#2026' }
        });
        assert.strictEqual(login.status, 200);
        return login.json.token;
      };

      const baseline = readCounts();

      // -----------------------------------------------------------------------
      // PART A: CRASH *BEFORE* BUSINESS TRANSACTION COMMITS
      // -----------------------------------------------------------------------
      const beforeCommitBody = {
        customer_id: custId,
        date: today,
        due_date: today,
        autoPost: true,
        settle: true,
        payment_method: 'CASH',
        lines: [{ product_id: prodId, description: 'Crash Tracked Item', quantity: 4, unit_price: 1000 }]
      };
      await fireAndCrash('before_commit', 'POST', '/api/sales/invoices', 'cw-before-commit-1', beforeCommitBody);

      // Verify ZERO business records were committed before the crash (100% SQLite rollback!)
      const afterBeforeCrash = readCounts();
      assert.deepStrictEqual(afterBeforeCrash, baseline, 'crash BEFORE commit must leave zero partial invoices, payments, journals, or stock changes');

      // Restart Host and retry with exact same key -> executes cleanly ONCE!
      let token = await restartCleanAndLogin();
      const retryAfterBeforeCrash = await requestJson(hostSrv.baseUrl, 'POST', '/api/sales/invoices', {
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'cw-before-commit-1' },
        body: beforeCommitBody
      });
      assert.ok(retryAfterBeforeCrash.status < 300, `retry after before_commit crash failed: ${retryAfterBeforeCrash.text}`);
      assert.notStrictEqual(retryAfterBeforeCrash.headers['x-idempotency-replayed'], 'true', 'first commit after rollback must execute fresh');

      const afterFirstCleanCommit = readCounts();
      assert.strictEqual(afterFirstCleanCommit.sales, baseline.sales + 1);
      assert.strictEqual(afterFirstCleanCommit.stock, 96, 'stock must be 100 - 4 = 96');

      // -----------------------------------------------------------------------
      // PART B: CRASH *AFTER* BUSINESS COMMIT & *BEFORE* SIDECAR WRITE
      // Proven across: (1) Sales Invoice, (2) Customer Payment, (3) Purchase Bill, (4) Inventory Adjustment
      // -----------------------------------------------------------------------

      // B1. Sales Invoice (creates invoice + journal + stock deduction)
      const saleBody = {
        customer_id: custId,
        date: today,
        due_date: today,
        autoPost: true,
        settle: false,
        lines: [{ product_id: prodId, description: 'Crash Tracked Item', quantity: 6, unit_price: 1000 }]
      };
      await fireAndCrash('after_business_commit', 'POST', '/api/sales/invoices', 'cw-after-sale-1', saleBody);

      // Confirm sidecar DB did NOT mark 'done' before SIGKILL (still in_flight!)
      const sc1 = new Database(sidecarDbPath, { readonly: true });
      const sc1Row = sc1.prepare("SELECT state FROM idempotency_entries WHERE idem_key = 'cw-after-sale-1'").get();
      sc1.close();
      assert.strictEqual(sc1Row && sc1Row.state, 'in_flight', 'sidecar DB must still be in_flight right after crash');
      const countsAfterSaleCrash = readCounts();
      assert.strictEqual(countsAfterSaleCrash.sales, afterFirstCleanCommit.sales + 1);
      assert.strictEqual(countsAfterSaleCrash.stock, 90, 'stock committed atomically: 96 - 6 = 90');

      // Restart Host -> retry exact same key -> MUST recover original invoice ID with ZERO duplicates!
      token = await restartCleanAndLogin();
      const recoveredSale = await requestJson(hostSrv.baseUrl, 'POST', '/api/sales/invoices', {
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'cw-after-sale-1' },
        body: saleBody
      });
      assert.ok(recoveredSale.status < 300, `sale recovery failed: ${recoveredSale.text}`);
      assert.strictEqual(recoveredSale.headers['x-idempotency-replayed'], 'true', 'recovered sale must set X-Idempotency-Replayed: true');
      assert.ok(recoveredSale.json && recoveredSale.json.id, 'recovered sale must return original invoice ID');
      assert.deepStrictEqual(readCounts(), countsAfterSaleCrash, 'retried sale after crash-window MUST create ZERO duplicate invoices, journals, or stock movements');

      // Confirm sidecar DB was automatically healed to 'done'
      const sc1Healed = new Database(sidecarDbPath, { readonly: true });
      const sc1HealedRow = sc1Healed.prepare("SELECT state FROM idempotency_entries WHERE idem_key = 'cw-after-sale-1'").get();
      sc1Healed.close();
      assert.strictEqual(sc1HealedRow && sc1HealedRow.state, 'done', 'sidecar DB must be healed to done after crash recovery');

      // B2. Customer Payment / Receipt (creates payment + journal)
      const payBody = {
        paymentType: 'CUSTOMER_RECEIPT',
        customerId: custId,
        salesInvoiceId: recoveredSale.json.id,
        amount: 2500,
        date: today,
        paymentMethod: 'CASH',
        bankAccountId: bankId
      };
      await fireAndCrash('after_business_commit', 'POST', '/api/payments', 'cw-after-pay-1', payBody);
      const countsAfterPayCrash = readCounts();
      assert.strictEqual(countsAfterPayCrash.payments, countsAfterSaleCrash.payments + 1);

      token = await restartCleanAndLogin();
      const recoveredPay = await requestJson(hostSrv.baseUrl, 'POST', '/api/payments', {
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'cw-after-pay-1' },
        body: payBody
      });
      assert.ok(recoveredPay.status < 300, `payment recovery failed: ${recoveredPay.text}`);
      assert.strictEqual(recoveredPay.headers['x-idempotency-replayed'], 'true');
      const recPayId = recoveredPay.json && (recoveredPay.json.paymentId || recoveredPay.json.id);
      assert.ok(recPayId, `recovered payment must carry original paymentId: ${recoveredPay.text}`);
      assert.deepStrictEqual(readCounts(), countsAfterPayCrash, 'retried payment after crash-window MUST create ZERO duplicate payments or journals');

      // B3. Purchase Bill (creates bill + journal + stock increase)
      const billBody = {
        supplier_id: suppId,
        date: today,
        due_date: today,
        autoPost: true,
        lines: [{ product_id: prodId, description: 'Crash Tracked Item', quantity: 10, unit_cost: 500 }]
      };
      await fireAndCrash('after_business_commit', 'POST', '/api/purchases/bills', 'cw-after-bill-1', billBody);
      const countsAfterBillCrash = readCounts();
      assert.strictEqual(countsAfterBillCrash.bills, countsAfterPayCrash.bills + 1);
      assert.strictEqual(countsAfterBillCrash.stock, 100, 'stock committed atomically: 90 + 10 = 100');

      token = await restartCleanAndLogin();
      const recoveredBill = await requestJson(hostSrv.baseUrl, 'POST', '/api/purchases/bills', {
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'cw-after-bill-1' },
        body: billBody
      });
      assert.ok(recoveredBill.status < 300, `bill recovery failed: ${recoveredBill.text}`);
      assert.strictEqual(recoveredBill.headers['x-idempotency-replayed'], 'true');
      assert.ok(recoveredBill.json && recoveredBill.json.id);
      assert.deepStrictEqual(readCounts(), countsAfterBillCrash, 'retried bill after crash-window MUST create ZERO duplicate bills, journals, or stock movements');

      // B4. Inventory Adjustment (creates stock movement + journal)
      const adjBody = {
        date: today,
        reason: 'Crash window count',
        warehouseId: whId,
        lines: [{ productId: prodId, quantityChange: 5 }]
      };
      await fireAndCrash('after_business_commit', 'POST', '/api/inventory/adjustments', 'cw-after-adj-1', adjBody);
      const countsAfterAdjCrash = readCounts();
      assert.strictEqual(countsAfterAdjCrash.stock, 105, 'stock committed atomically: 100 + 5 = 105');

      token = await restartCleanAndLogin();
      const recoveredAdj = await requestJson(hostSrv.baseUrl, 'POST', '/api/inventory/adjustments', {
        headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': 'cw-after-adj-1' },
        body: adjBody
      });
      assert.ok(recoveredAdj.status < 300, `adjustment recovery failed: ${recoveredAdj.text}`);
      assert.strictEqual(recoveredAdj.headers['x-idempotency-replayed'], 'true');
      assert.deepStrictEqual(readCounts(), countsAfterAdjCrash, 'retried adjustment after crash-window MUST create ZERO duplicate stock movements or journals');

      // Verify full accounting integrity (balanced journals, reconciled stock) & untouched company schema
      const integrity = await requestJson(hostSrv.baseUrl, 'POST', '/api/system/integrity', {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(integrity.status, 200);
      assert.strictEqual(integrity.json.ok, true, `integrity failed: ${integrity.text}`);

      await hostSrv.stop();
    });

    await test('E6 (CHECK 2). Exhaustive TLS First-Time Trust, MITM Interception Refusal, Replaced Host Certificate & Anti-Downgrade Proof', async () => {
      const https = require('https');
      const tlsManager = require('../server/tlsManager');

      const hostDataDir = path.join(rootTmp, 'e6-host');
      const clientDataDir = path.join(rootTmp, 'e6-client');
      fs.mkdirSync(hostDataDir, { recursive: true });
      fs.mkdirSync(clientDataDir, { recursive: true });

      const hostDb = createValidCompanyDb(rootTmp, path.join(hostDataDir, 'e6.db'), { companyName: 'Verified TLS Host' });
      const hostPort = await getFreePort();
      const hostTlsPort = await getFreePort();
      const clientPort = await getFreePort();
      const mitmPort = await getFreePort();

      // Spin up a rogue MITM HTTPS server with an independent certificate and count every HTTP request it receives
      const mitmCert = tlsManager.generateSelfSignedCert({ commonName: 'Rogue MITM Proxy' });
      let mitmHttpRequests = 0;
      const mitmServer = https.createServer({
        key: mitmCert.keyPem,
        cert: mitmCert.certPem,
        minVersion: 'TLSv1.2'
      }, (req, res) => {
        mitmHttpRequests++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'healthy', appId: 'genesis-accounting', companyName: 'MITM Spoofed' }));
      });
      await new Promise((r) => mitmServer.listen(mitmPort, '127.0.0.1', r));

      let hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
      const clientSrv = await spawnServerProcess({ port: clientPort, dbPath: path.join(clientDataDir, 'c.db'), dataDir: clientDataDir });
      spawned.push(hostSrv, clientSrv);

      try {
        await setupAndLogin(hostSrv.baseUrl, { companyName: 'Verified TLS Host' });
        const lanOn = await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/network', {
          body: { allowLan: true, tlsPort: hostTlsPort }
        });
        assert.strictEqual(lanOn.status, 200);
        const hostFp = lanOn.json.certificate.fingerprint256;

        // 1) Admin obtains fingerprint directly from Host computer (/api/startup/state)
        const hostState = await requestJson(hostSrv.baseUrl, 'GET', '/api/startup/state');
        assert.strictEqual(hostState.status, 200);
        assert.strictEqual(hostState.json.hostNetwork.certificate.fingerprint256, hostFp);

        // 2) Untrusted first connection to legitimate Host is NEVER silently trusted
        const firstUntrusted = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
          body: { address: '127.0.0.1', port: hostTlsPort }
        });
        assert.strictEqual(firstUntrusted.status, 400);
        assert.strictEqual(firstUntrusted.json.code, 'TLS_UNTRUSTED_CERT');
        assert.strictEqual(firstUntrusted.json.requiresTrustConfirmation, true);
        assert.strictEqual(firstUntrusted.json.certificate.fingerprint256, hostFp);

        // 3) Intercepted first connection (MITM server):
        //    (a) Without fingerprint -> NEVER silently trusted, displays MITM fingerprint (which differs from Host!) with 0 HTTP bytes sent
        const mitmUntrusted = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
          body: { address: '127.0.0.1', port: mitmPort }
        });
        assert.strictEqual(mitmUntrusted.status, 400);
        assert.strictEqual(mitmUntrusted.json.code, 'TLS_UNTRUSTED_CERT');
        assert.strictEqual(mitmUntrusted.json.certificate.fingerprint256, mitmCert.fingerprint256);
        assert.notStrictEqual(mitmUntrusted.json.certificate.fingerprint256, hostFp);
        assert.strictEqual(mitmHttpRequests, 0, 'MITM server must receive ZERO HTTP bytes on untrusted first connect');

        //    (b) With Host's genuine fingerprint (incorrect for MITM) -> immediately refused with TLS_FINGERPRINT_MISMATCH & 0 HTTP bytes sent!
        const mitmMismatch = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
          body: { address: '127.0.0.1', port: mitmPort, expectedFingerprint: hostFp, trustCertificate: true }
        });
        assert.strictEqual(mitmMismatch.status, 400);
        assert.strictEqual(mitmMismatch.json.code, 'TLS_FINGERPRINT_MISMATCH');
        assert.strictEqual(mitmHttpRequests, 0, 'MITM server must receive ZERO HTTP bytes on fingerprint mismatch');

        // 4) Correct fingerprint -> verified, pinned & authenticated login succeeds over HTTPS!
        const goodConnect = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
          body: { address: '127.0.0.1', port: hostTlsPort, expectedFingerprint: hostFp, trustCertificate: true }
        });
        assert.strictEqual(goodConnect.status, 200);
        assert.strictEqual(goodConnect.json.encrypted, true);

        const loginOk = await requestJson(clientSrv.baseUrl, 'POST', '/api/auth/login', {
          body: { username: 'admin', password: 'AdminPassword#2026' }
        });
        assert.strictEqual(loginOk.status, 200);
        const token = loginOk.json.token;

        // 5) Attempted HTTP downgrade on a pinned HTTPS host -> unconditionally blocked with TLS_DOWNGRADE_BLOCKED!
        await requestJson(hostSrv.baseUrl, 'POST', '/api/startup/host/network', {
          body: { allowLan: true, allowInsecureHttpLan: true, tlsPort: hostTlsPort }
        });
        const downgradeRes = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
          body: { address: '127.0.0.1', port: hostPort, protocol: 'http:', allowInsecureHttp: true }
        });
        assert.strictEqual(downgradeRes.status, 400);
        assert.strictEqual(downgradeRes.json.code, 'TLS_DOWNGRADE_BLOCKED');

        // 6) Replaced Host certificate on disk + Host restart (simulating replaced server / disk cert swap!)
        await hostSrv.stop();
        const replacedCert = tlsManager.generateSelfSignedCert({ commonName: 'Replaced Host Identity' });
        const tlsDir = path.join(hostDataDir, 'tls');
        fs.writeFileSync(path.join(tlsDir, 'host-cert.pem'), replacedCert.certPem, 'utf8');
        fs.writeFileSync(path.join(tlsDir, 'host-key.pem'), replacedCert.keyPem, { encoding: 'utf8', mode: 0o600 });

        hostSrv = await spawnServerProcess({ port: hostPort, dbPath: hostDb, dataDir: hostDataDir });
        spawned.push(hostSrv);

        // Authenticated API call through Client proxy is IMMEDIATELY refused with 503 TLS_CERT_CHANGED!
        const proxyBlocked = await requestJson(clientSrv.baseUrl, 'GET', '/api/customers', {
          headers: { Authorization: `Bearer ${token}` }
        });
        assert.strictEqual(proxyBlocked.status, 503);
        assert.strictEqual(proxyBlocked.json.code, 'TLS_CERT_CHANGED');
        assert.strictEqual(proxyBlocked.json.pinnedFingerprint, hostFp);
        assert.strictEqual(proxyBlocked.json.presentedFingerprint, replacedCert.fingerprint256);

        // Reconnect attempt refuses silent trust and exposes both old & new fingerprints for admin verification
        const reconnectChanged = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
          body: { address: '127.0.0.1', port: hostTlsPort, trustCertificate: true }
        });
        assert.strictEqual(reconnectChanged.status, 400);
        assert.strictEqual(reconnectChanged.json.code, 'TLS_CERT_CHANGED');
        assert.strictEqual(reconnectChanged.json.pinnedFingerprint, hostFp);
        assert.strictEqual(reconnectChanged.json.certificate.fingerprint256, replacedCert.fingerprint256);

        // Explicit admin-confirmed approval of the replaced fingerprint succeeds cleanly
        const approveReplaced = await requestJson(clientSrv.baseUrl, 'POST', '/api/startup/client/connect', {
          body: {
            address: '127.0.0.1',
            port: hostTlsPort,
            expectedFingerprint: replacedCert.fingerprint256,
            trustChangedCertificate: true
          }
        });
        assert.strictEqual(approveReplaced.status, 200);
        assert.strictEqual(approveReplaced.json.connected, true);
      } finally {
        await new Promise((r) => mitmServer.close(r));
        await clientSrv.stop();
        await hostSrv.stop();
      }
    });

    await test('D3. Production JENESIS/genesis.db was never modified during Modification 4 tests', async () => {
      const prodDb = path.join(__dirname, '..', 'genesis.db');
      const sha256 = crypto.createHash('sha256').update(fs.readFileSync(prodDb)).digest('hex');
      assert.strictEqual(sha256, '5bf346ae06bb37e64aed7342a55683f38484a87eefc085301abbbfc5d644bf2b', 'JENESIS/genesis.db must remain untouched');
    });
  } finally {
    for (const s of spawned) {
      try { await s.stop(); } catch (_) {}
    }
    try { fs.rmSync(rootTmp, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`--- ${passed} passed, ${failed} failed ---\n`);
  process.exit(failed === 0 ? 0 : 1);
})();
