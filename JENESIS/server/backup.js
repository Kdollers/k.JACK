'use strict';
/**
 * Company backup export, dry-run inspection, restore, and verified SQLite snapshot utilities.
 *
 * POLICY (Requirement 7 — Complete Multi-Company & v10 Backup, Restore & Disaster Recovery):
 *  - Format v3 covers ALL 44 company-scoped business & configuration tables (accounting,
 *    multi-currency & FX revaluations, sales, purchases, banking & cash sessions,
 *    multi-warehouse inventory & FIFO layers, goods receipts, stock transfers,
 *    and printing profiles, company logos & custom document templates).
 *  - Backward compatible with Format v2 backups (28 tables from JENESIS 1.0.3):
 *    validates their SHA-256 checksum & journal balance, preserves standalone company
 *    configuration (warehouses, currencies, exchange rates, printing assets), clears
 *    dependent v3 transactional tables to avoid stale FKs, and restores all 28 v2 tables.
 *  - A backup NEVER contains user accounts, password hashes, sessions, user permissions,
 *    user app access, or audit logs. Restoring therefore never downgrades credentials,
 *    changes roles/permissions, or rewrites audit history.
 *  - Export requires backup:export. Inspection & restore require backup:restore.
 *    Restore additionally requires current Admin password re-entry and typed "RESTORE".
 *  - Before any restore write, a transaction-safe SQLite VACUUM INTO safety copy is
 *    created via a dedicated read-only connection (safe even when X-Idempotency-Key holds
 *    an open transaction on the main db handle) and verified with PRAGMA integrity_check.
 *  - The entire logical restore executes in one atomic SQLite transaction scoped strictly
 *    to companyId; unrelated companies in the same database are never modified.
 *  - On successful restore, sessions bound to the restored company are revoked (including
 *    the restoring Admin's session) without disrupting sessions on unrelated companies.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const FORMAT_VERSION = 3;
const LEGACY_FORMAT_VERSION = 2;
const SUPPORTED_FORMAT_VERSIONS = new Set([LEGACY_FORMAT_VERSION, FORMAT_VERSION]);

/**
 * Legacy Format v2 table list (28 tables, JENESIS 1.0.3).
 * Preserved verbatim for backward-compatible validation and restoration of v1.0.3 backups.
 */
const LEGACY_V2_TABLES = [
  { name: 'accounts', parent: null },
  { name: 'tax_rates', parent: null },
  { name: 'bank_accounts', parent: null },
  { name: 'customers', parent: null },
  { name: 'suppliers', parent: null },
  { name: 'products', parent: null },
  { name: 'journal_entries', parent: null },
  { name: 'journal_entry_lines', parent: { table: 'journal_entries', key: 'journal_entry_id' } },
  { name: 'sales_quotes', parent: null },
  { name: 'sales_quote_lines', parent: { table: 'sales_quotes', key: 'quote_id' } },
  { name: 'sales_orders', parent: null },
  { name: 'sales_order_lines', parent: { table: 'sales_orders', key: 'order_id' } },
  { name: 'sales_invoices', parent: null },
  { name: 'sales_invoice_lines', parent: { table: 'sales_invoices', key: 'invoice_id' } },
  { name: 'credit_notes', parent: null },
  { name: 'credit_note_lines', parent: { table: 'credit_notes', key: 'credit_note_id' } },
  { name: 'purchase_orders', parent: null },
  { name: 'purchase_order_lines', parent: { table: 'purchase_orders', key: 'po_id' } },
  { name: 'purchase_invoices', parent: null },
  { name: 'purchase_invoice_lines', parent: { table: 'purchase_invoices', key: 'bill_id' } },
  { name: 'purchase_returns', parent: null },
  { name: 'purchase_return_lines', parent: { table: 'purchase_returns', key: 'return_id' } },
  { name: 'payments', parent: null },
  { name: 'inventory_movements', parent: null },
  { name: 'stock_adjustments', parent: null },
  { name: 'stock_adjustment_lines', parent: { table: 'stock_adjustments', key: 'adjustment_id' } },
  { name: 'physical_inventory_counts', parent: null },
  { name: 'physical_inventory_lines', parent: { table: 'physical_inventory_counts', key: 'count_id' } }
];
const LEGACY_V2_TABLE_NAMES = new Set(LEGACY_V2_TABLES.map((t) => t.name));

