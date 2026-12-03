'use strict';
/**
 * documentTemplates.js — Independent company logos and customizable document
 * templates persisted in SQLite (Modification 2).
 *
 * Strict isolation rules:
 *  - Two completely independent operational profiles:
 *      'seller' — Sales receipts, Sales invoices, Payment receipts
 *      'admin'  — Purchase bills, Accounting reports, Financial statements
 *  - Logos are keyed by (company_id, profile_id) so Seller and Accounting &
 *    Business each own an independent PNG/JPG/JPEG logo.
 *  - Document types are validated per profile: saving or duplicating a Seller
 *    template can NEVER affect Accounting & Business, and vice versa.
 *  - Read paths are 100% pure read-only (no INSERT/UPDATE side effects on GET),
 *    synthesizing built-in defaults until customized.
 *  - Never touches any accounting, inventory, or journal table.
 */

const crypto = require('crypto');
const { logAudit } = require('./accountingEngine');
const { recordConfigChange } = require('./accessPoint');
const printingProfiles = require('./printingProfiles');

const PROFILE_IDS = ['seller', 'admin'];

const PROFILE_DOCUMENT_TYPES = {
  seller: ['sales_receipt', 'sales_invoice', 'payment_receipt'],
  admin: ['purchase_bill', 'accounting_report', 'financial_statement']
};

const ALL_DOCUMENT_TYPES = [
  ...PROFILE_DOCUMENT_TYPES.seller,
  ...PROFILE_DOCUMENT_TYPES.admin
];

const BUILTIN_TEMPLATE_NAMES = {
  sales_receipt: 'Standard Sales Receipt',
  sales_invoice: 'Standard Sales Invoice',
  payment_receipt: 'Standard Payment Receipt',
  purchase_bill: 'Standard Purchase Bill',
  accounting_report: 'Standard Accounting Report',
  financial_statement: 'Standard Financial Statement'
};

const VALID_PAPERS = ['58mm', '80mm', 'A4', 'custom'];
const VALID_FONTS = ['monospace', 'sans', 'serif'];
const VALID_ALIGNS = ['left', 'center', 'right'];
const VALID_LOGO_POSITIONS = ['top', 'header_left', 'header_right', 'below_title'];
const ALLOWED_LOGO_MIMES = new Set(['image/png', 'image/jpeg']);
const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MiB decoded image limit

const TEMPLATE_SHOW_FIELDS = [
  'logo',
  'businessName',
  'address',
  'phone',
  'email',
  'taxId',
  'title',
  'headerText',
  'documentNumber',
  'date',
  'cashier',
  'customer',
  'itemDetails',
  'taxBreakdown',
  'totals',
  'paymentMethod',
  'transactionDetails',
  'customMessage',
  'footer',
  'cutLine'
];

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function normalizeProfileId(candidate) {
  const value = String(candidate || '').trim().toLowerCase();
  if (value === 'seller') return 'seller';
  if (value === 'admin' || value === 'accounting') return 'admin';
  return null;
}

function isDocumentTypeForProfile(profileId, documentType) {
  const list = PROFILE_DOCUMENT_TYPES[profileId];
  return Array.isArray(list) && list.includes(String(documentType || '').trim());
}

function profileForDocumentType(documentType) {
  if (PROFILE_DOCUMENT_TYPES.seller.includes(documentType)) return 'seller';
  if (PROFILE_DOCUMENT_TYPES.admin.includes(documentType)) return 'admin';
  return null;
}

function builtinTemplateId(profileId, documentType) {
  return `builtin:${profileId}:${documentType}`;
}

