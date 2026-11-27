/**
 * documentTemplates.js — Pure client-side schema, defaults, normalisation,
 * logo validation helpers, and realistic sample documents for all 6
 * customizable document types in Modification 2.
 *
 * Holds no React and touches no DOM so it can be unit-tested directly in Node.
 */

import {
  PAPER_SIZES,
  FONT_FAMILIES,
  FONT_SIZE_MIN,
  FONT_SIZE_MAX,
  LINE_SPACING_MIN,
  LINE_SPACING_MAX,
  MARGIN_MIN_MM,
  MARGIN_MAX_MM,
  pageWidthMm,
  pageHeightMm,
  isRoll
} from './receiptLayout.js';

export {
  PAPER_SIZES,
  FONT_FAMILIES,
  FONT_SIZE_MIN,
  FONT_SIZE_MAX,
  LINE_SPACING_MIN,
  LINE_SPACING_MAX,
  MARGIN_MIN_MM,
  MARGIN_MAX_MM,
  pageWidthMm,
  pageHeightMm,
  isRoll
};

export const PROFILE_DOCUMENT_TYPES = {
  seller: ['sales_receipt', 'sales_invoice', 'payment_receipt'],
  admin: ['purchase_bill', 'accounting_report', 'financial_statement']
};

export const DOCUMENT_TYPE_META = {
  sales_receipt: {
    id: 'sales_receipt',
    profileId: 'seller',
    labelKey: 'printing.doc_sales_receipt',
    descKey: 'printing.doc_sales_receipt_desc',
    defaultPaper: '80mm'
  },
  sales_invoice: {
    id: 'sales_invoice',
    profileId: 'seller',
    labelKey: 'printing.doc_sales_invoice',
    descKey: 'printing.doc_sales_invoice_desc',
    defaultPaper: 'A4'
  },
  payment_receipt: {
    id: 'payment_receipt',
    profileId: 'seller',
    labelKey: 'printing.doc_payment_receipt',
    descKey: 'printing.doc_payment_receipt_desc',
    defaultPaper: '80mm'
  },
  purchase_bill: {
    id: 'purchase_bill',
    profileId: 'admin',
    labelKey: 'printing.doc_purchase_bill',
    descKey: 'printing.doc_purchase_bill_desc',
    defaultPaper: 'A4'
  },
  accounting_report: {
    id: 'accounting_report',
    profileId: 'admin',
    labelKey: 'printing.doc_accounting_report',
    descKey: 'printing.doc_accounting_report_desc',
    defaultPaper: 'A4'
  },
  financial_statement: {
    id: 'financial_statement',
    profileId: 'admin',
    labelKey: 'printing.doc_financial_statement',
    descKey: 'printing.doc_financial_statement_desc',
    defaultPaper: 'A4'
  }
};

export const LOGO_POSITIONS = [
  { id: 'top', labelKey: 'printing.logo_pos_top' },
  { id: 'header_left', labelKey: 'printing.logo_pos_header_left' },
  { id: 'header_right', labelKey: 'printing.logo_pos_header_right' },
  { id: 'below_title', labelKey: 'printing.logo_pos_below_title' }
];

export const LOGO_WIDTH_MIN_MM = 12;
export const LOGO_WIDTH_MAX_MM = 120;
export const LOGO_HEIGHT_MIN_MM = 8;
export const LOGO_HEIGHT_MAX_MM = 60;
export const SECTION_SPACING_MIN_MM = 1;
export const SECTION_SPACING_MAX_MM = 16;
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const ALLOWED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/jpg'];