/**
 * Complete Format v3 company-scoped tables (44 tables) in strict parent-before-child
 * foreign-key order. Restore inserts in this order and deletes in reverse order.
 */
const TABLES = [
  // Core Accounting, Tax, Multi-Currency & Master Configuration
  { name: 'accounts', parent: null, group: 'accounting' },
  { name: 'tax_rates', parent: null, group: 'accounting' },
  { name: 'currencies', parent: null, group: 'currencies' },
  { name: 'exchange_rates', parent: null, group: 'currencies' },
  { name: 'warehouses', parent: null, group: 'inventory' },
  { name: 'bank_accounts', parent: null, group: 'banking' },
  { name: 'customers', parent: null, group: 'sales' },
  { name: 'suppliers', parent: null, group: 'purchases' },
  { name: 'products', parent: null, group: 'inventory' },
  { name: 'stock_levels', parent: { table: 'warehouses', key: 'warehouse_id' }, orderBy: 't.warehouse_id, t.product_id', group: 'inventory' },
  { name: 'fifo_stock_layers', parent: null, group: 'inventory' },

  // General Ledger & FX Revaluations
  { name: 'journal_entries', parent: null, group: 'accounting' },
  { name: 'journal_entry_lines', parent: { table: 'journal_entries', key: 'journal_entry_id' }, group: 'accounting' },
  { name: 'fx_revaluations', parent: null, group: 'currencies' },
  { name: 'fx_revaluation_lines', parent: { table: 'fx_revaluations', key: 'revaluation_id' }, group: 'currencies' },

  // Sales Documents
  { name: 'sales_quotes', parent: null, group: 'sales' },
  { name: 'sales_quote_lines', parent: { table: 'sales_quotes', key: 'quote_id' }, group: 'sales' },
  { name: 'sales_orders', parent: null, group: 'sales' },
  { name: 'sales_order_lines', parent: { table: 'sales_orders', key: 'order_id' }, group: 'sales' },
  { name: 'sales_invoices', parent: null, group: 'sales' },
  { name: 'sales_invoice_lines', parent: { table: 'sales_invoices', key: 'invoice_id' }, group: 'sales' },
  { name: 'credit_notes', parent: null, group: 'sales' },
  { name: 'credit_note_lines', parent: { table: 'credit_notes', key: 'credit_note_id' }, group: 'sales' },

  // Purchasing & Goods Receipts (goods_receipts precedes purchase_invoices due to FK)
  { name: 'purchase_orders', parent: null, group: 'purchases' },
  { name: 'purchase_order_lines', parent: { table: 'purchase_orders', key: 'po_id' }, group: 'purchases' },
  { name: 'goods_receipts', parent: null, group: 'purchases' },
  { name: 'goods_receipt_lines', parent: { table: 'goods_receipts', key: 'receipt_id' }, group: 'purchases' },
  { name: 'purchase_invoices', parent: null, group: 'purchases' },
  { name: 'purchase_invoice_lines', parent: { table: 'purchase_invoices', key: 'bill_id' }, group: 'purchases' },
  { name: 'purchase_returns', parent: null, group: 'purchases' },
  { name: 'purchase_return_lines', parent: { table: 'purchase_returns', key: 'return_id' }, group: 'purchases' },

  // Payments & Cash Management
  { name: 'payments', parent: null, group: 'banking' },
  { name: 'cash_sessions', parent: null, group: 'banking' },
  { name: 'cash_count_lines', parent: { table: 'cash_sessions', key: 'session_id' }, group: 'banking' },

  // Inventory Operations
  { name: 'inventory_movements', parent: null, group: 'inventory' },
  { name: 'stock_adjustments', parent: null, group: 'inventory' },
  { name: 'stock_adjustment_lines', parent: { table: 'stock_adjustments', key: 'adjustment_id' }, group: 'inventory' },
  { name: 'stock_transfers', parent: null, group: 'inventory' },
  { name: 'stock_transfer_lines', parent: { table: 'stock_transfers', key: 'transfer_id' }, group: 'inventory' },
  { name: 'physical_inventory_counts', parent: null, group: 'inventory' },
  { name: 'physical_inventory_lines', parent: { table: 'physical_inventory_counts', key: 'count_id' }, group: 'inventory' },

  // Printing Profiles, Company Logos & Document Templates
  { name: 'printing_profiles', parent: null, orderBy: 'profile_id', group: 'printing' },
  { name: 'printing_logos', parent: null, orderBy: 'profile_id', group: 'printing' },
  { name: 'document_templates', parent: null, group: 'printing' }
];
const TABLE_NAMES = new Set(TABLES.map((t) => t.name));