function parseBuiltinTemplateId(id) {
  const match = /^builtin:(seller|admin):([a-z_]+)$/.exec(String(id || ''));
  if (!match) return null;
  const [, profileId, documentType] = match;
  if (!isDocumentTypeForProfile(profileId, documentType)) return null;
  return { profileId, documentType };
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function cleanStr(value, maxLen, fallback = '') {
  if (typeof value !== 'string') return fallback;
  return value.slice(0, maxLen);
}

function defaultTemplateConfig(profileId, documentType) {
  const show = {};
  for (const field of TEMPLATE_SHOW_FIELDS) show[field] = true;

  const base = {
    paper: 'A4',
    customWidthMm: 80,
    customHeightMm: 0,
    fontSize: 10,
    fontFamily: 'sans',
    bold: false,
    lineSpacing: 1.35,
    marginTopMm: 12,
    marginRightMm: 12,
    marginBottomMm: 12,
    marginLeftMm: 12,
    sectionSpacingMm: 4,
    align: 'left',
    bodyAlign: 'left',
    logoWidthMm: 40,
    logoMaxHeightMm: 22,
    logoPosition: 'header_left',
    logoAlign: 'left',
    title: 'DOCUMENT',
    headerText: '',
    customMessage: '',
    footerMessage: 'Thank you for your business!',
    copies: 1,
    companyOverride: {
      name: '',
      address: '',
      phone: '',
      email: '',
      taxId: ''
    },
    show: { ...show, cutLine: false }
  };

  if (documentType === 'sales_receipt') {
    return normaliseTemplateConfig({
      ...base,
      paper: '80mm',
      fontFamily: 'monospace',
      fontSize: 10,
      marginTopMm: 3,
      marginRightMm: 3,
      marginBottomMm: 3,
      marginLeftMm: 3,
      sectionSpacingMm: 2,
      align: 'center',
      bodyAlign: 'left',
      logoWidthMm: 32,
      logoMaxHeightMm: 18,
      logoPosition: 'top',
      logoAlign: 'center',
      title: 'SALES RECEIPT',
      headerText: '',
      customMessage: '',
      footerMessage: 'Thank you for your business!',
      show: { ...show, cutLine: true }
    }, profileId, documentType);
  }

  if (documentType === 'sales_invoice') {
    return normaliseTemplateConfig({
      ...base,
      paper: 'A4',
      fontFamily: 'sans',
      fontSize: 10,
      title: 'SALES INVOICE',
      headerText: '',
      customMessage: 'Please quote the invoice number on all payments.',
      footerMessage: 'Thank you for your business!',
      show: { ...show, cutLine: false }
    }, profileId, documentType);
  }

  if (documentType === 'payment_receipt') {
    return normaliseTemplateConfig({
      ...base,
      paper: '80mm',
      fontFamily: 'monospace',
      fontSize: 10,
      marginTopMm: 3,
      marginRightMm: 3,
      marginBottomMm: 3,
      marginLeftMm: 3,
      sectionSpacingMm: 2,
      align: 'center',
      bodyAlign: 'left',
      logoWidthMm: 30,
      logoMaxHeightMm: 16,
      logoPosition: 'top',
      logoAlign: 'center',
      title: 'PAYMENT RECEIPT',
      headerText: '',
      customMessage: 'Official receipt of payment.',
      footerMessage: 'Payment received with thanks.',
      show: { ...show, itemDetails: false, taxBreakdown: false, cutLine: true }
    }, profileId, documentType);
  }

  if (documentType === 'purchase_bill') {
    return normaliseTemplateConfig({
      ...base,
      paper: 'A4',
      fontFamily: 'sans',
      fontSize: 10,
      title: 'PURCHASE BILL',
      headerText: 'Accounts Payable Record',
      customMessage: '',
      footerMessage: 'Authorized Purchase Document',
      show: { ...show, cutLine: false }
    }, profileId, documentType);
  }

  if (documentType === 'accounting_report') {
    return normaliseTemplateConfig({
      ...base,
      paper: 'A4',
      fontFamily: 'sans',
      fontSize: 9.5,
      title: 'ACCOUNTING REPORT',
      headerText: 'Internal Accounting Schedule',
      customMessage: '',
      footerMessage: 'Generated by JENESIS Accounting & Business',
      show: { ...show, customer: false, paymentMethod: false, taxBreakdown: false, cutLine: false }
    }, profileId, documentType);
  }

  // financial_statement
  return normaliseTemplateConfig({
    ...base,
    paper: 'A4',
    fontFamily: 'serif',
    fontSize: 10,
    marginTopMm: 14,
    marginRightMm: 14,
    marginBottomMm: 14,
    marginLeftMm: 14,
    align: 'center',
    logoPosition: 'top',
    logoAlign: 'center',
    title: 'FINANCIAL STATEMENT',
    headerText: 'Official Financial Statement',
    customMessage: 'Figures reported in company functional currency.',
    footerMessage: 'Prepared in accordance with company accounting policies',
    show: { ...show, customer: false, paymentMethod: false, taxBreakdown: false, cutLine: false }
  }, profileId, documentType);
}

function normaliseTemplateConfig(input, profileId = 'seller', documentType = 'sales_receipt') {
  const raw = input && typeof input === 'object' ? input : {};
  const isThermalDefault = documentType === 'sales_receipt' || documentType === 'payment_receipt';
  const paper = VALID_PAPERS.includes(raw.paper) ? raw.paper : (isThermalDefault ? '80mm' : 'A4');
  const fontFamily = VALID_FONTS.includes(raw.fontFamily) ? raw.fontFamily : (isThermalDefault ? 'monospace' : 'sans');

  const show = {};
  const incomingShow = raw.show && typeof raw.show === 'object' ? raw.show : {};
  for (const field of TEMPLATE_SHOW_FIELDS) {
    const defaultOn = field === 'cutLine' ? (paper === '58mm' || paper === '80mm') : true;
    show[field] = bool(incomingShow[field], defaultOn);
  }

  const rawOverride = raw.companyOverride && typeof raw.companyOverride === 'object' ? raw.companyOverride : {};
  const companyOverride = {
    name: cleanStr(rawOverride.name, 120, '').trim(),
    address: cleanStr(rawOverride.address, 220, '').trim(),
    phone: cleanStr(rawOverride.phone, 60, '').trim(),
    email: cleanStr(rawOverride.email, 120, '').trim(),
    taxId: cleanStr(rawOverride.taxId, 60, '').trim()
  };

  const defaultMargin = (paper === '58mm' || paper === '80mm') ? 3 : 12;

  return {
    paper,
    customWidthMm: clamp(raw.customWidthMm, 20, 400, 80),
    customHeightMm: clamp(raw.customHeightMm, 0, 2000, 0),
    fontSize: clamp(raw.fontSize, 7, 18, 10),
    fontFamily,
    bold: bool(raw.bold, false),
    lineSpacing: clamp(raw.lineSpacing, 1, 2.5, 1.35),
    marginTopMm: clamp(raw.marginTopMm, 0, 40, defaultMargin),
    marginRightMm: clamp(raw.marginRightMm, 0, 40, defaultMargin),
    marginBottomMm: clamp(raw.marginBottomMm, 0, 40, defaultMargin),
    marginLeftMm: clamp(raw.marginLeftMm, 0, 40, defaultMargin),
    sectionSpacingMm: clamp(raw.sectionSpacingMm, 1, 16, isThermalDefault ? 2 : 4),
    align: VALID_ALIGNS.includes(raw.align) ? raw.align : (isThermalDefault ? 'center' : 'left'),
    bodyAlign: VALID_ALIGNS.includes(raw.bodyAlign) ? raw.bodyAlign : 'left',
    logoWidthMm: clamp(raw.logoWidthMm, 12, 120, isThermalDefault ? 32 : 40),
    logoMaxHeightMm: clamp(raw.logoMaxHeightMm, 8, 60, isThermalDefault ? 18 : 22),
    logoPosition: VALID_LOGO_POSITIONS.includes(raw.logoPosition) ? raw.logoPosition : (isThermalDefault ? 'top' : 'header_left'),
    logoAlign: VALID_ALIGNS.includes(raw.logoAlign) ? raw.logoAlign : (isThermalDefault ? 'center' : 'left'),
    title: cleanStr(raw.title, 80, BUILTIN_TEMPLATE_NAMES[documentType] || 'DOCUMENT'),
    headerText: cleanStr(raw.headerText, 240, ''),
    customMessage: cleanStr(raw.customMessage, 400, ''),
    footerMessage: cleanStr(raw.footerMessage, 240, ''),
    copies: Math.round(clamp(raw.copies, 1, 10, 1)),
    companyOverride,
    show
  };
}

// ===========================================================================
// COMPANY LOGOS (PNG, JPG, JPEG — Independent per Profile)
// ===========================================================================

/**
 * Validates a base64 image data URL:
 *  - Accepts ONLY PNG (`image/png`) or JPG/JPEG (`image/jpeg`, `image/jpg`).
 *  - Verifies actual binary magic bytes (rejects SVG, HTML, scripts, renamed files).
 *  - Enforces max 2 MiB decoded size.
 */
function validateLogoDataUrl(rawDataUrl) {
  if (typeof rawDataUrl !== 'string' || !rawDataUrl.trim()) {
    throw makeError('INVALID_LOGO_FORMAT', 'A PNG, JPG, or JPEG logo image is required.');
  }
  const match = /^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawDataUrl.trim());
  if (!match) {
    throw makeError('INVALID_LOGO_FORMAT', 'Only PNG, JPG, and JPEG images are allowed.');
  }
  let mimeType = match[1].toLowerCase();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (!ALLOWED_LOGO_MIMES.has(mimeType)) {
    throw makeError('INVALID_LOGO_FORMAT', 'Only PNG, JPG, and JPEG images are allowed.');
  }

  const cleanB64 = match[2].replace(/\s+/g, '');
  const buf = Buffer.from(cleanB64, 'base64');
  if (!buf || buf.length < 8) {
    throw makeError('INVALID_LOGO_FORMAT', 'The uploaded image file is empty or corrupted.');
  }
  if (buf.length > MAX_LOGO_BYTES) {
    throw makeError('LOGO_TOO_LARGE', 'Logo file exceeds the 2 MB maximum size.');
  }

  // Verify binary magic bytes
  const isPng =
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  const isJpeg =
    buf.length >= 3 &&
    buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

  if (mimeType === 'image/png' && !isPng) {
    throw makeError('INVALID_LOGO_FORMAT', 'File contents do not match PNG image format.');
  }
  if (mimeType === 'image/jpeg' && !isJpeg) {
    throw makeError('INVALID_LOGO_FORMAT', 'File contents do not match JPG/JPEG image format.');
  }

  return {
    mimeType,
    byteSize: buf.length,
    dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`
  };
}

function getLogo(db, companyId, rawProfileId) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    throw makeError('INVALID_PRINTING_PROFILE', 'Unknown printing profile. Expected "seller" or "admin".');
  }
  const row = db.prepare(`
    SELECT profile_id, mime_type, filename, data_url, byte_size, updated_at, updated_by
    FROM printing_logos
    WHERE company_id = ? AND profile_id = ?
  `).get(companyId, profileId);

  if (!row) {
    return {
      profileId,
      hasLogo: false,
      mimeType: null,
      filename: null,
      dataUrl: null,
      byteSize: 0,
      updatedAt: null,
      updatedBy: null
    };
  }

  return {
    profileId,
    hasLogo: true,
    mimeType: row.mime_type,
    filename: row.filename || '',
    dataUrl: row.data_url,
    byteSize: row.byte_size,
    updatedAt: row.updated_at || null,
    updatedBy: row.updated_by || null
  };
}

function listLogos(db, companyId) {
  return {
    seller: getLogo(db, companyId, 'seller'),
    admin: getLogo(db, companyId, 'admin')
  };
}

function saveLogo(db, { companyId, profileId: rawProfileId, dataUrl, filename = '', user }) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    throw makeError('INVALID_PRINTING_PROFILE', 'Unknown printing profile. Expected "seller" or "admin".');
  }

  const validated = validateLogoDataUrl(dataUrl);
  const safeFilename = cleanStr(String(filename || ''), 160, '').replace(/[\\/:*?"<>|]/g, '_');
  const now = new Date().toISOString();
  const actor = (user && (user.full_name || user.username || user.id)) || null;

  db.prepare(`
    INSERT INTO printing_logos (company_id, profile_id, mime_type, filename, data_url, byte_size, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, profile_id) DO UPDATE SET
      mime_type = excluded.mime_type,
      filename = excluded.filename,
      data_url = excluded.data_url,
      byte_size = excluded.byte_size,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by
  `).run(companyId, profileId, validated.mimeType, safeFilename, validated.dataUrl, validated.byteSize, now, actor);

  try { recordConfigChange(db, companyId, 'printing'); } catch (_) { /* best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'UPDATE_PRINTING_LOGO',
      profileId,
      `Uploaded ${validated.mimeType} logo (${validated.byteSize} bytes) for ${profileId} profile`
    );
  }

  return getLogo(db, companyId, profileId);
}

function deleteLogo(db, { companyId, profileId: rawProfileId, user }) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    throw makeError('INVALID_PRINTING_PROFILE', 'Unknown printing profile. Expected "seller" or "admin".');
  }

  db.prepare(`
    DELETE FROM printing_logos
    WHERE company_id = ? AND profile_id = ?
  `).run(companyId, profileId);

  try { recordConfigChange(db, companyId, 'printing'); } catch (_) { /* best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'DELETE_PRINTING_LOGO',
      profileId,
      `Removed company logo for ${profileId} profile`
    );
  }

  return getLogo(db, companyId, profileId);
}

// ===========================================================================
// DOCUMENT TEMPLATES (6 Document Types Across 2 Independent Profiles)
// ===========================================================================

function rowToTemplate(row) {
  let parsed = null;
  try { parsed = JSON.parse(row.config_json); } catch (_) { parsed = null; }
  return {
    id: row.id,
    profileId: row.profile_id,
    documentType: row.document_type,
    name: row.name,
    isDefault: Boolean(row.is_default),
    isBuiltin: Boolean(row.is_builtin),
    saved: true,
    config: parsed
      ? normaliseTemplateConfig(parsed, row.profile_id, row.document_type)
      : defaultTemplateConfig(row.profile_id, row.document_type),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    updatedBy: row.updated_by || null
  };
}

function virtualBuiltin(profileId, documentType, isDefault = true) {
  return {
    id: builtinTemplateId(profileId, documentType),
    profileId,
    documentType,
    name: BUILTIN_TEMPLATE_NAMES[documentType] || documentType,
    isDefault,
    isBuiltin: true,
    saved: false,
    config: defaultTemplateConfig(profileId, documentType),
    createdAt: null,
    updatedAt: null,
    updatedBy: null
  };
}

/**
 * Pure read-only listing of templates.
 * Always guarantees the built-in template is present for every requested
 * (profileId, documentType), and ensures exactly one template per document
 * type is marked `isDefault: true`.
 */
function listTemplates(db, companyId, { profileId: rawProfileId = null, documentType = null } = {}) {
  let profiles = PROFILE_IDS;
  if (rawProfileId) {
    const pid = normalizeProfileId(rawProfileId);
    if (!pid) {
      throw makeError('INVALID_PRINTING_PROFILE', 'Unknown printing profile. Expected "seller" or "admin".');
    }
    profiles = [pid];
  }

  if (documentType) {
    if (!ALL_DOCUMENT_TYPES.includes(documentType)) {
      throw makeError('INVALID_DOCUMENT_TYPE', 'Unknown document type.');
    }
    if (profiles.length === 1 && !isDocumentTypeForProfile(profiles[0], documentType)) {
      throw makeError('INVALID_DOCUMENT_TYPE', `Document type "${documentType}" does not belong to profile "${profiles[0]}".`);
    }
  }

  const rows = db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    FROM document_templates
    WHERE company_id = ?
    ORDER BY is_builtin DESC, created_at ASC, id ASC
  `).all(companyId);

  const out = [];
  for (const pid of profiles) {
    const types = documentType
      ? PROFILE_DOCUMENT_TYPES[pid].filter((dt) => dt === documentType)
      : PROFILE_DOCUMENT_TYPES[pid];

    for (const dt of types) {
      const matching = rows.filter((r) => r.profile_id === pid && r.document_type === dt).map(rowToTemplate);
      const bId = builtinTemplateId(pid, dt);
      const hasBuiltin = matching.some((t) => t.id === bId || t.isBuiltin);
      const hasActive = matching.some((t) => t.isDefault);
      if (!hasBuiltin) {
        matching.unshift(virtualBuiltin(pid, dt, !hasActive));
      } else if (!hasActive && matching.length > 0) {
        matching[0].isDefault = true;
      }
      out.push(...matching);
    }
  }
  return out;
}

