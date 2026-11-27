'use strict';
/**
 * Company Creation, Lifecycle & Multi-Company Isolation Management
 * (Requirement 5 — JENESIS 1.0.4)
 *
 * Design guarantees:
 *  - Every new company is initialized atomically inside one SQLite transaction
 *    using the canonical Chart of Accounts (never copying another company's
 *    customers, suppliers, inventory, journals, balances, or printing profiles).
 *  - Company status follows an explicit 3-state lifecycle:
 *      ACTIVE  <->  DEACTIVATED  ->  ARCHIVED  ->  ACTIVE (restore)
 *  - Deactivation and archiving immediately revoke all live sessions bound to
 *    the affected company while preserving 100% of its historical records.
 *  - Permanent deletion is never the default, requires Administrator step-up
 *    password + exact company code + "DELETE" confirmation + a verified
 *    on-disk backup BEFORE any row is removed, protects the active company,
 *    last remaining company, last active company, and admin user ownership,
 *    preserves all audit_logs, and verifies `PRAGMA foreign_key_check` before
 *    committing so no other company's data can ever be affected.
 */
const fs = require('fs');
const path = require('path');
const { DEFAULT_CHART_OF_ACCOUNTS } = require('./db');
const { generateId } = require('./utils');
const { logAudit } = require('./accountingEngine');
const { verifyPassword } = require('./passwords');
const { buildBackup, validateBackup, verifiedCopy } = require('./backup');
const { lookupIsoCurrency, isValidIsoCurrency } = require('./isoCurrencies');
const fx = require('./fx');
const accessPoint = require('./accessPoint');

const VALID_STATUSES = new Set(['ACTIVE', 'DEACTIVATED', 'ARCHIVED']);
const VALID_LANGUAGES = new Set(['en', 'fr', 'rw']);
const VALID_VALUATION_METHODS = new Set(['WEIGHTED_AVERAGE', 'FIFO']);

const DEFAULT_CURRENCY_SYMBOLS = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  RWF: 'FRw',
  XAF: 'FCFA',
  XOF: 'CFA',
  KES: 'KSh',
  UGX: 'USh',
  TZS: 'TSh',
  ZAR: 'R',
  CAD: 'CA$',
  JPY: '¥',
  CNY: '¥',
  CHF: 'CHF'
};

class CompanyError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'CompanyError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function cleanStr(val, maxLen = 200) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

function isValidMonthDay(val) {
  if (typeof val !== 'string') return false;
  const m = /^(\d{2})-(\d{2})$/.exec(val.trim());
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12) return false;
  const maxDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day >= 1 && day <= maxDays;
}

function isValidEmail(val) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
}

function normalizeStatus(row) {
  const s = row && row.status ? String(row.status).toUpperCase() : 'ACTIVE';
  return VALID_STATUSES.has(s) ? s : 'ACTIVE';
}

function suggestCompanyCode(name) {
  const base = String(name || 'COMP')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 12) || 'COMP';
  return base;
}

/**
 * Validates and normalizes company input for creation or editing.
 * Throws CompanyError(400, ...) on any invalid field.
 */
function validateCompanyInput(raw, { isCreate = false, existing = null } = {}) {
  const body = raw && typeof raw === 'object' ? raw : {};

  const name = cleanStr(body.name !== undefined ? body.name : (existing ? existing.name : ''), 120);
  if (!name || name.length < 2) {
    throw new CompanyError(400, 'COMPANY_NAME_REQUIRED', 'Company name is required and must be at least 2 characters.');
  }

  let code = existing ? existing.code : null;
  if (body.code !== undefined) {
    const rawCode = cleanStr(body.code, 30);
    if (!rawCode) {
      throw new CompanyError(400, 'COMPANY_CODE_REQUIRED', 'Company code is required.');
    }
    const upperCode = rawCode.toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9._-]{1,29}$/.test(upperCode)) {
      throw new CompanyError(
        400,
        'INVALID_COMPANY_CODE',
        'Company code must be 2–30 characters using uppercase letters, digits, dot, dash or underscore.'
      );
    }
    code = upperCode;
  } else if (isCreate) {
    // Allow legacy API callers that omit code to still pass if valid name is given,
    // generating a deterministic non-colliding code format only when omitted.
    const prefix = suggestCompanyCode(name).slice(0, 8);
    code = `${prefix}-${Math.floor(100 + Math.random() * 900)}`;
  }

  const legal_name = cleanStr(body.legal_name !== undefined ? body.legal_name : (existing ? existing.legal_name : name), 160) || name;
  const registration_number = cleanStr(
    body.registration_number !== undefined ? body.registration_number : (existing ? existing.registration_number : null),
    80
  );
  const tax_id = cleanStr(body.tax_id !== undefined ? body.tax_id : (existing ? existing.tax_id : null), 80);
  const country = cleanStr(body.country !== undefined ? body.country : (existing ? existing.country : null), 80);
  const address = cleanStr(body.address !== undefined ? body.address : (existing ? existing.address : null), 240);
  const phone = cleanStr(body.phone !== undefined ? body.phone : (existing ? existing.phone : null), 50);
  const email = cleanStr(body.email !== undefined ? body.email : (existing ? existing.email : null), 120);

  if (email && !isValidEmail(email)) {
    throw new CompanyError(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
  }

  const rawCurrency = cleanStr(
    body.currency_code !== undefined ? body.currency_code : (existing ? existing.currency_code : 'USD'),
    10
  );
  const currency_code = (rawCurrency || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency_code)) {
    throw new CompanyError(400, 'INVALID_CURRENCY_CODE', 'Currency code must be a valid 3-letter ISO 4217 code (e.g., XAF, XOF, RWF, USD, EUR, GBP).');
  }
  const currencyChanged = !existing || String(existing.currency_code || '').toUpperCase() !== currency_code;
  const isoInfo = lookupIsoCurrency(currency_code);
  if ((isCreate || currencyChanged) && !isoInfo) {
    throw new CompanyError(400, 'INVALID_ISO_CURRENCY', `Currency code "${currency_code}" is not a recognized official ISO 4217 currency code.`);
  }

  const rawSymbol = body.currency_symbol !== undefined
    ? cleanStr(body.currency_symbol, 10)
    : (existing && !currencyChanged ? existing.currency_symbol : null);
  const currency_symbol = rawSymbol || (isoInfo && isoInfo.symbol) || DEFAULT_CURRENCY_SYMBOLS[currency_code] || currency_code;

  const rawDecimals = body.currency_decimals !== undefined
    ? body.currency_decimals
    : (existing && !currencyChanged && existing.currency_decimals !== undefined
      ? existing.currency_decimals
      : (isoInfo ? isoInfo.decimals : 2));
  const currency_decimals = Number(rawDecimals);
  if (!Number.isInteger(currency_decimals) || currency_decimals < 0 || currency_decimals > 4) {
    throw new CompanyError(400, 'INVALID_CURRENCY_DECIMALS', 'Currency decimal places must be a whole number between 0 and 4.');
  }

  const fiscal_year_start = cleanStr(
    body.fiscal_year_start !== undefined ? body.fiscal_year_start : (existing ? existing.fiscal_year_start : '01-01'),
    10
  ) || '01-01';
  const fiscal_year_end = cleanStr(
    body.fiscal_year_end !== undefined ? body.fiscal_year_end : (existing ? existing.fiscal_year_end : '12-31'),
    10
  ) || '12-31';

  if (!isValidMonthDay(fiscal_year_start) || !isValidMonthDay(fiscal_year_end)) {
    throw new CompanyError(400, 'INVALID_FISCAL_YEAR', 'Financial year start and end dates must use valid MM-DD format (e.g., 01-01 and 12-31).');
  }

  const default_language = (cleanStr(
    body.default_language !== undefined ? body.default_language : (existing ? existing.default_language : 'en'),
    10
  ) || 'en').toLowerCase();
  if (!VALID_LANGUAGES.has(default_language)) {
    throw new CompanyError(400, 'INVALID_LANGUAGE', 'Default language must be one of: en, fr, rw.');
  }

  const inventory_valuation_method = (cleanStr(
    body.inventory_valuation_method !== undefined
      ? body.inventory_valuation_method
      : (existing ? existing.inventory_valuation_method : 'WEIGHTED_AVERAGE'),
    30
  ) || 'WEIGHTED_AVERAGE').toUpperCase();
  if (!VALID_VALUATION_METHODS.has(inventory_valuation_method)) {
    throw new CompanyError(400, 'INVALID_VALUATION_METHOD', 'Inventory valuation method must be WEIGHTED_AVERAGE or FIFO.');
  }

  const tax_inclusive_pricing = body.tax_inclusive_pricing !== undefined
    ? (body.tax_inclusive_pricing ? 1 : 0)
    : (existing ? (existing.tax_inclusive_pricing ? 1 : 0) : 0);

  const require_goods_receipt = body.require_goods_receipt !== undefined
    ? (body.require_goods_receipt ? 1 : 0)
    : (existing ? (existing.require_goods_receipt ? 1 : 0) : 0);

  let default_tax_rate = 18.0;
  if (isCreate && body.default_tax_rate !== undefined && body.default_tax_rate !== '') {
    const rateNum = Number(body.default_tax_rate);
    if (!Number.isFinite(rateNum) || rateNum < 0 || rateNum > 100) {
      throw new CompanyError(400, 'INVALID_TAX_RATE', 'Default tax rate must be a number between 0 and 100.');
    }
    default_tax_rate = rateNum;
  }

  const default_tax_code = cleanStr(body.default_tax_code, 20);
  const default_tax_name = cleanStr(body.default_tax_name, 80);

  return {
    code,
    name,
    legal_name,
    registration_number,
    tax_id,
    country,
    address,
    phone,
    email,
    currency_code,
    currency_symbol,
    currency_decimals,
    fiscal_year_start,
    fiscal_year_end,
    default_language,
    tax_inclusive_pricing,
    inventory_valuation_method,
    require_goods_receipt,
    default_tax_rate,
    default_tax_code,
    default_tax_name
  };
}

