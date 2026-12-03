'use strict';
/**
 * Official ISO 4217 currency catalog for JENESIS.
 *
 * - Never invents non-ISO currency codes.
 * - Explicitly keeps XAF (Central African CFA franc) and XOF (West African
 *   CFA franc) as distinct currencies.
 * - Highlights the 6 standard starter currencies (XAF, XOF, RWF, USD, EUR, GBP)
 *   while allowing Administrators to register any valid ISO 4217 currency.
 */

const STANDARD_CODES = ['XAF', 'XOF', 'RWF', 'USD', 'EUR', 'GBP'];

/**
 * Authoritative ISO 4217 entries:
 * [code, name, defaultSymbol, defaultDecimals, defaultPlacement]
 */
const ISO_ENTRIES = [
  // Primary / standard currencies
  ['XAF', 'Central African CFA franc', 'XAF', 0, 'AFTER'],
  ['XOF', 'West African CFA franc', 'XOF', 0, 'AFTER'],
  ['RWF', 'Rwandan franc', 'RWF', 0, 'AFTER'],
  ['USD', 'US dollar', '$', 2, 'AUTO'],
  ['EUR', 'Euro', '€', 2, 'AUTO'],
  ['GBP', 'British pound', '£', 2, 'AUTO'],

  // Rest of active ISO 4217 currencies (alphabetical)
  ['AED', 'United Arab Emirates dirham', 'AED', 2, 'AFTER'],
  ['AFN', 'Afghan afghani', 'AFN', 2, 'AFTER'],
  ['ALL', 'Albanian lek', 'ALL', 2, 'AFTER'],
  ['AMD', 'Armenian dram', 'AMD', 2, 'AFTER'],
  ['ANG', 'Netherlands Antillean guilder', 'ANG', 2, 'AFTER'],
  ['AOA', 'Angolan kwanza', 'AOA', 2, 'AFTER'],
  ['ARS', 'Argentine peso', 'ARS', 2, 'AFTER'],
  ['AUD', 'Australian dollar', 'A$', 2, 'BEFORE'],
  ['AWG', 'Aruban florin', 'AWG', 2, 'AFTER'],
  ['AZN', 'Azerbaijani manat', 'AZN', 2, 'AFTER'],
  ['BAM', 'Bosnia and Herzegovina convertible mark', 'BAM', 2, 'AFTER'],
  ['BBD', 'Barbadian dollar', 'BBD', 2, 'AFTER'],
  ['BDT', 'Bangladeshi taka', 'BDT', 2, 'AFTER'],
  ['BGN', 'Bulgarian lev', 'BGN', 2, 'AFTER'],
  ['BHD', 'Bahraini dinar', 'BHD', 3, 'AFTER'],
  ['BIF', 'Burundian franc', 'BIF', 0, 'AFTER'],
  ['BMD', 'Bermudian dollar', 'BMD', 2, 'AFTER'],
  ['BND', 'Brunei dollar', 'BND', 2, 'AFTER'],
  ['BOB', 'Bolivian boliviano', 'BOB', 2, 'AFTER'],
  ['BRL', 'Brazilian real', 'R$', 2, 'BEFORE'],
  ['BSD', 'Bahamian dollar', 'BSD', 2, 'AFTER'],
  ['BTN', 'Bhutanese ngultrum', 'BTN', 2, 'AFTER'],
  ['BWP', 'Botswana pula', 'BWP', 2, 'AFTER'],
  ['BYN', 'Belarusian ruble', 'BYN', 2, 'AFTER'],
  ['BZD', 'Belize dollar', 'BZD', 2, 'AFTER'],
  ['CAD', 'Canadian dollar', 'C$', 2, 'BEFORE'],
  ['CDF', 'Congolese franc', 'CDF', 2, 'AFTER'],
  ['CHF', 'Swiss franc', 'CHF', 2, 'AFTER'],
  ['CLP', 'Chilean peso', 'CLP', 0, 'AFTER'],
  ['CNY', 'Chinese yuan', '¥', 2, 'AUTO'],
  ['COP', 'Colombian peso', 'COP', 2, 'AFTER'],
  ['CRC', 'Costa Rican colón', 'CRC', 2, 'AFTER'],
  ['CUP', 'Cuban peso', 'CUP', 2, 'AFTER'],
  ['CVE', 'Cape Verdean escudo', 'CVE', 2, 'AFTER'],
  ['CZK', 'Czech koruna', 'CZK', 2, 'AFTER'],
  ['DJF', 'Djiboutian franc', 'DJF', 0, 'AFTER'],
  ['DKK', 'Danish krone', 'DKK', 2, 'AFTER'],
  ['DOP', 'Dominican peso', 'DOP', 2, 'AFTER'],
  ['DZD', 'Algerian dinar', 'DZD', 2, 'AFTER'],
  ['EGP', 'Egyptian pound', 'EGP', 2, 'AFTER'],
  ['ERN', 'Eritrean nakfa', 'ERN', 2, 'AFTER'],
  ['ETB', 'Ethiopian birr', 'ETB', 2, 'AFTER'],
  ['FJD', 'Fijian dollar', 'FJD', 2, 'AFTER'],
  ['FKP', 'Falkland Islands pound', 'FKP', 2, 'AFTER'],
  ['GEL', 'Georgian lari', 'GEL', 2, 'AFTER'],
  ['GHS', 'Ghanaian cedi', 'GHS', 2, 'AFTER'],
  ['GIP', 'Gibraltar pound', 'GIP', 2, 'AFTER'],
  ['GMD', 'Gambian dalasi', 'GMD', 2, 'AFTER'],
  ['GNF', 'Guinean franc', 'GNF', 0, 'AFTER'],
  ['GTQ', 'Guatemalan quetzal', 'GTQ', 2, 'AFTER'],
  ['GYD', 'Guyanese dollar', 'GYD', 2, 'AFTER'],
  ['HKD', 'Hong Kong dollar', 'HK$', 2, 'BEFORE'],
  ['HNL', 'Honduran lempira', 'HNL', 2, 'AFTER'],
  ['HTG', 'Haitian gourde', 'HTG', 2, 'AFTER'],
  ['HUF', 'Hungarian forint', 'HUF', 2, 'AFTER'],
  ['IDR', 'Indonesian rupiah', 'IDR', 2, 'AFTER'],
  ['ILS', 'Israeli new shekel', '₪', 2, 'AUTO'],
  ['INR', 'Indian rupee', '₹', 2, 'AUTO'],
  ['IQD', 'Iraqi dinar', 'IQD', 3, 'AFTER'],
  ['IRR', 'Iranian rial', 'IRR', 2, 'AFTER'],
  ['ISK', 'Icelandic króna', 'ISK', 0, 'AFTER'],
  ['JMD', 'Jamaican dollar', 'JMD', 2, 'AFTER'],
  ['JOD', 'Jordanian dinar', 'JOD', 3, 'AFTER'],
  ['JPY', 'Japanese yen', '¥', 0, 'AUTO'],
  ['KES', 'Kenyan shilling', 'KES', 2, 'AFTER'],
  ['KGS', 'Kyrgyzstani som', 'KGS', 2, 'AFTER'],
  ['KHR', 'Cambodian riel', 'KHR', 2, 'AFTER'],
  ['KMF', 'Comorian franc', 'KMF', 0, 'AFTER'],
  ['KPW', 'North Korean won', 'KPW', 2, 'AFTER'],
  ['KRW', 'South Korean won', '₩', 0, 'AUTO'],
  ['KWD', 'Kuwaiti dinar', 'KWD', 3, 'AFTER'],
  ['KYD', 'Cayman Islands dollar', 'KYD', 2, 'AFTER'],
  ['KZT', 'Kazakhstani tenge', 'KZT', 2, 'AFTER'],
  ['LAK', 'Lao kip', 'LAK', 2, 'AFTER'],
  ['LBP', 'Lebanese pound', 'LBP', 2, 'AFTER'],
  ['LKR', 'Sri Lankan rupee', 'LKR', 2, 'AFTER'],
  ['LRD', 'Liberian dollar', 'LRD', 2, 'AFTER'],
  ['LSL', 'Lesotho loti', 'LSL', 2, 'AFTER'],
  ['LYD', 'Libyan dinar', 'LYD', 3, 'AFTER'],
  ['MAD', 'Moroccan dirham', 'MAD', 2, 'AFTER'],
  ['MDL', 'Moldovan leu', 'MDL', 2, 'AFTER'],
  ['MGA', 'Malagasy ariary', 'MGA', 2, 'AFTER'],
  ['MKD', 'Macedonian denar', 'MKD', 2, 'AFTER'],
  ['MMK', 'Myanmar kyat', 'MMK', 2, 'AFTER'],
  ['MNT', 'Mongolian tögrög', 'MNT', 2, 'AFTER'],
  ['MOP', 'Macanese pataca', 'MOP', 2, 'AFTER'],
  ['MRU', 'Mauritanian ouguiya', 'MRU', 2, 'AFTER'],
  ['MUR', 'Mauritian rupee', 'MUR', 2, 'AFTER'],
  ['MVR', 'Maldivian rufiyaa', 'MVR', 2, 'AFTER'],
  ['MWK', 'Malawian kwacha', 'MWK', 2, 'AFTER'],
  ['MXN', 'Mexican peso', 'MX$', 2, 'BEFORE'],
  ['MYR', 'Malaysian ringgit', 'MYR', 2, 'AFTER'],
  ['MZN', 'Mozambican metical', 'MZN', 2, 'AFTER'],
  ['NAD', 'Namibian dollar', 'NAD', 2, 'AFTER'],
  ['NGN', 'Nigerian naira', '₦', 2, 'AUTO'],
  ['NIO', 'Nicaraguan córdoba', 'NIO', 2, 'AFTER'],
  ['NOK', 'Norwegian krone', 'NOK', 2, 'AFTER'],
  ['NPR', 'Nepalese rupee', 'NPR', 2, 'AFTER'],
  ['NZD', 'New Zealand dollar', 'NZ$', 2, 'BEFORE'],
  ['OMR', 'Omani rial', 'OMR', 3, 'AFTER'],
  ['PAB', 'Panamanian balboa', 'PAB', 2, 'AFTER'],
  ['PEN', 'Peruvian sol', 'PEN', 2, 'AFTER'],
  ['PGK', 'Papua New Guinean kina', 'PGK', 2, 'AFTER'],
  ['PHP', 'Philippine peso', '₱', 2, 'AUTO'],
  ['PKR', 'Pakistani rupee', 'PKR', 2, 'AFTER'],
  ['PLN', 'Polish złoty', 'PLN', 2, 'AFTER'],
  ['PYG', 'Paraguayan guaraní', 'PYG', 0, 'AFTER'],
  ['QAR', 'Qatari riyal', 'QAR', 2, 'AFTER'],
  ['RON', 'Romanian leu', 'RON', 2, 'AFTER'],
  ['RSD', 'Serbian dinar', 'RSD', 2, 'AFTER'],
  ['RUB', 'Russian ruble', '₽', 2, 'AUTO'],
  ['SAR', 'Saudi riyal', 'SAR', 2, 'AFTER'],
  ['SBD', 'Solomon Islands dollar', 'SBD', 2, 'AFTER'],
  ['SCR', 'Seychellois rupee', 'SCR', 2, 'AFTER'],
  ['SDG', 'Sudanese pound', 'SDG', 2, 'AFTER'],
  ['SEK', 'Swedish krona', 'SEK', 2, 'AFTER'],
  ['SGD', 'Singapore dollar', 'S$', 2, 'BEFORE'],
  ['SHP', 'Saint Helena pound', 'SHP', 2, 'AFTER'],
  ['SLE', 'Sierra Leonean leone', 'SLE', 2, 'AFTER'],
  ['SOS', 'Somali shilling', 'SOS', 2, 'AFTER'],
  ['SRD', 'Surinamese dollar', 'SRD', 2, 'AFTER'],
  ['SSP', 'South Sudanese pound', 'SSP', 2, 'AFTER'],
  ['STN', 'São Tomé and Príncipe dobra', 'STN', 2, 'AFTER'],
  ['SVC', 'Salvadoran colón', 'SVC', 2, 'AFTER'],
  ['SYP', 'Syrian pound', 'SYP', 2, 'AFTER'],
  ['SZL', 'Swazi lilangeni', 'SZL', 2, 'AFTER'],
  ['THB', 'Thai baht', '฿', 2, 'AUTO'],
  ['TJS', 'Tajikistani somoni', 'TJS', 2, 'AFTER'],
  ['TMT', 'Turkmenistani manat', 'TMT', 2, 'AFTER'],
  ['TND', 'Tunisian dinar', 'TND', 3, 'AFTER'],
  ['TOP', 'Tongan paʻanga', 'TOP', 2, 'AFTER'],
  ['TRY', 'Turkish lira', '₺', 2, 'AUTO'],
  ['TTD', 'Trinidad and Tobago dollar', 'TTD', 2, 'AFTER'],
  ['TWD', 'New Taiwan dollar', 'NT$', 2, 'BEFORE'],
  ['TZS', 'Tanzanian shilling', 'TZS', 2, 'AFTER'],
  ['UAH', 'Ukrainian hryvnia', '₴', 2, 'AUTO'],
  ['UGX', 'Ugandan shilling', 'UGX', 0, 'AFTER'],
  ['UYU', 'Uruguayan peso', 'UYU', 2, 'AFTER'],
  ['UZS', 'Uzbekistani som', 'UZS', 2, 'AFTER'],
  ['VES', 'Venezuelan bolívar soberano', 'VES', 2, 'AFTER'],
  ['VND', 'Vietnamese đồng', '₫', 0, 'AUTO'],
  ['VUV', 'Vanuatu vatu', 'VUV', 0, 'AFTER'],
  ['WST', 'Samoan tālā', 'WST', 2, 'AFTER'],
  ['XCD', 'East Caribbean dollar', 'EC$', 2, 'BEFORE'],
  ['XPF', 'CFP franc', 'XPF', 0, 'AFTER'],
  ['YER', 'Yemeni rial', 'YER', 2, 'AFTER'],
  ['ZAR', 'South African rand', 'ZAR', 2, 'AFTER'],
  ['ZMW', 'Zambian kwacha', 'ZMW', 2, 'AFTER'],
  ['ZWG', 'Zimbabwe Gold', 'ZWG', 2, 'AFTER']
];

const ISO_MAP = new Map();
for (const [code, name, symbol, decimals, symbolPlacement] of ISO_ENTRIES) {
  ISO_MAP.set(code, {
    code,
    name,
    symbol,
    decimals,
    symbol_placement: symbolPlacement,
    thousands_separator: ',',
    decimal_separator: '.',
    is_standard: STANDARD_CODES.includes(code)
  });
}

function lookupIsoCurrency(code) {
  const norm = String(code || '').trim().toUpperCase();
  return ISO_MAP.get(norm) || null;
}

function isValidIsoCurrency(code) {
  return lookupIsoCurrency(code) !== null;
}

function listStandardCurrencies() {
  return STANDARD_CODES.map((c) => ({ ...ISO_MAP.get(c) }));
}

function listIsoCatalog() {
  return ISO_ENTRIES.map(([code]) => ({ ...ISO_MAP.get(code) }));
}

module.exports = {
  STANDARD_CODES,
  lookupIsoCurrency,
  isValidIsoCurrency,
  listStandardCurrencies,
  listIsoCatalog
};