export const TEMPLATE_SHOW_FIELDS = [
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

export const TEMPLATE_FIELD_LABEL_KEYS = {
  logo: 'printing.field_logo',
  businessName: 'printing.field_businessName',
  address: 'printing.field_address',
  phone: 'printing.field_phone',
  email: 'printing.field_email',
  taxId: 'printing.field_taxId',
  title: 'printing.field_title',
  headerText: 'printing.field_headerText',
  documentNumber: 'printing.field_documentNumber',
  date: 'printing.field_date',
  cashier: 'printing.field_cashier',
  customer: 'printing.field_customer',
  itemDetails: 'printing.field_itemDetails',
  taxBreakdown: 'printing.field_taxBreakdown',
  totals: 'printing.field_totals',
  paymentMethod: 'printing.field_paymentMethod',
  transactionDetails: 'printing.field_transactionDetails',
  customMessage: 'printing.field_customMessage',
  footer: 'printing.field_footer',
  cutLine: 'printing.field_cutLine'
};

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

export function isValidLogoFile(file) {
  if (!file) return { ok: false, code: 'INVALID_LOGO_FORMAT' };
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const extOk = name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg');
  const mimeOk = ALLOWED_LOGO_TYPES.includes(type);
  if (!mimeOk && !extOk) return { ok: false, code: 'INVALID_LOGO_FORMAT' };
  if (type && !mimeOk) return { ok: false, code: 'INVALID_LOGO_FORMAT' };
  if (Number(file.size) > MAX_LOGO_BYTES) return { ok: false, code: 'LOGO_TOO_LARGE' };
  if (Number(file.size) <= 0) return { ok: false, code: 'INVALID_LOGO_FORMAT' };
  return { ok: true, code: null };
}

export function defaultTemplateConfig(profileId = 'seller', documentType = 'sales_receipt') {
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
      logoWidthMm: 32,
      logoMaxHeightMm: 18,
      logoPosition: 'top',
      logoAlign: 'center',
      title: 'SALES RECEIPT',
      footerMessage: 'Thank you for your business!',
      show: { ...show, cutLine: true }
    }, profileId, documentType);
  }

  if (documentType === 'sales_invoice') {
    return normaliseTemplateConfig({
      ...base,
      paper: 'A4',
      fontFamily: 'sans',
      title: 'SALES INVOICE',
      customMessage: 'Please quote the invoice number on all payments.',
      footerMessage: 'Thank you for your business!'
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
      logoWidthMm: 30,
      logoMaxHeightMm: 16,
      logoPosition: 'top',
      logoAlign: 'center',
      title: 'PAYMENT RECEIPT',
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
      title: 'PURCHASE BILL',
      headerText: 'Accounts Payable Record',
      footerMessage: 'Authorized Purchase Document'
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
      footerMessage: 'Generated by JENESIS Accounting & Business',
      show: { ...show, customer: false, paymentMethod: false, taxBreakdown: false, cutLine: false }
    }, profileId, documentType);
  }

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