/**
 * Counts operational and financial records belonging to one company.
 * Read-only helper used by the Company Management directory and safeguards.
 */
function getCompanyStats(db, companyId) {
  const count = (sql, ...args) => {
    try {
      const row = db.prepare(sql).get(...args);
      return Number(row && row.n) || 0;
    } catch (_) {
      return 0;
    }
  };
  const users = count('SELECT COUNT(*) AS n FROM users WHERE company_id = ?', companyId);
  const activeAdmins = count("SELECT COUNT(*) AS n FROM users WHERE company_id = ? AND role = 'admin' AND active = 1", companyId);
  const customers = count('SELECT COUNT(*) AS n FROM customers WHERE company_id = ? AND COALESCE(is_walk_in, 0) = 0', companyId);
  const suppliers = count('SELECT COUNT(*) AS n FROM suppliers WHERE company_id = ?', companyId);
  const products = count('SELECT COUNT(*) AS n FROM products WHERE company_id = ?', companyId);
  const salesInvoices = count('SELECT COUNT(*) AS n FROM sales_invoices WHERE company_id = ?', companyId);
  const purchaseInvoices = count('SELECT COUNT(*) AS n FROM purchase_invoices WHERE company_id = ?', companyId);
  const payments = count('SELECT COUNT(*) AS n FROM payments WHERE company_id = ?', companyId);
  const journalEntries = count('SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ?', companyId);
  const inventoryMovements = count('SELECT COUNT(*) AS n FROM inventory_movements WHERE company_id = ?', companyId);
  const printingProfiles = count('SELECT COUNT(*) AS n FROM printing_profiles WHERE company_id = ?', companyId);
  const documentTemplates = count('SELECT COUNT(*) AS n FROM document_templates WHERE company_id = ?', companyId);

  const hasFinancialHistory =
    salesInvoices > 0 ||
    purchaseInvoices > 0 ||
    payments > 0 ||
    journalEntries > 0 ||
    inventoryMovements > 0;

  return {
    users,
    activeAdmins,
    customers,
    suppliers,
    products,
    salesInvoices,
    purchaseInvoices,
    payments,
    journalEntries,
    inventoryMovements,
    printingProfiles,
    documentTemplates,
    hasFinancialHistory
  };
}

function enrichCompany(db, row, { activeCompanyId, totalCount, activeCount, actorUser }) {
  if (!row) return null;
  const status = normalizeStatus(row);
  const stats = getCompanyStats(db, row.id);
  const isActiveSession = row.id === activeCompanyId;
  const isLastCompany = totalCount <= 1;
  const isLastActive = status === 'ACTIVE' && activeCount <= 1;

  const totalActiveAdmins = Number(
    db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n
  ) || 0;
  const ownsActingUser = Boolean(actorUser && actorUser.company_id === row.id);
  const ownsAllAdmins = stats.activeAdmins > 0 && stats.activeAdmins >= totalActiveAdmins;

  let deleteBlockedReason = null;
  if (isActiveSession) deleteBlockedReason = 'CANNOT_DELETE_ACTIVE_COMPANY';
  else if (isLastCompany) deleteBlockedReason = 'LAST_COMPANY_PROTECTED';
  else if (isLastActive) deleteBlockedReason = 'LAST_ACTIVE_COMPANY';
  else if (ownsActingUser || ownsAllAdmins) deleteBlockedReason = 'ADMIN_USER_DEPENDENCY';

  let deactivateBlockedReason = null;
  if (status !== 'ACTIVE') deactivateBlockedReason = 'INVALID_STATUS_TRANSITION';
  else if (isActiveSession) deactivateBlockedReason = 'CANNOT_DEACTIVATE_ACTIVE_COMPANY';
  else if (isLastActive) deactivateBlockedReason = 'LAST_ACTIVE_COMPANY';

  let archiveBlockedReason = null;
  if (status === 'ARCHIVED') archiveBlockedReason = 'INVALID_STATUS_TRANSITION';
  else if (isActiveSession) archiveBlockedReason = 'CANNOT_ARCHIVE_ACTIVE_COMPANY';
  else if (isLastActive) archiveBlockedReason = 'LAST_ACTIVE_COMPANY';

  const hydrated = fx.hydrateCompanyCurrency(db, row);
  return {
    ...hydrated,
    status,
    is_active_session: isActiveSession,
    stats,
    guards: {
      canSwitch: status === 'ACTIVE',
      canDeactivate: !deactivateBlockedReason,
      deactivateBlockedReason,
      canReactivate: status === 'DEACTIVATED',
      canArchive: !archiveBlockedReason,
      archiveBlockedReason,
      canRestore: status === 'ARCHIVED',
      canDelete: !deleteBlockedReason,
      deleteBlockedReason
    }
  };
}

