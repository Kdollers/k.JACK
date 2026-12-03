'use strict';
/**
 * printingProfiles.js — independent Seller and Accounting & Business printing
 * profiles persisted in SQLite.
 *
 * Design rules:
 *  - Exactly two independent operational profiles exist:
 *      'seller'  — JENESIS Seller (counter receipts & sales printing)
 *      'admin'   — JENESIS Accounting & Business (invoices, bills & back-office printing)
 *  - Each profile is stored in its own row keyed by (company_id, profile_id).
 *    Saving or resetting one profile can NEVER modify or overwrite the other.
 *  - All layout values are validated and normalised identically to
 *    src/receipt/receiptLayout.js before saving or returning.
 *  - Printing configuration is completely isolated from accounting, inventory
 *    and journal tables: it never reads or changes a transaction.
 */

const { logAudit } = require('./accountingEngine');
const { recordConfigChange } = require('./accessPoint');

const PROFILE_IDS = ['seller', 'admin'];
const VALID_PAPERS = ['58mm', '80mm', 'A4', 'custom'];
const VALID_FONTS = ['monospace', 'sans', 'serif'];
const VALID_ALIGNS = ['left', 'center', 'right'];
const RECEIPT_FIELDS = [
  'logo',
  'businessName',
  'address',
  'phone',
  'email',
  'taxId',
  'title',
  'documentNumber',
  'date',
  'cashier',
  'customer',
  'itemDetails',
  'taxBreakdown',
  'totals',
  'paymentMethod',
  'footer',
  'cutLine'
];

function isProfileId(candidate) {
  return PROFILE_IDS.includes(String(candidate || '').trim().toLowerCase());
}

function normalizeProfileId(candidate) {
  const value = String(candidate || '').trim().toLowerCase();
  if (value === 'seller') return 'seller';
  if (value === 'admin' || value === 'accounting') return 'admin';
  return null;
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function defaultLayout(profileId = 'seller') {
  const show = {};
  for (const field of RECEIPT_FIELDS) show[field] = true;
  if (profileId === 'admin') {
    return normaliseLayout({
      paper: 'A4',
      customWidthMm: 80,
      customHeightMm: 0,
      printerName: null,
      fontSize: 10,
      fontFamily: 'sans',
      bold: false,
      lineSpacing: 1.35,
      marginTopMm: 10,
      marginRightMm: 10,
      marginBottomMm: 10,
      marginLeftMm: 10,
      align: 'left',
      logoAlign: 'left',
      title: 'SALES INVOICE',
      footerMessage: 'Thank you for your business!',
      copies: 1,
      show: { ...show, cutLine: false }
    });
  }
  return normaliseLayout({
    paper: '80mm',
    customWidthMm: 80,
    customHeightMm: 0,
    printerName: null,
    fontSize: 10,
    fontFamily: 'monospace',
    bold: false,
    lineSpacing: 1.35,
    marginTopMm: 3,
    marginRightMm: 3,
    marginBottomMm: 3,
    marginLeftMm: 3,
    align: 'center',
    logoAlign: 'center',
    title: 'SALES RECEIPT',
    footerMessage: 'Thank you for your business!',
    copies: 1,
    show
  });
}

function normaliseLayout(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const paper = VALID_PAPERS.includes(raw.paper) ? raw.paper : '80mm';
  const fontFamily = VALID_FONTS.includes(raw.fontFamily) ? raw.fontFamily : 'monospace';

  const show = {};
  const incoming = raw.show && typeof raw.show === 'object' ? raw.show : {};
  for (const field of RECEIPT_FIELDS) show[field] = bool(incoming[field], true);

  const printerName = typeof raw.printerName === 'string' && raw.printerName.trim()
    ? raw.printerName.trim().slice(0, 160)
    : null;

  return {
    paper,
    customWidthMm: clamp(raw.customWidthMm, 20, 400, 80),
    customHeightMm: clamp(raw.customHeightMm, 0, 2000, 0),
    printerName,
    fontSize: clamp(raw.fontSize, 7, 18, 10),
    fontFamily,
    bold: bool(raw.bold, false),
    lineSpacing: clamp(raw.lineSpacing, 1, 2.5, 1.35),
    marginTopMm: clamp(raw.marginTopMm, 0, 40, 3),
    marginRightMm: clamp(raw.marginRightMm, 0, 40, 3),
    marginBottomMm: clamp(raw.marginBottomMm, 0, 40, 3),
    marginLeftMm: clamp(raw.marginLeftMm, 0, 40, 3),
    align: VALID_ALIGNS.includes(raw.align) ? raw.align : 'center',
    logoAlign: VALID_ALIGNS.includes(raw.logoAlign) ? raw.logoAlign : 'center',
    title: typeof raw.title === 'string' ? raw.title.slice(0, 60) : 'SALES RECEIPT',
    footerMessage: typeof raw.footerMessage === 'string' ? raw.footerMessage.slice(0, 200) : '',
    copies: Math.round(clamp(raw.copies, 1, 10, 1)),
    show
  };
}

function getProfile(db, companyId, rawProfileId) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    const err = new Error('Unknown printing profile. Expected "seller" or "admin".');
    err.code = 'INVALID_PRINTING_PROFILE';
    throw err;
  }

  const row = db.prepare(`
    SELECT profile_id, layout_json, updated_at, updated_by
    FROM printing_profiles
    WHERE company_id = ? AND profile_id = ?
  `).get(companyId, profileId);

  if (!row) {
    return {
      profileId,
      saved: false,
      layout: defaultLayout(profileId),
      updatedAt: null,
      updatedBy: null
    };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(row.layout_json);
  } catch (_) {
    parsed = null;
  }

  return {
    profileId,
    saved: true,
    layout: parsed ? normaliseLayout(parsed) : defaultLayout(profileId),
    updatedAt: row.updated_at || null,
    updatedBy: row.updated_by || null
  };
}

