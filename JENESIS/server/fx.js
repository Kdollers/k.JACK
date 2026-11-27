'use strict';
/**
 * Multi-currency & Exchange-Rate Management Engine (Requirement 6).
 *
 * Design guarantees:
 *  - Each company has exactly one BASE currency (companies.currency_code) used
 *    for all ledger amounts, plus a company-isolated list of active/inactive
 *    transaction currencies with ISO 4217 validation, decimal precision,
 *    symbol placement, and thousands/decimal separator preferences.
 *  - Single explicit exchange-rate convention throughout JENESIS:
 *        1 <from_code> = <rate> <to_code>
 *    For foreign-to-base pairs:
 *        1 Foreign Currency Unit = X Base Currency Units
 *    (e.g. 1 USD = 605 XAF, 1 EUR = 655.957 XAF, 1 USD = 1350 RWF).
 *  - Exchange rates are stored per pair with an EFFECTIVE DATE, SOURCE, and
 *    ACTIVE flag. Obsolete rates are deactivated — never deleted — so full
 *    historical rates remain auditable.
 *  - Changing a company's base currency code is blocked once any accounting
 *    transactions exist (409 BASE_CURRENCY_LOCKED) so historical balances and
 *    posted journal entries are never silently rewritten or converted.
 */
const { getDb } = require('./db');
const { generateId, roundTo } = require('./utils');
const { logAudit, createJournalEntry, nextSequenceNumber } = require('./accountingEngine');
const { lookupIsoCurrency, isValidIsoCurrency, listStandardCurrencies, listIsoCatalog } = require('./isoCurrencies');
const accessPoint = require('./accessPoint');

const CURRENCY_CODE_RE = /^[A-Z]{3}$/;
const VALID_PLACEMENTS = new Set(['AUTO', 'BEFORE', 'AFTER']);
const VALID_THOUSANDS_SEP = new Set([',', ' ', '.', '']);
const VALID_DECIMAL_SEP = new Set(['.', ',']);

const RATE_CONVENTION = {
  id: 'FOREIGN_TO_BASE',
  formula: '1 foreign currency unit = X base currency units',
  example: '1 USD = 605 XAF'
};

class FxError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'FxError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

function normalizeFormatting(data = {}, fallback = {}) {
  const rawPlacement = data.symbol_placement ?? data.symbolPlacement ?? fallback.symbol_placement ?? 'AUTO';
  const placement = String(rawPlacement || 'AUTO').trim().toUpperCase();
  if (!VALID_PLACEMENTS.has(placement)) {
    throw new FxError(400, 'INVALID_SYMBOL_PLACEMENT', 'Symbol placement must be AUTO, BEFORE, or AFTER.');
  }

  const rawThousands = data.thousands_separator !== undefined
    ? data.thousands_separator
    : (data.thousandsSeparator !== undefined ? data.thousandsSeparator : (fallback.thousands_separator ?? ','));
  const thousands = String(rawThousands == null ? ',' : rawThousands);
  if (!VALID_THOUSANDS_SEP.has(thousands)) {
    throw new FxError(400, 'INVALID_SEPARATOR', 'Thousands separator must be comma (,), space, period (.), or empty.');
  }

  const rawDecimal = data.decimal_separator !== undefined
    ? data.decimal_separator
    : (data.decimalSeparator !== undefined ? data.decimalSeparator : (fallback.decimal_separator ?? '.'));
  const decimal = String(rawDecimal == null ? '.' : rawDecimal);
  if (!VALID_DECIMAL_SEP.has(decimal)) {
    throw new FxError(400, 'INVALID_SEPARATOR', 'Decimal separator must be period (.) or comma (,).');
  }

  if (thousands !== '' && thousands === decimal) {
    throw new FxError(400, 'SEPARATOR_CONFLICT', 'Thousands separator and decimal separator must be different.');
  }

  return {
    symbol_placement: placement,
    thousands_separator: thousands,
    decimal_separator: decimal
  };
}

function getCurrencyCatalog() {
  const all = listIsoCatalog();
  return {
    convention: RATE_CONVENTION,
    standard: listStandardCurrencies(),
    catalog: all,
    currencies: all
  };
}

function hydrateCompanyCurrency(db, company) {
  if (!company || !company.id) return company;
  try {
    const baseRow = db.prepare(`
      SELECT code, name, symbol, decimals, symbol_placement, thousands_separator, decimal_separator
      FROM currencies
      WHERE company_id = ? AND (is_base = 1 OR UPPER(code) = UPPER(?))
      ORDER BY is_base DESC LIMIT 1
    `).get(company.id, company.currency_code || 'USD');
    if (baseRow) {
      return {
        ...company,
        currency_symbol_placement: baseRow.symbol_placement || 'AUTO',
        currency_thousands_separator: baseRow.thousands_separator != null ? baseRow.thousands_separator : ',',
        currency_decimal_separator: baseRow.decimal_separator || '.'
      };
    }
  } catch (_) {
    // Older schemas before Migration v10 gracefully fall back to defaults
  }
  return {
    ...company,
    currency_symbol_placement: company.currency_symbol_placement || 'AUTO',
    currency_thousands_separator: company.currency_thousands_separator != null ? company.currency_thousands_separator : ',',
    currency_decimal_separator: company.currency_decimal_separator || '.'
  };
}