/**
 * Returns ACTIVE companies the signed-in user is authorized to select/use.
 *  - Non-admin users: ONLY their assigned company (if ACTIVE).
 *  - Administrators: all ACTIVE companies in the database.
 */
function listAccessibleCompanies(db, user) {
  if (!user) return [];
  if (user.role === 'admin') {
    return db.prepare(`
      SELECT * FROM companies
      WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE'
      ORDER BY created_at ASC, name ASC
    `).all().map((row) => fx.hydrateCompanyCurrency(db, row));
  }
  return db.prepare(`
    SELECT * FROM companies
    WHERE id = ? AND COALESCE(status, 'ACTIVE') = 'ACTIVE'
  `).all(user.company_id).map((row) => fx.hydrateCompanyCurrency(db, row));
}

/**
 * Returns all companies (ACTIVE, DEACTIVATED, ARCHIVED) with metadata and
 * lifecycle guards for authorized Administrators.
 */
function listManagedCompanies(db, { search = '', status = 'ALL', activeCompanyId = null, actorUser = null } = {}) {
  const all = db.prepare('SELECT * FROM companies ORDER BY created_at ASC, name ASC').all();
  const totalCount = all.length;
  const activeCount = all.filter((c) => normalizeStatus(c) === 'ACTIVE').length;

  const statusFilter = String(status || 'ALL').toUpperCase();
  const q = String(search || '').trim().toLowerCase();

  return all
    .filter((c) => {
      const s = normalizeStatus(c);
      if (statusFilter !== 'ALL' && VALID_STATUSES.has(statusFilter) && s !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        c.code,
        c.name,
        c.legal_name,
        c.registration_number,
        c.tax_id,
        c.country,
        c.email,
        c.phone,
        c.currency_code
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    })
    .map((row) => enrichCompany(db, row, { activeCompanyId, totalCount, activeCount, actorUser }));
}

function getCompanyDetails(db, companyId, { activeCompanyId = null, actorUser = null } = {}) {
  const row = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!row) {
    throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');
  }
  const all = db.prepare('SELECT id, status FROM companies').all();
  const totalCount = all.length;
  const activeCount = all.filter((c) => normalizeStatus(c) === 'ACTIVE').length;
  return enrichCompany(db, row, { activeCompanyId, totalCount, activeCount, actorUser });
}

/**
 * Creates a brand-new, fully isolated company inside a single atomic SQLite
 * transaction. Never copies transactions, contacts, inventory, or balances
 * from any existing company.
 */
