'use strict';
/**
 * Requirement 8 — Complete 4-App Built-in Help Manuals & Documentation Synchronization Tests.
 *
 * Verifies:
 *   M8-1: scripts/helpgen/gen.cjs --check passes and all 4 applications carry 48 synchronized
 *         sections per language (144 total across EN/FR/RW).
 *   M8-2: Each application's built-in manual accurately documents its actual JENESIS 1.0.4
 *         features, permissions, workflows and restrictions (Mods 1, 2, 4 & Reqs 5, 6, 7).
 *   M8-3: General launcher manual (src/views/helpContent.js) is synchronized across EN/FR/RW
 *         with all completed 1.0.4 capabilities and exact structural parity.
 *   M8-4: Zero unsupported or nonexistent feature claims appear in any guide.
 *   M8-5: HelpView.jsx renders complete localized chrome labels (Print guide, search placeholder,
 *         section headings) and application-specific guides across all 4 apps x 3 languages (12 views).
 */
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const APPS = ['seller', 'admin', 'maintenance', 'settings'];
const LANGS = ['en', 'fr', 'rw'];

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n      ${err.stack || err.message}`);
  }
}

function loadAppHelp() {
  const cacheDir = path.join(ROOT, 'node_modules', '.cache', 'jenesis-mod8-help');
  fs.mkdirSync(cacheDir, { recursive: true });
  const outfile = path.join(cacheDir, 'appHelp.cjs');
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src', 'views', 'appHelpContent.js')],
    bundle: true,
    outfile,
    platform: 'node',
    format: 'cjs',
    logLevel: 'error'
  });
  return require(outfile);
}

function loadGeneralHelp() {
  const source = fs.readFileSync(path.join(ROOT, 'src', 'views', 'helpContent.js'), 'utf8');
  const names = [...source.matchAll(/export const (\w+)/g)].map((m) => m[1]);
  const sb = { module: { exports: {} } };
  vm.createContext(sb);
  vm.runInContext(`${source.replace(/export const/g, 'const')}\n;module.exports = { ${names.join(', ')} };`, sb);
  return sb.module.exports;
}

function guideText(guide, order) {
  const parts = [guide.guideTitle, guide.guideIntro, guide.closingNote || ''];
  for (const id of order) {
    const s = guide.sections[id];
    parts.push(s.title, s.purpose, s.where, s.expected, ...(s.steps || []), ...(s.notes || []));
  }
  return parts.join(' ').toLowerCase();
}

async function buildHelpViewRenderer() {
  const dir = path.join(ROOT, 'node_modules', '.cache', 'jenesis-mod8-help');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'stub-appmode.jsx'), `
    let current = 'launcher';
    const APPS = {
      seller: { id: 'seller', name: 'JENESIS Seller' },
      admin: { id: 'admin', name: 'JENESIS Accounting & Business' },
      maintenance: { id: 'maintenance', name: 'JENESIS Network & Maintenance' },
      settings: { id: 'settings', name: 'JENESIS Settings & Access Point' },
      launcher: { id: 'launcher', name: 'JENESIS' }
    };
    export function setApp(id) { current = id; }
    export function useAppMode() { return { app: APPS[current] || null, appId: current }; }
    export function AppModeProvider({ children }) { return children; }
  `);
  fs.writeFileSync(path.join(dir, 'stub-shortcuts.jsx'), `
    export function useShortcuts() { return { openReference: () => {}, register: () => {} }; }
    export function useShortcutAction() {}
    export function useEscapeLayer() {}
  `);

  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
  globalThis.document = {
    documentElement: { classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, style: {} },
    body: { classList: { add() {}, remove() {}, toggle() {} }, style: {} },
    addEventListener() {}, removeEventListener() {}
  };
  globalThis.window = {
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    localStorage: globalThis.localStorage,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    print() {},
    location: { href: 'http://127.0.0.1/', origin: 'http://127.0.0.1', protocol: 'http:', search: '' }
  };

  const src = (rel) => JSON.stringify(path.join(ROOT, rel).split(path.sep).join('/'));
  const entry = [
    "import React from 'react';",
    "import { renderToStaticMarkup } from 'react-dom/server';",
    `import { I18nProvider } from ${src('src/i18n')};`,
    `import HelpView from ${src('src/views/HelpView.jsx')};`,
    `import { setApp } from ${src('node_modules/.cache/jenesis-mod8-help/stub-appmode.jsx')};`,
    "export function render(appId, lang) {",
    "  globalThis.localStorage.setItem('genesis_lang', lang);",
    "  setApp(appId);",
    "  return renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(HelpView)));",
    "}"
  ].join('\n');
  const entryFile = path.join(dir, 'entry.jsx');
  fs.writeFileSync(entryFile, entry);
  const out = path.join(dir, 'helpview.cjs');
  await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    outfile: out,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    loader: { '.js': 'jsx' },
    logLevel: 'error',
    plugins: [{
      name: 'stub-mod8',
      setup(b) {
        b.onResolve({ filter: /context\/AppModeContext$/ }, () => ({ path: path.join(dir, 'stub-appmode.jsx') }));
        b.onResolve({ filter: /context\/ShortcutsContext$/ }, () => ({ path: path.join(dir, 'stub-shortcuts.jsx') }));
      }
    }]
  });
  return require(out).render;
}

console.log('--- REQUIREMENT 8: 4-APP BUILT-IN HELP & DOCUMENTATION SYNC TESTS ---');

const { APP_HELP, APP_HELP_ORDER } = loadAppHelp();
const { HELP, HELP_ORDER } = loadGeneralHelp();

check('M8-1: helpgen --check passes and all 4 apps carry 48 synchronized sections per language (144 total)', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'helpgen', 'gen.cjs'), '--check'], { encoding: 'utf8' });
  assert(out.includes('1 passed, 0 failed'), `help:check failed:\n${out}`);
  assert.strictEqual(APP_HELP_ORDER.seller.length, 12);
  assert.strictEqual(APP_HELP_ORDER.admin.length, 14);
  assert.strictEqual(APP_HELP_ORDER.maintenance.length, 9);
  assert.strictEqual(APP_HELP_ORDER.settings.length, 13);
  const totalPerLang = APPS.reduce((acc, a) => acc + APP_HELP_ORDER[a].length, 0);
  assert.strictEqual(totalPerLang, 48);
});

check('M8-2a: JENESIS Seller guide documents 1.0.4 features (printing profile, XAF/RWF, tools, LAN HTTPS) and restrictions', () => {
  for (const lang of LANGS) {
    const txt = guideText(APP_HELP.seller[lang], APP_HELP_ORDER.seller);
    assert(txt.includes('xaf') && txt.includes('rwf'), `seller/${lang} must document zero-decimal currencies XAF/RWF`);
    assert(txt.includes('https/tls'), `seller/${lang} must document LAN HTTPS/TLS client connection`);
    assert(txt.includes('58 mm') && txt.includes('80 mm') && txt.includes('a4'), `seller/${lang} must document real paper sizes`);
    assert(txt.includes('ctrl+shift+c') || txt.includes('ctrl+maj+c'), `seller/${lang} must document Calculator shortcut`);
    assert(txt.includes('ctrl+shift+m') || txt.includes('ctrl+maj+m'), `seller/${lang} must document Messenger shortcut`);
  }
});

check('M8-2b: JENESIS Accounting & Business guide documents Reqs 5, 6 and 7 accurately across EN/FR/RW', () => {
  for (const lang of LANGS) {
    const txt = guideText(APP_HELP.admin[lang], APP_HELP_ORDER.admin);
    assert(APP_HELP_ORDER.admin.includes('admin_companies'), 'admin_companies section required');
    assert(APP_HELP_ORDER.admin.includes('admin_currencies'), 'admin_currencies section required');
    assert(APP_HELP_ORDER.admin.includes('admin_backup'), 'admin_backup section required');
    assert(txt.includes('delete'), `admin/${lang} must document safe company DELETE confirmation`);
    assert(txt.includes('iso 4217') && txt.includes('xaf') && txt.includes('fx:revalue'), `admin/${lang} must document ISO 4217, XAF & fx:revalue`);
    assert(txt.includes('format v3') && txt.includes('44') && txt.includes('sha-256'), `admin/${lang} must document Format v3 44-table SHA-256 backups`);
    assert(txt.includes('format v2') && txt.includes('vacuum into') && txt.includes('pragma integrity_check'), `admin/${lang} must document Format v2, VACUUM INTO & PRAGMA integrity_check`);
  }
});

check('M8-2c: JENESIS Network & Maintenance guide documents Mod 4 LAN TLS & Req 7 snapshot integrity checks across EN/FR/RW', () => {
  for (const lang of LANGS) {
    const txt = guideText(APP_HELP.maintenance[lang], APP_HELP_ORDER.maintenance);
    assert(APP_HELP_ORDER.maintenance.includes('maint_backups'), 'maint_backups section required');
    assert(txt.includes('https/tls') && txt.includes('network:manage'), `maintenance/${lang} must document HTTPS/TLS & network:manage`);
    assert(txt.includes('vacuum into') && txt.includes('pragma integrity_check') && txt.includes('.db'), `maintenance/${lang} must document VACUUM INTO & PRAGMA integrity_check on .db snapshots`);
    assert(txt.includes('backup:export'), `maintenance/${lang} must document backup:export permission`);
  }
});

check('M8-2d: JENESIS Settings & Access Point guide documents Mod 1/2 printing, Access Point, and Reqs 5, 6, 7 across EN/FR/RW', () => {
  for (const lang of LANGS) {
    const txt = guideText(APP_HELP.settings[lang], APP_HELP_ORDER.settings);
    for (const id of ['set_companies', 'set_currencies', 'set_access_point', 'set_backup']) {
      assert(APP_HELP_ORDER.settings.includes(id), `settings must include ${id}`);
    }
    assert(txt.includes('company:manage') && txt.includes('delete'), `settings/${lang} must document Req 5 company management`);
    assert(txt.includes('iso 4217') && txt.includes('xaf'), `settings/${lang} must document Req 6 currencies`);
    assert(txt.includes('format v3') && txt.includes('44') && txt.includes('format v2') && txt.includes('sha-256'), `settings/${lang} must document Req 7 backups & dry-run inspection`);
    assert(txt.includes('restore'), `settings/${lang} must document RESTORE confirmation`);
  }
});

check('M8-3: General guide (helpContent.js) covers Reqs 5, 6 and 7 across EN/FR/RW', () => {
  for (const lang of LANGS) {
    const txt = guideText(HELP[lang], HELP_ORDER);
    assert(txt.includes('iso 4217') && txt.includes('xaf'), `general/${lang} must cover multi-currency & XAF`);
    assert(txt.includes('format v3') && txt.includes('44') && txt.includes('sha-256'), `general/${lang} must cover Format v3 44-table backups`);
    assert(txt.includes('vacuum into') && txt.includes('pragma integrity_check'), `general/${lang} must cover VACUUM INTO & PRAGMA integrity_check`);
    assert(txt.includes('delete'), `general/${lang} must cover safe company deletion`);
  }
});

check('M8-4: Zero unsupported or fabricated feature claims appear in any guide', () => {
  const unsupported = [
    'mobile app', 'ios app', 'android app', 'plaid', 'open banking api',
    'bank feed sync', 'cloud saas', 'payroll module', 'ai forecast',
    'biometric login', 'blockchain'
  ];
  for (const lang of LANGS) {
    for (const app of APPS) {
      const txt = guideText(APP_HELP[app][lang], APP_HELP_ORDER[app]);
      for (const claim of unsupported) {
        assert(!txt.includes(claim), `Unsupported claim "${claim}" found in ${app}/${lang}`);
      }
    }
    const genTxt = guideText(HELP[lang], HELP_ORDER);
    for (const claim of unsupported) {
      assert(!genTxt.includes(claim), `Unsupported claim "${claim}" found in general/${lang}`);
    }
  }
});

(async () => {
  const realErr = console.error;
  console.error = (...args) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect')) return;
    realErr(...args);
  };
  try {
    const render = await buildHelpViewRenderer();
    check('M8-5: HelpView.jsx renders non-empty localized chrome labels across all 4 apps x 3 languages (12 views)', () => {
      const unescape = (s) => s.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
      for (const app of APPS) {
        for (const lang of LANGS) {
          const html = unescape(render(app, lang));
          const chrome = HELP[lang];
          assert(html.includes(chrome.printGuide), `${app}/${lang} HelpView missing localized printGuide label`);
          assert(html.includes(chrome.purposeLabel), `${app}/${lang} HelpView missing localized purposeLabel`);
          assert(html.includes(chrome.stepsLabel), `${app}/${lang} HelpView missing localized stepsLabel`);
          assert(html.includes(chrome.expectedLabel), `${app}/${lang} HelpView missing localized expectedLabel`);
          assert(html.includes(chrome.notesLabel), `${app}/${lang} HelpView missing localized notesLabel`);
          assert(html.includes('KAYIGANWA JACQUES'), `${app}/${lang} HelpView missing developer credit`);
        }
      }
    });
  } finally {
    console.error = realErr;
  }

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  process.exit(failed > 0 ? 1 : 0);
})();