function getActiveTemplate(db, companyId, rawProfileId, documentType) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    throw makeError('INVALID_PRINTING_PROFILE', 'Unknown printing profile. Expected "seller" or "admin".');
  }
  if (!isDocumentTypeForProfile(profileId, documentType)) {
    throw makeError('INVALID_DOCUMENT_TYPE', `Document type "${documentType}" does not belong to profile "${profileId}".`);
  }
  const templates = listTemplates(db, companyId, { profileId, documentType });
  return templates.find((t) => t.isDefault) || templates[0];
}

function getActiveTemplateBundle(db, companyId, rawProfileId, documentType) {
  const profileId = normalizeProfileId(rawProfileId);
  if (!profileId) {
    throw makeError('INVALID_PRINTING_PROFILE', 'Unknown printing profile. Expected "seller" or "admin".');
  }
  if (!isDocumentTypeForProfile(profileId, documentType)) {
    throw makeError('INVALID_DOCUMENT_TYPE', `Document type "${documentType}" does not belong to profile "${profileId}".`);
  }
  return {
    profileId,
    documentType,
    template: getActiveTemplate(db, companyId, profileId, documentType),
    logo: getLogo(db, companyId, profileId),
    profile: printingProfiles.getProfile(db, companyId, profileId)
  };
}

