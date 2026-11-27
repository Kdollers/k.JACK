/**
 * buildDocumentHtml.js — Pure HTML/CSS builder for all 6 customizable document
 * types across both thermal receipt rolls (58mm/80mm/custom) and A4 documents.
 *
 * Pure function: no React, no DOM, no side effects, strictly READ ONLY.
 * Printing a document never inserts, updates, or deletes any accounting row.
 */

import { pageWidthMm, pageHeightMm, isRoll } from './receiptLayout.js';
import { normaliseTemplateConfig } from './documentTemplates.js';
import { formatQuantity, isReturnLine } from './buildReceiptHtml.js';

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeLogoUrl(candidate) {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

const FONT_STACKS = {
  monospace: '"Courier New", Courier, "DejaVu Sans Mono", "Liberation Mono", monospace',
  sans: '"DejaVu Sans", Arial, Helvetica, "Liberation Sans", sans-serif',
  serif: '"DejaVu Serif", "Times New Roman", Times, "Liberation Serif", serif'
};

/**
 * Resolves company details, applying non-empty per-template overrides on top
 * of the live company record.
 */
function resolveCompany(company = {}, override = {}) {
  const ov = override && typeof override === 'object' ? override : {};
  return {
    name: (ov.name && ov.name.trim()) || company.name || company.legalName || '',
    address: (ov.address && ov.address.trim()) || company.address || '',
    phone: (ov.phone && ov.phone.trim()) || company.phone || '',
    email: (ov.email && ov.email.trim()) || company.email || '',
    taxId: (ov.taxId && ov.taxId.trim()) || company.taxId || '',
    currencyCode: company.currencyCode || '',
    currencySymbol: company.currencySymbol || company.currencyCode || '',
    currencyDecimals: company.currencyDecimals,
    currencySymbolPlacement: company.currencySymbolPlacement,
    currencyThousandsSeparator: company.currencyThousandsSeparator,
    currencyDecimalSeparator: company.currencyDecimalSeparator
  };
}

/**
 * Builds complete, print-ready UTF-8 HTML for any of the 6 document types.
 *
 * @param {object} doc        Document payload (receipt, invoice, payment, bill, report, statement)
 * @param {object} company    Company info { name, address, phone, email, taxId, currencyCode }
 * @param {object} configIn   Template config (normalised internally)
 * @param {object} options    { logoDataUrl, labels, profileId, documentType }
 * @returns {string}
 */
export function buildDocumentHtml(doc = {}, company = {}, configIn = {}, options = {}) {
  const documentType = options.documentType || doc.documentType || 'sales_receipt';
  const profileId = options.profileId || (
    ['purchase_bill', 'accounting_report', 'financial_statement'].includes(documentType) ? 'admin' : 'seller'
  );
  const cfg = normaliseTemplateConfig(configIn, profileId, documentType);
  const show = cfg.show || {};
  const labels = options.labels || {};
  const t = (key, fallback) => labels[key] || fallback;

  const co = resolveCompany(company, cfg.companyOverride);
  const logoSrc = show.logo ? safeLogoUrl(options.logoDataUrl) : null;

  const width = pageWidthMm(cfg);
  const height = pageHeightMm(cfg);
  const roll = isRoll(cfg);
  const stack = FONT_STACKS[cfg.fontFamily] || FONT_STACKS.sans;
  const gapMm = cfg.sectionSpacingMm || (roll ? 2 : 4);

  const currencyCode = doc.currency || co.currencyCode || '';
  const currencySymbol = doc.currencySymbol || co.currencySymbol || currencyCode;
  const rawDecimals = doc.currencyDecimals !== undefined
    ? doc.currencyDecimals
    : (co.currencyDecimals !== undefined ? co.currencyDecimals : 2);
  const decimals = Math.max(0, Math.min(6, Number.isFinite(Number(rawDecimals)) ? Math.trunc(Number(rawDecimals)) : 2));
  const placement = doc.currencySymbolPlacement || co.currencySymbolPlacement || null;
  const thousandsSep = doc.currencyThousandsSeparator !== undefined
    ? doc.currencyThousandsSeparator
    : (co.currencyThousandsSeparator !== undefined ? co.currencyThousandsSeparator : ',');
  const decimalSep = doc.currencyDecimalSeparator !== undefined
    ? doc.currencyDecimalSeparator
    : (co.currencyDecimalSeparator !== undefined ? co.currencyDecimalSeparator : '.');

  const money = (value) => {
    const n = Number(value);
    const safe = Number.isFinite(n) ? n : 0;
    const fixed = Math.abs(safe).toFixed(decimals);
    const parts = fixed.split('.');
    const intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, String(thousandsSep));
    const text = parts.length > 1 ? `${intPart}${String(decimalSep)}${parts[1]}` : intPart;
    const sign = safe < 0 && /[1-9]/.test(text) ? '-' : '';
    const token = String(currencySymbol || '').trim();
    if (!token) return `${sign}${text}`;
    const graphic = !/[A-Za-z0-9]/.test(token);
    const normPlace = String(placement || '').trim().toLowerCase();
    const place = (normPlace === 'before' || normPlace === 'after')
      ? normPlace
      : (graphic ? 'before' : 'after');
    const safeToken = escapeHtml(token);
    if (place === 'before') {
      return `${sign}${safeToken}${graphic ? '' : ' '}${text}`;
    }
    return `${sign}${text} ${safeToken}`;
  };

  const logoMargin =
    cfg.logoAlign === 'center'
      ? '0 auto'
      : (cfg.logoAlign === 'right' ? '0 0 0 auto' : '0 auto 0 0');

  const css = [
    `@page { size: ${width}mm ${height ? height + 'mm' : 'auto'}; margin: 0; }`,
    `html, body { margin: 0; padding: 0; }`,
    `body {`,
    `  font-family: ${stack};`,
    `  font-size: ${cfg.fontSize}pt;`,
    `  font-weight: ${cfg.bold ? '700' : '400'};`,
    `  line-height: ${cfg.lineSpacing};`,
    `  color: #111827;`,
    `  background: #ffffff;`,
    `  width: ${width}mm;`,
    `  box-sizing: border-box;`,
    `  padding: ${cfg.marginTopMm}mm ${cfg.marginRightMm}mm ${cfg.marginBottomMm}mm ${cfg.marginLeftMm}mm;`,
    `}`,
    roll
      ? `.sheet { page-break-inside: auto; }`
      : `.sheet { min-height: ${Math.max(100, height - cfg.marginTopMm - cfg.marginBottomMm)}mm; display: flex; flex-direction: column; } .sheet-body { flex: 1 1 auto; }`,
    `.section { margin-bottom: ${gapMm}mm; }`,
    `.heading { text-align: ${cfg.align}; }`,
    `.body-aligned { text-align: ${cfg.bodyAlign}; }`,
    `.header-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 4mm; }`,
    `.header-row.rev { flex-direction: row-reverse; }`,
    `.header-brand { flex: 1 1 auto; }`,
    `.logo-wrap { margin-bottom: 1.5mm; }`,
    `.logo-img { display: block; width: ${cfg.logoWidthMm}mm; max-width: 100%; max-height: ${cfg.logoMaxHeightMm}mm; object-fit: contain; margin: ${logoMargin}; }`,
    `.business { font-weight: 700; font-size: ${(cfg.fontSize * (roll ? 1.25 : 1.45)).toFixed(1)}pt; line-height: 1.2; }`,
    `.header-note { font-size: ${Math.max(6.5, cfg.fontSize - 1).toFixed(1)}pt; color: #4b5563; margin-top: 1mm; }`,
    `.meta { font-size: ${Math.max(6.5, cfg.fontSize - 1).toFixed(1)}pt; color: #374151; }`,
    `.doc-title { font-weight: 700; font-size: ${(cfg.fontSize * (roll ? 1.15 : 1.35)).toFixed(1)}pt; letter-spacing: 0.04em; text-transform: uppercase; }`,
    roll
      ? `.rule { border-top: 1px dashed #111827; margin: ${Math.max(1.5, gapMm * 0.7)}mm 0; }`
      : `.rule { border-top: 1px solid #d1d5db; margin: ${Math.max(2, gapMm * 0.75)}mm 0; }`,
    `.line { display: flex; justify-content: space-between; gap: 2mm; margin-bottom: 0.8mm; }`,
    `.qty { white-space: nowrap; }`,
    `.desc { flex: 1 1 auto; overflow-wrap: anywhere; }`,
    `.amount { white-space: nowrap; text-align: right; font-variant-numeric: tabular-nums; }`,
    `.is-return { font-style: italic; }`,
    `.meta-grid { display: grid; grid-template-columns: ${roll ? '1fr' : '1fr 1fr'}; gap: ${roll ? '1mm' : '3mm'}; }`,
    `.meta-box { ${roll ? '' : 'border: 1px solid #e5e7eb; border-radius: 2mm; padding: 2.5mm;'} }`,
    `.meta-label { font-weight: 700; color: #374151; }`,
    `table.doc-table { width: 100%; border-collapse: collapse; margin-top: 1mm; }`,
    `table.doc-table th { text-align: left; font-weight: 700; border-bottom: 1.5px solid #111827; padding: 1.6mm 1.5mm; font-size: ${Math.max(7, cfg.fontSize - 0.5).toFixed(1)}pt; }`,
    `table.doc-table td { border-bottom: 1px solid #e5e7eb; padding: 1.5mm; vertical-align: top; }`,
    `table.doc-table th.num, table.doc-table td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }`,
    `.stmt-heading { font-weight: 700; font-size: ${(cfg.fontSize * 1.05).toFixed(1)}pt; border-bottom: 1px solid #9ca3af; padding-bottom: 0.8mm; margin: ${gapMm}mm 0 1.5mm; text-transform: uppercase; }`,
    `.totals-wrap { ${roll ? '' : 'margin-left: auto; max-width: 82mm; border-top: 1px solid #d1d5db; padding-top: 2mm;'} }`,
    `.total-row { display: flex; justify-content: space-between; gap: 3mm; margin-bottom: 0.8mm; font-variant-numeric: tabular-nums; }`,
    `.grand { font-weight: 700; font-size: ${(cfg.fontSize * 1.15).toFixed(1)}pt; border-top: 1.5px solid #111827; padding-top: 1.2mm; margin-top: 1mm; }`,
    `.payment-card { border: 1px solid #d1d5db; border-radius: 1.5mm; padding: ${roll ? '2mm' : '3mm'}; background: #f9fafb; }`,
    `.custom-msg { border-left: 2.5px solid #374151; padding: 1.5mm 2.5mm; font-size: ${Math.max(7, cfg.fontSize - 0.5).toFixed(1)}pt; color: #374151; background: #f9fafb; }`,
    `.footer { margin-top: ${gapMm}mm; padding-top: 2mm; border-top: 1px ${roll ? 'dashed' : 'solid'} #9ca3af; text-align: ${cfg.align}; font-size: ${Math.max(7, cfg.fontSize - 0.8).toFixed(1)}pt; color: #4b5563; }`,
    `.cut { margin-top: 3mm; text-align: center; font-size: ${Math.max(6, cfg.fontSize - 2).toFixed(1)}pt; color: #6b7280; }`,
    `tr, .line, .payment-card { page-break-inside: avoid; }`
  ].join('\n');

  const logoHtml = logoSrc
    ? `<div class="logo-wrap"><img class="logo-img" src="${logoSrc}" alt="" /></div>`
    : '';

  const companyLines = [];
  if (show.businessName && co.name) {
    companyLines.push(`<div class="business">${escapeHtml(co.name)}</div>`);
  }
  const contactBits = [];
  if (show.address && co.address) contactBits.push(escapeHtml(co.address));
  if (show.phone && co.phone) contactBits.push(`${escapeHtml(t('printing.phone', 'Tel'))}: ${escapeHtml(co.phone)}`);
  if (show.email && co.email) contactBits.push(escapeHtml(co.email));
  if (show.taxId && co.taxId) contactBits.push(`${escapeHtml(t('printing.tax_id', 'TIN'))}: ${escapeHtml(co.taxId)}`);
  if (contactBits.length) {
    companyLines.push(`<div class="meta">${contactBits.join('<br />')}</div>`);
  }
  if (show.headerText && cfg.headerText) {
    companyLines.push(`<div class="header-note">${escapeHtml(cfg.headerText)}</div>`);
  }

  const parts = [];

  // ---- Header block with logo positioning (top / header_left / header_right / below_title) ----
  const useSideLogo = logoSrc && !roll && (cfg.logoPosition === 'header_left' || cfg.logoPosition === 'header_right');
  if (useSideLogo) {
    const rev = cfg.logoPosition === 'header_right' ? ' rev' : '';
    parts.push(
      `<div class="section header-row${rev}">` +
      `  <div class="logo-side">${logoHtml}</div>` +
      `  <div class="header-brand heading">${companyLines.join('\n')}</div>` +
      `</div>`
    );
  } else {
    const headParts = [];
    if (logoSrc && cfg.logoPosition !== 'below_title') headParts.push(logoHtml);
    headParts.push(...companyLines);
    if (headParts.length) {
      parts.push(`<div class="section heading">${headParts.join('\n')}</div>`);
    }
  }

  // ---- Document Title ----
  if (show.title && cfg.title) {
    parts.push(`<div class="rule"></div><div class="section heading doc-title">${escapeHtml(cfg.title)}</div>`);
  }
  if (logoSrc && cfg.logoPosition === 'below_title') {
    parts.push(`<div class="section heading">${logoHtml}</div>`);
  }

  // ---- Metadata (Document Number, Date, Cashier/Preparer, Customer/Supplier, Transaction details) ----
  const metaLeft = [];
  if (show.documentNumber && doc.number) {
    metaLeft.push(`<div class="line"><span class="meta-label">${escapeHtml(t('printing.number', 'No'))}</span><span>${escapeHtml(doc.number)}</span></div>`);
  }
  if (show.date && doc.date) {
    metaLeft.push(`<div class="line"><span class="meta-label">${escapeHtml(t('printing.date', 'Date'))}</span><span>${escapeHtml(doc.date)}</span></div>`);
  }
  if (show.date && doc.dueDate) {
    metaLeft.push(`<div class="line"><span class="meta-label">${escapeHtml(t('printing.due_date', 'Due Date'))}</span><span>${escapeHtml(doc.dueDate)}</span></div>`);
  }
  if (show.date && doc.periodLabel) {
    metaLeft.push(`<div class="line"><span class="meta-label">${escapeHtml(t('printing.period', 'Period'))}</span><span>${escapeHtml(doc.periodLabel)}</span></div>`);
  }
  if (show.cashier && doc.cashier) {
    metaLeft.push(`<div class="line"><span class="meta-label">${escapeHtml(t('printing.cashier', 'Prepared by'))}</span><span>${escapeHtml(doc.cashier)}</span></div>`);
  }

  const metaRight = [];
  if (show.customer && doc.partyName) {
    const partyTitle = doc.partyLabel || t('printing.customer', 'Customer');
    metaRight.push(`<div class="line"><span class="meta-label">${escapeHtml(partyTitle)}</span><span>${escapeHtml(doc.partyName)}</span></div>`);
    if (doc.partyAddress) metaRight.push(`<div class="meta">${escapeHtml(doc.partyAddress)}</div>`);
    if (doc.partyPhone) metaRight.push(`<div class="meta">${escapeHtml(t('printing.phone', 'Tel'))}: ${escapeHtml(doc.partyPhone)}</div>`);
    if (doc.partyTaxId) metaRight.push(`<div class="meta">${escapeHtml(t('printing.tax_id', 'TIN'))}: ${escapeHtml(doc.partyTaxId)}</div>`);
  }
  if (show.transactionDetails && doc.transactionRef) {
    metaRight.push(`<div class="line"><span class="meta-label">${escapeHtml(t('printing.transaction_ref', 'Reference'))}</span><span>${escapeHtml(doc.transactionRef)}</span></div>`);
  }
  if (show.transactionDetails && doc.accountName) {
    metaRight.push(`<div class="line"><span class="meta-label">${escapeHtml(t('printing.account', 'Account'))}</span><span>${escapeHtml(doc.accountName)}</span></div>`);
  }

  if (metaLeft.length || metaRight.length) {
    if (roll || !metaRight.length || !metaLeft.length) {
      parts.push(`<div class="rule"></div><div class="section">${[...metaLeft, ...metaRight].join('\n')}</div>`);
    } else {
      parts.push(
        `<div class="section meta-grid">` +
        `  <div class="meta-box">${metaLeft.join('\n')}</div>` +
        `  <div class="meta-box">${metaRight.join('\n')}</div>` +
        `</div>`
      );
    }
  }

  // ---- Body by Document Type ----
  const lines = Array.isArray(doc.lines) ? doc.lines : [];
  const hasReturns = lines.some(isReturnLine);

  if (documentType === 'payment_receipt') {
    const payRows = [];
    if (show.totals) {
      payRows.push(`<div class="total-row grand"><span>${escapeHtml(t('printing.amount_received', 'Amount Paid'))}</span><span>${money(doc.amountPaid != null ? doc.amountPaid : doc.total)}</span></div>`);
    }
    if (show.paymentMethod && doc.paymentMethod) {
      payRows.push(`<div class="total-row"><span>${escapeHtml(t('printing.method', 'Payment Method'))}</span><span>${escapeHtml(doc.paymentMethod)}</span></div>`);
    }
    if (show.transactionDetails && doc.balanceRemaining != null && Number.isFinite(Number(doc.balanceRemaining))) {
      payRows.push(`<div class="total-row"><span>${escapeHtml(t('printing.balance_remaining', 'Balance Remaining'))}</span><span>${money(doc.balanceRemaining)}</span></div>`);
    }
    if (show.transactionDetails && doc.notes) {
      payRows.push(`<div class="meta" style="margin-top:1.5mm;">${escapeHtml(doc.notes)}</div>`);
    }
    if (payRows.length) {
      parts.push(`<div class="section payment-card body-aligned">${payRows.join('\n')}</div>`);
    }
  } else if (documentType === 'accounting_report' && Array.isArray(doc.tableRows)) {
    const cols = Array.isArray(doc.columns) && doc.columns.length ? doc.columns : ['Code', 'Account', 'Debit', 'Credit'];
    const headCells = cols.map((c, idx) => `<th class="${idx >= 2 ? 'num' : ''}">${escapeHtml(c)}</th>`).join('');
    const bodyRows = doc.tableRows.map((row) => {
      const cells = row.map((cell, idx) => `<td class="${idx >= 2 ? 'num' : ''}">${escapeHtml(cell)}</td>`).join('');
      return `<tr>${cells}</tr>`;
    }).join('\n');
    parts.push(
      `<div class="section body-aligned">` +
      `  <table class="doc-table"><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody></table>` +
      `</div>`
    );
    if (show.totals && Array.isArray(doc.summaryRows) && doc.summaryRows.length) {
      const sumHtml = doc.summaryRows.map((s) =>
        `<div class="total-row${s.emphasis ? ' grand' : ''}"><span>${escapeHtml(s.label || s.caption || '')}</span><span>${money(s.value)}</span></div>`
      ).join('\n');
      parts.push(`<div class="section totals-wrap">${sumHtml}</div>`);
    }
  } else if (documentType === 'financial_statement' && Array.isArray(doc.sections)) {
    const secHtml = doc.sections.map((sec) => {
      const rows = (sec.rows || []).map((r) =>
        `<tr><td>${escapeHtml(r.label || r.caption || '')}</td><td class="num">${money(r.amount)}</td></tr>`
      ).join('\n');
      const totalRow = show.totals && sec.totalLabel
        ? `<tr><td style="font-weight:700;border-top:1.5px solid #111827;">${escapeHtml(sec.totalLabel)}</td><td class="num" style="font-weight:700;border-top:1.5px solid #111827;">${money(sec.totalAmount)}</td></tr>`
        : '';
      return (
        `<div class="section body-aligned">` +
        `  <div class="stmt-heading">${escapeHtml(sec.heading || '')}</div>` +
        `  <table class="doc-table"><tbody>${rows}${totalRow}</tbody></table>` +
        `</div>`
      );
    }).join('\n');
    parts.push(secHtml);
  } else if (lines.length) {
    // Sales Receipts, Sales Invoices, Purchase Bills
    if (roll) {
      const rows = lines.map((line) => {
        const qty = formatQuantity(line.quantity);
        const unit = line.unit ? escapeHtml(line.unit) : '';
        const desc = escapeHtml(line.description || line.productName || '');
        const detail = show.itemDetails && line.sku ? `<div class="meta">${escapeHtml(line.sku)}</div>` : '';
        const up = show.itemDetails && line.unitPrice != null
          ? `<div class="meta">${escapeHtml(qty)}${unit ? ' ' + unit : ''} × ${money(line.unitPrice)}</div>`
          : '';
        const amt = money(line.lineTotal != null ? line.lineTotal : line.total);
        const ret = isReturnLine(line);
        return (
          `<div class="line${ret ? ' is-return' : ''}">` +
          `  <span class="qty">${escapeHtml(qty)}${unit ? ' ' + unit : ''}</span>` +
          `  <span class="desc">${desc}${detail}${up}${ret ? `<span class="meta"> — ${escapeHtml(t('printing.returned', 'returned'))}</span>` : ''}</span>` +
          `  <span class="amount">${amt}</span>` +
          `</div>`
        );
      });
      parts.push(`<div class="rule"></div><div class="section body-aligned">${rows.join('\n')}</div>`);
    } else {
      const rows = lines.map((line) => {
        const qty = formatQuantity(line.quantity);
        const unit = line.unit ? ` ${escapeHtml(line.unit)}` : '';
        const desc = escapeHtml(line.description || line.productName || '');
        const sku = show.itemDetails && line.sku ? `<div class="meta">${escapeHtml(line.sku)}</div>` : '';
        const amt = money(line.lineTotal != null ? line.lineTotal : line.total);
        const ret = isReturnLine(line);
        return (
          `<tr class="${ret ? 'is-return' : ''}">` +
          `  <td>${desc}${sku}${ret ? `<div class="meta">— ${escapeHtml(t('printing.returned', 'returned'))}</div>` : ''}</td>` +
          `  <td class="num">${escapeHtml(qty)}${unit}</td>` +
          (show.itemDetails ? `  <td class="num">${money(line.unitPrice)}</td>` : '') +
          `  <td class="num">${amt}</td>` +
          `</tr>`
        );
      }).join('\n');
      parts.push(
        `<div class="section body-aligned">` +
        `  <table class="doc-table"><thead><tr>` +
        `    <th>${escapeHtml(t('printing.item', 'Description'))}</th>` +
        `    <th class="num">${escapeHtml(t('printing.qty', 'Qty'))}</th>` +
        (show.itemDetails ? `    <th class="num">${escapeHtml(t('printing.unit_price', 'Unit Price'))}</th>` : '') +
        `    <th class="num">${escapeHtml(t('printing.amount', 'Amount'))}</th>` +
        `  </tr></thead><tbody>${rows}</tbody></table>` +
        `</div>`
      );
    }

    // Totals block for Receipts / Invoices / Purchase Bills
    if (show.totals) {
      const rowsOut = [];
      if (Number.isFinite(Number(doc.subtotal))) {
        rowsOut.push(`<div class="total-row"><span>${escapeHtml(t('printing.subtotal', 'Subtotal'))}</span><span>${money(doc.subtotal)}</span></div>`);
      }
      if (show.taxBreakdown && Number.isFinite(Number(doc.taxTotal)) && Number(doc.taxTotal) !== 0) {
        rowsOut.push(`<div class="total-row"><span>${escapeHtml(t('printing.tax', 'Tax'))}</span><span>${money(doc.taxTotal)}</span></div>`);
      }
      if (Number(doc.discountTotal)) {
        rowsOut.push(`<div class="total-row"><span>${escapeHtml(t('printing.discount', 'Discount'))}</span><span>${money(doc.discountTotal)}</span></div>`);
      }
      rowsOut.push(`<div class="total-row grand"><span>${escapeHtml(t('printing.total', 'TOTAL'))}</span><span>${money(doc.total)}</span></div>`);

      if (show.paymentMethod) {
        if (doc.amountPaid != null && Number(doc.amountPaid) !== 0) {
          rowsOut.push(`<div class="total-row"><span>${escapeHtml(t('printing.paid', 'Paid'))}</span><span>${money(doc.amountPaid)}</span></div>`);
        }
        if (doc.balanceDue != null && Number(doc.balanceDue) > 0) {
          rowsOut.push(`<div class="total-row"><span>${escapeHtml(t('printing.balance_due', 'Balance Due'))}</span><span>${money(doc.balanceDue)}</span></div>`);
        }
        if (doc.change != null && Number(doc.change) !== 0) {
          rowsOut.push(`<div class="total-row"><span>${escapeHtml(t('printing.change', 'Change'))}</span><span>${money(doc.change)}</span></div>`);
        }
        if (doc.paymentMethod) {
          rowsOut.push(`<div class="total-row"><span>${escapeHtml(t('printing.method', 'Method'))}</span><span>${escapeHtml(doc.paymentMethod)}</span></div>`);
        }
      }
      parts.push(`${roll ? '<div class="rule"></div>' : ''}<div class="section totals-wrap">${rowsOut.join('\n')}</div>`);
    }
  }

  if (hasReturns) {
    parts.push(`<div class="section meta">${escapeHtml(t('printing.includes_returns', 'Includes returned items.'))}</div>`);
  }

  if (show.customMessage && cfg.customMessage) {
    parts.push(`<div class="section custom-msg">${escapeHtml(cfg.customMessage)}</div>`);
  }

  const footerParts = [];
  if (show.footer && cfg.footerMessage) {
    footerParts.push(`<div class="footer">${escapeHtml(cfg.footerMessage)}</div>`);
  }
  if (show.cutLine && roll) {
    footerParts.push(`<div class="cut">--- ✂ ---</div>`);
  }

  return [
    `<!DOCTYPE html>`,
    `<html lang="en">`,
    `<head>`,
    `  <meta charset="utf-8" />`,
    `  <title>${escapeHtml(cfg.title || doc.number || 'Document')}</title>`,
    `  <style>${css}</style>`,
    `</head>`,
    `<body>`,
    `  <div class="sheet" data-document-type="${escapeHtml(documentType)}" data-profile-id="${escapeHtml(profileId)}" data-paper="${escapeHtml(cfg.paper)}">`,
    `    <div class="sheet-body">`,
    parts.join('\n'),
    `    </div>`,
    footerParts.join('\n'),
    `  </div>`,
    `</body>`,
    `</html>`
  ].join('\n');
}