function listProfiles(db, companyId) {
  const result = {};
  for (const id of PROFILE_IDS) {
    result[id] = getProfile(db, companyId, id);
  }
  return result;
}

function saveProfile(db, { companyId, profileId: rawProfileId, layout, user }) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    const err = new Error('Unknown printing profile. Expected "seller" or "admin".');
    err.code = 'INVALID_PRINTING_PROFILE';
    throw err;
  }
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) {
    const err = new Error('A layout object is required.');
    err.code = 'INVALID_LAYOUT';
    throw err;
  }

  const normalised = normaliseLayout(layout);
  const now = new Date().toISOString();
  const actor = (user && (user.full_name || user.username || user.id)) || null;

  db.prepare(`
    INSERT INTO printing_profiles (company_id, profile_id, layout_json, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(company_id, profile_id) DO UPDATE SET
      layout_json = excluded.layout_json,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by
  `).run(companyId, profileId, JSON.stringify(normalised), now, actor);

  try {
    recordConfigChange(db, companyId, 'printing');
  } catch (_) { /* config_events is best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'UPDATE_PRINTING_PROFILE',
      profileId,
      `Updated ${profileId} printing profile (paper=${normalised.paper}, printer=${normalised.printerName || 'default'})`
    );
  }

  return getProfile(db, companyId, profileId);
}

function resetProfile(db, { companyId, profileId: rawProfileId, user }) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    const err = new Error('Unknown printing profile. Expected "seller" or "admin".');
    err.code = 'INVALID_PRINTING_PROFILE';
    throw err;
  }

  db.prepare(`
    DELETE FROM printing_profiles
    WHERE company_id = ? AND profile_id = ?
  `).run(companyId, profileId);

  try {
    recordConfigChange(db, companyId, 'printing');
  } catch (_) { /* config_events is best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'RESET_PRINTING_PROFILE',
      profileId,
      `Reset ${profileId} printing profile to defaults`
    );
  }

  return getProfile(db, companyId, profileId);
}

module.exports = {
  PROFILE_IDS,
  isProfileId,
  normalizeProfileId,
  defaultLayout,
  normaliseLayout,
  getProfile,
  listProfiles,
  saveProfile,
  resetProfile
};