function ensureMaterialized(db, companyId, id, user) {
  const existing = db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    FROM document_templates
    WHERE company_id = ? AND id = ?
  `).get(companyId, id);
  if (existing) return existing;

  const parsedBuiltin = parseBuiltinTemplateId(id);
  if (!parsedBuiltin) {
    throw makeError('TEMPLATE_NOT_FOUND', 'Document template not found.');
  }

  const { profileId, documentType } = parsedBuiltin;
  const hasOtherActive = db.prepare(`
    SELECT 1 FROM document_templates
    WHERE company_id = ? AND profile_id = ? AND document_type = ? AND is_default = 1
    LIMIT 1
  `).get(companyId, profileId, documentType);

  const now = new Date().toISOString();
  const actor = (user && (user.full_name || user.username || user.id)) || null;
  const cfg = defaultTemplateConfig(profileId, documentType);
  db.prepare(`
    INSERT INTO document_templates (
      id, company_id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
  `).run(
    id,
    companyId,
    profileId,
    documentType,
    BUILTIN_TEMPLATE_NAMES[documentType] || documentType,
    hasOtherActive ? 0 : 1,
    JSON.stringify(cfg),
    now,
    now,
    actor
  );

  return db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    FROM document_templates
    WHERE company_id = ? AND id = ?
  `).get(companyId, id);
}

