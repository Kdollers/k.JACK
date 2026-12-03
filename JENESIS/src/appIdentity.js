/**
 * appIdentity.js — the four JENESIS applications.
 *
 * JEN 0.2 shipped as one program with role-based permissions. This module adds
 * the product decision JENESIS is built around: four distinct applications,
 * each with its own name, colour, menu and remembered theme, all sharing ONE
 * database and one accounting engine.
 *
 *   1. JENESIS Seller                  — red    — the counter: sales, receipts,
 *                                                customers, stock levels
 *   2. JENESIS Network & Maintenance   — green  — the upkeep: the service, the
 *                                                network, backups, integrity,
 *                                                logs. Deliberately NO
 *                                                accounting, sales, purchase,
 *                                                customer, supplier, product,
 *                                                inventory or reporting screen.
 *   3. JENESIS Accounting & Business   — blue   — the books: accounting,
 *                                                purchases, banking, reports,
 *                                                taxes, and the whole company
 *                                                record
 *   4. JENESIS Settings & Access Point — yellow — configuration: company,
 *                                                users, roles, taxes,
 *                                                currencies, backup, appearance
 *                                                and the network access point
 *
 * This file holds no React and touches no DOM by itself, so the rules are
 * unit-tested in Node (tests/four-apps.test.js).
 */

/** The four applications, in the order they are offered to the user. */
export const APP_IDS = ['seller', 'maintenance', 'admin', 'settings'];

/**
 * Everything that makes an application itself. `views` are the screens it
 * offers; `accent` mirrors the tokens bound in src/index.css so the interface
 * and the logo always carry the same colour.
 */
export const APPS = {
  seller: {
    id: 'seller',
    nameKey: 'identity.seller_name',
    shortKey: 'identity.seller_short',
    purposeKey: 'identity.seller_purpose',
    colour: 'red',
    tone: 'seller',
    iconIco: 'build/icon-seller.ico',
    iconPng: 'build/icon-seller.png',
    favicon: '/favicon-seller.png',
    accent: { light: '#dc2626', dark: '#f87171', deep: '#450a0a' },
    defaultView: 'dashboard',
    tools: { calculator: true, messenger: true },
    views: ['dashboard', 'sales', 'customers', 'inventory', 'help']
  },
  maintenance: {
    id: 'maintenance',
    nameKey: 'identity.maintenance_name',
    shortKey: 'identity.maintenance_short',
    purposeKey: 'identity.maintenance_purpose',
    colour: 'green',
    tone: 'maintenance',
    iconIco: 'build/icon-maintenance.ico',
    iconPng: 'build/icon-maintenance.png',
    favicon: '/favicon-maintenance.png',
    accent: { light: '#16a34a', dark: '#4ade80', deep: '#052e16' },
    defaultView: 'maintenance',
    // Calculator and Messenger are strictly unavailable inside Network &
    // Maintenance (enforced across UI, shortcuts, callbacks, overlays and API).
    tools: { calculator: false, messenger: false },
    // No dashboard and no inventory: a maintenance window must not be able to
    // reach financial totals or stock screens at all. It opens on its own
    // screen and has nothing else.
    views: ['maintenance', 'help']
  },
  admin: {
    id: 'admin',
    nameKey: 'identity.admin_name',
    shortKey: 'identity.admin_short',
    purposeKey: 'identity.admin_purpose',
    colour: 'blue',
    tone: 'admin',
    iconIco: 'build/icon-admin.ico',
    iconPng: 'build/icon-admin.png',
    favicon: '/favicon-admin.png',
    accent: { light: '#2563eb', dark: '#60a5fa', deep: '#0b1f4b' },
    defaultView: 'dashboard',
    tools: { calculator: true, messenger: true },
    // Configuration is no longer here. Company, users, permissions, taxes,
    // currencies and appearance belong to JENESIS Settings & Access Point,
    // where they are managed once for all four applications instead of being
    // duplicated in this one and drifting out of step with it.
    views: [
      'dashboard', 'sales', 'purchases', 'inventory', 'customers', 'suppliers',
      'banking', 'accounting', 'reports', 'maintenance', 'help'
    ]
  },
  settings: {
    id: 'settings',
    nameKey: 'identity.settings_name',
    shortKey: 'identity.settings_short',
    purposeKey: 'identity.settings_purpose',
    colour: 'yellow',
    tone: 'settings',
    iconIco: 'build/icon-settings.ico',
    iconPng: 'build/icon-settings.png',
    favicon: '/favicon-settings.png',
    accent: { light: '#d97706', dark: '#fbbf24', deep: '#451a03' },
    defaultView: 'settings',
    // Calculator and Messenger are strictly unavailable inside Settings &
    // Access Point (enforced across UI, shortcuts, callbacks, overlays and API).
    tools: { calculator: false, messenger: false },
    // Configuration changes the company record, the users and their
    // permissions, so the application itself is gated: a user who may
    // not configure anything is told so instead of being shown a screen
    // whose every action would be refused.
    accessPermission: 'settings:access',
    views: ['settings', 'help']
  }
};

/** Built-in interactive tools gated per application. */
export const TOOL_IDS = ['calculator', 'messenger'];

/**
 * True ONLY when the given application permits the named built-in tool.
 *  - Seller ('seller') & Accounting & Business ('admin'): both allowed.
 *  - Settings & Access Point ('settings') & Network & Maintenance ('maintenance'):
 *    neither is allowed.
 *  - Unknown or missing application id: denied by default.
 */
export function canUseTool(appId, toolId) {
  const app = APPS[appId];
  return Boolean(app && app.tools && app.tools[toolId] === true);
}

