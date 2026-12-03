'use strict';
/**
 * Authentication and authorization for the JENESIS API.
 *
 *  - Passwords: scrypt with a random per-user salt (legacy SHA-256 hashes are
 *    accepted once, then upgraded on successful login).
 *  - Sessions: random 256-bit bearer tokens. Only the SHA-256 digest of a token
 *    is stored, so a database copy cannot be used to impersonate users.
 *  - Expiry: idle timeout and absolute lifetime. Logout and password changes
 *    revoke sessions.
 *  - Lockout: repeated failed logins lock the account for a short period.
 *  - Authorization: every API route declares a permission; the backend checks it.
 */
const crypto = require('crypto');
const { getDb } = require('./db');
const { isForbidden, recordRefusal } = require('./appScope');
const { hashPassword, verifyPassword, legacyHash } = require('./passwords');
const {
  effectivePermissions,
  appAccessFor
} = require('./accessPoint');

const SESSION_IDLE_MINUTES = 30;
const SESSION_ABSOLUTE_HOURS = 12;
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 200;

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------
const PERMISSIONS = [
  'dashboard:read', 'reports:read', 'audit:read',
  'contacts:read', 'contacts:write',
  'sales:read', 'sales:write', 'sales:post',
  'purchases:read', 'purchases:write', 'purchases:post',
  'inventory:read', 'inventory:write', 'inventory:adjust', 'inventory:approve',
  'stores:manage',
  'banking:read', 'banking:write', 'cash:count', 'cash:approve',
  'accounting:read', 'accounting:write', 'journal:post', 'journal:reverse',
  'fx:read', 'fx:write', 'fx:revalue',
  'company:manage', 'users:manage', 'backup:export', 'backup:restore', 'demo:reset',
  // Opening the JENESIS Settings & Access Point application. An
  // administrator and a manager only: the screens inside it change the
  // company record, the users and the permissions.
  'settings:access',
  // Retiring a record (deactivate / reactivate / delete). Deliberately NOT
  // granted to accountant, sales, purchases or inventory: only an
  // administrator and a manager may take a record out of service.
  'records:deactivate', 'records:delete',
  'messaging:read', 'messaging:write',
  // JENESIS Network & Maintenance: allow other computers on the network to reach the
  // service, and read the service log. Administrator and maintenance only.
  'network:manage', 'logs:read'
];

const READ_ALL = PERMISSIONS.filter((p) => p.endsWith(':read'));

const ROLE_PERMISSIONS = {
  admin: PERMISSIONS,
  accountant: [
    'dashboard:read', 'reports:read', 'audit:read',
    'contacts:read', 'sales:read', 'purchases:read', 'inventory:read', 'inventory:approve',
    'banking:read', 'banking:write', 'cash:count', 'cash:approve',
    'accounting:read', 'accounting:write', 'journal:post', 'journal:reverse',
    'fx:read', 'fx:write', 'fx:revalue',
    'messaging:read', 'messaging:write'
  ],
  sales: [
    'dashboard:read',
    'contacts:read', 'contacts:write',
    'sales:read', 'sales:write', 'sales:post',
    'inventory:read',
    'fx:read',
    'messaging:read', 'messaging:write'
  ],
  purchases: [
    'dashboard:read',
    'contacts:read', 'contacts:write',
    'purchases:read', 'purchases:write', 'purchases:post',
    'inventory:read',
    'fx:read',
    'messaging:read', 'messaging:write'
  ],
  // Inventory Officer: runs stores, transfers and physical counts, but cannot
  // approve their own counts (inventory:approve is deliberately absent).
  inventory: [
    'dashboard:read',
    'inventory:read', 'inventory:write', 'inventory:adjust',
    'stores:manage',
    'sales:read', 'purchases:read', 'contacts:read',
    'messaging:read', 'messaging:write',
    // The Maintenance application: the service, the network and the logs.
    'network:manage', 'logs:read'
  ],
  // Managers have full visibility but cannot change or post anything — with
  // one exception: they may retire a record. That is the level the brief
  // places delete/deactivate/reactivate at, and it is enforced here rather
  // than by hiding buttons, so a manager's request cannot be forged by
  // calling the API directly.
  manager: [...READ_ALL, 'settings:access', 'records:deactivate', 'records:delete']
};