function saveTemplate(db, { companyId, id, name, config, profileId: expectedProfile, documentType: expectedDocType, setDefault, user }) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw makeError('INVALID_TEMPLATE_CONFIG', 'A template configuration object is required.');
  }

  const row = ensureMaterialized(db, companyId, id, user);
  if (expectedProfile) {
    const pid = normalizeProfileId(expectedProfile);
    if (pid !== row.profile_id) {
      throw makeError('INVALID_PRINTING_PROFILE', 'Template does not belong to the specified profile.');
    }
  }
  if (expectedDocType && expectedDocType !== row.document_type) {
    throw makeError('INVALID_DOCUMENT_TYPE', 'Template does not belong to the specified document type.');
  }

  const nextName = cleanStr(typeof name === 'string' && name.trim() ? name.trim() : row.name, 80, row.name);
  const normalised = normaliseTemplateConfig(config, row.profile_id, row.document_type);
  const now = new Date().toISOString();
  const actor = (user && (user.full_name || user.username || user.id)) || null;

  db.transaction(() => {
    if (setDefault === true) {
      db.prepare(`
        UPDATE document_templates
        SET is_default = 0
        WHERE company_id = ? AND profile_id = ? AND document_type = ?
      `).run(companyId, row.profile_id, row.document_type);
    }

    db.prepare(`
      UPDATE document_templates
      SET name = ?,
          config_json = ?,
          is_default = CASE WHEN ? = 1 THEN 1 ELSE is_default END,
          updated_at = ?,
          updated_by = ?
      WHERE company_id = ? AND id = ?
    `).run(nextName, JSON.stringify(normalised), setDefault === true ? 1 : 0, now, actor, companyId, row.id);
  })();

  try { recordConfigChange(db, companyId, 'printing'); } catch (_) { /* best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'UPDATE_DOCUMENT_TEMPLATE',
      row.id,
      `Saved ${row.profile_id}/${row.document_type} template "${nextName}" (paper=${normalised.paper})`
    );
  }

  const updated = db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    FROM document_templates
    WHERE company_id = ? AND id = ?
  `).get(companyId, row.id);
  return rowToTemplate(updated);
}

function duplicateTemplate(db, { companyId, id, name, user }) {
  const source = ensureMaterialized(db, companyId, id, user);
  const newId = `tpl-${source.profile_id}-${crypto.randomUUID()}`;
  const baseName = cleanStr(
    typeof name === 'string' && name.trim() ? name.trim() : `${source.name} (Copy)`,
    80,
    `${source.name} (Copy)`
  );
  const now = new Date().toISOString();
  const actor = (user && (user.full_name || user.username || user.id)) || null;

  db.prepare(`
    INSERT INTO document_templates (
      id, company_id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
  `).run(
    newId,
    companyId,
    source.profile_id,
    source.document_type,
    baseName,
    source.config_json,
    now,
    now,
    actor
  );

  try { recordConfigChange(db, companyId, 'printing'); } catch (_) { /* best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'DUPLICATE_DOCUMENT_TEMPLATE',
      newId,
      `Duplicated ${source.profile_id}/${source.document_type} template "${source.name}" -> "${baseName}"`
    );
  }

  const created = db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    FROM document_templates
    WHERE company_id = ? AND id = ?
  `).get(companyId, newId);
  return rowToTemplate(created);
}

function activateTemplate(db, { companyId, id, user }) {
  const target = ensureMaterialized(db, companyId, id, user);
  const now = new Date().toISOString();
  const actor = (user && (user.full_name || user.username || user.id)) || null;

  db.transaction(() => {
    db.prepare(`
      UPDATE document_templates
      SET is_default = 0
      WHERE company_id = ? AND profile_id = ? AND document_type = ?
    `).run(companyId, target.profile_id, target.document_type);

    db.prepare(`
      UPDATE document_templates
      SET is_default = 1, updated_at = ?, updated_by = ?
      WHERE company_id = ? AND id = ?
    `).run(now, actor, companyId, target.id);
  })();

  try { recordConfigChange(db, companyId, 'printing'); } catch (_) { /* best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'ACTIVATE_DOCUMENT_TEMPLATE',
      target.id,
      `Set active ${target.profile_id}/${target.document_type} template to "${target.name}"`
    );
  }

  const updated = db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    FROM document_templates
    WHERE company_id = ? AND id = ?
  `).get(companyId, target.id);
  return rowToTemplate(updated);
}

function restoreTemplate(db, { companyId, id, user }) {
  const target = ensureMaterialized(db, companyId, id, user);
  const defaults = defaultTemplateConfig(target.profile_id, target.document_type);
  const restoredName = target.is_builtin
    ? (BUILTIN_TEMPLATE_NAMES[target.document_type] || target.name)
    : target.name;
  const now = new Date().toISOString();
  const actor = (user && (user.full_name || user.username || user.id)) || null;

  db.prepare(`
    UPDATE document_templates
    SET name = ?, config_json = ?, updated_at = ?, updated_by = ?
    WHERE company_id = ? AND id = ?
  `).run(restoredName, JSON.stringify(defaults), now, actor, companyId, target.id);

  try { recordConfigChange(db, companyId, 'printing'); } catch (_) { /* best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'RESTORE_DOCUMENT_TEMPLATE',
      target.id,
      `Restored ${target.profile_id}/${target.document_type} template "${restoredName}" to defaults`
    );
  }

  const updated = db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin, config_json, created_at, updated_at, updated_by
    FROM document_templates
    WHERE company_id = ? AND id = ?
  `).get(companyId, target.id);
  return rowToTemplate(updated);
}

function deleteTemplate(db, { companyId, id, user }) {
  const existing = db.prepare(`
    SELECT id, profile_id, document_type, name, is_default, is_builtin
    FROM document_templates
    WHERE company_id = ? AND id = ?
  `).get(companyId, id);

  if (!existing) {
    if (parseBuiltinTemplateId(id)) {
      throw makeError('CANNOT_DELETE_BUILTIN_TEMPLATE', 'Built-in templates cannot be deleted; use Restore Defaults instead.');
    }
    throw makeError('TEMPLATE_NOT_FOUND', 'Document template not found.');
  }

  if (existing.is_builtin) {
    throw makeError('CANNOT_DELETE_BUILTIN_TEMPLATE', 'Built-in templates cannot be deleted; use Restore Defaults instead.');
  }

  db.transaction(() => {
    db.prepare(`DELETE FROM document_templates WHERE company_id = ? AND id = ?`).run(companyId, id);
    if (existing.is_default) {
      // Re-activate the built-in template for this (profileId, documentType)
      const bId = builtinTemplateId(existing.profile_id, existing.document_type);
      const bRow = db.prepare(`SELECT id FROM document_templates WHERE company_id = ? AND id = ?`).get(companyId, bId);
      if (bRow) {
        db.prepare(`UPDATE document_templates SET is_default = 1 WHERE company_id = ? AND id = ?`).run(companyId, bId);
      }
    }
  })();

  try { recordConfigChange(db, companyId, 'printing'); } catch (_) { /* best-effort */ }

  if (user) {
    logAudit(
      companyId,
      user.id,
      user.full_name || user.username,
      'SETTINGS',
      'DELETE_DOCUMENT_TEMPLATE',
      id,
      `Deleted custom ${existing.profile_id}/${existing.document_type} template "${existing.name}"`
    );
  }

  return {
    deleted: true,
    id,
    profileId: existing.profile_id,
    documentType: existing.document_type
  };
}

module.exports = {
  PROFILE_IDS,
  PROFILE_DOCUMENT_TYPES,
  ALL_DOCUMENT_TYPES,
  BUILTIN_TEMPLATE_NAMES,
  TEMPLATE_SHOW_FIELDS,
  MAX_LOGO_BYTES,
  normalizeProfileId,
  isDocumentTypeForProfile,
  profileForDocumentType,
  builtinTemplateId,
  defaultTemplateConfig,
  normaliseTemplateConfig,
  validateLogoDataUrl,
  getLogo,
  listLogos,
  saveLogo,
  deleteLogo,
  listTemplates,
  getActiveTemplate,
  getActiveTemplateBundle,
  saveTemplate,
  duplicateTemplate,
  activateTemplate,
  restoreTemplate,
  deleteTemplate
};