function listCurrencies(companyId, { includeInactive = false, search = '' } = {}) {
  const params = [companyId];
  let sql = `
    SELECT c.*, comp.currency_code AS base_code
    FROM currencies c
    JOIN companies comp ON comp.id = c.company_id
    WHERE c.company_id = ?
  `;
  if (!includeInactive) {
    sql += ' AND c.active = 1';
  }
  const q = String(search || '').trim();
  if (q) {
    sql += ' AND (UPPER(c.code) LIKE ? OR LOWER(c.name) LIKE ? OR LOWER(c.symbol) LIKE ?)';
    params.push(`%${q.toUpperCase()}%`, `%${q.toLowerCase()}%`, `%${q.toLowerCase()}%`);
  }
  sql += ' ORDER BY c.is_base DESC, c.code ASC';
  return getDb().prepare(sql).all(...params);
}

function createCurrency(companyId, data, user) {
  const db = getDb();
  const tx = db.transaction(() => {
    const code = String(data?.code || '').trim().toUpperCase();
    if (!CURRENCY_CODE_RE.test(code)) {
      throw new FxError(400, 'INVALID_CURRENCY_CODE', 'Currency code must be 3 letters (ISO 4217), e.g. XAF, XOF, RWF, USD, EUR, GBP.');
    }
    const iso = lookupIsoCurrency(code);
    if (!iso) {
      throw new FxError(400, 'INVALID_ISO_CURRENCY', `Currency code "${code}" is not a recognized official ISO 4217 currency code.`);
    }

    const rawDecimals = data.decimals !== undefined && data.decimals !== '' && data.decimals !== null
      ? Number(data.decimals)
      : iso.decimals;
    if (!Number.isInteger(rawDecimals) || rawDecimals < 0 || rawDecimals > 4) {
      throw new FxError(400, 'INVALID_CURRENCY_DECIMALS', 'Currency decimals must be a whole number between 0 and 4.');
    }

    const exists = db.prepare(`SELECT id FROM currencies WHERE company_id = ? AND UPPER(code) = ?`).get(companyId, code);
    if (exists) {
      throw new FxError(409, 'DUPLICATE_CURRENCY', `Currency ${code} already exists for this company.`);
    }

    const name = String(data.name != null && String(data.name).trim() ? data.name : iso.name).trim();
    if (name.length < 2) {
      throw new FxError(400, 'INVALID_CURRENCY_NAME', 'Currency name must be at least 2 characters.');
    }
    const symbol = data.symbol !== undefined ? String(data.symbol).trim() : iso.symbol;
    const fmt = normalizeFormatting(data, iso);

    const id = generateId('cur');
    db.prepare(`
      INSERT INTO currencies (
        id, company_id, code, name, symbol, decimals,
        symbol_placement, thousands_separator, decimal_separator,
        is_base, active
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)
    `).run(
      id, companyId, code, name, symbol, rawDecimals,
      fmt.symbol_placement, fmt.thousands_separator, fmt.decimal_separator
    );

    logAudit(companyId, user?.id, user?.full_name, 'SETTINGS', 'CREATE', id, `Added currency ${code} (${name})`, null, {
      code, name, symbol, decimals: rawDecimals, ...fmt
    });
    accessPoint.recordConfigEvent(db, companyId, 'currencies');
    return db.prepare('SELECT * FROM currencies WHERE id = ?').get(id);
  });
  return tx();
}