/**
 * Standalone company configuration tables preserved when restoring a legacy Format v2
 * backup (they only depend on companies.id, and warehouses must remain so v2 sales_invoices
 * and inventory_movements warehouse_id references remain valid).
 */
const V2_PRESERVED_CONFIG_TABLES = new Set([
  'currencies',
  'exchange_rates',
  'warehouses',
  'printing_profiles',
  'printing_logos',
  'document_templates'
]);

/**
 * Transactional v3 tables not present in Format v2 backups. Cleared during a v2 restore
 * so stale rows referencing pre-restore journals/POs/products/bank accounts cannot break FKs.
 */
const V2_CLEARED_DEPENDENT_TABLES = TABLES.filter(
  (t) => !LEGACY_V2_TABLE_NAMES.has(t.name) && !V2_PRESERVED_CONFIG_TABLES.has(t.name)
);

/** Tables that MUST NEVER be exported or overwritten by logical company backups. */
const EXCLUDED_SECURITY_TABLES = [
  'users',
  'sessions',
  'user_permissions',
  'user_app_access',
  'audit_logs'
];

const BALANCE_TOLERANCE = 0.005;

/** JSON with sorted keys, so the checksum does not depend on property order. */
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function checksumOf(data) {
  return crypto.createHash('sha256').update(stableStringify(data)).digest('hex');
}

function tableExists(db, tableName) {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName);
  return Boolean(row);
}

/** Selects the rows of one table that belong to the company. */
function selectRows(db, table, companyId) {
  if (!tableExists(db, table.name)) return [];
  if (table.parent === null) {
    const orderClause = table.orderBy || 'id';
    return db.prepare(`SELECT * FROM ${table.name} WHERE company_id = ? ORDER BY ${orderClause}`).all(companyId);
  }
  const p = table.parent;
  const orderClause = table.orderBy || 't.id';
  return db.prepare(
    `SELECT t.* FROM ${table.name} t WHERE t.${p.key} IN (SELECT id FROM ${p.table} WHERE company_id = ?) ORDER BY ${orderClause}`
  ).all(companyId);
}

/** Builds a Format v3 backup document for one company (all 44 tables). Pure read. */
function buildBackup(db, companyId, { genesisVersion, exportedAt = new Date().toISOString() } = {}) {
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!company) throw new Error('Company not found');
  const tables = {};
  for (const t of TABLES) tables[t.name] = selectRows(db, t, companyId);
  const data = { company, tables };
  return {
    formatVersion: FORMAT_VERSION,
    genesisVersion,
    exportedAt,
    companyId,
    tableCount: TABLES.length,
    rowCounts: Object.fromEntries(TABLES.map((t) => [t.name, tables[t.name].length])),
    checksum: checksumOf(data),
    data
  };
}