export function normaliseTemplateConfig(input, profileId = 'seller', documentType = 'sales_receipt') {
  const raw = input && typeof input === 'object' ? input : {};
  const isThermalDefault = documentType === 'sales_receipt' || documentType === 'payment_receipt';
  const paper = PAPER_SIZES[raw.paper] ? raw.paper : (isThermalDefault ? '80mm' : 'A4');
  const fontFamily = FONT_FAMILIES.some((f) => f.id === raw.fontFamily)
    ? raw.fontFamily
    : (isThermalDefault ? 'monospace' : 'sans');

  const show = {};
  const incomingShow = raw.show && typeof raw.show === 'object' ? raw.show : {};
  for (const field of TEMPLATE_SHOW_FIELDS) {
    const defaultOn = field === 'cutLine' ? (paper === '58mm' || paper === '80mm') : true;
    show[field] = bool(incomingShow[field], defaultOn);
  }

  const rawOverride = raw.companyOverride && typeof raw.companyOverride === 'object' ? raw.companyOverride : {};
  const companyOverride = {
    name: cleanStr(rawOverride.name, 120, ''),
    address: cleanStr(rawOverride.address, 220, ''),
    phone: cleanStr(rawOverride.phone, 60, ''),
    email: cleanStr(rawOverride.email, 120, ''),
    taxId: cleanStr(rawOverride.taxId, 60, '')
  };

  const defaultMargin = (paper === '58mm' || paper === '80mm') ? 3 : 12;

  return {
    paper,
    customWidthMm: clamp(raw.customWidthMm, 20, 400, 80),
    customHeightMm: clamp(raw.customHeightMm, 0, 2000, 0),
    fontSize: clamp(raw.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, 10),
    fontFamily,
    bold: bool(raw.bold, false),
    lineSpacing: clamp(raw.lineSpacing, LINE_SPACING_MIN, LINE_SPACING_MAX, 1.35),
    marginTopMm: clamp(raw.marginTopMm, MARGIN_MIN_MM, MARGIN_MAX_MM, defaultMargin),
    marginRightMm: clamp(raw.marginRightMm, MARGIN_MIN_MM, MARGIN_MAX_MM, defaultMargin),
    marginBottomMm: clamp(raw.marginBottomMm, MARGIN_MIN_MM, MARGIN_MAX_MM, defaultMargin),
    marginLeftMm: clamp(raw.marginLeftMm, MARGIN_MIN_MM, MARGIN_MAX_MM, defaultMargin),
    sectionSpacingMm: clamp(raw.sectionSpacingMm, SECTION_SPACING_MIN_MM, SECTION_SPACING_MAX_MM, isThermalDefault ? 2 : 4),
    align: ['left', 'center', 'right'].includes(raw.align) ? raw.align : (isThermalDefault ? 'center' : 'left'),
    bodyAlign: ['left', 'center', 'right'].includes(raw.bodyAlign) ? raw.bodyAlign : 'left',
    logoWidthMm: clamp(raw.logoWidthMm, LOGO_WIDTH_MIN_MM, LOGO_WIDTH_MAX_MM, isThermalDefault ? 32 : 40),
    logoMaxHeightMm: clamp(raw.logoMaxHeightMm, LOGO_HEIGHT_MIN_MM, LOGO_HEIGHT_MAX_MM, isThermalDefault ? 18 : 22),
    logoPosition: LOGO_POSITIONS.some((p) => p.id === raw.logoPosition)
      ? raw.logoPosition
      : (isThermalDefault ? 'top' : 'header_left'),
    logoAlign: ['left', 'center', 'right'].includes(raw.logoAlign) ? raw.logoAlign : (isThermalDefault ? 'center' : 'left'),
    title: cleanStr(raw.title, 80, 'DOCUMENT'),
    headerText: cleanStr(raw.headerText, 240, ''),
    customMessage: cleanStr(raw.customMessage, 400, ''),
    footerMessage: cleanStr(raw.footerMessage, 240, ''),
    copies: Math.round(clamp(raw.copies, 1, 10, 1)),
    companyOverride,
    show
  };
}