function updateCurrency(companyId, id, data, user) {
  const db = getDb();
  const tx = db.transaction(() => {
    const cur = db.prepare(`SELECT * FROM currencies WHERE id = ? AND company_id = ?`).get(id, companyId);
    if (!cur) throw new FxError(404, 'CURRENCY_NOT_FOUND', 'Currency not found.');

    if (data.code !== undefined && data.code !== null && String(data.code).trim() !== '') {
      const requestedCode = String(data.code).trim().toUpperCase();
      if (requestedCode !== String(cur.code).toUpperCase()) {
        throw new FxError(400, 'CURRENCY_CODE_IMMUTABLE', 'Currency ISO code cannot be changed after creation.');
      }
    }

    const nextActive = (data.active === 0 || data.active === false) ? 0
      : (data.active === 1 || data.active === true) ? 1 : cur.active;

    if (nextActive === 0 && cur.is_base) {
      throw new FxError(409, 'BASE_CURRENCY_DEACTIVATE_FORBIDDEN', 'The company base currency cannot be deactivated.');
    }

    const decimals = data.decimals !== undefined && data.decimals !== '' && data.decimals !== null
      ? Number(data.decimals)
      : cur.decimals;
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 4) {
      throw new FxError(400, 'INVALID_CURRENCY_DECIMALS', 'Currency decimals must be a whole number between 0 and 4.');
    }

    const name = data.name != null ? String(data.name).trim() : cur.name;
    if (name.length < 2) {
      throw new FxError(400, 'INVALID_CURRENCY_NAME', 'Currency name must be at least 2 characters.');
    }
    const symbol = data.symbol != null ? String(data.symbol).trim() : cur.symbol;
    const fmt = normalizeFormatting(data, cur);

    db.prepare(`
      UPDATE currencies
      SET name = ?, symbol = ?, decimals = ?,
          symbol_placement = ?, thousands_separator = ?, decimal_separator = ?,
          active = ?
      WHERE id = ?
    `).run(name, symbol, decimals, fmt.symbol_placement, fmt.thousands_separator, fmt.decimal_separator, nextActive, id);

    // Keep company display fields synced when editing the company's base currency.
    // Display properties (symbol, decimals, separators) never rewrite stored figures.
    if (cur.is_base) {
      db.prepare(`
        UPDATE companies
        SET currency_symbol = ?, currency_decimals = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(symbol || cur.code, decimals, companyId);
    }

    logAudit(companyId, user?.id, user?.full_name, 'SETTINGS', 'UPDATE', id, `Updated currency ${cur.code}`, {
      name: cur.name, symbol: cur.symbol, decimals: cur.decimals, active: cur.active
    }, {
      name, symbol, decimals, ...fmt, active: nextActive
    });
    accessPoint.recordConfigEvent(db, companyId, 'currencies');
    return db.prepare(`SELECT * FROM currencies WHERE id = ?`).get(id);
  });
  return tx();
}

/**
 * Inspects whether a company already has accounting/transaction history that
 * locks its base currency code against silent conversion or rewriting.
 */
function getBaseCurrencyChangeStatus(companyId, dbArg = null) {
  const db = dbArg || getDb();
  const company = db.prepare(`
    SELECT id, code, name, currency_code, currency_symbol, currency_decimals
    FROM companies WHERE id = ?
  `).get(companyId);
  if (!company) throw new FxError(404, 'COMPANY_NOT_FOUND', 'Company not found.');

  const count = (sql) => {
    try {
      return db.prepare(sql).get(companyId)?.n || 0;
    } catch (_) {
      return 0;
    }
  };

  const counts = {
    journalEntries: count('SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ?'),
    salesInvoices: count('SELECT COUNT(*) AS n FROM sales_invoices WHERE company_id = ?'),
    purchaseInvoices: count('SELECT COUNT(*) AS n FROM purchase_invoices WHERE company_id = ?'),
    payments: count('SELECT COUNT(*) AS n FROM payments WHERE company_id = ?'),
    inventoryMovements: count('SELECT COUNT(*) AS n FROM inventory_movements WHERE company_id = ?'),
    fxRevaluations: count('SELECT COUNT(*) AS n FROM fx_revaluations WHERE company_id = ?')
  };

  const totalHistoryRecords = Object.values(counts).reduce((a, b) => a + b, 0);
  const hasPostedHistory = totalHistoryRecords > 0;

  const baseRow = db.prepare(`
    SELECT * FROM currencies
    WHERE company_id = ? AND (is_base = 1 OR UPPER(code) = UPPER(?))
    ORDER BY is_base DESC LIMIT 1
  `).get(companyId, company.currency_code || 'USD');

  return {
    companyId,
    baseCurrency: company.currency_code || 'USD',
    currentBase: baseRow || {
      code: company.currency_code || 'USD',
      symbol: company.currency_symbol || '$',
      decimals: company.currency_decimals == null ? 2 : company.currency_decimals,
      symbol_placement: 'AUTO',
      thousands_separator: ',',
      decimal_separator: '.'
    },
    hasPostedHistory,
    locked: hasPostedHistory,
    totalHistoryRecords,
    totalBlockingRecords: totalHistoryRecords,
    counts,
    canChangeBaseCurrency: !hasPostedHistory,
    canChange: !hasPostedHistory,
    convention: RATE_CONVENTION
  };
}

/**
 * Guard helper used by both `setBaseCurrency` and company profile update endpoints.
 */
function assertBaseCurrencyChangeAllowed(db, companyId, nextCurrencyCode) {
  const company = db.prepare('SELECT currency_code FROM companies WHERE id = ?').get(companyId);
  if (!company) throw new FxError(404, 'COMPANY_NOT_FOUND', 'Company not found.');
  const currentCode = String(company.currency_code || 'USD').trim().toUpperCase();
  const targetCode = String(nextCurrencyCode || currentCode).trim().toUpperCase();
  if (targetCode === currentCode) return { changed: false, currentCode, targetCode };

  if (!isValidIsoCurrency(targetCode)) {
    throw new FxError(400, 'INVALID_ISO_CURRENCY', `Currency code "${targetCode}" is not a recognized official ISO 4217 currency code.`);
  }

  const status = getBaseCurrencyChangeStatus(companyId, db);
  if (status.hasPostedHistory) {
    throw new FxError(
      409,
      'BASE_CURRENCY_LOCKED',
      `Cannot change base currency from ${currentCode} to ${targetCode} because this company already has ${status.totalHistoryRecords} accounting/transaction record(s). Changing the base currency would corrupt historical balances and posted journal entries. Create a new company with ${targetCode} instead.`,
      { currentCode, targetCode, counts: status.counts }
    );
  }
  return { changed: true, currentCode, targetCode };
}

/**
 * Sets or updates a company's base currency safely.
 * - Changing `code` is permitted ONLY when the company has zero posted
 *   transactions/journals (otherwise returns 409 BASE_CURRENCY_LOCKED).
 * - Display settings (symbol, decimals, placement, separators) can be updated
 *   for the current base currency without affecting stored accounting data.
 */
function setBaseCurrency(companyId, data, user) {
  const db = getDb();
  const tx = db.transaction(() => {
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
    if (!company) throw new FxError(404, 'COMPANY_NOT_FOUND', 'Company not found.');

    const currentCode = String(company.currency_code || 'USD').trim().toUpperCase();
    const targetCode = String(data?.code || currentCode).trim().toUpperCase();

    if (!CURRENCY_CODE_RE.test(targetCode)) {
      throw new FxError(400, 'INVALID_CURRENCY_CODE', 'Currency code must be 3 letters (ISO 4217).');
    }

    const check = assertBaseCurrencyChangeAllowed(db, companyId, targetCode);
    const iso = lookupIsoCurrency(targetCode);
    if (check.changed && !iso) {
      throw new FxError(400, 'INVALID_ISO_CURRENCY', `Currency code "${targetCode}" is not a recognized official ISO 4217 currency code.`);
    }

    let existingRow = db.prepare('SELECT * FROM currencies WHERE company_id = ? AND UPPER(code) = ?').get(companyId, targetCode);
    const defaults = existingRow || iso || {
      name: targetCode,
      symbol: targetCode,
      decimals: 2,
      symbol_placement: 'AUTO',
      thousands_separator: ',',
      decimal_separator: '.'
    };

    const name = data.name != null && String(data.name).trim()
      ? String(data.name).trim()
      : (defaults.name || targetCode);
    const symbol = data.symbol !== undefined
      ? String(data.symbol).trim()
      : (defaults.symbol || targetCode);
    const decimals = data.decimals !== undefined && data.decimals !== '' && data.decimals !== null
      ? Number(data.decimals)
      : (defaults.decimals != null ? defaults.decimals : 2);

    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 4) {
      throw new FxError(400, 'INVALID_CURRENCY_DECIMALS', 'Currency decimals must be a whole number between 0 and 4.');
    }

    const fmt = normalizeFormatting(data, defaults);

    if (check.changed) {
      db.prepare('UPDATE currencies SET is_base = 0 WHERE company_id = ?').run(companyId);
    }

    if (existingRow) {
      db.prepare(`
        UPDATE currencies
        SET name = ?, symbol = ?, decimals = ?,
            symbol_placement = ?, thousands_separator = ?, decimal_separator = ?,
            is_base = 1, active = 1
        WHERE id = ?
      `).run(name, symbol, decimals, fmt.symbol_placement, fmt.thousands_separator, fmt.decimal_separator, existingRow.id);
    } else {
      const id = generateId('cur');
      db.prepare(`
        INSERT INTO currencies (
          id, company_id, code, name, symbol, decimals,
          symbol_placement, thousands_separator, decimal_separator,
          is_base, active
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
      `).run(
        id, companyId, targetCode, name, symbol, decimals,
        fmt.symbol_placement, fmt.thousands_separator, fmt.decimal_separator
      );
      existingRow = db.prepare('SELECT * FROM currencies WHERE id = ?').get(id);
    }

    db.prepare(`
      UPDATE companies
      SET currency_code = ?, currency_symbol = ?, currency_decimals = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(targetCode, symbol || targetCode, decimals, companyId);

    // For a brand-new company with zero transactions, align zero-balance
    // default bank/cash accounts that were created in the old base currency.
    if (check.changed) {
      db.prepare(`
        UPDATE bank_accounts
        SET currency = ?
        WHERE company_id = ? AND UPPER(currency) = ? AND ABS(COALESCE(current_balance, 0)) < 0.0001
      `).run(targetCode, companyId, currentCode);
    }

    logAudit(
      companyId,
      user?.id,
      user?.full_name,
      'SETTINGS',
      'UPDATE',
      existingRow.id,
      check.changed
        ? `Changed base currency from ${currentCode} to ${targetCode}`
        : `Updated base currency formatting for ${targetCode}`,
      { currency_code: currentCode, currency_symbol: company.currency_symbol, currency_decimals: company.currency_decimals },
      { currency_code: targetCode, currency_symbol: symbol || targetCode, currency_decimals: decimals, ...fmt }
    );
    accessPoint.recordConfigEvent(db, companyId, 'currencies');
    accessPoint.recordConfigEvent(db, companyId, 'company');

    const updatedCompany = hydrateCompanyCurrency(
      db,
      db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId)
    );
    return {
      changed: check.changed,
      company: updatedCompany,
      baseCurrency: db.prepare('SELECT * FROM currencies WHERE id = ?').get(existingRow.id),
      status: getBaseCurrencyChangeStatus(companyId, db)
    };
  });
  return tx();
}

function currencyInfo(db, companyId, code) {
  const row = db.prepare(`SELECT * FROM currencies WHERE company_id = ? AND UPPER(code) = ?`).get(companyId, String(code || '').toUpperCase());
  if (row) return row;
  const company = db.prepare(`SELECT currency_code, currency_symbol, currency_decimals FROM companies WHERE id = ?`).get(companyId);
  if (company && String(company.currency_code || '').toUpperCase() === String(code || '').toUpperCase()) {
    return {
      code: company.currency_code,
      symbol: company.currency_symbol,
      decimals: company.currency_decimals == null ? 2 : company.currency_decimals,
      symbol_placement: 'AUTO',
      thousands_separator: ',',
      decimal_separator: '.',
      is_base: 1,
      active: 1
    };
  }
  return null;
}

function listRates(companyId, { from = null, to = null, includeInactive = false } = {}) {
  const db = getDb();
  const params = [companyId];
  let sql = `SELECT * FROM exchange_rates WHERE company_id = ?`;
  if (!includeInactive) {
    sql += ' AND COALESCE(active, 1) = 1';
  }
  if (from) { sql += ` AND UPPER(from_code) = ?`; params.push(String(from).toUpperCase()); }
  if (to) { sql += ` AND UPPER(to_code) = ?`; params.push(String(to).toUpperCase()); }
  sql += ` ORDER BY effective_date DESC, created_at DESC`;
  return db.prepare(sql).all(...params);
}

function isRateUsedInHistory(db, companyId, rateRow) {
  const codes = [String(rateRow.from_code).toUpperCase(), String(rateRow.to_code).toUpperCase()];
  const eff = rateRow.effective_date;
  const checks = [
    db.prepare(`SELECT COUNT(*) AS n FROM sales_invoices WHERE company_id = ? AND date >= ? AND UPPER(COALESCE(currency_code,'')) IN (?, ?)`).get(companyId, eff, codes[0], codes[1]),
    db.prepare(`SELECT COUNT(*) AS n FROM purchase_invoices WHERE company_id = ? AND date >= ? AND UPPER(COALESCE(currency_code,'')) IN (?, ?)`).get(companyId, eff, codes[0], codes[1]),
    db.prepare(`SELECT COUNT(*) AS n FROM payments WHERE company_id = ? AND date >= ? AND UPPER(COALESCE(currency_code,'')) IN (?, ?)`).get(companyId, eff, codes[0], codes[1]),
    db.prepare(`SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ? AND date >= ? AND UPPER(COALESCE(currency_code,'')) IN (?, ?)`).get(companyId, eff, codes[0], codes[1]),
    db.prepare(`SELECT COUNT(*) AS n FROM fx_revaluations WHERE company_id = ? AND revaluation_date >= ?`).get(companyId, eff)
  ];
  return checks.some((r) => r && r.n > 0);
}

function setRate(companyId, data, user) {
  const db = getDb();
  const tx = db.transaction(() => {
    const from = String(data.fromCode || data.from_code || '').trim().toUpperCase();
    const to = String(data.toCode || data.to_code || '').trim().toUpperCase();
    const rate = Number(data.rate);
    const effectiveDate = String(data.effectiveDate || data.effective_date || new Date().toISOString().split('T')[0]).trim();
    const source = data.source != null && String(data.source).trim() ? String(data.source).trim() : null;
    const notes = data.notes != null && String(data.notes).trim() ? String(data.notes).trim() : null;

    if (!CURRENCY_CODE_RE.test(from) || !CURRENCY_CODE_RE.test(to)) {
      throw new FxError(400, 'INVALID_CURRENCY_CODE', 'Currency codes must be 3 letters (ISO 4217).');
    }
    if (from === to) {
      throw new FxError(400, 'SAME_CURRENCY_PAIR', 'A rate must link two different currencies.');
    }
    if (!Number.isFinite(rate) || !(rate > 0)) {
      throw new FxError(400, 'INVALID_EXCHANGE_RATE', 'Exchange rate must be a finite number greater than zero.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      throw new FxError(400, 'INVALID_EFFECTIVE_DATE', 'Effective date must be YYYY-MM-DD.');
    }
    const fromInfo = currencyInfo(db, companyId, from);
    const toInfo = currencyInfo(db, companyId, to);
    if (!fromInfo) throw new FxError(400, 'CURRENCY_NOT_CONFIGURED', `Currency ${from} is not configured for this company.`);
    if (!toInfo) throw new FxError(400, 'CURRENCY_NOT_CONFIGURED', `Currency ${to} is not configured for this company.`);
    if (fromInfo.active === 0) throw new FxError(400, 'CURRENCY_INACTIVE', `Currency ${from} is inactive.`);
    if (toInfo.active === 0) throw new FxError(400, 'CURRENCY_INACTIVE', `Currency ${to} is inactive.`);

    const existing = db.prepare(`
      SELECT * FROM exchange_rates WHERE company_id = ? AND from_code = ? AND to_code = ? AND effective_date = ?
    `).get(companyId, from, to, effectiveDate);
    if (existing) {
      db.prepare(`
        UPDATE exchange_rates
        SET rate = ?, source = COALESCE(?, source), notes = ?, active = 1,
            deactivated_at = NULL, deactivated_by = NULL,
            updated_at = datetime('now'), created_by = ?, created_at = datetime('now')
        WHERE id = ?
      `).run(rate, source, notes, user?.id || 'system', existing.id);
      logAudit(
        companyId, user?.id, user?.full_name, 'FX', 'UPDATE', existing.id,
        `Updated rate 1 ${from} = ${rate} ${to} effective ${effectiveDate}`,
        { rate: existing.rate, source: existing.source, active: existing.active },
        { rate, source: source ?? existing.source, active: 1 }
      );
      return { id: existing.id, from, to, rate, effectiveDate, source: source ?? existing.source, active: 1, updated: true };
    }
    const id = generateId('rate');
    db.prepare(`
      INSERT INTO exchange_rates (id, company_id, from_code, to_code, rate, effective_date, source, notes, active, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, datetime('now'))
    `).run(id, companyId, from, to, rate, effectiveDate, source, notes, user?.id || 'system');
    logAudit(
      companyId, user?.id, user?.full_name, 'FX', 'CREATE', id,
      `Added rate 1 ${from} = ${rate} ${to} effective ${effectiveDate}${source ? ` (${source})` : ''}`,
      null,
      { from, to, rate, effectiveDate, source }
    );
    return { id, from, to, rate, effectiveDate, source, active: 1, updated: false };
  });
  return tx();
}

function updateRate(companyId, id, data, user) {
  const db = getDb();
  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM exchange_rates WHERE id = ? AND company_id = ?').get(id, companyId);
    if (!existing) throw new FxError(404, 'RATE_NOT_FOUND', 'Exchange rate not found.');

    const nextRate = data.rate !== undefined && data.rate !== '' && data.rate !== null
      ? Number(data.rate)
      : existing.rate;
    if (!Number.isFinite(nextRate) || !(nextRate > 0)) {
      throw new FxError(400, 'INVALID_EXCHANGE_RATE', 'Exchange rate must be a finite number greater than zero.');
    }

    const nextDate = data.effectiveDate || data.effective_date || existing.effective_date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(nextDate))) {
      throw new FxError(400, 'INVALID_EFFECTIVE_DATE', 'Effective date must be YYYY-MM-DD.');
    }

    const rateOrDateChanged = Math.abs(nextRate - Number(existing.rate)) > 1e-12 || String(nextDate) !== String(existing.effective_date);
    if (rateOrDateChanged && isRateUsedInHistory(db, companyId, existing)) {
      throw new FxError(
        409,
        'RATE_LOCKED_BY_HISTORY',
        'Cannot change the numeric rate or effective date of a historical rate already referenced by posted transactions. Add a new rate for a new effective date instead.'
      );
    }

    if (String(nextDate) !== String(existing.effective_date)) {
      const clash = db.prepare(`
        SELECT id FROM exchange_rates
        WHERE company_id = ? AND from_code = ? AND to_code = ? AND effective_date = ? AND id != ?
      `).get(companyId, existing.from_code, existing.to_code, nextDate, id);
      if (clash) {
        throw new FxError(409, 'DUPLICATE_RATE_DATE', `A rate for ${existing.from_code} → ${existing.to_code} already exists on ${nextDate}.`);
      }
    }

    const nextSource = data.source !== undefined
      ? (String(data.source || '').trim() || null)
      : existing.source;
    const nextNotes = data.notes !== undefined
      ? (String(data.notes || '').trim() || null)
      : existing.notes;

    db.prepare(`
      UPDATE exchange_rates
      SET rate = ?, effective_date = ?, source = ?, notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextRate, nextDate, nextSource, nextNotes, id);

    logAudit(
      companyId, user?.id, user?.full_name, 'FX', 'UPDATE', id,
      `Edited rate 1 ${existing.from_code} = ${nextRate} ${existing.to_code} (${nextDate})`,
      { rate: existing.rate, effective_date: existing.effective_date, source: existing.source, notes: existing.notes },
      { rate: nextRate, effective_date: nextDate, source: nextSource, notes: nextNotes }
    );
    return db.prepare('SELECT * FROM exchange_rates WHERE id = ?').get(id);
  });
  return tx();
}

function deactivateRate(companyId, id, user) {
  const db = getDb();
  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM exchange_rates WHERE id = ? AND company_id = ?').get(id, companyId);
    if (!existing) throw new FxError(404, 'RATE_NOT_FOUND', 'Exchange rate not found.');
    if (existing.active === 0) return existing;

    db.prepare(`
      UPDATE exchange_rates
      SET active = 0, deactivated_at = datetime('now'), deactivated_by = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(user?.id || 'system', id);

    logAudit(
      companyId, user?.id, user?.full_name, 'FX', 'DEACTIVATE', id,
      `Deactivated obsolete rate 1 ${existing.from_code} = ${existing.rate} ${existing.to_code} effective ${existing.effective_date}`
    );
    return db.prepare('SELECT * FROM exchange_rates WHERE id = ?').get(id);
  });
  return tx();
}