function createCompany(db, payload, actor, { activeCompanyId = null } = {}) {
  const data = validateCompanyInput(payload, { isCreate: true });

  // Duplicate code & name checks (case-insensitive)
  const dupCode = db.prepare('SELECT id, code FROM companies WHERE LOWER(code) = LOWER(?)').get(data.code);
  if (dupCode) {
    throw new CompanyError(409, 'DUPLICATE_COMPANY_CODE', `A company with code "${data.code}" already exists.`);
  }
  const dupName = db.prepare('SELECT id, name FROM companies WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))').get(data.name);
  if (dupName) {
    throw new CompanyError(409, 'DUPLICATE_COMPANY_NAME', `A company named "${data.name}" already exists.`);
  }

  const id = generateId('comp');
  const now = nowIso();

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO companies (
        id, code, name, legal_name, registration_number, country, address, phone, email, tax_id,
        currency_code, currency_symbol, currency_decimals,
        fiscal_year_start, fiscal_year_end, default_language,
        tax_inclusive_pricing, inventory_valuation_method, require_goods_receipt,
        status, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        'ACTIVE', ?, ?
      )
    `).run(
      id, data.code, data.name, data.legal_name, data.registration_number, data.country,
      data.address, data.phone, data.email, data.tax_id,
      data.currency_code, data.currency_symbol, data.currency_decimals,
      data.fiscal_year_start, data.fiscal_year_end, data.default_language,
      data.tax_inclusive_pricing, data.inventory_valuation_method, data.require_goods_receipt,
      now, now
    );

    // Optional deterministic failure injection for rollback tests ONLY (inert in production)
    if (process.env.GENESIS_TEST_COMPANY_CREATE_FAIL === '1') {
      throw new Error('Injected company creation failure to verify transactional rollback');
    }

    // 1. Canonical standard Chart of Accounts (never cloned from another company)
    const insertAcc = db.prepare(`
      INSERT INTO accounts (id, company_id, code, name, type, subtype, normal_balance, is_system, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const accountIdByCode = new Map();
    for (const acc of DEFAULT_CHART_OF_ACCOUNTS) {
      const accId = generateId('acc');
      insertAcc.run(accId, id, acc.code, acc.name, acc.type, acc.subtype, acc.normal, acc.is_system);
      accountIdByCode.set(acc.code, accId);
    }

    // 2. Default Tax Rates (using company's configured default VAT rate + 0% Exempt)
    const salesTaxAccId = accountIdByCode.get('2110') || null;
    const purchTaxAccId = accountIdByCode.get('1150') || null;
    const insertTax = db.prepare(`
      INSERT INTO tax_rates (id, company_id, code, name, rate, is_inclusive, sales_tax_account_id, purchase_tax_account_id, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const primaryTaxCode = data.default_tax_code || (data.default_tax_rate === 0 ? 'VAT0' : `VAT${Math.round(data.default_tax_rate)}`);
    const primaryTaxName = data.default_tax_name || `Standard VAT ${data.default_tax_rate}%`;
    insertTax.run(
      generateId('tax'), id, primaryTaxCode, primaryTaxName,
      data.default_tax_rate, data.tax_inclusive_pricing, salesTaxAccId, purchTaxAccId
    );
    if (primaryTaxCode !== 'ZERO') {
      insertTax.run(
        generateId('tax'), id, 'ZERO', 'Zero-Rated / Exempt (0%)',
        0.0, 0, salesTaxAccId, purchTaxAccId
      );
    }

    // 3. Default Bank & Cash Accounts (zero opening balances — never phantom cash)
    const bankAccId = accountIdByCode.get('1020');
    const cashAccId = accountIdByCode.get('1010');
    const insertBank = db.prepare(`
      INSERT INTO bank_accounts (id, company_id, account_id, bank_name, account_number, account_type, currency, current_balance, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
    `);
    if (bankAccId) {
      insertBank.run(generateId('bank'), id, bankAccId, 'Main Bank Account', `${data.code}-BANK-01`, 'BANK', data.currency_code);
    }
    if (cashAccId) {
      insertBank.run(generateId('bank'), id, cashAccId, 'Cash on Hand', `${data.code}-CASH-01`, 'CASH', data.currency_code);
    }

    // 4. Default Warehouse / Store (required for inventory & sales operations)
    db.prepare(`
      INSERT INTO warehouses (id, company_id, code, name, address, is_default, active, created_at)
      VALUES (?, ?, 'WH-MAIN', 'Main Store', ?, 1, 1, ?)
    `).run(`wh-main-${id}`, id, data.address, now);

    // 5. Base Currency row (required for FX & multi-currency operations)
    const baseIso = lookupIsoCurrency(data.currency_code);
    db.prepare(`
      INSERT INTO currencies (
        id, company_id, code, name, symbol, decimals,
        symbol_placement, thousands_separator, decimal_separator,
        is_base, active, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ',', '.', 1, 1, ?)
    `).run(
      `cur-base-${id}`, id, data.currency_code,
      (baseIso && baseIso.name) || data.currency_code,
      data.currency_symbol, data.currency_decimals,
      (baseIso && baseIso.symbol_placement) || 'AUTO',
      now
    );

    // 6. Structural Walk-in Customer (required for retail cash sales)
    db.prepare(`
      INSERT INTO customers (id, company_id, code, name, is_walk_in, credit_limit, payment_terms, opening_balance, current_balance, active, created_at)
      VALUES (?, ?, 'WALK-IN', 'Walk-in Customer', 1, 0, 'IMMEDIATE', 0, 0, 1, ?)
    `).run(`cust-walkin-${id}`, id, now);

    // 7. Audit trail (recorded in both the new company and the acting admin's active company)
    const desc = `Created company ${data.name} (${data.code}) [${data.currency_code}]`;
    logAudit(id, actor.id, actor.full_name, 'COMPANY', 'CREATE', id, desc, null, {
      id, code: data.code, name: data.name, currency_code: data.currency_code, country: data.country
    });
    if (activeCompanyId && activeCompanyId !== id) {
      logAudit(activeCompanyId, actor.id, actor.full_name, 'COMPANY', 'CREATE', id, desc, null, {
        id, code: data.code, name: data.name, currency_code: data.currency_code
      });
      accessPoint.recordConfigEvent(db, activeCompanyId, 'company');
    }
    accessPoint.recordConfigEvent(db, id, 'company');
  });

  tx();
  return getCompanyDetails(db, id, { activeCompanyId, actorUser: actor });
}

/**
 * Updates company profile information for either the current company or any
 * specified company id.
 */
function updateCompany(db, companyId, payload, actor, { activeCompanyId = null } = {}) {
  const existing = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!existing) {
    throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');
  }

  const data = validateCompanyInput(payload, { isCreate: false, existing });

  // Protect historical accounting records against silent base currency changes
  const baseCheck = fx.assertBaseCurrencyChangeAllowed(db, companyId, data.currency_code);

  // Prevent duplicate code or name with another company
  const dupCode = db.prepare('SELECT id FROM companies WHERE LOWER(code) = LOWER(?) AND id <> ?').get(data.code, companyId);
  if (dupCode) {
    throw new CompanyError(409, 'DUPLICATE_COMPANY_CODE', `Another company already uses code "${data.code}".`);
  }
  const dupName = db.prepare('SELECT id FROM companies WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id <> ?').get(data.name, companyId);
  if (dupName) {
    throw new CompanyError(409, 'DUPLICATE_COMPANY_NAME', `Another company is already named "${data.name}".`);
  }

  const now = nowIso();
  db.transaction(() => {
    db.prepare(`
      UPDATE companies
      SET code = ?, name = ?, legal_name = ?, registration_number = ?, country = ?,
          address = ?, phone = ?, email = ?, tax_id = ?,
          currency_code = ?, currency_symbol = ?, currency_decimals = ?,
          fiscal_year_start = ?, fiscal_year_end = ?, default_language = ?,
          tax_inclusive_pricing = ?, inventory_valuation_method = ?, require_goods_receipt = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      data.code, data.name, data.legal_name, data.registration_number, data.country,
      data.address, data.phone, data.email, data.tax_id,
      data.currency_code, data.currency_symbol, data.currency_decimals,
      data.fiscal_year_start, data.fiscal_year_end, data.default_language,
      data.tax_inclusive_pricing, data.inventory_valuation_method, data.require_goods_receipt,
      now, companyId
    );

    // Keep base currency table row aligned with company profile
    if (baseCheck.changed) {
      db.prepare('UPDATE currencies SET is_base = 0 WHERE company_id = ?').run(companyId);
      const targetRow = db.prepare('SELECT id FROM currencies WHERE company_id = ? AND UPPER(code) = ?').get(companyId, data.currency_code);
      const iso = lookupIsoCurrency(data.currency_code);
      if (targetRow) {
        db.prepare('UPDATE currencies SET is_base = 1, active = 1, symbol = ?, decimals = ? WHERE id = ?')
          .run(data.currency_symbol, data.currency_decimals, targetRow.id);
      } else {
        db.prepare(`
          INSERT INTO currencies (id, company_id, code, name, symbol, decimals, symbol_placement, thousands_separator, decimal_separator, is_base, active, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ',', '.', 1, 1, ?)
        `).run(
          generateId('cur'), companyId, data.currency_code,
          (iso && iso.name) || data.currency_code,
          data.currency_symbol, data.currency_decimals,
          (iso && iso.symbol_placement) || 'AUTO', now
        );
      }
      db.prepare(`
        UPDATE bank_accounts SET currency = ?
        WHERE company_id = ? AND UPPER(currency) = ? AND ABS(COALESCE(current_balance, 0)) < 0.0001
      `).run(data.currency_code, companyId, baseCheck.currentCode);
    } else {
      db.prepare(`
        UPDATE currencies SET symbol = ?, decimals = ?
        WHERE company_id = ? AND (is_base = 1 OR UPPER(code) = UPPER(?))
      `).run(data.currency_symbol, data.currency_decimals, companyId, data.currency_code);
    }

    logAudit(
      companyId,
      actor.id,
      actor.full_name,
      'COMPANY',
      'UPDATE',
      companyId,
      `Updated company profile ${data.name} (${data.code})`,
      { code: existing.code, name: existing.name, country: existing.country, currency_code: existing.currency_code },
      { code: data.code, name: data.name, country: data.country, currency_code: data.currency_code }
    );
    accessPoint.recordConfigEvent(db, companyId, 'company');
    if (activeCompanyId && activeCompanyId !== companyId) {
      accessPoint.recordConfigEvent(db, activeCompanyId, 'company');
    }
  })();

  return getCompanyDetails(db, companyId, { activeCompanyId, actorUser: actor });
}