function expectedTablesForVersion(formatVersion) {
  return formatVersion === LEGACY_FORMAT_VERSION ? LEGACY_V2_TABLES : TABLES;
}

/**
 * Validates a Format v3 or backward-compatible Format v2 backup document.
 * Returns exact { ok: true } on success, or { ok: false, code, error } on refusal.
 * Pure: never touches the database.
 */
function validateBackup(doc, expectedCompanyId) {
  const fail = (code, error) => ({ ok: false, code, error });
  if (!doc || typeof doc !== 'object') return fail('BACKUP_INVALID', 'The backup file is not a valid JENESIS backup.');
  if (!SUPPORTED_FORMAT_VERSIONS.has(doc.formatVersion)) {
    return fail(
      'BACKUP_FORMAT_UNSUPPORTED',
      'This backup was made by an unsupported earlier version of JENESIS and cannot be restored safely, because it does not contain a verifiable table set. Export a new backup from the current version.'
    );
  }
  if (!doc.data || typeof doc.data !== 'object' || !doc.data.tables || typeof doc.data.tables !== 'object' || !doc.data.company) {
    return fail('BACKUP_INVALID', 'The backup file is incomplete.');
  }
  if (checksumOf(doc.data) !== doc.checksum) {
    return fail('BACKUP_CHECKSUM_MISMATCH', 'The backup file has been changed or is damaged (checksum mismatch). Nothing was restored.');
  }
  if (doc.companyId !== expectedCompanyId || doc.data.company.id !== expectedCompanyId) {
    return fail('BACKUP_COMPANY_MISMATCH', 'This backup belongs to a different company. Restore it only into the company it was taken from.');
  }

  const expectedTables = expectedTablesForVersion(doc.formatVersion);
  const allowedNames = new Set(expectedTables.map((t) => t.name));

  for (const name of Object.keys(doc.data.tables)) {
    if (EXCLUDED_SECURITY_TABLES.includes(name)) {
      return fail('BACKUP_INVALID', `The backup contains a disallowed security table: ${name}.`);
    }
    if (!allowedNames.has(name)) {
      return fail('BACKUP_INVALID', `The backup contains an unknown table for format v${doc.formatVersion}: ${name}.`);
    }
  }
  for (const t of expectedTables) {
    const rows = doc.data.tables[t.name];
    if (!Array.isArray(rows)) return fail('BACKUP_INVALID', `The backup is missing table ${t.name}.`);
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return fail('BACKUP_INVALID', `Invalid row in ${t.name}.`);
      // Enforce strict company isolation on every direct company-scoped row
      if (t.parent === null && row.company_id !== undefined && row.company_id !== null && row.company_id !== expectedCompanyId) {
        return fail('BACKUP_COMPANY_MISMATCH', `Table ${t.name} contains a row belonging to a different company.`);
      }
    }
  }

  // Each journal entry must balance on its own, before anything is written.
  const sums = new Map();
  for (const line of doc.data.tables.journal_entry_lines) {
    const s = sums.get(line.journal_entry_id) || { d: 0, c: 0 };
    s.d += Number(line.debit) || 0;
    s.c += Number(line.credit) || 0;
    sums.set(line.journal_entry_id, s);
  }
  for (const [entryId, s] of sums) {
    if (Math.abs(s.d - s.c) > BALANCE_TOLERANCE) {
      return fail('BACKUP_UNBALANCED', `Journal entry ${entryId} is not balanced in the backup. Nothing was restored.`);
    }
  }
  return { ok: true };
}

/**
 * Pure read-only dry-run inspection of a backup file before restore confirmation.
 * Returns structured metadata, table group counts, warnings, and validation verdict.
 */