function reactivateRate(companyId, id, user) {
  const db = getDb();
  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM exchange_rates WHERE id = ? AND company_id = ?').get(id, companyId);
    if (!existing) throw new FxError(404, 'RATE_NOT_FOUND', 'Exchange rate not found.');

    db.prepare(`
      UPDATE exchange_rates
      SET active = 1, deactivated_at = NULL, deactivated_by = NULL, updated_at = datetime('now')
      WHERE id = ?
    `).run(id);

    logAudit(
      companyId, user?.id, user?.full_name, 'FX', 'REACTIVATE', id,
      `Reactivated rate 1 ${existing.from_code} = ${existing.rate} ${existing.to_code} effective ${existing.effective_date}`
    );
    return db.prepare('SELECT * FROM exchange_rates WHERE id = ?').get(id);
  });
  return tx();
}

/**
 * Rate for a pair on a date: the latest ACTIVE rate effective on or before that
 * date. Falls back to the inverse of the opposite active pair. Base↔base is 1.
 * Historical rates are never deleted, so past transactions remain auditable.
 */
function getRate(companyId, fromCode, toCode, date = new Date().toISOString().split('T')[0]) {
  const db = getDb();
  const from = String(fromCode || '').toUpperCase();
  const to = String(toCode || '').toUpperCase();
  if (!from || !to) throw new FxError(400, 'INVALID_CURRENCY_CODE', 'Both currencies are required.');
  if (from === to) return 1;
  const direct = db.prepare(`
    SELECT rate FROM exchange_rates
    WHERE company_id = ? AND from_code = ? AND to_code = ?
      AND COALESCE(active, 1) = 1 AND effective_date <= ?
    ORDER BY effective_date DESC, created_at DESC LIMIT 1
  `).get(companyId, from, to, date);
  if (direct) return direct.rate;
  const inverse = db.prepare(`
    SELECT rate FROM exchange_rates
    WHERE company_id = ? AND from_code = ? AND to_code = ?
      AND COALESCE(active, 1) = 1 AND effective_date <= ?
    ORDER BY effective_date DESC, created_at DESC LIMIT 1
  `).get(companyId, to, from, date);
  if (inverse && inverse.rate > 0) return roundTo(1 / inverse.rate, 8);
  throw new FxError(400, 'NO_EXCHANGE_RATE', `No active exchange rate configured for ${from} → ${to} on or before ${date}.`);
}