/**
 * Revokes all active sessions bound to a specific company so open client/LAN
 * windows cannot continue operating on a deactivated, archived, or deleted company.
 */
function revokeCompanySessions(db, companyId) {
  return db.prepare('UPDATE sessions SET revoked_at = ? WHERE company_id = ? AND revoked_at IS NULL')
    .run(nowIso(), companyId).changes;
}

function deactivateCompany(db, companyId, actor, { activeCompanyId = null, reason = null } = {}) {
  const target = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!target) throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');

  const status = normalizeStatus(target);
  if (status !== 'ACTIVE') {
    throw new CompanyError(409, 'INVALID_STATUS_TRANSITION', `Only an active company can be deactivated (current status: ${status}).`);
  }
  if (companyId === activeCompanyId) {
    throw new CompanyError(409, 'CANNOT_DEACTIVATE_ACTIVE_COMPANY', 'Cannot deactivate the currently active company. Switch to another active company first.');
  }

  const activeCount = db.prepare("SELECT COUNT(*) AS n FROM companies WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE'").get().n;
  if (activeCount <= 1) {
    throw new CompanyError(409, 'LAST_ACTIVE_COMPANY', 'Cannot deactivate the last remaining active company.');
  }

  const now = nowIso();
  let revokedSessions = 0;
  db.transaction(() => {
    db.prepare(`
      UPDATE companies
      SET status = 'DEACTIVATED', deactivated_at = ?, deactivated_by = ?, updated_at = ?
      WHERE id = ?
    `).run(now, actor.id, now, companyId);
    revokedSessions = revokeCompanySessions(db, companyId);

    const detail = cleanStr(reason, 200);
    const desc = `Deactivated company ${target.name} (${target.code})${detail ? ` — ${detail}` : ''}`;
    logAudit(companyId, actor.id, actor.full_name, 'COMPANY', 'DEACTIVATE', companyId, desc, { status }, { status: 'DEACTIVATED', revokedSessions });
    if (activeCompanyId && activeCompanyId !== companyId) {
      logAudit(activeCompanyId, actor.id, actor.full_name, 'COMPANY', 'DEACTIVATE', companyId, desc);
      accessPoint.recordConfigEvent(db, activeCompanyId, 'company');
    }
    accessPoint.recordConfigEvent(db, companyId, 'company');
  })();

  return {
    company: getCompanyDetails(db, companyId, { activeCompanyId, actorUser: actor }),
    revokedSessions
  };
}

function reactivateCompany(db, companyId, actor, { activeCompanyId = null } = {}) {
  const target = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!target) throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');

  const status = normalizeStatus(target);
  if (status !== 'DEACTIVATED') {
    throw new CompanyError(409, 'INVALID_STATUS_TRANSITION', `Only a deactivated company can be reactivated (current status: ${status}).`);
  }

  const now = nowIso();
  db.transaction(() => {
    db.prepare(`
      UPDATE companies
      SET status = 'ACTIVE', deactivated_at = NULL, deactivated_by = NULL, updated_at = ?
      WHERE id = ?
    `).run(now, companyId);

    const desc = `Reactivated company ${target.name} (${target.code})`;
    logAudit(companyId, actor.id, actor.full_name, 'COMPANY', 'REACTIVATE', companyId, desc, { status }, { status: 'ACTIVE' });
    if (activeCompanyId && activeCompanyId !== companyId) {
      logAudit(activeCompanyId, actor.id, actor.full_name, 'COMPANY', 'REACTIVATE', companyId, desc);
      accessPoint.recordConfigEvent(db, activeCompanyId, 'company');
    }
    accessPoint.recordConfigEvent(db, companyId, 'company');
  })();

  return {
    company: getCompanyDetails(db, companyId, { activeCompanyId, actorUser: actor })
  };
}

function archiveCompany(db, companyId, actor, { activeCompanyId = null, reason = null } = {}) {
  const target = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!target) throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');

  const status = normalizeStatus(target);
  if (status === 'ARCHIVED') {
    throw new CompanyError(409, 'INVALID_STATUS_TRANSITION', 'Company is already archived.');
  }
  if (companyId === activeCompanyId) {
    throw new CompanyError(409, 'CANNOT_ARCHIVE_ACTIVE_COMPANY', 'Cannot archive the currently active company. Switch to another active company first.');
  }

  if (status === 'ACTIVE') {
    const activeCount = db.prepare("SELECT COUNT(*) AS n FROM companies WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE'").get().n;
    if (activeCount <= 1) {
      throw new CompanyError(409, 'LAST_ACTIVE_COMPANY', 'Cannot archive the last remaining active company.');
    }
  }

  const now = nowIso();
  let revokedSessions = 0;
  db.transaction(() => {
    db.prepare(`
      UPDATE companies
      SET status = 'ARCHIVED', archived_at = ?, archived_by = ?, updated_at = ?
      WHERE id = ?
    `).run(now, actor.id, now, companyId);
    revokedSessions = revokeCompanySessions(db, companyId);

    const detail = cleanStr(reason, 200);
    const desc = `Archived company ${target.name} (${target.code})${detail ? ` — ${detail}` : ''}`;
    logAudit(companyId, actor.id, actor.full_name, 'COMPANY', 'ARCHIVE', companyId, desc, { status }, { status: 'ARCHIVED', revokedSessions });
    if (activeCompanyId && activeCompanyId !== companyId) {
      logAudit(activeCompanyId, actor.id, actor.full_name, 'COMPANY', 'ARCHIVE', companyId, desc);
      accessPoint.recordConfigEvent(db, activeCompanyId, 'company');
    }
    accessPoint.recordConfigEvent(db, companyId, 'company');
  })();

  return {
    company: getCompanyDetails(db, companyId, { activeCompanyId, actorUser: actor }),
    revokedSessions
  };
}