export function canUseCalculator(appId) {
  return canUseTool(appId, 'calculator');
}

export function canUseMessenger(appId) {
  return canUseTool(appId, 'messenger');
}

/** The product mark itself (used before an application is chosen). */
export const PRODUCT = {
  id: 'jenesis',
  name: 'JENESIS',
  tone: 'brand',
  iconIco: 'build/icon.ico',
  iconPng: 'build/icon.png',
  favicon: '/favicon.png',
  accent: { light: '#1d4ed8', dark: '#60a5fa', deep: '#0b1f4b' }
};

/** Where the launcher remembers the last application the user opened. */
export const APP_STORAGE_KEY = 'jenesis_app';

/** Where each application remembers its own Light/Dark/System choice. */
export function themeStorageKey(appId) {
  return `jenesis_theme:${appId || 'admin'}`;
}

/**
 * The single key used before the three applications existed. It is still read
 * (by the Admin application only) so nobody loses the theme they chose.
 */
export const LEGACY_THEME_STORAGE_KEY = 'jenesis_theme';

/** True for a value that names one of the four applications. */
export function isAppId(value) {
  return APP_IDS.includes(value);
}

/**
 * Resolves an application id from a command-line switch or a stored choice.
 * Unrecognised input yields null, which means "ask the user which application".
 */
export function resolveAppId(candidate) {
  if (typeof candidate !== 'string') return null;
  const value = candidate.trim().toLowerCase();
  if (isAppId(value)) return value;
  // Accept the spellings a shortcut might contain: --app=Seller, JENESIS-Seller,
  // "JENESIS Seller", "seller.exe".
  const cleaned = value.replace(/^jenesis[-\s]*/, '').replace(/\.exe$/, '').trim();
  if (isAppId(cleaned)) return cleaned;
  return null;
}

/** The application identity, falling back to the product mark. */
export function getApp(appId) {
  return APPS[appId] || null;
}

/**
 * The permission a user must hold to open the application at all, or null when
 * every signed-in user may open it. Administrators and managers configure the
 * company; everybody else uses one of the working applications.
 */
export function accessPermissionFor(appId) {
  return APPS[appId] ? APPS[appId].accessPermission || null : null;
}

/** Every screen the application offers, in menu order. */
export function viewsForApp(appId) {
  const app = APPS[appId];
  return app ? app.views.slice() : [];
}

/**
 * The screen a user lands on. A remembered screen is honoured when the
 * application offers it, so re-opening JENESIS Seller returns to Sales.
 */
export function landingViewFor(appId, rememberedView) {
  const views = viewsForApp(appId);
  if (rememberedView && views.includes(rememberedView)) return rememberedView;
  const app = APPS[appId];
  return app ? app.defaultView : 'dashboard';
}

/**
 * Hard rule, enforced in the interface as well as in the menu: an application
 * never renders a screen it does not own. The backend enforces permissions
 * independently, so this is a second gate, not the only one.
 */
export function canOpenView(appId, viewId) {
  return viewsForApp(appId).includes(viewId);
}

/** Read `--app=seller` (or a bare `seller`) out of a command line. */
/**
 * Which application this window is, resolved the same way the shell decides
 * it: the desktop bridge first, then `?app=` in the address, then the choice
 * remembered from last time. Returns null when no application has been chosen
 * yet — the launcher is showing.
 *
 * The API client uses this to tell the service which application a request
 * comes from, so the service can hold each one to its own boundaries.
 */
export function currentAppId() {
  if (typeof window === 'undefined') return null;
  try {
    const bridge = window.genesisDesktop || window.jenesisDesktop;
    const fromBridge = resolveAppId(bridge && bridge.app);
    if (fromBridge) return fromBridge;
    const fromQuery = new URLSearchParams(window.location.search).get('app');
    const resolved = resolveAppId(fromQuery);
    if (resolved) return resolved;
    return resolveAppId(window.localStorage && window.localStorage.getItem(APP_STORAGE_KEY));
  } catch (_) {
    return null; // a window with no storage and no query is simply unchosen
  }
}

export function appIdFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (const arg of argv) {
    if (typeof arg !== 'string') continue;
    const match = arg.match(/^--app[=:\s]+(.+)$/i);
    if (match) {
      const resolved = resolveAppId(match[1]);
      if (resolved) return resolved;
    }
  }
  // A bare word (for example a launcher invoked as `JENESIS seller`).
  for (const arg of argv) {
    const resolved = resolveAppId(arg);
    if (resolved) return resolved;
  }
  return null;
}

/**
 * The full name of an application, in the shape Windows shows it in the title
 * bar, on the desktop shortcut and in the Start Menu. These are proper names,
 * not the id with a capital letter, so "JENESIS Admin" has become "JENESIS
 * Accounting & Business" and the shortcut names match what the user reads.
 *
 * Kept in sync with electron/app-mode.cjs; tests/four-apps.test.js asserts the
 * two implementations agree, so a rename that forgets one of them fails.
 */
export const APP_TITLES = {
  seller: 'JENESIS Seller',
  maintenance: 'JENESIS Network & Maintenance',
  admin: 'JENESIS Accounting & Business',
  settings: 'JENESIS Settings & Access Point'
};

export function appTitle(appId) {
  return APP_TITLES[appId] || PRODUCT.name;
}

/**
 * Electron uses this to keep the four applications apart in the taskbar, so
 * each one gets its own pinned icon instead of sharing a single group.
 */
export function appUserModelId(appId) {
  return `com.jenesis.accounting.${appId || 'admin'}`;
}