const ROLES = Object.keys(ROLE_PERMISSIONS);

function permissionsFor(role) {
  return new Set(ROLE_PERMISSIONS[role] || []);
}

// Actions a user may perform while their password must still be changed.
const PASSWORD_CHANGE_ALLOWED = new Set(['GET /auth/me', 'POST /auth/logout', 'POST /auth/change-password']);

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------
/** Returns an error descriptor or null when the password is acceptable. */
function checkPasswordPolicy(password, username = '') {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return { code: 'PASSWORD_TOO_SHORT', error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { code: 'PASSWORD_TOO_LONG', error: `Password must be at most ${MAX_PASSWORD_LENGTH} characters.` };
  }
  if (username && password.toLowerCase() === String(username).toLowerCase()) {
    return { code: 'PASSWORD_MATCHES_USERNAME', error: 'Password must not be the same as the username.' };
  }
  if (/^(.)\1+$/.test(password)) {
    return { code: 'PASSWORD_TOO_SIMPLE', error: 'Password must not be a single repeated character.' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
function digest(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function nowIso() {
  return new Date().toISOString();
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60000).toISOString();
}

function createSession({ userId, companyId, ip = null, userAgent = null }) {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('base64url');
  const created = new Date();
  db.prepare(`
    INSERT INTO sessions (id, user_id, company_id, created_at, last_seen_at, idle_expires_at, absolute_expires_at, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    digest(token), userId, companyId, created.toISOString(), created.toISOString(),
    addMinutes(created, SESSION_IDLE_MINUTES),
    new Date(created.getTime() + SESSION_ABSOLUTE_HOURS * 3600000).toISOString(),
    ip, userAgent
  );
  return token;
}

function revokeSession(token) {
  if (!token) return;
  getDb().prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .run(nowIso(), digest(token));
}

/**
 * Revokes every live session for a user. Returns how many were revoked, so a
 * deactivation can report that open windows were closed immediately.
 */
function revokeUserSessions(userId, exceptSessionId = null) {
  const db = getDb();
  if (exceptSessionId) {
    return db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id <> ?')
      .run(nowIso(), userId, exceptSessionId).changes;
  }
  return db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .run(nowIso(), userId).changes;
}

/** Revokes every live session (global sign-out). */
function revokeAllSessions() {
  return getDb().prepare('UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL').run(nowIso()).changes;
}

/**
 * Revokes every live session bound to a specific company (used after a
 * single-company backup restore so users on the restored company must sign in
 * again without unnecessarily disrupting users on unrelated companies).
 */
function revokeCompanySessions(companyId) {
  if (!companyId) return 0;
  return getDb()
    .prepare('UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL AND company_id = ?')
    .run(nowIso(), companyId).changes;
}

/** Resolves a bearer token to a live session and user, or null. */
function resolveSession(token) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const db = getDb();
  const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(digest(token));
  if (!session || session.revoked_at) return null;
  const now = new Date();
  if (now > new Date(session.idle_expires_at) || now > new Date(session.absolute_expires_at)) {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now.toISOString(), session.id);
    return null;
  }
  const user = db.prepare(`
    SELECT id, username, full_name, email, role, company_id, active, must_change_password
    FROM users WHERE id = ?
  `).get(session.user_id);
  if (!user || !user.active) return null;

  // Enforce active company status on every request (Requirement 5 & 7):
  // if the session's company was deactivated, archived, or deleted, revoke the
  // session immediately so old client / LAN sessions cannot keep operating on it.
  if (session.company_id) {
    const compCols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    const hasStatus = compCols.includes('status');
    const comp = hasStatus
      ? db.prepare('SELECT id, status FROM companies WHERE id = ?').get(session.company_id)
      : db.prepare('SELECT id FROM companies WHERE id = ?').get(session.company_id);
    if (!comp || (hasStatus && comp.status && comp.status !== 'ACTIVE')) {
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now.toISOString(), session.id);
      return { inactiveCompany: true };
    }
  }

  // Sliding idle timeout, refreshed at most once a minute to limit writes.
  if (now - new Date(session.last_seen_at) > 60000) {
    db.prepare('UPDATE sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id = ?')
      .run(now.toISOString(), addMinutes(now, SESSION_IDLE_MINUTES), session.id);
  }
  return { session, user };
}

// ---------------------------------------------------------------------------
// Login with lockout
// ---------------------------------------------------------------------------
/**
 * Attempts a login. Returns { ok:true, user, token, mustChangePassword }
 * or { ok:false, code, error, status }.
 */
function login({ username, password, companyId: requestedCompanyId = null, ip, userAgent }) {
  const db = getDb();
  const name = typeof username === 'string' ? username.trim() : '';
  if (!name || typeof password !== 'string' || !password) {
    return { ok: false, status: 400, code: 'CREDENTIALS_REQUIRED', error: 'Username and password are required.' };
  }
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(name);
  const GENERIC = { ok: false, status: 401, code: 'INVALID_CREDENTIALS', error: 'Invalid username or password.' };

  if (!user) {
    // Spend comparable time so response timing does not reveal valid usernames.
    hashPassword(password);
    return GENERIC;
  }
  if (!user.active) return GENERIC;

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return { ok: false, status: 423, code: 'ACCOUNT_LOCKED', error: 'Account temporarily locked after too many failed attempts. Try again later.' };
  }

  const result = verifyPassword(password, user.password_hash);
  if (!result.ok) {
    const failures = (user.failed_login_count || 0) + 1;
    const lockUntil = failures >= MAX_FAILED_LOGINS ? addMinutes(new Date(), LOCKOUT_MINUTES) : null;
    db.prepare('UPDATE users SET failed_login_count = ?, locked_until = ? WHERE id = ?')
      .run(lockUntil ? 0 : failures, lockUntil, user.id);
    return lockUntil
      ? { ok: false, status: 423, code: 'ACCOUNT_LOCKED', error: 'Account temporarily locked after too many failed attempts. Try again later.' }
      : GENERIC;
  }

  if (result.legacy) {
    // Upgrade the legacy hash to scrypt and require a fresh password on next use.
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?')
      .run(hashPassword(password), user.id);
  }

  // Resolve target company while enforcing company status & isolation:
  //  - Deactivated or archived companies can never be opened.
  //  - Non-admin users can only open their assigned company.
  //  - Admins may open a requested ACTIVE company or fall back to an ACTIVE
  //    company if their original company was deactivated/archived.
  const compCols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
  const hasStatus = compCols.includes('status');
  const getComp = (cid) => (hasStatus
    ? db.prepare('SELECT id, status FROM companies WHERE id = ?').get(cid)
    : db.prepare('SELECT id FROM companies WHERE id = ?').get(cid));
  const isActiveComp = (c) => Boolean(c && (!hasStatus || !c.status || c.status === 'ACTIVE'));

  let chosenCompany = null;
  if (requestedCompanyId) {
    const target = getComp(requestedCompanyId);
    if (!target || !isActiveComp(target)) {
      return {
        ok: false,
        status: 403,
        code: 'COMPANY_INACTIVE',
        error: 'The selected company is deactivated or archived and cannot be opened.'
      };
    }
    if (user.role !== 'admin' && target.id !== user.company_id) {
      return {
        ok: false,
        status: 403,
        code: 'COMPANY_FORBIDDEN',
        error: 'You do not have access to the selected company.'
      };
    }
    chosenCompany = target;
  } else {
    const assigned = user.company_id ? getComp(user.company_id) : null;
    if (assigned && isActiveComp(assigned)) {
      chosenCompany = assigned;
    } else if (user.role === 'admin') {
      chosenCompany = hasStatus
        ? db.prepare("SELECT id, status FROM companies WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE' ORDER BY created_at ASC LIMIT 1").get()
        : db.prepare('SELECT id FROM companies ORDER BY created_at ASC LIMIT 1').get();
    } else if (assigned && !isActiveComp(assigned)) {
      return {
        ok: false,
        status: 403,
        code: 'COMPANY_INACTIVE',
        error: 'Your company is currently deactivated or archived. Contact an administrator.'
      };
    } else {
      chosenCompany = hasStatus
        ? db.prepare("SELECT id, status FROM companies WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE' ORDER BY created_at ASC LIMIT 1").get()
        : db.prepare('SELECT id FROM companies ORDER BY created_at ASC LIMIT 1').get();
    }
  }

  if (!chosenCompany) {
    return {
      ok: false,
      status: 403,
      code: 'COMPANY_INACTIVE',
      error: 'No active company is available to sign in.'
    };
  }

  db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ? WHERE id = ?')
    .run(nowIso(), user.id);

  const companyId = chosenCompany.id;
  const token = createSession({ userId: user.id, companyId, ip, userAgent });
  const fresh = db.prepare('SELECT must_change_password FROM users WHERE id = ?').get(user.id);
  return { ok: true, user, token, companyId, mustChangePassword: !!fresh.must_change_password };
}

// ---------------------------------------------------------------------------
// Express middleware
// ---------------------------------------------------------------------------
function bearerToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

/** Requires a valid session. Attaches req.auth = { user, session, companyId, permissions }. */
function authenticate(req, res, next) {
  const token = bearerToken(req);
  const resolved = resolveSession(token);
  if (!resolved || resolved.inactiveCompany) {
    // Only recorded when credentials were actually presented: a health probe
    // with no token is not an attempt to get in.
    if (token) {
      recordRefusal({
        req,
        code: resolved && resolved.inactiveCompany ? 'COMPANY_INACTIVE' : 'AUTH_REQUIRED',
        userId: null,
        userName: 'unauthenticated'
      });
    }
    if (resolved && resolved.inactiveCompany) {
      return res.status(401).json({
        error: 'The active company has been deactivated or archived. Please sign in again.',
        code: 'COMPANY_INACTIVE'
      });
    }
    return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
  }
  const { session, user } = resolved;

  // The client may name a company, but only the company bound to the session is accessible.
  const requested = req.headers['x-company-id'];
  if (requested && requested !== session.company_id) {
    recordRefusal({ req, code: 'COMPANY_FORBIDDEN', userId: user.id, userName: user.username, companyId: session.company_id });
    return res.status(403).json({ error: 'You do not have access to this company.', code: 'COMPANY_FORBIDDEN' });
  }

  // The role is the starting point, not the whole answer. JENESIS Settings &
  // Access Point may have granted this one user an extra permission, taken one
  // away, or closed one of the four applications to them — and the service is
  // where that must be honoured, so it cannot be walked around by signing in.
  // Hiding a menu entry was never the defence; refusing the request is.
  const rolePermissions = permissionsFor(user.role);
  const permissions = effectivePermissions(getDb(), {
    companyId: session.company_id,
    userId: user.id,
    role: user.role
  });

  req.auth = {
    user,
    session,
    companyId: session.company_id,
    rolePermissions,
    permissions,
    appAccess: appAccessFor(getDb(), {
      companyId: session.company_id,
      userId: user.id,
      rolePermissions
    })
  };

  if (user.must_change_password) {
    const routeKey = `${req.method} ${req.path}`.replace(/\/+$/, '');
    if (!PASSWORD_CHANGE_ALLOWED.has(routeKey)) {
      return res.status(403).json({ error: 'You must change your password before continuing.', code: 'PASSWORD_CHANGE_REQUIRED' });
    }
  }
  return next();
}

/** Route guard. Must run after authenticate(). */
/**
 * Allows the request when the user holds ANY of the given permissions.
 *
 * Needed where a screen is shared between two roles that do not overlap. The
 * sales invoice needs the list of tax rates, and tax rates are configured in
 * accounting: the clerk who writes the invoice must read them, while the
 * bookkeeper who defines them must be the only one who may change them. So
 * reading is allowed to either, and writing stays with accounting.
 *
 * The application scope is applied to each held permission in turn: the request
 * is allowed if at least one of the permissions the user holds is permitted in
 * the application the request came from.
 */
function requireAnyPermission(...permissions) {
  for (const permission of permissions) {
    if (!PERMISSIONS.includes(permission)) {
      throw new Error(`Unknown permission in route definition: ${permission}`);
    }
  }
  const guard = (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });

    const held = permissions.filter((p) => req.auth.permissions.has(p));
    if (held.length === 0) {
      recordRefusal({
        req, code: 'FORBIDDEN', permission: permissions.join('|'),
        userId: req.auth.user.id, userName: req.auth.user.username, companyId: req.auth.companyId
      });
      return res.status(403).json({ error: 'You do not have permission to perform this action.', code: 'FORBIDDEN', permission: permissions.join('|') });
    }

    const allowedHere = held.filter((p) => !(req.appId && isForbidden(req.appId, p)));
    if (allowedHere.length === 0) {
      recordRefusal({
        req, code: 'APP_SCOPE_FORBIDDEN', permission: permissions.join('|'),
        userId: req.auth.user.id, userName: req.auth.user.username, companyId: req.auth.companyId
      });
      return res.status(403).json({
        error: 'This action belongs to another JENESIS application.',
        code: 'APP_SCOPE_FORBIDDEN',
        permission: permissions.join('|'),
        app: req.appId
      });
    }

    return next();
  };
  guard.permissions = permissions;
  guard.permission = permissions[0]; // tests read this to prove every route is guarded
  return guard;
}

function requirePermission(permission) {
  if (!PERMISSIONS.includes(permission)) {
    throw new Error(`Unknown permission in route definition: ${permission}`);
  }
  const guard = (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });

    if (!req.auth.permissions.has(permission)) {
      recordRefusal({
        req, code: 'FORBIDDEN', permission,
        userId: req.auth.user.id, userName: req.auth.user.username, companyId: req.auth.companyId
      });
      return res.status(403).json({ error: 'You do not have permission to perform this action.', code: 'FORBIDDEN', permission });
    }

    // The role allows it — but the application the request came from may not.
    // An administrator working inside JENESIS Seller cannot pull the general
    // ledger from that window, and hiding the menu entry is not what stops
    // them: refusing the request is.
    if (req.appId && isForbidden(req.appId, permission)) {
      recordRefusal({
        req, code: 'APP_SCOPE_FORBIDDEN', permission,
        userId: req.auth.user.id, userName: req.auth.user.username, companyId: req.auth.companyId
      });
      return res.status(403).json({
        error: 'This action belongs to another JENESIS application.',
        code: 'APP_SCOPE_FORBIDDEN',
        permission,
        app: req.appId
      });
    }

    return next();
  };
  guard.permission = permission; // read by tests to verify every route is guarded
  return guard;
}

module.exports = {
  PERMISSIONS,
  ROLES,
  ROLE_PERMISSIONS,
  permissionsFor,
  MIN_PASSWORD_LENGTH,
  SESSION_IDLE_MINUTES,
  SESSION_ABSOLUTE_HOURS,
  MAX_FAILED_LOGINS,
  hashPassword,
  verifyPassword,
  legacyHash,
  checkPasswordPolicy,
  createSession,
  revokeSession,
  revokeUserSessions,
  revokeAllSessions,
  revokeCompanySessions,
  resolveSession,
  login,
  authenticate,
  requirePermission,
  requireAnyPermission,
  permissionsFor,
  bearerToken
};