function inspectBackup(doc, expectedCompanyId, db = null) {
  const validation = validateBackup(doc, expectedCompanyId);
  const rawFormat = doc && typeof doc === 'object' ? doc.formatVersion : null;
  const isLegacyV2 = rawFormat === LEGACY_FORMAT_VERSION;
  const company = doc && doc.data && doc.data.company ? doc.data.company : null;
  const tables = doc && doc.data && doc.data.tables && typeof doc.data.tables === 'object' ? doc.data.tables : {};
  const checksumValid = Boolean(doc && doc.data && typeof doc.checksum === 'string' && checksumOf(doc.data) === doc.checksum);
  const companyMatches = Boolean(doc && company && doc.companyId === expectedCompanyId && company.id === expectedCompanyId);

  const rowCounts = {};
  const groupCounts = {
    accounting: 0,
    currencies: 0,
    sales: 0,
    purchases: 0,
    banking: 0,
    inventory: 0,
    printing: 0
  };
  let totalRows = 0;
  for (const t of TABLES) {
    if (Array.isArray(tables[t.name])) {
      const count = tables[t.name].length;
      rowCounts[t.name] = count;
      totalRows += count;
      if (t.group && groupCounts[t.group] !== undefined) {
        groupCounts[t.group] += count;
      }
    }
  }

  const warnings = [];
  if (validation.ok && isLegacyV2) {
    warnings.push({
      code: 'LEGACY_V2_FORMAT',
      message: 'Legacy Format v2 backup (28 tables from JENESIS 1.0.3). Existing company currencies, exchange rates, warehouses, and printing profiles/logos/templates will be preserved; v3 transactional extensions (FX revaluations, goods receipts, stock transfers, cash sessions) are not included in v2 files.'
    });
  }

  let currentCompanyName = null;
  if (db && expectedCompanyId) {
    try {
      const cur = db.prepare('SELECT name FROM companies WHERE id = ?').get(expectedCompanyId);
      currentCompanyName = cur ? cur.name : null;
    } catch (_) { /* ignore */ }
  }

  return {
    ok: validation.ok,
    code: validation.ok ? 'OK' : validation.code,
    error: validation.ok ? null : validation.error,
    formatVersion: rawFormat,
    supportedCurrentVersion: FORMAT_VERSION,
    isLegacyV2,
    genesisVersion: (doc && doc.genesisVersion) || null,
    exportedAt: (doc && doc.exportedAt) || null,
    checksumValid,
    companyMatches,
    companyId: (doc && doc.companyId) || null,
    companyName: (company && company.name) || null,
    currentCompanyName,
    currencyCode: (company && company.currency_code) || null,
    tablesIncluded: Object.keys(rowCounts).length,
    totalFormatV3Tables: TABLES.length,
    totalRows,
    journalEntries: rowCounts.journal_entries || 0,
    rowCounts,
    groupCounts,
    warnings,
    securityPolicy: {
      excludesCredentials: true,
      excludesAuditLogs: true,
      excludedTables: EXCLUDED_SECURITY_TABLES,
      sessionRevocationScope: 'COMPANY_ONLY'
    }
  };
}

function tableColumns(db, name) {
  return new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name));
}