/** Converts with the TARGET currency's decimal precision. */
function convertAmount(companyId, amount, fromCode, toCode, date = new Date().toISOString().split('T')[0]) {
  const db = getDb();
  const effectiveDate = String(date || new Date().toISOString().split('T')[0]);
  const rate = getRate(companyId, fromCode, toCode, effectiveDate);
  const target = currencyInfo(db, companyId, toCode);
  const decimals = target ? target.decimals : 2;
  return {
    rate,
    decimals,
    date: effectiveDate,
    convention: RATE_CONVENTION.formula,
    converted: roundTo(Number(amount) * rate, decimals)
  };
}

/**
 * Resolves the base-currency amount of a foreign-currency transaction.
 * The caller supplies either the foreign amount + rate, or the foreign amount
 * and lets JENESIS look up the active effective rate for the transaction date.
 */
function toBaseAmount(companyId, { amount, currencyCode, exchangeRate = null, date }) {
  const db = getDb();
  const company = db.prepare(`SELECT currency_code, currency_decimals FROM companies WHERE id = ?`).get(companyId);
  const base = company?.currency_code || 'USD';
  const baseDecimals = company?.currency_decimals == null ? 2 : company.currency_decimals;
  const code = String(currencyCode || base).toUpperCase();
  if (code === base) {
    return {
      baseAmount: roundTo(Number(amount), baseDecimals),
      rate: 1,
      foreignAmount: roundTo(Number(amount), baseDecimals),
      currencyCode: base
    };
  }
  const rate = exchangeRate != null && Number(exchangeRate) > 0
    ? Number(exchangeRate)
    : getRate(companyId, code, base, date);
  return {
    baseAmount: roundTo(Number(amount) * rate, baseDecimals),
    rate,
    foreignAmount: Number(amount),
    currencyCode: code
  };
}