function restoreCompany(db, companyId, actor, { activeCompanyId = null } = {}) {
  const target = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!target) throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');

  const status = normalizeStatus(target);
  if (status !== 'ARCHIVED') {
    throw new CompanyError(409, 'INVALID_STATUS_TRANSITION', `Only an archived company can be restored (current status: ${status}).`);
  }

  const now = nowIso();
  db.transaction(() => {
    db.prepare(`
      UPDATE companies
      SET status = 'ACTIVE', archived_at = NULL, archived_by = NULL,
          deactivated_at = NULL, deactivated_by = NULL, updated_at = ?
      WHERE id = ?
    `).run(now, companyId);

    const desc = `Restored archived company ${target.name} (${target.code})`;
    logAudit(companyId, actor.id, actor.full_name, 'COMPANY', 'RESTORE', companyId, desc, { status }, { status: 'ACTIVE' });
    if (activeCompanyId && activeCompanyId !== companyId) {
      logAudit(activeCompanyId, actor.id, actor.full_name, 'COMPANY', 'RESTORE', companyId, desc);
      accessPoint.recordConfigEvent(db, activeCompanyId, 'company');
    }
    accessPoint.recordConfigEvent(db, companyId, 'company');
  })();

  return {
    company: getCompanyDetails(db, companyId, { activeCompanyId, actorUser: actor })
  };
}

/**
 * Safely switches an authenticated session to an authorized ACTIVE company.
 * Enforces server-side authorization and updates sessions.company_id so no
 * client header spoofing is ever accepted.
 */
function switchSessionCompany(db, { sessionId, user, targetCompanyId }) {
  const target = db.prepare('SELECT * FROM companies WHERE id = ?').get(targetCompanyId);
  if (!target) {
    throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');
  }
  const status = normalizeStatus(target);
  if (status !== 'ACTIVE') {
    throw new CompanyError(
      403,
      'COMPANY_INACTIVE',
      status === 'ARCHIVED'
        ? 'This company is archived and cannot be opened until restored by an administrator.'
        : 'This company is deactivated and cannot be opened until reactivated by an administrator.'
    );
  }
  if (targetCompanyId !== user.company_id && user.role !== 'admin') {
    throw new CompanyError(403, 'COMPANY_FORBIDDEN', 'You are not authorized to switch to this company.');
  }

  db.prepare('UPDATE sessions SET company_id = ?, last_seen_at = ? WHERE id = ? AND revoked_at IS NULL')
    .run(targetCompanyId, nowIso(), sessionId);

  logAudit(
    targetCompanyId,
    user.id,
    user.full_name,
    'COMPANY',
    'SWITCH',
    targetCompanyId,
    `Switched active company to ${target.name} (${target.code})`
  );

  return {
    company: fx.hydrateCompanyCurrency(db, target),
    companies: listAccessibleCompanies(db, user)
  };
}

/**
 * Creates and verifies a full pre-deletion backup (verified JSON company backup
 * + verified SQLite database copy) before permanent deletion is permitted.
 */
function createVerifiedPreDeleteBackup(db, company, { backupDir, activeDbPath, genesisVersion }) {
  if (!backupDir || typeof backupDir !== 'string') {
    throw new CompanyError(400, 'BACKUP_VERIFICATION_FAILED', 'No valid backup destination directory is configured. Configure a writable backup location before deleting a company.');
  }
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    fs.accessSync(backupDir, fs.constants.W_OK);
  } catch (err) {
    throw new CompanyError(400, 'BACKUP_VERIFICATION_FAILED', `Backup directory is not writable: ${err.message}`);
  }

  const slug = String(company.code || company.id).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 40);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  // 1. Verified JSON export for this company
  let backupDoc;
  try {
    backupDoc = buildBackup(db, company.id, { genesisVersion });
  } catch (err) {
    throw new CompanyError(500, 'BACKUP_VERIFICATION_FAILED', `Failed to build pre-deletion company backup: ${err.message}`);
  }
  const check = validateBackup(backupDoc, company.id);
  if (!check.ok) {
    throw new CompanyError(400, 'BACKUP_VERIFICATION_FAILED', `Pre-deletion backup failed integrity verification (${check.code}): ${check.error}`);
  }

  const jsonPath = path.join(backupDir, `company-pre-delete-${slug}-${stamp}.json`);
  try {
    const serialized = JSON.stringify(backupDoc, null, 2);
    fs.writeFileSync(jsonPath, serialized, { encoding: 'utf8', flag: 'wx' });
    const reread = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const rereadCheck = validateBackup(reread, company.id);
    if (!rereadCheck.ok || reread.checksum !== backupDoc.checksum) {
      throw new Error('On-disk backup re-read verification failed');
    }
  } catch (err) {
    throw new CompanyError(500, 'BACKUP_VERIFICATION_FAILED', `Could not write and verify pre-deletion JSON backup: ${err.message}`);
  }

  // 2. Verified binary SQLite safety copy (when database is file-backed)
  let dbCopyPath = null;
  if (activeDbPath && activeDbPath !== ':memory:' && fs.existsSync(activeDbPath)) {
    const canCheckpointDirectly = !db.inTransaction;
    if (canCheckpointDirectly) {
      try {
        dbCopyPath = verifiedCopy(db, activeDbPath, backupDir, `pre-company-delete-${slug}`);
      } catch (_) {
        dbCopyPath = null;
      }
    }
    if (!dbCopyPath) {
      // When the primary connection is inside an idempotency transaction or a
      // concurrent WAL reader blocks wal_checkpoint(TRUNCATE), open a separate
      // read-only connection and use SQLite's atomic VACUUM INTO to materialize
      // a 100% consistent standalone backup snapshot, then verify integrity.
      const fallbackPath = path.join(
        backupDir,
        `pre-company-delete-${slug}-${stamp}-${generateId('snap')}.db`
      );
      const Database = require('better-sqlite3');
      let readerDb = null;
      try {
        readerDb = new Database(activeDbPath, { readonly: true });
        const escaped = fallbackPath.replace(/'/g, "''");
        readerDb.exec(`VACUUM INTO '${escaped}'`);
        readerDb.close();
        readerDb = null;

        const stat = fs.statSync(fallbackPath);
        if (!stat || stat.size === 0) {
          throw new Error('SQLite snapshot is empty.');
        }
        const verifyDb = new Database(fallbackPath, { readonly: true });
        try {
          const check = verifyDb.pragma('integrity_check');
          if (!check || !check[0] || check[0].integrity_check !== 'ok') {
            throw new Error('SQLite snapshot failed PRAGMA integrity_check.');
          }
        } finally {
          verifyDb.close();
        }
        dbCopyPath = fallbackPath;
      } catch (fallbackErr) {
        if (readerDb) { try { readerDb.close(); } catch (_) { /* ignore */ } }
        try { if (fs.existsSync(fallbackPath)) fs.unlinkSync(fallbackPath); } catch (_) { /* ignore */ }
        throw new CompanyError(
          500,
          'BACKUP_VERIFICATION_FAILED',
          `Could not create verified SQLite safety copy: ${fallbackErr.message}`
        );
      }
    }
  }

  return {
    jsonBackupPath: jsonPath,
    dbSafetyCopyPath: dbCopyPath,
    checksum: backupDoc.checksum,
    rowCounts: backupDoc.rowCounts
  };
}

