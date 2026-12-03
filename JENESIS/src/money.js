/**
 * money.js — the one place JENESIS decides how an amount of money reads.
 *
 * Before this module every screen built its own string, and a company whose
 * currency is written as a code — XFA, RWF, USD, EUR, FCFA — saw the code
 * pushed against the digits with no space at all: "1 400,00XFA". The amount
 * and the currency must be separated, and a code belongs behind the amount
 * while a graphic sign ($, €, £, ₣) belongs in front of it, which is the
 * convention of the currency itself — unless the company explicitly configures
 * symbol_placement ('before' or 'after') and custom thousands/decimal separators.
 *
 * This file holds no React and touches no DOM, so the rules are unit-tested
 * in Node (tests/money-format.test.js and tests/mod6-currency-management.test.js).
 *
 * It is DISPLAY ONLY. It never rounds, converts or stores anything: the
 * number it is given is the number that is printed, with the company's own
 * number of decimals. Stored values, journal entries, exchange rates and
 * balances are untouched.
 */

/**
 * A token made only of characters that are neither letters nor digits is a
 * graphic sign ($  €  £  ¥  ₣  ¤). Those go in front of the amount by default.
 * Anything with a letter in it is a code or an abbreviation (XAF, XOF, RWF, USD,
 * EUR, FCFA, Frw) and goes behind it by default.
 */
export function isGraphicSign(token) {
  const value = String(token == null ? '' : token).trim();
  if (!value) return false;
  return !/[A-Za-z0-9]/.test(value);
}

/** The token to print: the configured symbol, or the code when there is none. */
export function moneyToken({ symbol, code } = {}) {
  const sym = String(symbol == null ? '' : symbol).trim();
  if (sym) return sym;
  return String(code == null ? '' : code).trim();
}

function clampDecimals(decimals) {
  const n = Number(decimals);
  if (!Number.isFinite(n)) return 2;
  return Math.max(0, Math.min(6, Math.trunc(n)));
}

function formatAbsNumber(absValue, { decimals = 2, locale, thousandsSeparator, decimalSeparator } = {}) {
  const places = clampDecimals(decimals);
  const useCustomSeparators =
    (thousandsSeparator !== undefined && thousandsSeparator !== null)
    || (decimalSeparator !== undefined && decimalSeparator !== null);

  if (!useCustomSeparators) {
    return absValue.toLocaleString(locale, {
      minimumFractionDigits: places,
      maximumFractionDigits: places
    });
  }

  const tSep = thousandsSeparator !== undefined && thousandsSeparator !== null ? String(thousandsSeparator) : ',';
  const dSep = decimalSeparator !== undefined && decimalSeparator !== null ? String(decimalSeparator) : '.';
  const fixed = absValue.toFixed(places);
  const parts = fixed.split('.');
  const intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, tSep);
  return parts.length > 1 ? `${intPart}${dSep}${parts[1]}` : intPart;
}

/**
 * The amount alone, with the company's decimals and number format.
 * No currency is added. Used where the currency is named in a heading,
 * a table column or beside the figure already.
 */
export function formatAmount(value, { decimals = 2, locale, thousandsSeparator, decimalSeparator } = {}) {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  const absText = formatAbsNumber(Math.abs(safe), { decimals, locale, thousandsSeparator, decimalSeparator });
  const isNegative = safe < 0 && /[1-9]/.test(absText);
  return isNegative ? `-${absText}` : absText;
}

/**
 * The amount with its currency: "1,400 XAF", "1,400.00 RWF", "$1,400.00", "-$1,400.00".
 *
 * Alphabetic currency codes/symbols are always visually separated from the
 * digits by a space regardless of placement. Negative amounts place the minus
 * sign cleanly in front of the figure/sign ("-$1,400.00", "-1,400 XAF").
 */
export function formatMoney(value, {
  symbol,
  code,
  decimals = 2,
  locale,
  symbolPlacement,
  thousandsSeparator,
  decimalSeparator
} = {}) {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  const absText = formatAbsNumber(Math.abs(safe), { decimals, locale, thousandsSeparator, decimalSeparator });
  const isNegative = safe < 0 && /[1-9]/.test(absText);
  const sign = isNegative ? '-' : '';
  const token = moneyToken({ symbol, code });
  if (!token) return `${sign}${absText}`;

  const graphic = isGraphicSign(token);
  const normPlacement = String(symbolPlacement || '').trim().toLowerCase();
  const placement = (normPlacement === 'before' || normPlacement === 'after')
    ? normPlacement
    : (graphic ? 'before' : 'after');

  if (placement === 'before') {
    const gap = graphic ? '' : ' ';
    return `${sign}${token}${gap}${absText}`;
  }
  return `${sign}${absText} ${token}`;
}

/**
 * The same rule for a currency that is not the company's own (a foreign-currency
 * invoice, a manual FX journal, an FX revaluation). Passed explicitly so no
 * screen has to know where the currency goes.
 */
export function formatForeignMoney(value, foreign, { locale } = {}) {
  const options = foreign || {};
  return formatMoney(value, {
    symbol: options.symbol,
    code: options.code,
    decimals: options.decimals === undefined ? 2 : options.decimals,
    symbolPlacement: options.symbol_placement || options.symbolPlacement,
    thousandsSeparator: options.thousands_separator !== undefined ? options.thousands_separator : options.thousandsSeparator,
    decimalSeparator: options.decimal_separator !== undefined ? options.decimal_separator : options.decimalSeparator,
    locale
  });
}

export default formatMoney;