/**
 * Period-end revaluation of open foreign-currency balances (unrealized FX
 * gain/loss on accounts 4810/5910). Preserves booked_exchange_rate forever.
 */
function revalueOpenBalances(companyId, { date, notes = null } = {}, user) {
  const db = getDb();
  const runDate = String(date || new Date().toISOString().split('T')[0]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) throw new FxError(400, 'INVALID_EFFECTIVE_DATE', 'Effective date must be YYYY-MM-DD.');

  const tx = db.transaction(() => {
    const company = db.prepare('SELECT currency_code, currency_decimals FROM companies WHERE id = ?').get(companyId);
    const base = company?.currency_code || 'USD';
    const baseDecimals = company?.currency_decimals == null ? 2 : company.currency_decimals;

    if (db.prepare('SELECT id FROM fx_revaluations WHERE company_id = ? AND revaluation_date = ?').get(companyId, runDate)) {
      throw new Error('A revaluation has already been posted for this date.');
    }

    const arAccount = db.prepare(`SELECT id FROM accounts WHERE company_id = ? AND subtype = 'ACCOUNTS_RECEIVABLE' LIMIT 1`).get(companyId);
    const apAccount = db.prepare(`SELECT id FROM accounts WHERE company_id = ? AND subtype = 'ACCOUNTS_PAYABLE' LIMIT 1`).get(companyId);
    const gainAcc = db.prepare(`SELECT id FROM accounts WHERE company_id = ? AND code = '4810'`).get(companyId);
    const lossAcc = db.prepare(`SELECT id FROM accounts WHERE company_id = ? AND code = '5910'`).get(companyId);
    if (!arAccount || !apAccount || !gainAcc || !lossAcc) {
      throw new Error('FX gain/loss accounts (4810/5910) are missing for this company.');
    }

    const docs = [
      ...db.prepare(`
        SELECT id, invoice_number AS number, 'SALE' AS kind, customer_id AS party_id, currency_code,
               exchange_rate, booked_exchange_rate, total, amount_paid, balance_due
        FROM sales_invoices
        WHERE company_id = ? AND status IN ('POSTED','PARTIALLY_PAID')
          AND balance_due > 0.004 AND currency_code IS NOT NULL AND UPPER(currency_code) != ?
      `).all(companyId, base),
      ...db.prepare(`
        SELECT id, bill_number AS number, 'PURCHASE' AS kind, supplier_id AS party_id, currency_code,
               exchange_rate, booked_exchange_rate, total, amount_paid, balance_due
        FROM purchase_invoices
        WHERE company_id = ? AND status IN ('POSTED','PARTIALLY_PAID')
          AND balance_due > 0.004 AND currency_code IS NOT NULL AND UPPER(currency_code) != ?
      `).all(companyId, base)
    ];
    if (docs.length === 0) throw new Error('No open foreign-currency balances to revalue.');

    const jeLines = [];
    const detail = [];
    let totalGain = 0;
    let totalLoss = 0;

    for (const d of docs) {
      const cur = String(d.currency_code).toUpperCase();
      if (!(Number(d.exchange_rate) > 0)) continue;
      const newRate = getRate(companyId, cur, base, runDate);
      const bookRate = Number(d.exchange_rate);
      const openForeign = d.balance_due / bookRate;
      const newBaseBal = roundTo(openForeign * newRate, baseDecimals);
      const diff = roundTo(newBaseBal - d.balance_due, baseDecimals);
      if (Math.abs(diff) < 0.005) continue;

      const isSale = d.kind === 'SALE';
      const control = isSale ? arAccount : apAccount;
      const ref = `${d.number} @ ${newRate}`;
      if (isSale) {
        if (diff > 0) {
          jeLines.push({ accountId: control.id, description: `FX revaluation ${runDate}: ${ref}`, debit: diff, credit: 0 });
          jeLines.push({ accountId: gainAcc.id, description: `Unrealized FX gain ${runDate}: ${ref}`, debit: 0, credit: diff });
          totalGain = roundTo(totalGain + diff, baseDecimals);
        } else {
          jeLines.push({ accountId: lossAcc.id, description: `Unrealized FX loss ${runDate}: ${ref}`, debit: -diff, credit: 0 });
          jeLines.push({ accountId: control.id, description: `FX revaluation ${runDate}: ${ref}`, debit: 0, credit: -diff });
          totalLoss = roundTo(totalLoss - diff, baseDecimals);
        }
      } else if (diff > 0) {
        jeLines.push({ accountId: lossAcc.id, description: `Unrealized FX loss ${runDate}: ${ref}`, debit: diff, credit: 0 });
        jeLines.push({ accountId: control.id, description: `FX revaluation ${runDate}: ${ref}`, debit: 0, credit: diff });
        totalLoss = roundTo(totalLoss + diff, baseDecimals);
      } else {
        jeLines.push({ accountId: control.id, description: `FX revaluation ${runDate}: ${ref}`, debit: -diff, credit: 0 });
        jeLines.push({ accountId: gainAcc.id, description: `Unrealized FX gain ${runDate}: ${ref}`, debit: 0, credit: -diff });
        totalGain = roundTo(totalGain - diff, baseDecimals);
      }

      const tbl = isSale ? 'sales_invoices' : 'purchase_invoices';
      db.prepare(`
        UPDATE ${tbl}
        SET balance_due = ?, total = ?, exchange_rate = ?,
            booked_exchange_rate = COALESCE(booked_exchange_rate, ?)
        WHERE id = ?
      `).run(newBaseBal, roundTo(d.total + diff, baseDecimals), newRate, d.exchange_rate, d.id);

      if (d.party_id) {
        const partyTbl = isSale ? 'customers' : 'suppliers';
        db.prepare(`UPDATE ${partyTbl} SET current_balance = current_balance + ? WHERE id = ?`).run(diff, d.party_id);
      }

      detail.push({
        kind: d.kind, id: d.id, number: d.number, currency_code: cur,
        bookRate, newRate, oldBalance: d.balance_due, newBalance: newBaseBal, diff
      });
    }

    if (jeLines.length === 0) throw new Error('No open foreign-currency balances to revalue.');

    const revaluationNumber = nextSequenceNumber(companyId, 'FX_REVALUATION', 'FXR');
    const je = createJournalEntry({
      companyId,
      date: runDate,
      reference: revaluationNumber,
      description: `Period-end FX revaluation as of ${runDate}`,
      sourceType: 'FX_REVALUATION',
      lines: jeLines,
      user
    });

    const id = generateId('fxr');
    db.prepare(`
      INSERT INTO fx_revaluations (id, company_id, revaluation_number, revaluation_date, documents_count, total_gain, total_loss, notes, journal_entry_id, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(id, companyId, revaluationNumber, runDate, detail.length, totalGain, totalLoss, notes ? String(notes) : null, je.id, user?.id || null);

    const insLine = db.prepare(`
      INSERT INTO fx_revaluation_lines (id, revaluation_id, document_type, document_id, document_number, currency_code, previous_rate, new_rate, previous_base_balance, new_base_balance, difference)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const l of detail) {
      insLine.run(generateId('fxrl'), id, l.kind, l.id, l.number, l.currency_code, l.bookRate, l.newRate, l.oldBalance, l.newBalance, l.diff);
    }

    logAudit(companyId, user?.id, user?.full_name, 'SETTINGS', 'FX_REVALUE', id,
      `FX revaluation ${revaluationNumber} as of ${runDate}: ${detail.length} document(s), unrealized gain ${totalGain}, loss ${totalLoss}`);

    return { revaluationId: id, revaluationNumber, date: runDate, documents: detail.length, totalGain, totalLoss, journalEntryId: je.id };
  });
  return tx();
}