/** Copies the given rows into an insert for `tableName`, keeping only known columns. */
function insertRows(db, tableName, rows, columns) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  const known = [...columns];
  const cols = known.filter((c) => rows.some((r) => r[c] !== undefined));
  if (cols.length === 0) return 0;
  const stmt = db.prepare(`INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  for (const row of rows) stmt.run(cols.map((c) => (row[c] === undefined ? null : row[c])));
  return rows.length;
}

function deleteCompanyRows(db, table, companyId) {
  if (!tableExists(db, table.name)) return;
  if (table.parent === null) {
    db.prepare(`DELETE FROM ${table.name} WHERE company_id = ?`).run(companyId);
  } else {
    const p = table.parent;
    db.prepare(
      `DELETE FROM ${table.name} WHERE ${p.key} IN (SELECT id FROM ${p.table} WHERE company_id = ?)`
    ).run(companyId);
  }
}

/**
 * Replaces the target company's business data with a validated Format v3 or v2 backup.
 * Runs in one atomic SQLite transaction scoped strictly to `companyId`.
 * Other companies, users, sessions, permissions, app access, and audit logs are untouched.
 */
function restoreBackup(db, companyId, doc) {
  const isLegacyV2 = doc.formatVersion === LEGACY_FORMAT_VERSION;
  const activeTables = isLegacyV2 ? LEGACY_V2_TABLES : TABLES;
  const restored = {};

  db.transaction(() => {
    db.pragma('defer_foreign_keys = ON');

    // 1. Delete children before parents (strictly scoped to companyId).
    if (isLegacyV2) {
      // Clear v3 transactional dependents first so they cannot orphan FKs against deleted v2 rows.
      for (const t of [...V2_CLEARED_DEPENDENT_TABLES].reverse()) {
        deleteCompanyRows(db, t, companyId);
      }
      for (const t of [...LEGACY_V2_TABLES].reverse()) {
        deleteCompanyRows(db, t, companyId);
      }
    } else {
      for (const t of [...TABLES].reverse()) {
        deleteCompanyRows(db, t, companyId);
      }
    }

    // 2. Restore company settings row (same company id only; never change id or status to invalid).
    const companyCols = tableColumns(db, 'companies');
    const updates = Object.keys(doc.data.company).filter((c) => c !== 'id' && companyCols.has(c));
    if (updates.length) {
      db.prepare(`UPDATE companies SET ${updates.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...updates.map((c) => doc.data.company[c] ?? null), companyId);
    }

    // 3. Re-insert rows in parent-before-child order.
    for (const t of activeTables) {
      if (!tableExists(db, t.name)) {
        restored[t.name] = 0;
        continue;
      }
      restored[t.name] = insertRows(db, t.name, doc.data.tables[t.name], tableColumns(db, t.name));
    }

    // 4. Verify database-wide foreign key integrity.
    const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
    if (fkErrors.length > 0) {
      throw Object.assign(
        new Error(`Foreign key check failed after restore (${fkErrors.length} problems). Nothing was restored.`),
        { code: 'BACKUP_FK_FAILED' }
      );
    }

    // 5. Post-restore: the restored company's ledger must balance as a whole.
    const tb = db.prepare(`
      SELECT COALESCE(SUM(jel.debit), 0) AS d, COALESCE(SUM(jel.credit), 0) AS c
      FROM journal_entry_lines jel JOIN journal_entries je ON jel.journal_entry_id = je.id
      WHERE je.company_id = ?
    `).get(companyId);
    if (Math.abs(tb.d - tb.c) > BALANCE_TOLERANCE) {
      throw Object.assign(
        new Error('The restored ledger does not balance. Nothing was restored.'),
        { code: 'BACKUP_UNBALANCED' }
      );
    }
  })();

  return restored;
}

/**
 * Verifies a SQLite database snapshot file read-only via PRAGMA integrity_check
 * and foreign_key_check, returning health metadata and SHA-256 digest.
 */
function verifySnapshotFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, code: 'SNAPSHOT_NOT_FOUND', error: 'Backup snapshot file does not exist.' };
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) {
    return { ok: false, code: 'SNAPSHOT_EMPTY', error: 'Backup snapshot file is empty or unreadable.' };
  }

  let conn = null;
  try {
    conn = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrityRows = conn.pragma('integrity_check');
    const integrityText = integrityRows.map((r) => r.integrity_check).join('; ');
    const integrityOk = integrityRows.length === 1 && integrityRows[0].integrity_check === 'ok';

    const fkViolations = conn.pragma('foreign_key_check').length;

    let schemaVersion = 0;
    try {
      const sv = conn.prepare('SELECT MAX(version) AS v FROM schema_migrations').get();
      schemaVersion = Number(sv && sv.v) || 0;
    } catch (_) { /* pre-migration snapshot */ }

    let companyCount = 0;
    try {
      const cc = conn.prepare('SELECT COUNT(*) AS c FROM companies').get();
      companyCount = Number(cc && cc.c) || 0;
    } catch (_) { /* ignore */ }

    let journalEntries = 0;
    try {
      const je = conn.prepare('SELECT COUNT(*) AS c FROM journal_entries').get();
      journalEntries = Number(je && je.c) || 0;
    } catch (_) { /* ignore */ }

    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

    return {
      ok: integrityOk && fkViolations === 0,
      fileIntegrityOk: integrityOk,
      code: integrityOk && fkViolations === 0 ? 'OK' : (integrityOk ? 'SNAPSHOT_FK_VIOLATIONS' : 'SNAPSHOT_INTEGRITY_FAILED'),
      error: integrityOk && fkViolations === 0
        ? null
        : `Snapshot integrity check reported issues (${integrityText}; FK violations: ${fkViolations}).`,
      fileName: path.basename(filePath),
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      integrity: integrityText,
      foreignKeyViolations: fkViolations,
      schemaVersion,
      companyCount,
      journalEntries,
      sha256,
      checkedAt: new Date().toISOString()
    };
  } catch (err) {
    return {
      ok: false,
      fileIntegrityOk: false,
      code: 'SNAPSHOT_CORRUPT',
      error: `Backup snapshot could not be opened as a valid SQLite database: ${err.message}`,
      fileName: path.basename(filePath),
      size: stat.size,
      checkedAt: new Date().toISOString()
    };
  } finally {
    if (conn) {
      try { conn.close(); } catch (_) { /* ignore */ }
    }
  }
}

/**
 * Writes a transaction-safe, self-contained SQLite snapshot copy using a dedicated
 * read-only connection and `VACUUM INTO`, then verifies it with PRAGMA integrity_check.
 *
 * Opening a separate read-only connection guarantees this NEVER fails with
 * "cannot VACUUM from within a transaction" or "database table is locked" even when
 * the main `db` handle is inside an active X-Idempotency-Key transaction.
 */
function verifiedCopy(db, sourcePath, backupDir, label) {
  if (!sourcePath || sourcePath === ':memory:') {
    throw new Error('Cannot create a file backup of an in-memory database.');
  }
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const unique = crypto.randomBytes(3).toString('hex');
  const target = path.join(backupDir, `${label}-${stamp}-${unique}.db`);
  const escapedTarget = target.replace(/'/g, "''");

  let snapConn = null;
  try {
    // Only checkpoint on the main db if it is NOT currently inside a transaction.
    if (db && !db.inTransaction) {
      try { db.pragma('wal_checkpoint(PASSIVE)'); } catch (_) { /* ignore */ }
    }
    snapConn = new Database(sourcePath, { readonly: true, fileMustExist: true });
    snapConn.exec(`VACUUM INTO '${escapedTarget}'`);
  } catch (err) {
    try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch (_) { /* ignore */ }
    throw new Error(`The safety copy could not be created (${err.message}). Nothing was restored.`);
  } finally {
    if (snapConn) {
      try { snapConn.close(); } catch (_) { /* ignore */ }
    }
  }

  const verified = verifySnapshotFile(target);
  if (!verified.fileIntegrityOk) {
    try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch (_) { /* ignore */ }
    throw new Error(`The safety copy failed integrity verification (${verified.error}). Nothing was restored.`);
  }
  return target;
}

module.exports = {
  FORMAT_VERSION,
  LEGACY_FORMAT_VERSION,
  SUPPORTED_FORMAT_VERSIONS,
  LEGACY_V2_TABLES,
  TABLES,
  V2_PRESERVED_CONFIG_TABLES,
  EXCLUDED_SECURITY_TABLES,
  stableStringify,
  checksumOf,
  buildBackup,
  validateBackup,
  inspectBackup,
  restoreBackup,
  verifySnapshotFile,
  verifiedCopy
};