/** Realistic preview samples for every one of the 6 customizable document types. */
export function sampleDocumentForType(documentType, currencyCode = 'USD') {
  const today = new Date().toISOString().slice(0, 10);

  if (documentType === 'sales_receipt') {
    return {
      documentType: 'sales_receipt',
      number: 'RCP-2026-0104',
      date: today,
      cashier: 'Claire Uwase',
      partyName: 'Café Inyange',
      paymentMethod: 'Cash',
      transactionRef: 'TILL-01 / SHIFT-A',
      currency: currencyCode,
      subtotal: 4250,
      taxTotal: 765,
      total: 5015,
      amountPaid: 5500,
      change: 485,
      lines: [
        { sku: 'COF-250', description: 'Café moulu 250 g', quantity: 1.25, unit: 'kg', unitPrice: 2000, lineTotal: 2500 },
        { sku: 'SUC-1', description: 'Sucre', quantity: 2, unit: 'kg', unitPrice: 875, lineTotal: 1750 },
        { sku: 'THE-100', description: 'Thé vert', quantity: -0.5, unit: 'kg', unitPrice: 1500, lineTotal: -750 }
      ]
    };
  }

  if (documentType === 'sales_invoice') {
    return {
      documentType: 'sales_invoice',
      number: 'INV-2026-0042',
      date: today,
      dueDate: today,
      cashier: 'Claire Uwase',
      partyName: 'Horizon Logistics Ltd',
      partyAddress: 'KN 4 Ave, Kigali, Rwanda',
      partyPhone: '+250 788 555 210',
      partyTaxId: 'RW-104422901',
      paymentMethod: 'Bank Transfer',
      transactionRef: 'SO-2026-0042 / Net 15',
      currency: currencyCode,
      subtotal: 2200,
      taxTotal: 396,
      total: 2596,
      amountPaid: 1000,
      balanceDue: 1596,
      lines: [
        { sku: 'LAP-5420', description: 'Dell Latitude 14 RAM Core i7', quantity: 1, unit: 'pcs', unitPrice: 1450, lineTotal: 1450 },
        { sku: 'UPS-1500', description: 'APC Smart-UPS 1500VA LCD', quantity: 1, unit: 'pcs', unitPrice: 750, lineTotal: 750 }
      ]
    };
  }

  if (documentType === 'payment_receipt') {
    return {
      documentType: 'payment_receipt',
      number: 'PAY-2026-0088',
      date: today,
      cashier: 'Claire Uwase',
      partyName: 'Virunga Tech Solutions',
      paymentMethod: 'Mobile Money (MTN MoMo)',
      transactionRef: 'TXN-MOMO-884120 / Against INV-2026-0004',
      accountName: 'Main Mobile Money Wallet',
      currency: currencyCode,
      subtotal: 1500,
      taxTotal: 0,
      total: 1500,
      amountPaid: 1500,
      balanceRemaining: 2581.4,
      notes: 'Partial settlement received for INV-2026-0004',
      lines: []
    };
  }

  if (documentType === 'purchase_bill') {
    return {
      documentType: 'purchase_bill',
      number: 'BILL-2026-0019',
      date: today,
      dueDate: today,
      cashier: 'Patrick Mugisha',
      partyLabel: 'Supplier',
      partyName: 'Global Tech Distributors',
      partyAddress: 'Industrial Park, Kigali',
      partyPhone: '+250 788 300 400',
      partyTaxId: 'RW-108877661',
      paymentMethod: 'Bank Transfer',
      transactionRef: 'PO-2026-0019 / GRN-0019',
      currency: currencyCode,
      subtotal: 7000,
      taxTotal: 1260,
      total: 8260,
      amountPaid: 0,
      balanceDue: 8260,
      lines: [
        { sku: 'SW-24P', description: 'Cisco Catalyst 24-Port Gigabit Switch', quantity: 4, unit: 'pcs', unitPrice: 1250, lineTotal: 5000 },
        { sku: 'PAP-A4', description: 'Double A Photocopy Paper A4 (5 Reams/Box)', quantity: 40, unit: 'box', unitPrice: 50, lineTotal: 2000 }
      ]
    };
  }

  if (documentType === 'accounting_report') {
    return {
      documentType: 'accounting_report',
      number: 'RPT-TB-2026',
      date: today,
      periodLabel: `As of ${today}`,
      cashier: 'Jean-Paul Nsengiyumva',
      transactionRef: 'Trial Balance — Posted General Ledger Entries',
      currency: currencyCode,
      columns: ['Code', 'Account Name', 'Debit', 'Credit'],
      tableRows: [
        ['1010', 'Office Cash Safe', '3,250.00', '0.00'],
        ['1020', 'Operating Bank Account', '16,422.30', '0.00'],
        ['1100', 'Accounts Receivable', '4,081.40', '0.00'],
        ['2000', 'Accounts Payable', '0.00', '1,748.00'],
        ['4000', 'Sales Revenue', '0.00', '16,223.82'],
        ['5000', 'Cost of Goods Sold', '13,784.84', '0.00']
      ],
      summaryRows: [
        { caption: 'Total Debits', value: 203680.02 },
        { caption: 'Total Credits', value: 203680.02, emphasis: true }
      ]
    };
  }

  // financial_statement
  return {
    documentType: 'financial_statement',
    number: 'FS-BS-2026',
    date: today,
    periodLabel: `Statement of Financial Position as of ${today}`,
    cashier: 'Jean-Paul Nsengiyumva',
    transactionRef: 'IFRS / Double-Entry Ledger Certified',
    currency: currencyCode,
    sections: [
      {
        heading: 'Assets',
        rows: [
          { caption: 'Cash and Bank Balances', amount: 19672.30 },
          { caption: 'Accounts Receivable', amount: 4081.40 },
          { caption: 'Inventory & Fixed Assets', amount: 86611.98 }
        ],
        totalLabel: 'Total Assets',
        totalAmount: 110365.68
      },
      {
        heading: 'Liabilities & Equity',
        rows: [
          { caption: 'Accounts Payable', amount: 1748.00 },
          { caption: 'Share Capital & Retained Earnings', amount: 108228.70 },
          { caption: 'Current Period Net Profit', amount: 388.98 }
        ],
        totalLabel: 'Total Liabilities & Equity',
        totalAmount: 110365.68
      }
    ]
  };
}