function listRevaluations(companyId) {
  return getDb().prepare(`
    SELECT * FROM fx_revaluations WHERE company_id = ?
    ORDER BY revaluation_date DESC, created_at DESC
  `).all(companyId);
}

function getRevaluation(companyId, id) {
  const db = getDb();
  const head = db.prepare('SELECT * FROM fx_revaluations WHERE id = ? AND company_id = ?').get(id, companyId);
  if (!head) throw new FxError(404, 'REVALUATION_NOT_FOUND', 'Revaluation not found.');
  const lines = db.prepare('SELECT * FROM fx_revaluation_lines WHERE revaluation_id = ? ORDER BY document_type, document_number').all(id);
  return { ...head, lines };
}

module.exports = {
  FxError,
  RATE_CONVENTION,
  getCurrencyCatalog,
  hydrateCompanyCurrency,
  listCurrencies,
  createCurrency,
  updateCurrency,
  getBaseCurrencyChangeStatus,
  assertBaseCurrencyChangeAllowed,
  setBaseCurrency,
  currencyInfo,
  listRates,
  setRate,
  updateRate,
  deactivateRate,
  reactivateRate,
  getRate,
  convertAmount,
  toBaseAmount,
  revalueOpenBalances,
  listRevaluations,
  getRevaluation
};