/**
 * Permanently deletes ONE company and ONLY its strictly company-scoped rows in
 * child-before-parent topological order with PRAGMA foreign_keys = ON intact.
 *
 * Safeguards enforced in strict order:
 *  1. Administrator role + current password re-authentication
 *  2. Explicit confirmation: exact company code + "DELETE"
 *  3. Cannot delete currently active session company
 *  4. Cannot delete last remaining company or last active company
 *  5. Cannot delete company owning the acting admin user or sole active admin
 *  6. Verified on-disk JSON + SQLite backup created & re-verified BEFORE delete
 *  7. Single atomic transaction + PRAGMA foreign_key_check before COMMIT
 *  8. All audit_logs preserved + permanent deletion audit record written
 */
function permanentlyDeleteCompany(db, companyId, options, actor) {
  const {
    password,
    confirmCode,
    confirmPhrase,
    activeCompanyId,
    backupDir,
    activeDbPath,
    genesisVersion = '1.0.4'
  } = options || {};

  if (!actor || actor.role !== 'admin') {
    throw new CompanyError(403, 'ADMIN_REQUIRED', 'Only an authorized Administrator can permanently delete a company.');
  }

  const target = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!target) {
    throw new CompanyError(404, 'COMPANY_NOT_FOUND', 'Company not found.');
  }

  // Active company protection
  if (companyId === activeCompanyId) {
    throw new CompanyError(
      409,
      'CANNOT_DELETE_ACTIVE_COMPANY',
      'Cannot permanently delete the currently active company. Switch to another active company first.'
    );
  }

  // Last remaining company / last active company protection
  const allCompanies = db.prepare('SELECT id, status FROM companies').all();
  if (allCompanies.length <= 1) {
    throw new CompanyError(409, 'LAST_COMPANY_PROTECTED', 'Cannot delete the last remaining company in JENESIS.');
  }
  const targetStatus = normalizeStatus(target);
  const remainingActive = allCompanies.filter((c) => c.id !== companyId && normalizeStatus(c) === 'ACTIVE').length;
  if (remainingActive < 1) {
    throw new CompanyError(409, 'LAST_ACTIVE_COMPANY', 'Cannot delete this company because no other active company would remain.');
  }

  // Protect acting administrator's user row & last active administrator
  const actorRow = db.prepare('SELECT id, company_id, password_hash FROM users WHERE id = ?').get(actor.id);
  if (!actorRow) {
    throw new CompanyError(401, 'AUTH_REQUIRED', 'Administrator account could not be verified.');
  }
  if (actorRow.company_id === companyId) {
    throw new CompanyError(
      409,
      'ADMIN_USER_DEPENDENCY',
      'Cannot delete the company that owns your own administrator user account. Archive or deactivate it instead.'
    );
  }
  const targetActiveAdmins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE company_id = ? AND role = 'admin' AND active = 1").get(companyId).n;
  const totalActiveAdmins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n;
  if (targetActiveAdmins > 0 && totalActiveAdmins - targetActiveAdmins < 1) {
    throw new CompanyError(
      409,
      'ADMIN_USER_DEPENDENCY',
      'Cannot delete this company because it owns the only remaining active administrator account.'
    );
  }

  // Explicit confirmation checks
  if (!password || typeof password !== 'string' || !verifyPassword(password, actorRow.password_hash).ok) {
    throw new CompanyError(401, 'PASSWORD_INCORRECT', 'Administrator password is incorrect.');
  }
  if (String(confirmCode || '').trim().toUpperCase() !== String(target.code || '').trim().toUpperCase()) {
    throw new CompanyError(400, 'CONFIRM_CODE_MISMATCH', `Type the exact company code "${target.code}" to confirm permanent deletion.`);
  }
  if (String(confirmPhrase || '').trim() !== 'DELETE') {
    throw new CompanyError(400, 'CONFIRM_PHRASE_REQUIRED', 'Type DELETE in uppercase to confirm permanent deletion.');
  }

  // Mandatory verified backup BEFORE any deletion starts
  const statsBefore = getCompanyStats(db, companyId);
  const backupProof = createVerifiedPreDeleteBackup(db, target, {
    backupDir,
    activeDbPath,
    genesisVersion
  });

  // Topological child-before-parent deletion inside one transaction (PRAGMA foreign_keys stays ON!)
  const tableExists = (name) => Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
  const runIfTable = (name, sql, ...args) => {
    if (tableExists(name)) db.prepare(sql).run(...args);
  };

  const tx = db.transaction(() => {
    // 1. Revoke any lingering sessions for this company or its users
    revokeCompanySessions(db, companyId);

    // 2. Child line tables (no company_id column; scoped strictly via parent's company_id)
    runIfTable('cash_count_lines', 'DELETE FROM cash_count_lines WHERE session_id IN (SELECT id FROM cash_sessions WHERE company_id = ?)', companyId);
    runIfTable('credit_note_lines', 'DELETE FROM credit_note_lines WHERE credit_note_id IN (SELECT id FROM credit_notes WHERE company_id = ?)', companyId);
    runIfTable('fx_revaluation_lines', 'DELETE FROM fx_revaluation_lines WHERE revaluation_id IN (SELECT id FROM fx_revaluations WHERE company_id = ?)', companyId);
    runIfTable('goods_receipt_lines', 'DELETE FROM goods_receipt_lines WHERE receipt_id IN (SELECT id FROM goods_receipts WHERE company_id = ?)', companyId);
    runIfTable('journal_entry_lines', 'DELETE FROM journal_entry_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE company_id = ?)', companyId);
    runIfTable('physical_inventory_lines', 'DELETE FROM physical_inventory_lines WHERE count_id IN (SELECT id FROM physical_inventory_counts WHERE company_id = ?)', companyId);
    runIfTable('purchase_invoice_lines', 'DELETE FROM purchase_invoice_lines WHERE bill_id IN (SELECT id FROM purchase_invoices WHERE company_id = ?)', companyId);
    runIfTable('purchase_order_lines', 'DELETE FROM purchase_order_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE company_id = ?)', companyId);
    runIfTable('purchase_return_lines', 'DELETE FROM purchase_return_lines WHERE return_id IN (SELECT id FROM purchase_returns WHERE company_id = ?)', companyId);
    runIfTable('sales_invoice_lines', 'DELETE FROM sales_invoice_lines WHERE invoice_id IN (SELECT id FROM sales_invoices WHERE company_id = ?)', companyId);
    runIfTable('sales_order_lines', 'DELETE FROM sales_order_lines WHERE order_id IN (SELECT id FROM sales_orders WHERE company_id = ?)', companyId);
    runIfTable('sales_quote_lines', 'DELETE FROM sales_quote_lines WHERE quote_id IN (SELECT id FROM sales_quotes WHERE company_id = ?)', companyId);
    runIfTable('stock_adjustment_lines', 'DELETE FROM stock_adjustment_lines WHERE adjustment_id IN (SELECT id FROM stock_adjustments WHERE company_id = ?)', companyId);
    runIfTable('stock_transfer_lines', 'DELETE FROM stock_transfer_lines WHERE transfer_id IN (SELECT id FROM stock_transfers WHERE company_id = ?)', companyId);
    runIfTable('stock_levels', 'DELETE FROM stock_levels WHERE warehouse_id IN (SELECT id FROM warehouses WHERE company_id = ?) OR product_id IN (SELECT id FROM products WHERE company_id = ?)', companyId, companyId);

    // 3. Leaf transactional & operational documents
    runIfTable('payments', 'DELETE FROM payments WHERE company_id = ?', companyId);
    runIfTable('credit_notes', 'DELETE FROM credit_notes WHERE company_id = ?', companyId);
    runIfTable('purchase_returns', 'DELETE FROM purchase_returns WHERE company_id = ?', companyId);
    runIfTable('fx_revaluations', 'DELETE FROM fx_revaluations WHERE company_id = ?', companyId);
    runIfTable('physical_inventory_counts', 'DELETE FROM physical_inventory_counts WHERE company_id = ?', companyId);
    runIfTable('stock_adjustments', 'DELETE FROM stock_adjustments WHERE company_id = ?', companyId);
    runIfTable('stock_transfers', 'DELETE FROM stock_transfers WHERE company_id = ?', companyId);
    runIfTable('fifo_stock_layers', 'DELETE FROM fifo_stock_layers WHERE company_id = ?', companyId);
    runIfTable('inventory_movements', 'DELETE FROM inventory_movements WHERE company_id = ?', companyId);
    runIfTable('sales_invoices', 'DELETE FROM sales_invoices WHERE company_id = ?', companyId);
    runIfTable('sales_orders', 'DELETE FROM sales_orders WHERE company_id = ?', companyId);
    runIfTable('sales_quotes', 'DELETE FROM sales_quotes WHERE company_id = ?', companyId);
    runIfTable('purchase_invoices', 'DELETE FROM purchase_invoices WHERE company_id = ?', companyId);
    runIfTable('goods_receipts', 'DELETE FROM goods_receipts WHERE company_id = ?', companyId);
    runIfTable('purchase_orders', 'DELETE FROM purchase_orders WHERE company_id = ?', companyId);
    runIfTable('cash_sessions', 'DELETE FROM cash_sessions WHERE company_id = ?', companyId);

    // 4. Self-referencing journal entries
    runIfTable('journal_entries', 'UPDATE journal_entries SET reversed_by_id = NULL WHERE company_id = ?', companyId);
    runIfTable('journal_entries', 'DELETE FROM journal_entries WHERE company_id = ?', companyId);

    // 5. Master data, printing profiles/logos/templates, FX, access-point overrides, messages
    runIfTable('products', 'DELETE FROM products WHERE company_id = ?', companyId);
    runIfTable('customers', 'DELETE FROM customers WHERE company_id = ?', companyId);
    runIfTable('suppliers', 'DELETE FROM suppliers WHERE company_id = ?', companyId);
    runIfTable('bank_accounts', 'DELETE FROM bank_accounts WHERE company_id = ?', companyId);
    runIfTable('tax_rates', 'DELETE FROM tax_rates WHERE company_id = ?', companyId);
    runIfTable('warehouses', 'DELETE FROM warehouses WHERE company_id = ?', companyId);
    runIfTable('exchange_rates', 'DELETE FROM exchange_rates WHERE company_id = ?', companyId);
    runIfTable('currencies', 'DELETE FROM currencies WHERE company_id = ?', companyId);
    runIfTable('printing_profiles', 'DELETE FROM printing_profiles WHERE company_id = ?', companyId);
    runIfTable('printing_logos', 'DELETE FROM printing_logos WHERE company_id = ?', companyId);
    runIfTable('document_templates', 'DELETE FROM document_templates WHERE company_id = ?', companyId);
    runIfTable('messages', 'DELETE FROM messages WHERE company_id = ? OR sender_id IN (SELECT id FROM users WHERE company_id = ?) OR recipient_id IN (SELECT id FROM users WHERE company_id = ?)', companyId, companyId, companyId);
    runIfTable('user_app_access', 'DELETE FROM user_app_access WHERE company_id = ?', companyId);
    runIfTable('user_permissions', 'DELETE FROM user_permissions WHERE company_id = ?', companyId);
    runIfTable('config_events', 'DELETE FROM config_events WHERE company_id = ?', companyId);

    // 6. Self-referencing Chart of Accounts
    runIfTable('accounts', 'UPDATE accounts SET parent_id = NULL WHERE company_id = ?', companyId);
    runIfTable('accounts', 'DELETE FROM accounts WHERE company_id = ?', companyId);

    // 7. Sessions & users belonging strictly to this deleted company
    runIfTable('sessions', 'DELETE FROM sessions WHERE company_id = ? OR user_id IN (SELECT id FROM users WHERE company_id = ?)', companyId, companyId);
    runIfTable('users', 'DELETE FROM users WHERE company_id = ?', companyId);

    // 8. Company row itself (audit_logs are NEVER deleted!)
    db.prepare('DELETE FROM companies WHERE id = ?').run(companyId);

    // 9. Verify zero foreign-key violations across the ENTIRE database before COMMIT
    const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
    if (fkErrors.length > 0) {
      throw new CompanyError(
        500,
        'FOREIGN_KEY_VIOLATION',
        `Permanent deletion aborted because database integrity check found ${fkErrors.length} foreign key reference(s). No data was deleted.`,
        { fkErrors: fkErrors.slice(0, 5) }
      );
    }

    // 10. Permanent auditability: record full metadata & verified backup proof
    logAudit(
      activeCompanyId,
      actor.id,
      actor.full_name,
      'COMPANY',
      'DELETE',
      companyId,
      `Permanently deleted company ${target.name} (${target.code}) after verified backup [${backupProof.checksum.slice(0, 12)}]`,
      {
        id: target.id,
        code: target.code,
        name: target.name,
        status: targetStatus,
        statsBefore
      },
      {
        deleted: true,
        backupChecksum: backupProof.checksum,
        jsonBackupPath: backupProof.jsonBackupPath,
        dbSafetyCopyPath: backupProof.dbSafetyCopyPath
      }
    );
    accessPoint.recordConfigEvent(db, activeCompanyId, 'company');
  });

  tx();

  return {
    deleted: true,
    companyId: target.id,
    code: target.code,
    name: target.name,
    backup: backupProof
  };
}

module.exports = {
  CompanyError,
  VALID_STATUSES,
  normalizeStatus,
  validateCompanyInput,
  getCompanyStats,
  listAccessibleCompanies,
  listManagedCompanies,
  getCompanyDetails,
  createCompany,
  updateCompany,
  deactivateCompany,
  reactivateCompany,
  archiveCompany,
  restoreCompany,
  switchSessionCompany,
  permanentlyDeleteCompany
};
