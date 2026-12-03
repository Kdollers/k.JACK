const express = require('express');
const router = express.Router();
const path = require('path');
const { getDb, getActiveDbPath, getBackupDir, onDatabaseSwitch, DB_PATH } = require('../db');
const {
  buildBackup,
  validateBackup,
  inspectBackup,
  restoreBackup,
  verifySnapshotFile,
  verifiedCopy
} = require('../backup');
const { createIdempotencyStore } = require('../idempotency');
const startupConfig = require('../startupConfig');
const companyManager = require('../companyManager');
const { createLimiter, clientIp, MINUTE } = require('../rateLimit');
const { hashPassword, verifyPassword } = require('../passwords');
const {
  authenticate,
  requirePermission,
  requireAnyPermission,
  checkPasswordPolicy,
  createSession,
  revokeSession,
  revokeUserSessions,
  revokeAllSessions,
  revokeCompanySessions,
  login,
  bearerToken,
  ROLES
} = require('../auth');
const {
  roundTo,
  generateId,
  nextSequenceNumber,
  logAudit,
  createJournalEntry,
  reverseJournalEntry,
  postSalesInvoice,
  postWalkInSale,
  postPurchaseInvoice,
  recordPayment,
  reversePayment,
  postStockAdjustment,
  postPhysicalCount,
  createCountDraft,
  updateCountDraft,
  submitCountForReview,
  approveCount,
  rejectCount,
  postApprovedCount,
  postCreditNote,
  postPurchaseReturn
} = require('../accountingEngine');
const stores = require('../inventoryStores');
const goodsReceipts = require('../goodsReceipts');
const cashManagement = require('../cashManagement');
const fx = require('../fx');
const stockLedger = require('../stockLedger');
const { asErrorResponse } = require('../utils');
const reports = require('../reports');
const settlement = require('../settlement');
const messenger = require('../messenger');
const records = require('../records');
const taxRates = require('../taxRates');
const sellerRoutes = require('./seller');
const accessPoint = require('../accessPoint');
const printingProfiles = require('../printingProfiles');
const documentTemplates = require('../documentTemplates');
const {
  enforceApplicationAccess
} = require('../appScope');

const APP_VERSION = require('../../package.json').version;
const APP_NAME = 'JENESIS Business Management & Accounting Software';

// Rate limits for sensitive operations (see server/rateLimit.js).
const loginLimiter = createLimiter({
  name: 'login-account', windowMs: 15 * MINUTE, max: 10,
  keyFn: (req) => `${clientIp(req)}|${String((req.body && req.body.username) || '').toLowerCase().slice(0, 64)}`
});
const loginIpLimiter = createLimiter({ name: 'login-ip', windowMs: 15 * MINUTE, max: 100, keyFn: (req) => clientIp(req) });
const setupLimiter = createLimiter({ name: 'setup', windowMs: 15 * MINUTE, max: 10, keyFn: (req) => clientIp(req) });
const passwordLimiter = createLimiter({ name: 'change-password', windowMs: 15 * MINUTE, max: 10, keyFn: (req) => (req.auth ? req.auth.user.id : null) });
const restoreLimiter = createLimiter({ name: 'restore', windowMs: 60 * MINUTE, max: 5, keyFn: (req) => (req.auth ? req.auth.user.id : null) });

// Public endpoints: the only routes reachable without a valid session.
const PUBLIC_ROUTES = new Set([
  'POST /auth/login',
  'GET /setup/status',
  'POST /setup/initialize'
]);

// Every other route requires a valid session. Each route additionally declares
// its permission with requirePermission(...). A test verifies no route is unguarded.
router.use((req, res, next) => {
  if (PUBLIC_ROUTES.has(`${req.method} ${req.path}`)) return next();
  return authenticate(req, res, next);
});

// Second question, asked of every signed-in request: may this user open the
// application the request says it comes from? Closing an application to
// someone in Settings & Access Point takes effect here — on the very next
// request — whether or not their window has been restarted.
router.use((req, res, next) => {
  if (!req.auth) return next();
  return enforceApplicationAccess(req, res, next);
});

// Durable duplicate-submission protection for financial/stock mutations (IDEM-1).
// Stored in a sidecar SQLite database (<dataDir>/idempotency.db) outside the
// company accounting schema; opened lazily on first mutating request with an
// X-Idempotency-Key so requiring this module in unit tests never creates files.
let _idempotencyStore = null;
function getIdempotencyStore() {
  if (!_idempotencyStore) {
    const active = getActiveDbPath();
    const dir = process.env.GENESIS_DATA_DIR || (active && active !== ':memory:' ? path.dirname(active) : null);
    _idempotencyStore = createIdempotencyStore({ dataDir: dir });
  }
  return _idempotencyStore;
}
router.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (!req.headers || !req.headers['x-idempotency-key']) return next();
  return getIdempotencyStore().middleware(() => getActiveDbPath(), { getCompanyDb: () => getDb() })(req, res, next);
});


/**
 * Translates ?status=active|inactive|all into a SQL fragment.
 *
 * The default is 'active': a deactivated record must stop appearing in the
 * pickers used to raise new invoices, bills, receipts and transfers, and those
 * call these endpoints without any query string. A list screen that wants to
 * show retired records asks for them explicitly with ?status=inactive|all.
 */
function statusClause(req, column = 'active') {
  const status = String(req.query.status || 'active').toLowerCase();
  if (status === 'all') return '';
  if (status === 'inactive') return ` AND ${column} = 0`;
  return ` AND ${column} = 1`;
}

/**
 * Many list endpoints carry an optional ?status=. A test asserts they do, so a
 * new endpoint cannot silently start returning retired records to a picker.
 */
const STATUS_FILTERED_ENDPOINTS = [
  'GET /customers',
  'GET /suppliers',
  'GET /products',
  'GET /inventory/warehouses',
  'GET /auth/users'
];
module.exports.STATUS_FILTERED_ENDPOINTS = STATUS_FILTERED_ENDPOINTS;

/** Returns the authenticated company and user for the current request. */
function getSessionContext(req) {
  if (!req.auth) throw new Error('getSessionContext called without authentication');
  return { companyId: req.auth.companyId, user: req.auth.user };
}

// --------------------------------------------------------------------------
// 1. AUTH, SESSIONS & USERS
// --------------------------------------------------------------------------
function clientInfo(req) {
  return { ip: req.socket?.remoteAddress || null, userAgent: String(req.headers['user-agent'] || '').slice(0, 300) };
}

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    full_name: u.full_name,
    role: u.role,
    email: u.email,
    must_change_password: !!u.must_change_password
  };
}

router.post('/auth/login', loginIpLimiter.middleware, loginLimiter.middleware, (req, res) => {
  const { username, password, company_id } = req.body || {};
  const result = login({
    username,
    password,
    companyId: typeof company_id === 'string' && company_id.trim() ? company_id.trim() : null,
    ...clientInfo(req)
  });
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, code: result.code });
  }
  const db = getDb();
  const company = fx.hydrateCompanyCurrency(db, db.prepare('SELECT * FROM companies WHERE id = ?').get(result.companyId));
  const companies = companyManager.listAccessibleCompanies(db, result.user);
  logAudit(result.companyId, result.user.id, result.user.full_name, 'AUTH', 'LOGIN', result.user.id, `User ${result.user.username} logged in`);
  res.json({
    token: result.token,
    user: publicUser({ ...result.user, must_change_password: result.mustChangePassword }),
    company,
    companies,
    mustChangePassword: result.mustChangePassword
  });
});

router.get('/auth/me', (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const db = getDb();
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  const company = fx.hydrateCompanyCurrency(db, db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId));
  const companies = companyManager.listAccessibleCompanies(db, fresh);
  res.json({ user: publicUser(fresh), company, companies, permissions: [...req.auth.permissions].sort() });
});

router.post('/auth/logout', (req, res) => {
  revokeSession(bearerToken(req));
  res.json({ success: true });
});

router.post('/auth/change-password', passwordLimiter.middleware, (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { current_password, new_password } = req.body || {};
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  if (!verifyPassword(current_password, row.password_hash).ok) {
    return res.status(400).json({ error: 'Current password is incorrect.', code: 'CURRENT_PASSWORD_INCORRECT' });
  }
  const policy = checkPasswordPolicy(new_password, row.username);
  if (policy) return res.status(400).json({ error: policy.error, code: policy.code });
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    .run(hashPassword(new_password), user.id);
  // Other sessions of this user are no longer trusted after a password change.
  revokeUserSessions(user.id, req.auth.session.id);
  logAudit(companyId, user.id, user.full_name, 'AUTH', 'PASSWORD_CHANGE', user.id, `User ${user.username} changed password`);
  res.json({ success: true });
});

// Initial administrator setup: only possible while no active user exists.
router.get('/setup/status', (req, res) => {
  const db = getDb();
  const users = db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').get().n;
  res.json({ needsSetup: users === 0 });
});

router.post('/setup/initialize', setupLimiter.middleware, (req, res) => {
  const db = getDb();
  const activeUsers = db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').get().n;
  if (activeUsers > 0) {
    return res.status(409).json({ error: 'Setup has already been completed.', code: 'SETUP_COMPLETE' });
  }
  const { company_name, username, password, full_name, email } = req.body || {};
  if (!company_name || !String(company_name).trim()) {
    return res.status(400).json({ error: 'Company name is required.', code: 'COMPANY_NAME_REQUIRED' });
  }
  if (!username || !/^[A-Za-z0-9._-]{3,40}$/.test(String(username))) {
    return res.status(400).json({ error: 'Username must be 3-40 characters: letters, digits, dot, dash or underscore.', code: 'USERNAME_INVALID' });
  }
  if (!full_name || !String(full_name).trim()) {
    return res.status(400).json({ error: 'Full name is required.', code: 'FULL_NAME_REQUIRED' });
  }
  const policy = checkPasswordPolicy(password, username);
  if (policy) return res.status(400).json({ error: policy.error, code: policy.code });

  const companyRow = db.prepare('SELECT id FROM companies ORDER BY created_at ASC LIMIT 1').get();
  if (!companyRow) {
    return res.status(500).json({ error: 'No company record exists. Restart JENESIS to initialise the database.', code: 'NO_COMPANY' });
  }
  const id = generateId('usr');
  db.transaction(() => {
    db.prepare('UPDATE companies SET name = ?, legal_name = ? WHERE id = ?')
      .run(String(company_name).trim(), String(company_name).trim(), companyRow.id);
    db.prepare(`
      INSERT INTO users (id, username, password_hash, full_name, email, role, company_id, active, created_at, must_change_password)
      VALUES (?, ?, ?, ?, ?, 'admin', ?, 1, datetime('now'), 0)
    `).run(id, username, hashPassword(password), String(full_name).trim(), email || null, companyRow.id);
  })();
  logAudit(companyRow.id, id, String(full_name).trim(), 'AUTH', 'SETUP', id, `Initial administrator ${username} created`);
  res.json({ success: true });
});

router.get('/auth/users', requirePermission('users:manage'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const users = db.prepare(`
    SELECT id, username, full_name, email, role, active, must_change_password, last_login_at, created_at
    FROM users WHERE company_id = ?${statusClause(req)} ORDER BY full_name ASC
  `).all(companyId);
  // The Access Point view of each user: which of the four applications they
  // may open, and what has been granted or revoked on top of their role.
  const { ROLE_PERMISSIONS } = require('../auth');
  res.json(users.map((u) => ({
    ...u,
    apps: accessPoint.appAccessFor(db, {
      companyId, userId: u.id, rolePermissions: new Set(ROLE_PERMISSIONS[u.role] || [])
    }),
    overrides: accessPoint.permissionOverrides(db, { companyId, userId: u.id })
  })));
});

router.post('/auth/users', requirePermission('users:manage'), (req, res) => {
  const { companyId, user: currentUser } = getSessionContext(req);
  const { username, password, full_name, email, role } = req.body || {};
  if (!username || !password || !full_name || !role) {
    return res.status(400).json({ error: 'Missing required user fields', code: 'MISSING_FIELDS' });
  }
  if (!ROLES.includes(role)) {
    return res.status(400).json({ error: 'Unknown role.', code: 'ROLE_INVALID' });
  }
  const policy = checkPasswordPolicy(password, username);
  if (policy) return res.status(400).json({ error: policy.error, code: policy.code });

  const db = getDb();
  const id = generateId('usr');
  try {
    db.prepare(`
      INSERT INTO users (id, username, password_hash, full_name, email, role, company_id, active, created_at, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), 1)
    `).run(id, username, hashPassword(password), full_name, email, role, companyId);

    logAudit(companyId, currentUser.id, currentUser.full_name, 'USERS', 'CREATE', id, `Created user ${username} (${role})`);
    res.json({ id, username, full_name, email, role, active: 1, must_change_password: 1 });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'Username already exists.' : err.message, code: 'USER_CREATE_FAILED' });
  }
});

router.put('/auth/users/:id', requirePermission('users:manage'), (req, res) => {
  const { companyId, user: currentUser } = getSessionContext(req);
  const { full_name, email, role, active, password, username } = req.body || {};
  const db = getDb();
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
  if (!target) return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });

  // A username identifies the account, so it is checked like one: not blank,
  // and not already somebody else's.
  let newUsername = target.username;
  if (username !== undefined && String(username).trim() !== String(target.username)) {
    newUsername = String(username).trim();
    if (!newUsername) {
      return res.status(400).json({ error: 'The username cannot be empty.', code: 'USERNAME_EMPTY' });
    }
    const taken = db.prepare('SELECT id FROM users WHERE company_id = ? AND username = ? AND id <> ?')
      .get(companyId, newUsername, target.id);
    if (taken) {
      return res.status(400).json({ error: 'That username is already used by another account.', code: 'USERNAME_TAKEN' });
    }
  }

  if (role !== undefined && !ROLES.includes(role)) {
    return res.status(400).json({ error: 'Unknown role.', code: 'ROLE_INVALID' });
  }
  const newRole = role !== undefined ? role : target.role;
  const newActive = active !== undefined ? (active ? 1 : 0) : target.active;

  // Protect against lock-out: administrators cannot remove their own admin rights or disable themselves,
  // and the last active administrator can never be demoted or disabled.
  const losesAdmin = target.role === 'admin' && (newRole !== 'admin' || newActive === 0);
  if (losesAdmin) {
    if (target.id === currentUser.id) {
      return res.status(400).json({ error: 'You cannot remove your own administrator rights or disable your own account.', code: 'SELF_LOCKOUT' });
    }
    const otherAdmins = db.prepare(`SELECT COUNT(*) AS n FROM users WHERE company_id = ? AND role = 'admin' AND active = 1 AND id <> ?`)
      .get(companyId, target.id).n;
    if (otherAdmins === 0) {
      return res.status(400).json({ error: 'At least one active administrator must remain.', code: 'LAST_ADMIN' });
    }
  }
  if (target.id === currentUser.id && newActive === 0) {
    return res.status(400).json({ error: 'You cannot disable your own account.', code: 'SELF_LOCKOUT' });
  }

  try {
    db.transaction(() => {
      db.prepare('UPDATE users SET username = ?, full_name = ?, email = ?, role = ?, active = ? WHERE id = ?')
        .run(newUsername, full_name ?? target.full_name, email ?? target.email, newRole, newActive, target.id);
      if (password) {
        const policy = checkPasswordPolicy(password, target.username);
        if (policy) throw Object.assign(new Error(policy.error), { code: policy.code });
        db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, failed_login_count = 0, locked_until = NULL WHERE id = ?')
          .run(hashPassword(password), target.id);
      }
    })();
    if (password || newActive === 0 || newRole !== target.role) {
      revokeUserSessions(target.id);
    }
    logAudit(companyId, currentUser.id, currentUser.full_name, 'USERS', 'UPDATE', target.id,
      `Updated user ${target.username}: username=${newUsername}, role=${newRole}, active=${newActive}${password ? ', password reset' : ''}`);
    accessPoint.recordConfigEvent(db, companyId, 'users');
    res.json({ success: true, username: newUsername });
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code || 'USER_UPDATE_FAILED' });
  }
});

// --------------------------------------------------------------------------
// 1b. THE ACCESS POINT — applications, permissions, passwords
// --------------------------------------------------------------------------

/**
 * Resets another user's password.
 *
 * This is the "forgotten password" path: an authorised administrator sets a
 * fresh password without knowing the old one. The account is marked as needing
 * a change and every open session is ended, so the new password is the only
 * way in from that moment.
 */
router.post('/auth/users/:id/reset-password', requirePermission('users:manage'), (req, res) => {
  const { companyId, user: currentUser } = getSessionContext(req);
  const { password, must_change_password } = req.body || {};
  const db = getDb();
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
  if (!target) return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });

  const policy = checkPasswordPolicy(password, target.username);
  if (policy) return res.status(400).json({ error: policy.error, code: policy.code });

  db.prepare(`
    UPDATE users SET password_hash = ?, must_change_password = ?, failed_login_count = 0, locked_until = NULL
    WHERE id = ?
  `).run(hashPassword(password), must_change_password === false ? 0 : 1, target.id);

  const revoked = revokeUserSessions(target.id);
  logAudit(companyId, currentUser.id, currentUser.full_name, 'USERS', 'PASSWORD_RESET', target.id,
    `Reset the password of ${target.username}`);
  accessPoint.recordConfigEvent(db, companyId, 'users');
  res.json({ success: true, revokedSessions: revoked, mustChangePassword: must_change_password !== false });
});

/**
 * Deletes an account — only one that has never been used.
 *
 * A user who has signed in, or whose name is on a single line of the audit
 * trail, is part of the company's history: removing the row would make that
 * history unreadable. The answer is 409 USER_HAS_HISTORY and an offer to
 * deactivate the account instead, which stops all access and keeps the record.
 *
 * The two guards that already protect the PUT route protect this one too: an
 * administrator cannot delete themselves, and the last active administrator
 * can never be removed.
 */
router.delete('/auth/users/:id', requirePermission('users:manage'), (req, res) => {
  const { companyId, user: currentUser } = getSessionContext(req);
  const db = getDb();
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
  if (!target) return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });

  if (target.id === currentUser.id) {
    return res.status(400).json({ error: 'You cannot delete your own account.', code: 'SELF_LOCKOUT' });
  }
  if (target.role === 'admin') {
    const otherAdmins = db.prepare(
      `SELECT COUNT(*) AS n FROM users WHERE company_id = ? AND role = 'admin' AND active = 1 AND id <> ?`
    ).get(companyId, target.id).n;
    if (otherAdmins === 0) {
      return res.status(400).json({ error: 'At least one active administrator must remain.', code: 'LAST_ADMIN' });
    }
  }

  const auditRows = db.prepare('SELECT COUNT(*) AS n FROM audit_logs WHERE user_id = ?').get(target.id).n;
  const messages = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? OR recipient_id = ?')
    .get(target.id, target.id).n;
  const history = Number(auditRows) + Number(messages || 0);

  if (history > 0 || target.last_login_at) {
    return res.status(409).json({
      error: `“${target.username}” appears in the company's records (${auditRows} audit entries` +
        `${target.last_login_at ? ', and has signed in' : ''}), so the account cannot be deleted. ` +
        'Deactivate it instead: access stops immediately and the history stays readable.',
      code: 'USER_HAS_HISTORY',
      auditEntries: Number(auditRows)
    });
  }

  revokeUserSessions(target.id);
  db.prepare('DELETE FROM user_app_access WHERE company_id = ? AND user_id = ?').run(companyId, target.id);
  db.prepare('DELETE FROM user_permissions WHERE company_id = ? AND user_id = ?').run(companyId, target.id);
  db.prepare('DELETE FROM users WHERE id = ? AND company_id = ?').run(target.id, companyId);

  logAudit(companyId, currentUser.id, currentUser.full_name, 'USERS', 'DELETE', target.id,
    `Deleted the unused account ${target.username}`);
  accessPoint.recordConfigEvent(db, companyId, 'users');
  res.json({ success: true, deleted: target.id });
});

/**
 * Sets which of the four applications a user may open, and which permissions
 * they hold beyond their role.
 *
 * This is the Access Point proper. Everything decided here is stored in the
 * shared database and read by the service on every request, so it takes effect
 * on the next call — in a window that is already open — and a user cannot walk
 * around it by pointing a window at another application.
 */
router.put('/auth/users/:id/access', requirePermission('users:manage'), (req, res) => {
  const { companyId, user: currentUser } = getSessionContext(req);
  const { apps, grants, revokes, clearOverrides } = req.body || {};
  const db = getDb();
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
  if (!target) return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });

  try {
    db.transaction(() => {
      if (apps && typeof apps === 'object') {
        for (const appId of Object.keys(apps)) {
          accessPoint.setAppAccess(db, {
            companyId, userId: target.id, appId, allowed: !!apps[appId], actorId: currentUser.id
          });
        }
      }
      // The lists are the whole truth, so a permission absent from both is
      // simply left to the role — the way it was before anyone touched it.
      if (clearOverrides) {
        db.prepare('DELETE FROM user_permissions WHERE company_id = ? AND user_id = ?').run(companyId, target.id);
      }
      if (Array.isArray(grants)) {
        for (const permission of grants) {
          accessPoint.setPermissionOverride(db, {
            companyId, userId: target.id, permission, effect: 'grant', actorId: currentUser.id
          });
        }
      }
      if (Array.isArray(revokes)) {
        for (const permission of revokes) {
          accessPoint.setPermissionOverride(db, {
            companyId, userId: target.id, permission, effect: 'revoke', actorId: currentUser.id
          });
        }
      }
    })();

    logAudit(companyId, currentUser.id, currentUser.full_name, 'USERS', 'ACCESS_UPDATE', target.id,
      `Changed the access of ${target.username}: applications and permissions updated`);
    accessPoint.recordConfigEvent(db, companyId, 'permissions');
    // Their open windows work from the permissions they were given at sign-in,
    // so they are ended: the next sign-in reads the new ones.
    const revokedSessions = revokeUserSessions(target.id);
    res.json({ success: true, revokedSessions });
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code || 'ACCESS_UPDATE_FAILED' });
  }
});

/**
 * What the Access Point can grant.
 *
 * The four applications, the roles and every permission the service knows —
 * sent to JENESIS Settings & Access Point so the screens list exactly what the
 * service enforces. A list kept only in the interface would drift from the one
 * the service checks, and then a box could be ticked that means nothing.
 */
router.get('/auth/access-catalogue', requirePermission('users:manage'), (req, res) => {
  const { PERMISSIONS, ROLES } = require('../auth');
  const { APP_IDS } = require('../appScope');
  res.json({ apps: APP_IDS, roles: ROLES, permissions: PERMISSIONS });
});

/** What this user may open and hold, exactly as the service will enforce it. */
router.get('/auth/users/:id/access', requirePermission('users:manage'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
  if (!target) return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });
  const { ROLE_PERMISSIONS } = require('../auth');
  res.json({
    id: target.id,
    role: target.role,
    apps: accessPoint.appAccessFor(db, {
      companyId, userId: target.id, rolePermissions: new Set(ROLE_PERMISSIONS[target.role] || [])
    }),
    permissions: [...accessPoint.effectivePermissions(db, {
      companyId, userId: target.id, role: target.role
    })].sort(),
    overrides: accessPoint.permissionOverrides(db, { companyId, userId: target.id })
  });
});

// --------------------------------------------------------------------------
// 2. COMPANIES (Requirement 5 — Creation, Lifecycle & Multi-Company Isolation)
// --------------------------------------------------------------------------
function handleCompanyError(res, err) {
  if (err && (err.name === 'CompanyError' || err.name === 'FxError')) {
    const body = { error: err.message, code: err.code };
    if (err.details) body.details = err.details;
    return res.status(err.status || 400).json(body);
  }
  return res.status(400).json(asErrorResponse(err));
}

function handleFxError(res, err) {
  if (err && err.name === 'FxError') {
    const body = { error: err.message, code: err.code };
    if (err.details) body.details = err.details;
    return res.status(err.status || 400).json(body);
  }
  return res.status(400).json(asErrorResponse(err));
}

// Returns ACTIVE companies the signed-in user is authorized to access.
// Non-admins only ever see their assigned ACTIVE company; admins see all ACTIVE companies.
router.get('/companies', (req, res) => {
  const { user } = getSessionContext(req);
  const list = companyManager.listAccessibleCompanies(getDb(), user);
  res.json(list);
});

router.get('/companies/current', (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const company = fx.hydrateCompanyCurrency(db, db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId));
  res.json(company || null);
});

// Administrator directory of all companies (ACTIVE, DEACTIVATED, ARCHIVED) with stats & guards
router.get('/companies/manage', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const list = companyManager.listManagedCompanies(getDb(), {
    search,
    status,
    activeCompanyId: companyId,
    actorUser: user
  });
  res.json(list);
});

router.put('/companies/current', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const updated = companyManager.updateCompany(getDb(), companyId, req.body || {}, user, {
      activeCompanyId: companyId
    });
    res.json({ success: true, company: updated });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.post('/companies', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const created = companyManager.createCompany(getDb(), req.body || {}, user, {
      activeCompanyId: companyId
    });
    res.status(201).json(created);
  } catch (err) {
    handleCompanyError(res, err);
  }
});

// Authenticated server-side company switch (preserves session-bound isolation across all 4 apps)
router.post('/companies/:id/switch', requirePermission('dashboard:read'), (req, res) => {
  const { user } = getSessionContext(req);
  try {
    const switched = companyManager.switchSessionCompany(getDb(), {
      sessionId: req.auth.session.id,
      user,
      targetCompanyId: req.params.id
    });
    const permissions = require('../accessPoint').effectivePermissions(getDb(), {
      companyId: switched.company.id,
      userId: user.id,
      role: user.role
    });
    res.json({
      success: true,
      company: switched.company,
      companies: switched.companies,
      permissions: [...permissions].sort()
    });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.get('/companies/:id', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const details = companyManager.getCompanyDetails(getDb(), req.params.id, {
      activeCompanyId: companyId,
      actorUser: user
    });
    res.json(details);
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.put('/companies/:id', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const updated = companyManager.updateCompany(getDb(), req.params.id, req.body || {}, user, {
      activeCompanyId: companyId
    });
    res.json({ success: true, company: updated });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.post('/companies/:id/deactivate', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = companyManager.deactivateCompany(getDb(), req.params.id, user, {
      activeCompanyId: companyId,
      reason: req.body && req.body.reason
    });
    res.json({ success: true, ...result });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.post('/companies/:id/reactivate', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = companyManager.reactivateCompany(getDb(), req.params.id, user, {
      activeCompanyId: companyId
    });
    res.json({ success: true, ...result });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.post('/companies/:id/archive', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = companyManager.archiveCompany(getDb(), req.params.id, user, {
      activeCompanyId: companyId,
      reason: req.body && req.body.reason
    });
    res.json({ success: true, ...result });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.post('/companies/:id/restore', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = companyManager.restoreCompany(getDb(), req.params.id, user, {
      activeCompanyId: companyId
    });
    res.json({ success: true, ...result });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

router.delete('/companies/:id', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const activeDbPath = getActiveDbPath();
    const dataDir = process.env.GENESIS_DATA_DIR || (activeDbPath && activeDbPath !== ':memory:' ? path.dirname(activeDbPath) : null);
    const resolved = dataDir ? startupConfig.resolveBackupDirectory(dataDir, activeDbPath) : null;
    const backupDir = (resolved && resolved.validation && resolved.validation.valid && resolved.effectivePath)
      ? resolved.effectivePath
      : getBackupDir();

    const result = companyManager.permanentlyDeleteCompany(
      getDb(),
      req.params.id,
      {
        password: req.body && req.body.password,
        confirmCode: req.body && req.body.confirmCode,
        confirmPhrase: req.body && req.body.confirmPhrase,
        activeCompanyId: companyId,
        backupDir,
        activeDbPath,
        genesisVersion: APP_VERSION
      },
      user
    );
    res.json({ success: true, ...result });
  } catch (err) {
    handleCompanyError(res, err);
  }
});

// --------------------------------------------------------------------------
// 3. CHART OF ACCOUNTS
// --------------------------------------------------------------------------
router.get('/accounts', requirePermission('accounting:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const accounts = db.prepare(`
    SELECT a.*, 
           COALESCE(SUM(jel.debit), 0) as total_debit,
           COALESCE(SUM(jel.credit), 0) as total_credit
    FROM accounts a
    LEFT JOIN journal_entry_lines jel ON a.id = jel.account_id
    LEFT JOIN journal_entries je ON jel.journal_entry_id = je.id AND je.company_id = a.company_id AND je.status = 'POSTED'
    WHERE a.company_id = ?
    GROUP BY a.id
    ORDER BY a.code ASC
  `).all(companyId);

  const formatted = accounts.map(a => {
    const isDebitNormal = a.normal_balance === 'DEBIT';
    const balance = isDebitNormal ? roundTo(a.total_debit - a.total_credit, 2) : roundTo(a.total_credit - a.total_debit, 2);
    return {
      ...a,
      balance
    };
  });

  res.json(formatted);
});

router.post('/accounts', requirePermission('accounting:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { code, name, type, subtype, normal_balance, notes } = req.body;
  if (!code || !name || !type || !normal_balance) {
    return res.status(400).json({ error: 'Code, Name, Type, and Normal Balance are required' });
  }

  const db = getDb();
  const id = generateId('acc');
  try {
    db.prepare(`
      INSERT INTO accounts (id, company_id, code, name, type, subtype, normal_balance, is_system, active, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?)
    `).run(id, companyId, code, name, type, subtype || type, normal_balance, notes || null);

    logAudit(companyId, user.id, user.full_name, 'ACCOUNTS', 'CREATE', id, `Created account ${code} - ${name}`);
    res.json({ id, code, name, type, subtype, normal_balance, balance: 0 });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.put('/accounts/:id', requirePermission('accounting:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { name, subtype, active, notes } = req.body;
  const db = getDb();

  try {
    db.prepare(`
      UPDATE accounts SET name = ?, subtype = ?, active = ?, notes = ? WHERE id = ? AND company_id = ?
    `).run(name, subtype, active ? 1 : 0, notes || null, req.params.id, companyId);

    logAudit(companyId, user.id, user.full_name, 'ACCOUNTS', 'UPDATE', req.params.id, `Updated account ${req.params.id}`);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 4. CUSTOMERS
// --------------------------------------------------------------------------
router.get('/customers', requirePermission('contacts:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const search = req.query.search ? `%${req.query.search}%` : null;
  let sql = 'SELECT * FROM customers WHERE company_id = ?';
  const params = [companyId];
  // The anonymous walk-in customer is hidden from pickers/lists by default.
  if (req.query.include_walk_in !== '1') sql += ' AND is_walk_in = 0';
  sql += statusClause(req);
  if (search) {
    sql += ' AND (name LIKE ? OR code LIKE ? OR phone LIKE ? OR email LIKE ?)';
    params.push(search, search, search, search);
  }
  sql += ' ORDER BY name ASC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/customers', requirePermission('contacts:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { name, contact_person, email, phone, address, tax_id, credit_limit = 0, payment_terms = 'NET_30' } = req.body;
  if (!name) return res.status(400).json({ error: 'Customer name is required' });

  const db = getDb();
  const id = generateId('cust');
  const count = db.prepare('SELECT count(*) as c FROM customers WHERE company_id = ?').get(companyId).c;
  const code = req.body.code || `CUST-${String(count + 1).padStart(3, '0')}`;

  try {
    db.prepare(`
      INSERT INTO customers (id, company_id, code, name, contact_person, email, phone, address, tax_id, credit_limit, payment_terms, opening_balance, current_balance, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, datetime('now'))
    `).run(id, companyId, code, name, contact_person, email, phone, address, tax_id, Number(credit_limit) || 0, payment_terms);

    logAudit(companyId, user.id, user.full_name, 'CUSTOMERS', 'CREATE', id, `Created customer ${code} - ${name}`);
    res.json({ id, code, name, current_balance: 0 });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.put('/customers/:id', requirePermission('contacts:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { name, contact_person, email, phone, address, tax_id, credit_limit, payment_terms, active } = req.body;
  const db = getDb();

  try {
    db.prepare(`
      UPDATE customers
      SET name = ?, contact_person = ?, email = ?, phone = ?, address = ?, tax_id = ?,
          credit_limit = ?, payment_terms = ?, active = ?
      WHERE id = ? AND company_id = ?
    `).run(name, contact_person, email, phone, address, tax_id, credit_limit, payment_terms, active ? 1 : 0, req.params.id, companyId);

    logAudit(companyId, user.id, user.full_name, 'CUSTOMERS', 'UPDATE', req.params.id, `Updated customer ${name}`);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/customers/:id/statement', requirePermission('contacts:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const { startDate, endDate } = req.query;
  try {
    const data = reports.getCustomerStatement(companyId, req.params.id, startDate, endDate);
    res.json(data);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 5. SUPPLIERS
// --------------------------------------------------------------------------
router.get('/suppliers', requirePermission('contacts:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const search = req.query.search ? `%${req.query.search}%` : null;
  let sql = 'SELECT * FROM suppliers WHERE company_id = ?';
  const params = [companyId];
  if (search) {
    sql += ' AND (name LIKE ? OR code LIKE ? OR phone LIKE ? OR email LIKE ?)';
    params.push(search, search, search, search);
  }
  sql += statusClause(req);
  sql += ' ORDER BY name ASC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/suppliers', requirePermission('contacts:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { name, contact_person, email, phone, address, tax_id, payment_terms = 'NET_30' } = req.body;
  if (!name) return res.status(400).json({ error: 'Supplier name is required' });

  const db = getDb();
  const id = generateId('supp');
  const count = db.prepare('SELECT count(*) as c FROM suppliers WHERE company_id = ?').get(companyId).c;
  const code = req.body.code || `SUPP-${String(count + 1).padStart(3, '0')}`;

  try {
    db.prepare(`
      INSERT INTO suppliers (id, company_id, code, name, contact_person, email, phone, address, tax_id, payment_terms, opening_balance, current_balance, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, datetime('now'))
    `).run(id, companyId, code, name, contact_person, email, phone, address, tax_id, payment_terms);

    logAudit(companyId, user.id, user.full_name, 'SUPPLIERS', 'CREATE', id, `Created supplier ${code} - ${name}`);
    res.json({ id, code, name, current_balance: 0 });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.put('/suppliers/:id', requirePermission('contacts:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { name, contact_person, email, phone, address, tax_id, payment_terms, active } = req.body;
  const db = getDb();

  try {
    db.prepare(`
      UPDATE suppliers
      SET name = ?, contact_person = ?, email = ?, phone = ?, address = ?, tax_id = ?,
          payment_terms = ?, active = ?
      WHERE id = ? AND company_id = ?
    `).run(name, contact_person, email, phone, address, tax_id, payment_terms, active ? 1 : 0, req.params.id, companyId);

    logAudit(companyId, user.id, user.full_name, 'SUPPLIERS', 'UPDATE', req.params.id, `Updated supplier ${name}`);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/suppliers/:id/statement', requirePermission('contacts:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const { startDate, endDate } = req.query;
  try {
    const data = reports.getSupplierStatement(companyId, req.params.id, startDate, endDate);
    res.json(data);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 6. PRODUCTS & INVENTORY
// --------------------------------------------------------------------------
router.get('/products', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const search = req.query.search ? `%${req.query.search}%` : null;
  let sql = 'SELECT * FROM products WHERE company_id = ?';
  const params = [companyId];
  if (search) {
    sql += ' AND (name LIKE ? OR sku LIKE ? OR category LIKE ? OR barcode LIKE ?)';
    params.push(search, search, search, search);
  }
  sql += statusClause(req);
  sql += ' ORDER BY category ASC, name ASC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/products', requirePermission('inventory:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const {
    sku, barcode, name, description, category = 'General', type = 'GOODS',
    unit = 'pcs', cost_price = 0, selling_price = 0, tax_rate_id,
    min_stock_level = 0, current_stock = 0, warehouse_location = 'Main Store'
  } = req.body;

  if (!sku || !name) return res.status(400).json({ error: 'SKU and Product Name are required' });

  const db = getDb();
  const id = generateId('prod');

  try {
    db.prepare(`
      INSERT INTO products (
        id, company_id, sku, barcode, name, description, category, type, unit,
        cost_price, selling_price, tax_rate_id, min_stock_level, current_stock,
        warehouse_location, sales_account_id, cogs_account_id, inventory_account_id, active, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, 'acc-4010', 'acc-5010', 'acc-1200', 1, datetime('now')
      )
    `).run(
      id, companyId, sku, barcode || 'BAR-' + sku, name, description || name, category, type, unit,
      Number(cost_price) || 0, Number(selling_price) || 0, tax_rate_id || 'tax-vat-18',
      Number(min_stock_level) || 0, 0 /* stock arrives via the store ledger below */, warehouse_location
    );

    // Opening stock must flow through the store ledger (stock_levels, movement
    // history and FIFO layers) exactly like any other receipt.
    if (type !== 'SERVICE' && Number(current_stock) > 0) {
      stockLedger.receiveStock(db, {
        companyId, productId: id, qty: Number(current_stock), unitCost: Number(cost_price) || 0,
        date: new Date().toISOString().split('T')[0],
        movementType: 'OPENING', referenceType: 'PRODUCT', referenceId: id, referenceNumber: sku,
        notes: 'Opening stock recorded with the product', userId: user.id, sourceType: 'OPENING'
      });
    }

    logAudit(companyId, user.id, user.full_name, 'PRODUCTS', 'CREATE', id, `Created product ${sku} - ${name}`);
    res.json({ id, sku, name });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.put('/products/:id', requirePermission('inventory:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const {
    sku, barcode, name, description, category, type, unit,
    cost_price, selling_price, tax_rate_id, min_stock_level,
    warehouse_location, active
  } = req.body;

  const db = getDb();
  try {
    db.prepare(`
      UPDATE products
      SET sku = ?, barcode = ?, name = ?, description = ?, category = ?, type = ?, unit = ?,
          cost_price = ?, selling_price = ?, tax_rate_id = ?, min_stock_level = ?,
          warehouse_location = ?, active = ?
      WHERE id = ? AND company_id = ?
    `).run(
      sku, barcode, name, description, category, type, unit,
      cost_price, selling_price, tax_rate_id, min_stock_level,
      warehouse_location, active ? 1 : 0, req.params.id, companyId
    );

    logAudit(companyId, user.id, user.full_name, 'PRODUCTS', 'UPDATE', req.params.id, `Updated product ${name}`);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/inventory/movements', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const productId = req.query.productId;
  const warehouseId = req.query.warehouseId;
  let sql = `
    SELECT m.*, p.name as product_name, p.sku as product_sku,
           w.name AS warehouse_name, w.code AS warehouse_code
    FROM inventory_movements m
    JOIN products p ON m.product_id = p.id
    LEFT JOIN warehouses w ON w.id = m.warehouse_id
    WHERE m.company_id = ?
  `;
  const params = [companyId];
  if (productId) {
    sql += ' AND m.product_id = ?';
    params.push(productId);
  }
  if (warehouseId) {
    sql += ' AND m.warehouse_id = ?';
    params.push(warehouseId);
  }
  sql += ' ORDER BY m.date DESC, m.created_at DESC LIMIT 100';
  res.json(db.prepare(sql).all(...params));
});

router.get('/inventory/valuation', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    res.json(reports.getInventoryValuation(companyId));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/inventory/adjustments', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const adjs = db.prepare(`SELECT * FROM stock_adjustments WHERE company_id = ? ORDER BY date DESC, created_at DESC`).all(companyId);
  res.json(adjs);
});

router.post('/inventory/adjustments', requirePermission('inventory:adjust'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = postStockAdjustment(companyId, req.body, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/inventory/counts', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const counts = db.prepare(`
    SELECT pic.*, w.name AS warehouse_name, w.code AS warehouse_code,
      uc.full_name AS created_by_name, us.full_name AS submitted_by_name,
      ua.full_name AS approved_by_name
    FROM physical_inventory_counts pic
    LEFT JOIN warehouses w ON w.id = pic.warehouse_id
    LEFT JOIN users uc ON uc.id = pic.created_by
    LEFT JOIN users us ON us.id = pic.submitted_by
    LEFT JOIN users ua ON ua.id = pic.approved_by
    WHERE pic.company_id = ? ORDER BY pic.date DESC, pic.created_at DESC`).all(companyId);
  res.json(counts);
});

// Direct one-shot posting stays available for approvers (admin/accountant).
// Inventory Officers use the draft → submit → approve → post workflow below.
router.post('/inventory/counts', requirePermission('inventory:approve'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = postPhysicalCount(companyId, req.body, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/inventory/counts/:id', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const count = db.prepare(`
    SELECT pic.*, w.name AS warehouse_name, w.code AS warehouse_code,
      uc.full_name AS created_by_name, us.full_name AS submitted_by_name,
      ur.full_name AS reviewed_by_name, ua.full_name AS approved_by_name
    FROM physical_inventory_counts pic
    LEFT JOIN warehouses w ON w.id = pic.warehouse_id
    LEFT JOIN users uc ON uc.id = pic.created_by
    LEFT JOIN users us ON us.id = pic.submitted_by
    LEFT JOIN users ur ON ur.id = pic.reviewed_by
    LEFT JOIN users ua ON ua.id = pic.approved_by
    WHERE pic.id = ? AND pic.company_id = ?
  `).get(req.params.id, companyId);
  if (!count) return res.status(404).json({ error: 'Physical count not found' });
  const lines = db.prepare(`
    SELECT l.*, p.sku, p.name AS product_name, p.unit
    FROM physical_inventory_lines l JOIN products p ON p.id = l.product_id
    WHERE l.count_id = ?
  `).all(count.id);
  res.json({ ...count, lines });
});

// --- Physical count workflow (Inventory Officer) ---
router.post('/inventory/counts/draft', requirePermission('inventory:adjust'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(createCountDraft(companyId, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.put('/inventory/counts/:id', requirePermission('inventory:adjust'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(updateCountDraft(companyId, req.params.id, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/inventory/counts/:id/submit', requirePermission('inventory:adjust'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(submitCountForReview(companyId, req.params.id, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/inventory/counts/:id/approve', requirePermission('inventory:approve'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(approveCount(companyId, req.params.id, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/inventory/counts/:id/reject', requirePermission('inventory:approve'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(rejectCount(companyId, req.params.id, req.body?.reason, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/inventory/counts/:id/post', requirePermission('inventory:approve'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(postApprovedCount(companyId, req.params.id, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --- Multiple stores (warehouses) ---
router.get('/inventory/warehouses', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  // ?status= defaults to active so a deactivated store never appears in the
  // store picker on a receipt, transfer or adjustment.
  const status = String(req.query.status || 'active').toLowerCase();
  res.json(stores.listWarehouses(companyId, { includeInactive: status !== 'active' })
    .filter((w) => (status === 'all' ? true : status === 'inactive' ? !w.active : !!w.active)));
});

router.post('/inventory/warehouses', requirePermission('stores:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(stores.createWarehouse(companyId, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.put('/inventory/warehouses/:id', requirePermission('stores:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(stores.updateWarehouse(companyId, req.params.id, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/inventory/stock-levels', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  if (req.query.product_id) {
    try {
      res.json(stores.productStockByStore(companyId, req.query.product_id));
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
    return;
  }
  res.json(stockLedger.stockByWarehouse(db, companyId));
});

// --- Inter-store stock transfers ---
router.get('/inventory/transfers', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  res.json(stores.listTransfers(companyId, { status: req.query.status || null }));
});

router.get('/inventory/transfers/:id', requirePermission('inventory:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const t = stores.getTransfer(companyId, req.params.id);
  if (!t) return res.status(404).json({ error: 'Transfer not found' });
  res.json(t);
});

router.post('/inventory/transfers', requirePermission('inventory:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(stores.createTransfer(companyId, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/inventory/transfers/:id/dispatch', requirePermission('inventory:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(stores.dispatchTransfer(companyId, req.params.id, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/inventory/transfers/:id/receive', requirePermission('inventory:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(stores.receiveTransfer(companyId, req.params.id, req.body?.lines || null, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/inventory/transfers/:id/cancel', requirePermission('inventory:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(stores.cancelTransfer(companyId, req.params.id, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 7. SALES (Quotes, Orders, Invoices, Credit Notes)
// --------------------------------------------------------------------------
router.get('/sales/quotes', requirePermission('sales:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const quotes = db.prepare(`
    SELECT q.*, c.name as customer_name, c.email as customer_email, c.phone as customer_phone
    FROM sales_quotes q
    JOIN customers c ON q.customer_id = c.id
    WHERE q.company_id = ?
    ORDER BY q.date DESC, q.created_at DESC
  `).all(companyId);
  res.json(quotes);
});

router.post('/sales/quotes', requirePermission('sales:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { date = new Date().toISOString().split('T')[0], valid_until, customer_id, notes, lines } = req.body;
  if (!customer_id || !lines || lines.length === 0) {
    return res.status(400).json({ error: 'Customer and line items are required' });
  }

  const db = getDb();
  const quoteNumber = nextSequenceNumber(companyId, 'QUOTE', 'QUO');
  const quoteId = generateId('quo');

  let subtotal = 0;
  let taxTotal = 0;
  let discountTotal = 0;

  const lineData = lines.map(l => {
    const qty = Number(l.quantity) || 1;
    const price = Number(l.unit_price) || 0;
    const disc = Number(l.discount_percent) || 0;
    const taxRate = Number(l.tax_rate) || 0;
    const lineSub = roundTo(qty * price * (1 - disc / 100), 2);
    const lineTax = roundTo(lineSub * (taxRate / 100), 2);
    const lineTot = roundTo(lineSub + lineTax, 2);

    subtotal = roundTo(subtotal + lineSub, 2);
    taxTotal = roundTo(taxTotal + lineTax, 2);
    discountTotal = roundTo(discountTotal + (qty * price * (disc / 100)), 2);

    return {
      productId: l.product_id || null,
      description: l.description || '',
      quantity: qty,
      unitPrice: price,
      discountPercent: disc,
      taxRateId: l.tax_rate_id || null,
      taxRate,
      taxAmount: lineTax,
      lineTotal: lineTot
    };
  });

  const total = roundTo(subtotal + taxTotal, 2);

  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO sales_quotes (id, company_id, quote_number, date, valid_until, customer_id, subtotal, tax_total, discount_total, total, status, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, datetime('now'))
      `).run(quoteId, companyId, quoteNumber, date, valid_until || date, customer_id, subtotal, taxTotal, discountTotal, total, notes, user.id);

      const insertLine = db.prepare(`
        INSERT INTO sales_quote_lines (id, quote_id, product_id, description, quantity, unit_price, discount_percent, tax_rate_id, tax_rate, tax_amount, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ld of lineData) {
        insertLine.run(generateId('ql'), quoteId, ld.productId, ld.description, ld.quantity, ld.unitPrice, ld.discountPercent, ld.taxRateId, ld.taxRate, ld.taxAmount, ld.lineTotal);
      }

      logAudit(companyId, user.id, user.full_name, 'SALES', 'CREATE', quoteId, `Created quote ${quoteNumber}`);
    })();

    res.json({ id: quoteId, quoteNumber, total });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/sales/quotes/:id/convert-to-invoice', requirePermission('sales:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const db = getDb();
  try {
    const quote = db.prepare('SELECT * FROM sales_quotes WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
    if (!quote) return res.status(404).json({ error: 'Quote not found' });

    const quoteLines = db.prepare('SELECT * FROM sales_quote_lines WHERE quote_id = ?').all(quote.id);
    const invId = generateId('inv');
    const invNumber = nextSequenceNumber(companyId, 'INVOICE', 'INV');
    const today = new Date().toISOString().split('T')[0];

    db.transaction(() => {
      db.prepare(`
        INSERT INTO sales_invoices (id, company_id, invoice_number, date, due_date, customer_id, subtotal, tax_total, discount_total, total, amount_paid, balance_due, status, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'DRAFT', ?, ?, datetime('now'))
      `).run(invId, companyId, invNumber, today, today, quote.customer_id, quote.subtotal, quote.tax_total, quote.discount_total, quote.total, quote.total, `Converted from ${quote.quote_number}`, user.id);

      const insertInvLine = db.prepare(`
        INSERT INTO sales_invoice_lines (id, invoice_id, product_id, description, quantity, unit_price, unit_cost, discount_percent, tax_rate_id, tax_rate, tax_amount, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ql of quoteLines) {
        const prod = ql.product_id ? db.prepare('SELECT cost_price FROM products WHERE id = ?').get(ql.product_id) : null;
        insertInvLine.run(generateId('inl'), invId, ql.product_id, ql.description, ql.quantity, ql.unit_price, prod?.cost_price || 0, ql.discount_percent, ql.tax_rate_id, ql.tax_rate, ql.tax_amount, ql.line_total);
      }

      db.prepare("UPDATE sales_quotes SET status = 'CONVERTED' WHERE id = ?").run(quote.id);
      logAudit(companyId, user.id, user.full_name, 'SALES', 'UPDATE', quote.id, `Converted quote ${quote.quote_number} to invoice ${invNumber}`);
    })();

    res.json({ invoiceId: invId, invoiceNumber: invNumber });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/sales/invoices', requirePermission('sales:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  // Searchable sales history: free-text (number / customer), status, customer,
  // walk-in flag and date-range filters.
  const { q = '', status = '', customer_id = '', walk_in = '', from = '', to = '' } = req.query;
  const params = [companyId];
  let sql = `
    SELECT i.*, c.name as customer_name, c.email as customer_email, c.phone as customer_phone, c.is_walk_in as customer_is_walk_in
    FROM sales_invoices i
    LEFT JOIN customers c ON i.customer_id = c.id
    WHERE i.company_id = ?`;
  if (q) {
    sql += ` AND (i.invoice_number LIKE ? OR c.name LIKE ? OR i.notes LIKE ?)`;
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (status) { sql += ` AND i.status = ?`; params.push(status); }
  if (customer_id) { sql += ` AND i.customer_id = ?`; params.push(customer_id); }
  if (walk_in === '1' || walk_in === 'true') sql += ` AND i.walk_in = 1`;
  if (walk_in === '0' || walk_in === 'false') sql += ` AND i.walk_in = 0`;
  if (from) { sql += ` AND i.date >= ?`; params.push(from); }
  if (to) { sql += ` AND i.date <= ?`; params.push(to); }
  sql += ` ORDER BY i.date DESC, i.created_at DESC LIMIT 1000`;
  res.json(db.prepare(sql).all(...params));
});

router.get('/sales/invoices/:id', requirePermission('sales:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const invoice = db.prepare(`
    SELECT i.*, c.name as customer_name, c.email as customer_email, c.phone as customer_phone, c.address as customer_address, c.tax_id as customer_tax_id, c.is_walk_in as customer_is_walk_in
    FROM sales_invoices i
    LEFT JOIN customers c ON i.customer_id = c.id
    WHERE i.id = ? AND i.company_id = ?
  `).get(req.params.id, companyId);

  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

  const lines = db.prepare(`
    SELECT l.*, p.sku as product_sku, p.name as product_name
    FROM sales_invoice_lines l
    LEFT JOIN products p ON l.product_id = p.id
    WHERE l.invoice_id = ?
  `).all(invoice.id);

  const payments = db.prepare(`SELECT * FROM payments WHERE sales_invoice_id = ? ORDER BY date DESC`).all(invoice.id);

  res.json({ ...invoice, lines, payments });
});

router.post('/sales/invoices', requirePermission('sales:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const {
    date = new Date().toISOString().split('T')[0], due_date, customer_id, notes, lines, autoPost = false,
    walk_in = false, warehouse_id = null, currency_code = null, exchange_rate = null,
    bank_account_id = null, payment_method = 'CASH',
    // JENESIS default: a sales document is settled (PAID) when it is created.
    settle = false
  } = req.body;
  if (!lines || lines.length === 0) {
    return res.status(400).json({ error: 'At least one line item is required' });
  }

  const db = getDb();

  // --- Customer resolution -------------------------------------------------
  // Walk-in (anonymous) sales use the system walk-in customer; ordinary sales
  // require a named customer (credit sales must always have one).
  const isWalkIn = !!walk_in;
  let customerId = customer_id || null;
  if (isWalkIn) {
    const wi = db.prepare(`SELECT id FROM customers WHERE company_id = ? AND is_walk_in = 1 ORDER BY created_at ASC LIMIT 1`).get(companyId);
    if (!wi) return res.status(400).json({ error: 'Walk-in customer is not configured for this company.' });
    customerId = wi.id;
  } else if (customerId) {
    const c = db.prepare(`SELECT id, is_walk_in FROM customers WHERE id = ? AND company_id = ?`).get(customerId, companyId);
    if (!c) return res.status(400).json({ error: 'Customer not found' });
    if (c.is_walk_in) return res.status(400).json({ error: 'The walk-in customer can only be used through walk-in sales.' });
  }
  if (!customerId) {
    return res.status(400).json({ error: 'Customer is required. For an anonymous cash sale, enable walk-in mode.' });
  }

  // --- Currency handling ----------------------------------------------------
  // Line amounts are entered in the transaction currency; ledger columns store
  // base-currency amounts, with the rate and foreign total preserved.
  const company = db.prepare(`SELECT currency_code FROM companies WHERE id = ?`).get(companyId);
  const baseCode = company?.currency_code || 'USD';
  const txCurrency = String(currency_code || baseCode).toUpperCase();
  const curInfo = fx.currencyInfo(db, companyId, txCurrency);
  if (currency_code && !curInfo) {
    return res.status(400).json({ error: `Currency ${txCurrency} is not configured. Add it in Settings → Currencies.` });
  }
  const fDec = curInfo ? curInfo.decimals : 2;

  const invNumber = nextSequenceNumber(companyId, 'INVOICE', 'INV');
  const invId = generateId('inv');

  let subtotalF = 0;
  let taxTotalF = 0;
  let discountTotalF = 0;

  const lineData = lines.map(l => {
    const qty = Number(l.quantity) || 1;
    const price = Number(l.unit_price) || 0;
    const disc = Number(l.discount_percent) || 0;
    const taxRate = Number(l.tax_rate) || 0;
    const lineSub = roundTo(qty * price * (1 - disc / 100), fDec);
    const lineTax = roundTo(lineSub * (taxRate / 100), fDec);
    const lineTot = roundTo(lineSub + lineTax, fDec);

    subtotalF = roundTo(subtotalF + lineSub, fDec);
    taxTotalF = roundTo(taxTotalF + lineTax, fDec);
    discountTotalF = roundTo(discountTotalF + (qty * price * (disc / 100)), fDec);

    let unitCost = 0;
    if (l.product_id) {
      const p = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(l.product_id);
      unitCost = p?.cost_price || 0;
    }

    return {
      productId: l.product_id || null,
      description: l.description || 'Product / Service',
      quantity: qty,
      unitPrice: price,
      unitCost,
      discountPercent: disc,
      taxRateId: l.tax_rate_id || null,
      taxRate,
      taxAmount: lineTax,
      lineTotal: lineTot
    };
  });

  let rate = 1;
  let subtotal = subtotalF;
  let taxTotal = taxTotalF;
  let discountTotal = discountTotalF;
  let foreignTotal = null;
  try {
    if (txCurrency !== baseCode) {
      rate = exchange_rate != null && Number(exchange_rate) > 0
        ? Number(exchange_rate)
        : fx.getRate(companyId, txCurrency, baseCode, date);
      subtotal = roundTo(subtotalF * rate, 2);
      taxTotal = roundTo(taxTotalF * rate, 2);
      discountTotal = roundTo(discountTotalF * rate, 2);
      foreignTotal = roundTo(subtotalF + taxTotalF, fDec);
    }
  } catch (err) {
    return res.status(400).json(asErrorResponse(err));
  }
  const total = roundTo(subtotal + taxTotal, 2);

  const whId = warehouse_id || stockLedger.defaultWarehouseId(db, companyId);

  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO sales_invoices (id, company_id, invoice_number, date, due_date, customer_id, subtotal, tax_total, discount_total, total, amount_paid, balance_due, status, notes, created_by, created_at, walk_in, warehouse_id, currency_code, exchange_rate, booked_exchange_rate, foreign_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'DRAFT', ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?)
      `).run(invId, companyId, invNumber, date, due_date || date, customerId, subtotal, taxTotal, discountTotal, total, total, notes || null, user.id,
        isWalkIn ? 1 : 0, whId, txCurrency, rate, rate, foreignTotal);

      const insertLine = db.prepare(`
        INSERT INTO sales_invoice_lines (id, invoice_id, product_id, description, quantity, unit_price, unit_cost, discount_percent, tax_rate_id, tax_rate, tax_amount, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ld of lineData) {
        insertLine.run(generateId('inl'), invId, ld.productId, ld.description, ld.quantity, ld.unitPrice, ld.unitCost, ld.discountPercent, ld.taxRateId, ld.taxRate, ld.taxAmount, ld.lineTotal);
      }

      logAudit(companyId, user.id, user.full_name, 'SALES', 'CREATE', invId,
        `Created sales invoice draft ${invNumber}${isWalkIn ? ' (walk-in)' : ''} (${foreignTotal != null ? `${foreignTotal} ${txCurrency} = ` : ''}${total} base)`);
    })();

    // --- Settlement ---------------------------------------------------------
    // JENESIS creates sales documents PAID: there is no PAID/UNPAID choice.
    // `settle` posts the document (if needed) AND records one real payment for
    // the outstanding balance in a single transaction, so the PAID status is
    // always backed by a genuine `payments` row and a balanced journal entry.
    let settlementResult = null;
    if (settle) {
      settlementResult = settlement.settleSalesInvoice(companyId, invId, {
        bankAccountId: bank_account_id, paymentMethod: payment_method, date
      }, user);
    } else if (autoPost) {
      if (isWalkIn) {
        // Walk-in sales settle immediately in ONE transaction.
        const r = postWalkInSale(companyId, invId, { bankAccountId: bank_account_id, paymentMethod: payment_method, date }, user);
        settlementResult = { status: 'PAID', paymentId: r.paymentId, paymentNumber: r.paymentNumber, amount: total, alreadySettled: false };
      } else {
        postSalesInvoice(companyId, invId, user);
      }
    }

    res.json({
      id: invId,
      invoiceNumber: invNumber,
      total,
      walkIn: isWalkIn,
      currencyCode: txCurrency,
      exchangeRate: rate,
      foreignTotal,
      status: settlementResult ? settlementResult.status : 'DRAFT',
      paid: settlementResult ? settlementResult.status === 'PAID' : false,
      paymentNumber: settlementResult ? settlementResult.paymentNumber : null,
      alreadySettled: settlementResult ? settlementResult.alreadySettled : false
    });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/sales/invoices/:id/post', requirePermission('sales:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const inv = getDb().prepare(`SELECT walk_in FROM sales_invoices WHERE id = ? AND company_id = ?`).get(req.params.id, companyId);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    // Walk-in invoices settle immediately (post + full payment in one transaction).
    const result = inv.walk_in
      ? postWalkInSale(companyId, req.params.id, {
        bankAccountId: req.body?.bank_account_id || null,
        paymentMethod: req.body?.payment_method || 'CASH'
      }, user)
      : postSalesInvoice(companyId, req.params.id, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// Settlement: apply/confirm PAID on a sales document (F2 in the UI).
// Idempotent — settling an already paid invoice records nothing and reports
// `alreadySettled: true`, so the shortcut can be pressed twice safely.
router.post('/sales/invoices/:id/settle', requirePermission('sales:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = settlement.settleSalesInvoice(companyId, req.params.id, {
      bankAccountId: req.body?.bank_account_id || null,
      paymentMethod: req.body?.payment_method || 'CASH',
      date: req.body?.date || null,
      reference: req.body?.reference || null
    }, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/sales/credit-notes', requirePermission('sales:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const cns = db.prepare(`
    SELECT cn.*, c.name as customer_name
    FROM credit_notes cn
    JOIN customers c ON cn.customer_id = c.id
    WHERE cn.company_id = ?
    ORDER BY cn.date DESC, cn.created_at DESC
  `).all(companyId);
  res.json(cns);
});

router.post('/sales/credit-notes', requirePermission('sales:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = postCreditNote(companyId, req.body, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 8. PURCHASES (Bills, Orders, Returns)
// --------------------------------------------------------------------------
router.get('/purchases/orders', requirePermission('purchases:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const orders = db.prepare(`
    SELECT o.*, s.name as supplier_name
    FROM purchase_orders o
    JOIN suppliers s ON o.supplier_id = s.id
    WHERE o.company_id = ?
    ORDER BY o.date DESC, o.created_at DESC
  `).all(companyId);
  res.json(orders);
});

router.post('/purchases/orders', requirePermission('purchases:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { date = new Date().toISOString().split('T')[0], expected_date, supplier_id, notes, lines } = req.body;
  if (!supplier_id || !lines || lines.length === 0) {
    return res.status(400).json({ error: 'Supplier and line items are required' });
  }

  const db = getDb();
  const poNumber = nextSequenceNumber(companyId, 'PO', 'PO');
  const poId = generateId('po');

  let subtotal = 0;
  let taxTotal = 0;

  const lineData = lines.map(l => {
    const qty = Number(l.quantity) || 1;
    const cost = Number(l.unit_cost) || 0;
    const taxRate = Number(l.tax_rate) || 0;
    const lineSub = roundTo(qty * cost, 2);
    const lineTax = roundTo(lineSub * (taxRate / 100), 2);
    const lineTot = roundTo(lineSub + lineTax, 2);

    subtotal = roundTo(subtotal + lineSub, 2);
    taxTotal = roundTo(taxTotal + lineTax, 2);

    return {
      productId: l.product_id || null,
      description: l.description || '',
      quantity: qty,
      unitCost: cost,
      taxRateId: l.tax_rate_id || null,
      taxRate,
      taxAmount: lineTax,
      lineTotal: lineTot
    };
  });

  const total = roundTo(subtotal + taxTotal, 2);

  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO purchase_orders (id, company_id, po_number, date, expected_date, supplier_id, subtotal, tax_total, total, status, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, datetime('now'))
      `).run(poId, companyId, poNumber, date, expected_date || null, supplier_id, subtotal, taxTotal, total, notes, user.id);

      const insertLine = db.prepare(`
        INSERT INTO purchase_order_lines (id, po_id, product_id, description, quantity, unit_cost, tax_rate_id, tax_rate, tax_amount, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ld of lineData) {
        insertLine.run(generateId('pol'), poId, ld.productId, ld.description, ld.quantity, ld.unitCost, ld.taxRateId, ld.taxRate, ld.taxAmount, ld.lineTotal);
      }

      logAudit(companyId, user.id, user.full_name, 'PURCHASES', 'CREATE', poId, `Created purchase order ${poNumber}`);
    })();

    res.json({ id: poId, poNumber, total });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/purchases/bills', requirePermission('purchases:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const bills = db.prepare(`
    SELECT b.*, s.name as supplier_name, s.email as supplier_email, s.phone as supplier_phone
    FROM purchase_invoices b
    JOIN suppliers s ON b.supplier_id = s.id
    WHERE b.company_id = ?
    ORDER BY b.date DESC, b.created_at DESC
  `).all(companyId);
  res.json(bills);
});

router.get('/purchases/bills/:id', requirePermission('purchases:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const bill = db.prepare(`
    SELECT b.*, s.name as supplier_name, s.email as supplier_email, s.phone as supplier_phone, s.address as supplier_address, s.tax_id as supplier_tax_id
    FROM purchase_invoices b
    JOIN suppliers s ON b.supplier_id = s.id
    WHERE b.id = ? AND b.company_id = ?
  `).get(req.params.id, companyId);

  if (!bill) return res.status(404).json({ error: 'Purchase bill not found' });

  const lines = db.prepare(`
    SELECT l.*, p.sku as product_sku, p.name as product_name
    FROM purchase_invoice_lines l
    LEFT JOIN products p ON l.product_id = p.id
    WHERE l.bill_id = ?
  `).all(bill.id);

  const payments = db.prepare(`SELECT * FROM payments WHERE purchase_invoice_id = ? ORDER BY date DESC`).all(bill.id);

  res.json({ ...bill, lines, payments });
});

router.post('/purchases/bills', requirePermission('purchases:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const {
    vendor_invoice_number, date = new Date().toISOString().split('T')[0],
    due_date, supplier_id, notes, lines, autoPost = false,
    goods_receipt_id = null, currency_code = null, exchange_rate = null,
    bank_account_id = null, payment_method = 'CASH',
    // JENESIS default: a purchase document is settled (PAID) when it is created.
    settle = false
  } = req.body;

  if (!supplier_id || !lines || lines.length === 0) {
    return res.status(400).json({ error: 'Supplier and at least one line item are required' });
  }

  const db = getDb();

  // Optional goods-receipt linkage: when the goods were already received on a
  // posted GRN, posting this bill clears GRNI instead of adding stock again.
  if (goods_receipt_id) {
    const gr = db.prepare(`SELECT * FROM goods_receipts WHERE id = ? AND company_id = ?`).get(goods_receipt_id, companyId);
    if (!gr) return res.status(400).json({ error: 'Linked goods receipt not found' });
    if (gr.status !== 'POSTED') return res.status(400).json({ error: 'Linked goods receipt is not posted' });
    if (gr.supplier_id !== supplier_id) return res.status(400).json({ error: 'The goods receipt belongs to a different supplier' });
  }

  // Currency handling (same rules as sales invoices): ledger columns store
  // base-currency amounts; rate + foreign total are preserved for history.
  const company = db.prepare(`SELECT currency_code FROM companies WHERE id = ?`).get(companyId);
  const baseCode = company?.currency_code || 'USD';
  const txCurrency = String(currency_code || baseCode).toUpperCase();
  const curInfo = fx.currencyInfo(db, companyId, txCurrency);
  if (currency_code && !curInfo) {
    return res.status(400).json({ error: `Currency ${txCurrency} is not configured. Add it in Settings → Currencies.` });
  }
  const fDec = curInfo ? curInfo.decimals : 2;

  const billNumber = nextSequenceNumber(companyId, 'BILL', 'BILL');
  const billId = generateId('bill');

  let subtotalF = 0;
  let taxTotalF = 0;

  const lineData = lines.map(l => {
    const qty = Number(l.quantity) || 1;
    const cost = Number(l.unit_cost) || 0;
    const taxRate = Number(l.tax_rate) || 0;
    const lineSub = roundTo(qty * cost, fDec);
    const lineTax = roundTo(lineSub * (taxRate / 100), fDec);
    const lineTot = roundTo(lineSub + lineTax, fDec);

    subtotalF = roundTo(subtotalF + lineSub, fDec);
    taxTotalF = roundTo(taxTotalF + lineTax, fDec);

    return {
      productId: l.product_id || null,
      description: l.description || 'Goods / Services',
      quantity: qty,
      unitCost: cost,
      taxRateId: l.tax_rate_id || null,
      taxRate,
      taxAmount: lineTax,
      lineTotal: lineTot
    };
  });

  let rate = 1;
  let subtotal = subtotalF;
  let taxTotal = taxTotalF;
  let foreignTotal = null;
  try {
    if (txCurrency !== baseCode) {
      rate = exchange_rate != null && Number(exchange_rate) > 0
        ? Number(exchange_rate)
        : fx.getRate(companyId, txCurrency, baseCode, date);
      subtotal = roundTo(subtotalF * rate, 2);
      taxTotal = roundTo(taxTotalF * rate, 2);
      foreignTotal = roundTo(subtotalF + taxTotalF, fDec);
    }
  } catch (err) {
    return res.status(400).json(asErrorResponse(err));
  }
  const total = roundTo(subtotal + taxTotal, 2);

  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO purchase_invoices (id, company_id, bill_number, vendor_invoice_number, date, due_date, supplier_id, subtotal, tax_total, total, amount_paid, balance_due, status, notes, created_by, created_at, goods_receipt_id, currency_code, exchange_rate, booked_exchange_rate, foreign_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'DRAFT', ?, ?, datetime('now'), ?, ?, ?, ?, ?)
      `).run(billId, companyId, billNumber, vendor_invoice_number || null, date, due_date || date, supplier_id, subtotal, taxTotal, total, total, notes || null, user.id,
        goods_receipt_id || null, txCurrency, rate, rate, foreignTotal);

      const insertLine = db.prepare(`
        INSERT INTO purchase_invoice_lines (id, bill_id, product_id, description, quantity, unit_cost, tax_rate_id, tax_rate, tax_amount, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ld of lineData) {
        insertLine.run(generateId('bl'), billId, ld.productId, ld.description, ld.quantity, ld.unitCost, ld.taxRateId, ld.taxRate, ld.taxAmount, ld.lineTotal);
      }

      logAudit(companyId, user.id, user.full_name, 'PURCHASES', 'CREATE', billId, `Created purchase bill draft ${billNumber} ($${total})`);
    })();

    // Settlement: see the note on POST /sales/invoices — purchase documents are
    // created PAID as well, backed by a real supplier payment.
    let settlementResult = null;
    if (settle) {
      settlementResult = settlement.settlePurchaseInvoice(companyId, billId, {
        bankAccountId: bank_account_id, paymentMethod: payment_method, date
      }, user);
    } else if (autoPost) {
      postPurchaseInvoice(companyId, billId, user);
    }

    res.json({
      id: billId,
      billNumber,
      total,
      status: settlementResult ? settlementResult.status : (autoPost ? 'POSTED' : 'DRAFT'),
      paid: settlementResult ? settlementResult.status === 'PAID' : false,
      paymentNumber: settlementResult ? settlementResult.paymentNumber : null,
      alreadySettled: settlementResult ? settlementResult.alreadySettled : false
    });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/purchases/bills/:id/post', requirePermission('purchases:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = postPurchaseInvoice(companyId, req.params.id, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// Settlement: apply/confirm PAID on a purchase document (F2 in the UI).
router.post('/purchases/bills/:id/settle', requirePermission('purchases:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = settlement.settlePurchaseInvoice(companyId, req.params.id, {
      bankAccountId: req.body?.bank_account_id || null,
      paymentMethod: req.body?.payment_method || 'CASH',
      date: req.body?.date || null,
      reference: req.body?.reference || null
    }, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/purchases/returns', requirePermission('purchases:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const returns = db.prepare(`
    SELECT r.*, s.name as supplier_name
    FROM purchase_returns r
    JOIN suppliers s ON r.supplier_id = s.id
    WHERE r.company_id = ?
    ORDER BY r.date DESC, r.created_at DESC
  `).all(companyId);
  res.json(returns);
});

router.post('/purchases/returns', requirePermission('purchases:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = postPurchaseReturn(companyId, req.body, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --- Purchase order detail (needed by the goods-receipt screen) ---
router.get('/purchases/orders/:id', requirePermission('purchases:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const po = db.prepare(`
    SELECT po.*, s.name AS supplier_name
    FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
    WHERE po.id = ? AND po.company_id = ?
  `).get(req.params.id, companyId);
  if (!po) return res.status(404).json({ error: 'Purchase order not found' });
  const lines = db.prepare(`
    SELECT l.*, p.sku, p.name AS product_name, p.unit
    FROM purchase_order_lines l LEFT JOIN products p ON p.id = l.product_id
    WHERE l.po_id = ?
  `).all(po.id);
  const receipts = db.prepare(`
    SELECT id, receipt_number, date, status, total_quantity, total_value
    FROM goods_receipts WHERE purchase_order_id = ? ORDER BY created_at DESC
  `).all(po.id);
  res.json({ ...po, lines, receipts });
});

// --- Goods receipts (stock increases ONLY here, never on PO/bill creation) ---
router.get('/purchases/receipts', requirePermission('purchases:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  res.json(goodsReceipts.listGoodsReceipts(companyId));
});

router.get('/purchases/receipts/:id', requirePermission('purchases:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const gr = goodsReceipts.getGoodsReceipt(companyId, req.params.id);
  if (!gr) return res.status(404).json({ error: 'Goods receipt not found' });
  res.json(gr);
});

router.post('/purchases/receipts', requirePermission('purchases:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(goodsReceipts.createGoodsReceipt(companyId, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/purchases/receipts/:id/post', requirePermission('purchases:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(goodsReceipts.postGoodsReceipt(companyId, req.params.id, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 9. PAYMENTS & CASH / BANK
// --------------------------------------------------------------------------
router.get('/payments/bank-accounts', requirePermission('banking:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const accounts = db.prepare(`
    SELECT b.*, a.code as account_code, a.name as gl_account_name
    FROM bank_accounts b
    JOIN accounts a ON b.account_id = a.id
    WHERE b.company_id = ?
    ORDER BY b.account_type ASC, b.bank_name ASC
  `).all(companyId);
  res.json(accounts);
});

router.post('/payments/bank-accounts', requirePermission('banking:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const db = getDb();
  const company = db.prepare('SELECT currency_code FROM companies WHERE id = ?').get(companyId);
  const baseCode = String(company?.currency_code || 'USD').toUpperCase();
  const {
    bank_name,
    account_number,
    account_type = 'BANK',
    currency = baseCode,
    opening_balance = 0,
    gl_code
  } = req.body;
  if (!bank_name || !account_number) {
    return res.status(400).json({ error: 'Bank Name and Account Number are required' });
  }

  const curCode = String(currency || baseCode).trim().toUpperCase();
  const curRow = fx.currencyInfo(db, companyId, curCode);
  if (!curRow) {
    return res.status(400).json({ error: `Currency ${curCode} is not configured for this company.`, code: 'CURRENCY_NOT_CONFIGURED' });
  }
  if (curRow.active === 0) {
    return res.status(400).json({ error: `Currency ${curCode} is inactive.`, code: 'CURRENCY_INACTIVE' });
  }

  const id = generateId('bank');

  try {
    // Find or create GL account
    let glAccount = db.prepare('SELECT id FROM accounts WHERE company_id = ? AND code = ?').get(companyId, gl_code || '1020');
    if (!glAccount) {
      glAccount = db.prepare('SELECT id FROM accounts WHERE company_id = ? AND subtype = ?').get(companyId, account_type);
    }

    db.prepare(`
      INSERT INTO bank_accounts (id, company_id, account_id, bank_name, account_number, account_type, currency, current_balance, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(id, companyId, glAccount.id, bank_name, account_number, account_type, curCode, Number(opening_balance) || 0);

    logAudit(companyId, user.id, user.full_name, 'BANKING', 'CREATE', id, `Added ${account_type} account ${bank_name} (${curCode})`);
    res.json({ id, bank_name, account_number, currency: curCode });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/payments', requirePermission('banking:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const payments = db.prepare(`
    SELECT p.*, b.bank_name, b.account_type,
           c.name as customer_name, s.name as supplier_name,
           a_exp.name as expense_account_name, a_inc.name as income_account_name
    FROM payments p
    JOIN bank_accounts b ON p.bank_account_id = b.id
    LEFT JOIN customers c ON p.customer_id = c.id
    LEFT JOIN suppliers s ON p.supplier_id = s.id
    LEFT JOIN accounts a_exp ON p.expense_account_id = a_exp.id
    LEFT JOIN accounts a_inc ON p.income_account_id = a_inc.id
    WHERE p.company_id = ?
    ORDER BY p.date DESC, p.created_at DESC
  `).all(companyId);
  res.json(payments);
});

router.post('/payments', requirePermission('banking:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = recordPayment(companyId, req.body, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// Receipt/payment correction: proper reversal with audit trail (never a silent
// delete). Undoes the journal entry and every balance side effect.
router.post('/payments/:id/reverse', requirePermission('banking:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = reversePayment(companyId, req.params.id, req.body?.reason || '', user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --- Physical cash counting & reconciliation (denomination based) ---
router.get('/banking/cash-sessions', requirePermission('banking:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  res.json(cashManagement.listCashSessions(companyId));
});

router.get('/banking/cash-sessions/:id', requirePermission('banking:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const session = cashManagement.getCashSession(companyId, req.params.id);
  if (!session) return res.status(404).json({ error: 'Cash session not found' });
  res.json(session);
});

router.post('/banking/cash-sessions/open', requirePermission('cash:count'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(cashManagement.openCashSession(companyId, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/banking/cash-sessions/:id/close', requirePermission('cash:count'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(cashManagement.closeCashSession(companyId, req.params.id, req.body, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/banking/cash-sessions/:id/approve', requirePermission('cash:approve'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(cashManagement.approveCashSession(companyId, req.params.id, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --- Multi-currency: ISO catalog, base currency, currencies & exchange rates ---
router.get('/fx/catalog', requirePermission('fx:read'), (req, res) => {
  res.json(fx.getCurrencyCatalog());
});

router.get('/fx/base-currency/status', requirePermission('fx:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    res.json(fx.getBaseCurrencyChangeStatus(companyId));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.post('/fx/base-currency', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.setBaseCurrency(companyId, req.body || {}, user));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.get('/fx/currencies', requirePermission('fx:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  res.json(fx.listCurrencies(companyId, {
    includeInactive: req.query.include_inactive === '1',
    search: typeof req.query.search === 'string' ? req.query.search : ''
  }));
});

router.post('/fx/currencies', requirePermission('fx:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.createCurrency(companyId, req.body, user));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.put('/fx/currencies/:id', requirePermission('fx:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.updateCurrency(companyId, req.params.id, req.body, user));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.get('/fx/rates', requirePermission('fx:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  res.json(fx.listRates(companyId, {
    from: req.query.from || null,
    to: req.query.to || null,
    includeInactive: req.query.include_inactive === '1'
  }));
});

router.post('/fx/rates', requirePermission('fx:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.setRate(companyId, req.body, user));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.put('/fx/rates/:id', requirePermission('fx:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.updateRate(companyId, req.params.id, req.body || {}, user));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.post('/fx/rates/:id/deactivate', requirePermission('fx:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.deactivateRate(companyId, req.params.id, user));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.post('/fx/rates/:id/reactivate', requirePermission('fx:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.reactivateRate(companyId, req.params.id, user));
  } catch (err) {
    handleFxError(res, err);
  }
});

router.get('/fx/convert', requirePermission('fx:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    const amount = Number(req.query.amount || 0);
    const result = fx.convertAmount(companyId, amount, req.query.from, req.query.to, req.query.date || undefined);
    res.json({ amount, from: req.query.from, to: req.query.to, ...result });
  } catch (err) {
    handleFxError(res, err);
  }
});

router.get('/fx/revaluations', requirePermission('fx:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  res.json(fx.listRevaluations(companyId));
});

router.get('/fx/revaluations/:id', requirePermission('fx:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    res.json(fx.getRevaluation(companyId, req.params.id));
  } catch (err) {
    res.status(404).json(asErrorResponse(err));
  }
});

// Period-end revaluation of open foreign-currency balances (unrealized FX
// gain/loss). Destructive only to open document book rates; history is kept
// in fx_revaluation_lines and booked_exchange_rate.
router.post('/fx/revaluate', requirePermission('fx:revalue'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(fx.revalueOpenBalances(companyId, { date: req.body?.date, notes: req.body?.notes }, user));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 10. JOURNAL ENTRIES & ACCOUNTING
// --------------------------------------------------------------------------
router.get('/journal-entries', requirePermission('accounting:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const entries = db.prepare(`
    SELECT je.*, u.full_name as created_by_name
    FROM journal_entries je
    LEFT JOIN users u ON je.created_by = u.id
    WHERE je.company_id = ?
    ORDER BY je.date DESC, je.entry_number DESC
  `).all(companyId);
  res.json(entries);
});

router.get('/journal-entries/:id', requirePermission('accounting:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const entry = db.prepare(`SELECT * FROM journal_entries WHERE id = ? AND company_id = ?`).get(req.params.id, companyId);
  if (!entry) return res.status(404).json({ error: 'Journal entry not found' });

  const lines = db.prepare(`
    SELECT jel.*, a.code as account_code, a.name as account_name
    FROM journal_entry_lines jel
    JOIN accounts a ON jel.account_id = a.id
    WHERE jel.journal_entry_id = ?
    ORDER BY jel.line_number ASC
  `).all(entry.id);

  res.json({ ...entry, lines });
});

router.post('/journal-entries', requirePermission('journal:post'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { date, reference, description, lines, currency_code, currencyCode, exchange_rate, exchangeRate } = req.body;
  if (!description || !lines || lines.length < 2) {
    return res.status(400).json({ error: 'Description and at least two balanced lines are required' });
  }

  try {
    const result = createJournalEntry({
      companyId,
      date,
      reference,
      description,
      sourceType: 'MANUAL',
      lines,
      user,
      currencyCode: currencyCode || currency_code || null,
      exchangeRate: exchangeRate !== undefined ? exchangeRate : (exchange_rate !== undefined ? exchange_rate : null)
    });
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.post('/journal-entries/:id/reverse', requirePermission('journal:reverse'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { reason } = req.body;
  try {
    const result = reverseJournalEntry(companyId, req.params.id, reason, user);
    res.json(result);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 11. FINANCIAL REPORTS
// --------------------------------------------------------------------------
// The accounting dashboard carries the profit and loss, the balance sheet
// totals, the receivables and the payables. It is therefore an ACCOUNTING
// screen, and it asks for the same permission the reports do.
//
// It used to be gated on dashboard:read alone, which every role holds — and
// that is precisely how JENESIS Seller came to be showing the accounting
// dashboard: the menu entry was gone from the Seller, but the request still
// answered. Hiding a screen is never the defence. Refusing the request is.
router.get('/reports/dashboard', requireAnyPermission('reports:read', 'accounting:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const { startDate, endDate } = req.query;
  try {
    res.json(reports.getDashboardStats(companyId, startDate, endDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/trial-balance', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    res.json(reports.getTrialBalance(companyId, req.query.asOfDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/profit-loss', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const { startDate, endDate } = req.query;
  try {
    res.json(reports.getProfitAndLoss(companyId, startDate, endDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/balance-sheet', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    res.json(reports.getBalanceSheet(companyId, req.query.asOfDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/cash-flow', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const { startDate, endDate } = req.query;
  try {
    res.json(reports.getCashFlowStatement(companyId, startDate, endDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/general-ledger', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const { accountId, startDate, endDate } = req.query;
  if (!accountId) return res.status(400).json({ error: 'accountId is required' });
  try {
    res.json(reports.getGeneralLedger(companyId, accountId, startDate, endDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/ar-aging', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    res.json(reports.getArAging(companyId, req.query.asOfDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/ap-aging', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    res.json(reports.getApAging(companyId, req.query.asOfDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

router.get('/reports/tax-report', requirePermission('reports:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const { startDate, endDate } = req.query;
  try {
    res.json(reports.getTaxReport(companyId, startDate, endDate));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 12. TAX RATES
//
// Owned by JENESIS Settings & Access Point. Readable by whoever raises an
// invoice or keeps the books; changeable only by whoever keeps the books.
//
// The list defaults to ACTIVE rates. That default is the safeguard: the
// drop-down on a new invoice reads this endpoint without a query string, so a
// rate that has been deactivated stops being offered for new transactions the
// moment it is deactivated. The Settings screen asks for ?status=all so it can
// still show — and reactivate — the retired ones.
// --------------------------------------------------------------------------
router.get('/taxes', requireAnyPermission('accounting:read', 'sales:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  res.json(taxRates.listTaxRates(db, companyId, req.query.status));
});

router.post('/taxes', requirePermission('accounting:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { code, name, rate, sales_tax_account_id, purchase_tax_account_id, is_inclusive } = req.body;
  if (!code || !name || rate === undefined) {
    return res.status(400).json({ error: 'Code, Name, and Rate are required' });
  }

  const db = getDb();
  const id = generateId('tax');
  try {
    db.prepare(`
      INSERT INTO tax_rates (id, company_id, code, name, rate, is_inclusive, sales_tax_account_id, purchase_tax_account_id, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(id, companyId, code, name, Number(rate), is_inclusive ? 1 : 0, sales_tax_account_id || null, purchase_tax_account_id || null);

    logAudit(companyId, user.id, user.full_name, 'TAXES', 'CREATE', id, `Created tax rate ${code} (${rate}%)`);
    accessPoint.recordConfigEvent(db, companyId, 'taxes');
    res.json({ id, code, name, rate });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

/** Edit a rate's code, name, percentage and accounts. Not its active flag. */
router.put('/taxes/:id', requirePermission('accounting:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { code, name, rate, sales_tax_account_id, purchase_tax_account_id, is_inclusive } = req.body || {};
  const db = getDb();
  const existing = db.prepare('SELECT * FROM tax_rates WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
  if (!existing) return res.status(404).json({ error: 'Tax rate not found.', code: 'NOT_FOUND' });

  if (rate !== undefined && rate !== null && rate !== '' && !Number.isFinite(Number(rate))) {
    return res.status(400).json({ error: 'The rate must be a number.', code: 'RATE_INVALID' });
  }

  try {
    db.prepare(`
      UPDATE tax_rates SET
        code = ?, name = ?, rate = ?, is_inclusive = ?,
        sales_tax_account_id = ?, purchase_tax_account_id = ?
      WHERE id = ? AND company_id = ?
    `).run(
      code ?? existing.code,
      name ?? existing.name,
      rate === undefined || rate === null || rate === '' ? existing.rate : Number(rate),
      is_inclusive === undefined ? existing.is_inclusive : (is_inclusive ? 1 : 0),
      sales_tax_account_id === undefined ? existing.sales_tax_account_id : (sales_tax_account_id || null),
      purchase_tax_account_id === undefined ? existing.purchase_tax_account_id : (purchase_tax_account_id || null),
      existing.id,
      companyId
    );
    logAudit(companyId, user.id, user.full_name, 'TAXES', 'UPDATE', existing.id,
      `Edited tax rate ${existing.code} → ${code ?? existing.code} (${rate === undefined ? existing.rate : rate}%)`);
    accessPoint.recordConfigEvent(db, companyId, 'taxes');
    res.json({ id: existing.id, success: true });
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

/** Takes a rate out of the list offered for NEW transactions. History is untouched. */
router.post('/taxes/:id/deactivate', requirePermission('accounting:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const db = getDb();
  try {
    const result = taxRates.setTaxRateActive(db, {
      companyId, taxId: req.params.id, active: false, user
    });
    accessPoint.recordConfigEvent(db, companyId, 'taxes');
    res.json(result);
  } catch (err) {
    res.status(err.status || 400).json(asErrorResponse(err));
  }
});

/** Puts a retired rate back on the list for new transactions. */
router.post('/taxes/:id/reactivate', requirePermission('accounting:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const db = getDb();
  try {
    const result = taxRates.setTaxRateActive(db, {
      companyId, taxId: req.params.id, active: true, user
    });
    accessPoint.recordConfigEvent(db, companyId, 'taxes');
    res.json(result);
  } catch (err) {
    res.status(err.status || 400).json(asErrorResponse(err));
  }
});

/**
 * Deletes a rate — only when nothing has ever referred to it.
 *
 * A rate that has been used on an invoice, a bill, a quote or an order, or is
 * still the default on a product, is answered with 409 TAX_IN_USE and an
 * explanation naming where. The Settings screen then offers deactivation
 * instead, which is what the user actually wanted.
 */
router.delete('/taxes/:id', requirePermission('accounting:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const db = getDb();
  try {
    const result = taxRates.deleteTaxRate(db, { companyId, taxId: req.params.id, user });
    accessPoint.recordConfigEvent(db, companyId, 'taxes');
    res.json(result);
  } catch (err) {
    res.status(err.status || 400).json(asErrorResponse(err));
  }
});

/** How many documents use this rate — asked before the delete button is offered. */
router.get('/taxes/:id/usage', requirePermission('accounting:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const rate = db.prepare('SELECT * FROM tax_rates WHERE id = ? AND company_id = ?').get(req.params.id, companyId);
  if (!rate) return res.status(404).json({ error: 'Tax rate not found.', code: 'NOT_FOUND' });
  const usage = taxRates.taxUsage(db, req.params.id);
  res.json({ id: rate.id, code: rate.code, ...usage, sentence: taxRates.usageSentence(usage) });
});

// --------------------------------------------------------------------------
// 13. AUDIT TRAIL
// --------------------------------------------------------------------------
router.get('/audit-trail', requirePermission('audit:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const db = getDb();
  const moduleName = req.query.module;
  let sql = 'SELECT * FROM audit_logs WHERE company_id = ?';
  const params = [companyId];
  if (moduleName) {
    sql += ' AND module = ?';
    params.push(moduleName);
  }
  sql += ' ORDER BY timestamp DESC LIMIT 200';
  res.json(db.prepare(sql).all(...params));
});

// --------------------------------------------------------------------------
// 13b. JENESIS MESSENGER (internal, authorised users of the same company)
// --------------------------------------------------------------------------
// Colleagues available for a conversation (same company, active, not me).
router.get('/messenger/users', requirePermission('messaging:read'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  res.json(messenger.listUsers(companyId, user.id));
});

// Conversations with the last message and the unread count per colleague.
router.get('/messenger/conversations', requirePermission('messaging:read'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  res.json(messenger.listConversations(companyId, user.id));
});

// Total unread messages (badge).
router.get('/messenger/unread', requirePermission('messaging:read'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  res.json({ unread: messenger.unreadCount(companyId, user.id) });
});

// One thread. Fetching it marks messages addressed to me as delivered.
router.get('/messenger/messages', requirePermission('messaging:read'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const peerId = String(req.query.peerId || '');
  if (!peerId) return res.status(400).json({ error: 'peerId is required', code: 'PEER_REQUIRED' });
  try {
    res.json(messenger.listMessages(companyId, user.id, peerId, { markDelivered: true }));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// Send a message. The sender is the session user; the body is validated.
router.post('/messenger/messages', requirePermission('messaging:write'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const message = messenger.sendMessage(companyId, user.id, user, {
      recipientId: req.body?.recipientId || req.body?.recipient_id,
      body: req.body?.body
    });
    res.json(message);
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

// Mark everything received from one colleague as read.
router.post('/messenger/conversations/:peerId/read', requirePermission('messaging:read'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    res.json(messenger.markConversationRead(companyId, user.id, req.params.peerId));
  } catch (err) {
    res.status(400).json(asErrorResponse(err));
  }
});

/**
 * Live updates (Server-Sent Events). The client (Electron renderer or browser)
 * reconnects automatically if the connection drops; nothing is ever sent twice
 * because every message carries one id and clients de-duplicate by id.
 */
router.get('/messenger/stream', requirePermission('messaging:read'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 3000\n\n');
  res.write(`event: ready\ndata: ${JSON.stringify({ userId: user.id })}\n\n`);

  const send = (messageCompanyId, message) => {
    if (messageCompanyId !== companyId) return;
    // Only the recipient (or the sender, for the read/delivery echo) is told.
    if (message.recipientId !== user.id && message.senderId !== user.id) return;
    res.write(`event: message\ndata: ${JSON.stringify(message)}\n\n`);
  };

  const unsubscribe = messenger.subscribe(send);
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (_) { /* gone */ }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

// --------------------------------------------------------------------------
// 14. BACKUP & RESTORE / DEMO RESET
// --------------------------------------------------------------------------
router.get('/backup/export', requirePermission('backup:export'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const backup = buildBackup(getDb(), companyId, { genesisVersion: APP_VERSION });
    logAudit(
      companyId,
      user.id,
      user.full_name,
      'SYSTEM',
      'BACKUP',
      companyId,
      `Exported Format v${backup.formatVersion} company backup (${backup.tableCount} tables, ${backup.rowCounts.journal_entries} journal entries)`
    );
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="genesis-backup-${Date.now()}.json"`);
    res.send(JSON.stringify(backup, null, 2));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Pure read-only dry-run inspection of a backup file prior to restore confirmation.
// Body: { backup: <export document> }
router.post('/backup/inspect', requirePermission('backup:restore'), (req, res) => {
  const { companyId } = getSessionContext(req);
  const backup = req.body && req.body.backup !== undefined ? req.body.backup : req.body;
  try {
    const inspection = inspectBackup(backup, companyId, getDb());
    res.json(inspection);
  } catch (err) {
    res.status(400).json({ ok: false, code: 'BACKUP_INVALID', error: err.message });
  }
});

// Restore: step-up authentication (current password) and typed confirmation are required.
// Body: { backup: <export document>, password: "<current password>", confirm: "RESTORE" }
router.post('/backup/import', requirePermission('backup:restore'), restoreLimiter.middleware, (req, res) => {
  const { companyId, user } = getSessionContext(req);
  const { backup, password, confirm } = req.body || {};
  const db = getDb();

  if (confirm !== 'RESTORE') {
    return res.status(400).json({ error: 'Type RESTORE to confirm.', code: 'CONFIRMATION_REQUIRED' });
  }
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (typeof password !== 'string' || !row || !verifyPassword(password, row.password_hash).ok) {
    logAudit(companyId, user.id, user.full_name, 'AUTH', 'RESTORE_DENIED', companyId, 'Restore refused: password re-entry failed');
    return res.status(403).json({ error: 'Your password is required to restore a backup.', code: 'REAUTH_FAILED' });
  }
  const check = validateBackup(backup, companyId);
  if (!check.ok) {
    return res.status(400).json({ error: check.error, code: check.code });
  }

  let safetyCopy;
  let backupTargetDir;
  try {
    const activeDb = getActiveDbPath();
    backupTargetDir = activeBackupDirectory(dataDirectory(), activeDb) || path.join(path.dirname(activeDb), 'backups');
    const dirCheck = startupConfig.validateBackupDirectory(backupTargetDir, { activeDbPath: activeDb });
    if (!dirCheck.valid) {
      return res.status(400).json({ error: dirCheck.error, code: dirCheck.code || 'SAFETY_COPY_DIR_INVALID' });
    }
    safetyCopy = verifiedCopy(db, activeDb, backupTargetDir, 'pre-restore');
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'SAFETY_COPY_FAILED' });
  }

  try {
    const restored = restoreBackup(db, companyId, backup);
    // Revoke every active session on the restored company (including this Admin's session)
    // without disrupting users operating on unrelated companies.
    const revokedSessions = revokeCompanySessions(companyId);
    logAudit(
      companyId,
      user.id,
      user.full_name,
      'SYSTEM',
      'RESTORE',
      companyId,
      `Restored Format v${backup.formatVersion} company backup from ${backup.exportedAt} (${restored.journal_entries} journal entries); revoked ${revokedSessions} company session(s); safety copy ${path.basename(safetyCopy)}`
    );
    res.json({
      success: true,
      message: 'Backup restored. Active sessions on this company were signed out; sign in again.',
      formatVersion: backup.formatVersion,
      restored,
      safetyCopy: path.basename(safetyCopy),
      safetyCopyDir: backupTargetDir,
      revokedSessions,
      sessionScope: 'COMPANY_ONLY',
      signedOut: true
    });
  } catch (err) {
    res.status(err.code === 'BACKUP_FK_FAILED' || err.code === 'BACKUP_UNBALANCED' ? 400 : 500)
      .json({ error: err.message, code: err.code || 'RESTORE_FAILED', safetyCopy: path.basename(safetyCopy) });
  }
});

// The former "reset to demo" endpoint dropped every table, including users, and could
// not re-seed the already-open database. It is disabled. Demo data is created only on a
// fresh database started with GENESIS_SEED_DEMO=1.
router.post('/backup/reset-demo', requirePermission('demo:reset'), (req, res) => {
  return res.status(410).json({
    error: 'Resetting the database from the interface is disabled. Use a backup and restore instead.',
    code: 'RESET_DISABLED'
  });
});

// ---------------------------------------------------------------------------
// Network access (JENESIS Network & Maintenance)
// ---------------------------------------------------------------------------
// Off by default: the service answers on the loopback interface only, so the
// accounting data cannot be reached from the network. Two computers can share
// one company (and exchange Messenger messages) only after an administrator or
// a maintenance user turns this on. Changing it rebinds the service, so the
// desktop shell restarts it and the response says so.
const fsSync = require('fs');
const startedAt = new Date().toISOString();
const networkConfig = require('../network-config');
const networkDiscovery = require('../network-discovery');

function networkDataDir() {
  return networkConfig.dataDirectoryFromEnv() || (DB_PATH && DB_PATH !== ':memory:' ? path.dirname(DB_PATH) : null);
}

router.get('/system/network', requirePermission('dashboard:read'), (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const config = networkConfig.readNetworkConfig(dataDir);
  const port = Number(process.env.GENESIS_PORT || process.env.PORT || 3000);
  const addresses = networkConfig.lanAddresses();
  res.json({
    allowLan: config.allowLan,
    host: networkConfig.bindHost(config),
    port,
    addresses,
    serverUrl: config.allowLan && addresses.length ? `http://${addresses[0]}:${port}` : null,
    thisComputer: addresses,
    updatedAt: config.updatedAt || null,
    restartRequired: false
  });
});

router.post('/system/network', requirePermission('network:manage'), (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { user } = getSessionContext(req);
  const allow = Boolean(req.body && req.body.allowLan === true);
  const written = networkConfig.writeNetworkConfig(dataDir, { allowLan: allow });
  const port = Number(process.env.GENESIS_PORT || process.env.PORT || 3000);
  const addresses = networkConfig.lanAddresses();
  logAudit(
    getSessionContext(req).companyId,
    user.id,
    user.full_name,
    'SYSTEM',
    'NETWORK',
    null,
    allow
      ? 'Allowed other computers on this network to reach the JENESIS service'
      : 'Restricted the JENESIS service to this computer again'
  );
  res.json({
    allowLan: written.allowLan,
    host: networkConfig.bindHost(written),
    port,
    addresses,
    serverUrl: written.allowLan && addresses.length ? `http://${addresses[0]}:${port}` : null,
    updatedAt: written.updatedAt || null,
    restartRequired: true
  });
});

// ---------------------------------------------------------------------------
// The other JENESIS computers: find them, keep them, watch them
// (JENESIS Network & Maintenance)
// ---------------------------------------------------------------------------
/**
 * Everything below reads and writes <data>/computers.json. The stored status is
 * what was last measured; POST /system/computers/refresh measures it again.
 * Probing is a network round trip to each address, so it is an action the user
 * asks for rather than something every page load waits on.
 */
router.get('/system/computers', requirePermission('dashboard:read'), (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { computers, damaged } = networkDiscovery.readRegistry(dataDir);
  const allowLan = networkConfig.readNetworkConfig(dataDir).allowLan;
  res.json({ computers, damaged, allowLan, count: computers.length });
});

router.post('/system/computers/refresh', requirePermission('dashboard:read'), async (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { computers, damaged } = await networkDiscovery.refreshRegistry(dataDir, { expectVersion: APP_VERSION });
  res.json({ computers, damaged, refreshedAt: new Date().toISOString() });
});

router.post('/system/computers/discover', requirePermission('network:manage'), async (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const config = networkConfig.readNetworkConfig(dataDir);
  if (!config.allowLan) {
    return res.status(409).json({
      error: 'This computer is not allowed on the network yet.',
      code: 'LAN_DISABLED',
      message: networkDiscovery.DIAGNOSES.LAN_DISABLED
    });
  }
  const found = await networkDiscovery.discover({ computerId: process.env.GENESIS_COMPUTER_ID });
  const { computers } = networkDiscovery.readRegistry(dataDir);
  // Mark the ones already known, so the interface can say "already added"
  // instead of offering a duplicate.
  const known = new Set(computers.map((c) => `${c.address}:${c.port}`));
  res.json({
    found: found.map((f) => ({ ...f, known: known.has(`${f.address}:${f.port}`) })),
    count: found.length
  });
});

router.post('/system/computers', requirePermission('network:manage'), async (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { name, address, port } = req.body || {};
  if (!networkDiscovery.looksLikeAddress(address)) {
    return res.status(400).json({
      error: networkDiscovery.DIAGNOSES.BAD_ADDRESS, code: 'BAD_ADDRESS'
    });
  }
  const portNumber = Number(port) || Number(process.env.GENESIS_PORT || 3000);
  const probe = await networkDiscovery.probeComputer({ address: address.trim(), port: portNumber, expectVersion: APP_VERSION });
  const { computer, computers } = networkDiscovery.addComputer(dataDir, {
    name, address: address.trim(), port: portNumber
  });
  const { user, companyId } = getSessionContext(req);
  logAudit(companyId, user.id, user.full_name, 'SYSTEM', 'COMPUTER_ADD', computer.id,
    `Registered the computer ${computer.name} (${computer.address}:${computer.port}) — ${probe.status}`);
  res.json({ computer: { ...computer, lastStatus: probe.status, lastMessage: probe.message }, computers, probe });
});

router.delete('/system/computers/:id', requirePermission('network:manage'), (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { removed, computers } = networkDiscovery.forgetComputer(dataDir, req.params.id);
  if (!removed) return res.status(404).json({ error: 'That computer is not in the list.', code: 'NOT_FOUND' });
  const { user, companyId } = getSessionContext(req);
  logAudit(companyId, user.id, user.full_name, 'SYSTEM', 'COMPUTER_REMOVE', req.params.id, 'Forgot a network computer');
  res.json({ computers, removed: true });
});

router.post('/system/computers/:id/test', requirePermission('dashboard:read'), async (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { computers } = networkDiscovery.readRegistry(dataDir);
  const computer = computers.find((c) => c.id === req.params.id);
  if (!computer) return res.status(404).json({ error: 'That computer is not in the list.', code: 'NOT_FOUND' });
  const probe = await networkDiscovery.probeComputer({
    address: computer.address, port: computer.port, expectVersion: APP_VERSION
  });
  networkDiscovery.updateComputer(dataDir, computer.id, {
    lastStatus: probe.status,
    lastSeenAt: probe.status === 'ONLINE' ? new Date().toISOString() : computer.lastSeenAt
  });
  res.json({ computer: { ...computer, lastStatus: probe.status }, probe });
});

/** Connect, disconnect and reconnect: only one computer is connected at a time. */
router.post('/system/computers/:id/connect', requirePermission('network:manage'), async (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { computers } = networkDiscovery.readRegistry(dataDir);
  const computer = computers.find((c) => c.id === req.params.id);
  if (!computer) return res.status(404).json({ error: 'That computer is not in the list.', code: 'NOT_FOUND' });

  const probe = await networkDiscovery.probeComputer({
    address: computer.address, port: computer.port, expectVersion: APP_VERSION
  });
  if (probe.status !== 'ONLINE') {
    networkDiscovery.updateComputer(dataDir, computer.id, { lastStatus: probe.status, connected: false });
    return res.status(409).json({ error: probe.message, code: probe.code, probe });
  }
  // Only ever one active connection: drop the others, then mark this one.
  for (const other of computers) {
    if (other.id !== computer.id && other.connected) {
      networkDiscovery.updateComputer(dataDir, other.id, { connected: false });
    }
  }
  const { computers: updated } = networkDiscovery.updateComputer(dataDir, computer.id, {
    connected: true,
    lastStatus: 'ONLINE',
    connectedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  });
  const { user, companyId } = getSessionContext(req);
  logAudit(companyId, user.id, user.full_name, 'SYSTEM', 'COMPUTER_CONNECT', computer.id,
    `Connected to ${computer.name} (${computer.address}:${computer.port})`);
  res.json({
    computers: updated,
    computer: updated.find((c) => c.id === computer.id),
    serverUrl: `http://${computer.address}:${computer.port}`
  });
});

router.post('/system/computers/:id/disconnect', requirePermission('network:manage'), (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { computer, computers } = networkDiscovery.updateComputer(dataDir, req.params.id, { connected: false });
  if (!computer) return res.status(404).json({ error: 'That computer is not in the list.', code: 'NOT_FOUND' });
  const { user, companyId } = getSessionContext(req);
  logAudit(companyId, user.id, user.full_name, 'SYSTEM', 'COMPUTER_DISCONNECT', computer.id,
    `Disconnected from ${computer.name}`);
  res.json({ computers, computer });
});

router.post('/system/computers/:id/reconnect', requirePermission('network:manage'), async (req, res) => {
  const dataDir = networkDataDir();
  if (!dataDir) return res.status(500).json({ error: 'The service has no data directory.' });
  const { computers } = networkDiscovery.readRegistry(dataDir);
  const computer = computers.find((c) => c.id === req.params.id);
  if (!computer) return res.status(404).json({ error: 'That computer is not in the list.', code: 'NOT_FOUND' });
  // Same work as connect, kept separate so the audit trail and the interface
  // can tell a first connection from recovery after a drop.
  const probe = await networkDiscovery.probeComputer({
    address: computer.address, port: computer.port, expectVersion: APP_VERSION
  });
  if (probe.status !== 'ONLINE') {
    networkDiscovery.updateComputer(dataDir, computer.id, { lastStatus: probe.status, connected: false });
    return res.status(409).json({ error: probe.message, code: probe.code, probe });
  }
  for (const other of computers) {
    if (other.id !== computer.id && other.connected) {
      networkDiscovery.updateComputer(dataDir, other.id, { connected: false });
    }
  }
  const { computers: updated } = networkDiscovery.updateComputer(dataDir, computer.id, {
    connected: true, lastStatus: 'ONLINE',
    connectedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString()
  });
  res.json({ computers: updated, computer: updated.find((c) => c.id === computer.id), probe });
});

// ---------------------------------------------------------------------------
// Service information, file backups, logs and integrity (JENESIS Network & Maintenance)
// ---------------------------------------------------------------------------
// Read-only diagnostics plus one safe, reversible action (a file copy of the
// database). Nothing here deletes or rewrites business data.
function dataDirectory() {
  if (process.env.GENESIS_DATA_DIR) return process.env.GENESIS_DATA_DIR;
  if (DB_PATH && DB_PATH !== ':memory:') return path.dirname(DB_PATH);
  return null;
}

function activeBackupDirectory(dir, activeDb = getActiveDbPath()) {
  if (dir) {
    const resolved = startupConfig.resolveBackupDirectory(dir, activeDb);
    if (resolved && resolved.effectivePath) return resolved.effectivePath;
  }
  return getBackupDir(dir) || (activeDb && activeDb !== ':memory:' ? path.join(path.dirname(activeDb), 'backups') : (dir ? path.join(dir, 'backups') : null));
}

function resolveSafeBackupSnapshot(backupDir, rawFilename) {
  if (!backupDir || typeof rawFilename !== 'string' || !rawFilename.trim()) {
    return { ok: false, code: 'INVALID_FILENAME', error: 'Invalid backup filename.' };
  }
  const name = rawFilename.trim();
  if (
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('..') ||
    name.includes('\0') ||
    path.basename(name) !== name ||
    !name.toLowerCase().endsWith('.db')
  ) {
    return { ok: false, code: 'INVALID_FILENAME', error: 'Backup filename must be a plain .db file inside the backup folder.' };
  }
  if (!fsSync.existsSync(backupDir)) {
    return { ok: false, code: 'SNAPSHOT_NOT_FOUND', error: 'Backup directory does not exist.' };
  }
  const candidate = path.join(backupDir, name);
  if (!fsSync.existsSync(candidate)) {
    return { ok: false, code: 'SNAPSHOT_NOT_FOUND', error: 'Backup snapshot file does not exist.' };
  }
  const realDir = fsSync.realpathSync(backupDir);
  const realFile = fsSync.realpathSync(candidate);
  const prefix = realDir.endsWith(path.sep) ? realDir : realDir + path.sep;
  if (!realFile.startsWith(prefix)) {
    return { ok: false, code: 'INVALID_FILENAME', error: 'Backup file escapes the configured backup folder.' };
  }
  return { ok: true, filePath: realFile, fileName: name };
}

function backupFiles(dir) {
  const backupDir = activeBackupDirectory(dir);
  if (!backupDir || !fsSync.existsSync(backupDir)) return [];
  return fsSync
    .readdirSync(backupDir)
    .filter((name) => name.endsWith('.db'))
    .map((name) => {
      const full = path.join(backupDir, name);
      const stat = fsSync.statSync(full);
      return { name, size: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
}

router.get('/system/info', requirePermission('dashboard:read'), (req, res) => {
  const dir = dataDirectory();
  const activeDb = getActiveDbPath();
  const database = activeDb && activeDb !== ':memory:' && fsSync.existsSync(activeDb)
    ? { path: activeDb, size: fsSync.statSync(activeDb).size }
    : { path: activeDb, size: null };
  const backupInfo = startupConfig.resolveBackupDirectory(dir, activeDb);
  res.json({
    application: APP_NAME,
    version: APP_VERSION,
    startedAt: startedAt,
    uptimeSeconds: Math.round((Date.now() - new Date(startedAt).getTime()) / 1000),
    database,
    dataDirectory: dir,
    backupDirectory: backupInfo.effectivePath,
    backupLocation: backupInfo,
    backups: dir ? backupFiles(dir).slice(0, 20) : [],
    backupCount: dir ? backupFiles(dir).length : 0,
    logDirectory: dir ? path.join(dir, 'logs') : null
  });
});

router.get('/system/backup-location', requireAnyPermission('backup:export', 'company:manage', 'dashboard:read'), (req, res) => {
  const dir = dataDirectory();
  const activeDb = getActiveDbPath();
  res.json(startupConfig.resolveBackupDirectory(dir, activeDb));
});

router.put('/system/backup-location', requireAnyPermission('backup:export', 'company:manage'), (req, res) => {
  const dir = dataDirectory();
  const activeDb = getActiveDbPath();
  const { companyId, user } = getSessionContext(req);
  if (!dir) return res.status(500).json({ error: 'The service has no data directory.' });

  if (req.body && req.body.resetDefault) {
    startupConfig.writeStartupConfig(dir, { backupDirectory: null });
    logAudit(companyId, user.id, user.full_name, 'SYSTEM', 'BACKUP_LOCATION', companyId, 'Reset backup storage folder to default');
    return res.json({ success: true, backup: startupConfig.resolveBackupDirectory(dir, activeDb) });
  }

  const targetPath = req.body && req.body.path;
  const validation = startupConfig.validateBackupDirectory(targetPath, { activeDbPath: activeDb });
  if (!validation.valid) {
    return res.status(400).json({ error: validation.error, code: validation.code, validation });
  }
  startupConfig.writeStartupConfig(dir, { backupDirectory: validation.path });
  logAudit(companyId, user.id, user.full_name, 'SYSTEM', 'BACKUP_LOCATION', companyId, `Updated backup storage folder to ${validation.path}`);
  return res.json({ success: true, backup: startupConfig.resolveBackupDirectory(dir, activeDb) });
});

/**
 * The number the four applications compare, to notice a change made in another
 * window.
 *
 * JENESIS Settings & Access Point changes the company, the users, the
 * permissions and the tax rates. The other three applications may already be
 * open and signed in on other windows, and they must not go on working from a
 * copy of those settings that is an hour old. So every change is given a
 * number here; a window remembers the number it last saw and re-reads what it
 * needs when this one moves.
 *
 * The answer is deliberately tiny: a number, and nothing else. No settings are
 * sent, because each application asks for the ones it is allowed to see.
 */
router.get('/system/config-version', requirePermission('dashboard:read'), (req, res) => {
  const { companyId } = getSessionContext(req);
  res.json({ version: accessPoint.configVersion(getDb(), companyId) });
});

// A verified file copy of the database: the kind of backup that can be put back
// with a simple file copy, as well as the JSON export used for migration.
router.post('/system/backup', requirePermission('backup:export'), (req, res) => {
  const dir = dataDirectory();
  const activeDb = getActiveDbPath();
  const { companyId, user } = getSessionContext(req);
  if (!dir || !activeDb || activeDb === ':memory:') {
    return res.status(400).json({ error: 'This service has no database file to copy.' });
  }
  const backupDir = activeBackupDirectory(dir, activeDb);
  const check = startupConfig.validateBackupDirectory(backupDir, { activeDbPath: activeDb });
  if (!check.valid) {
    return res.status(400).json({ error: check.error, code: check.code });
  }
  try {
    const target = verifiedCopy(getDb(), activeDb, backupDir, 'maintenance');
    const verification = verifySnapshotFile(target);
    logAudit(companyId, user.id, user.full_name, 'SYSTEM', 'BACKUP', companyId,
      `Maintenance backup: ${path.basename(target)} (integrity: ${verification.integrity})`);
    res.json({
      file: path.basename(target),
      size: fsSync.statSync(target).size,
      path: target,
      backupDirectory: backupDir,
      integrity: verification.integrity,
      sha256: verification.sha256,
      ok: verification.ok
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Read-only integrity verification of any SQLite snapshot in the configured backup folder.
router.post('/system/backup/:filename/verify', requirePermission('backup:export'), (req, res) => {
  const dir = dataDirectory();
  const activeDb = getActiveDbPath();
  const { companyId, user } = getSessionContext(req);
  const backupDir = activeBackupDirectory(dir, activeDb);
  const resolved = resolveSafeBackupSnapshot(backupDir, req.params.filename);
  if (!resolved.ok) {
    const status = resolved.code === 'SNAPSHOT_NOT_FOUND' ? 404 : 400;
    return res.status(status).json({ ok: false, code: resolved.code, error: resolved.error });
  }
  const result = verifySnapshotFile(resolved.filePath);
  logAudit(
    companyId,
    user.id,
    user.full_name,
    'SYSTEM',
    'BACKUP_VERIFY',
    companyId,
    `Verified snapshot ${resolved.fileName}: ${result.ok ? 'ok' : result.code}`
  );
  res.json(result);
});

router.get('/system/logs', requirePermission('logs:read'), (req, res) => {
  const dir = dataDirectory();
  const requested = Number(req.query.lines);
  const lines = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 500) : 100;
  const logDir = dir ? path.join(dir, 'logs') : null;
  const files = [];
  if (logDir && fsSync.existsSync(logDir)) {
    for (const name of fsSync.readdirSync(logDir)) {
      const full = path.join(logDir, name);
      if (!fsSync.statSync(full).isFile()) continue;
      const content = fsSync.readFileSync(full, 'utf8').split(/\r?\n/).filter(Boolean);
      files.push({ name, lines: content.slice(-lines), size: fsSync.statSync(full).size });
    }
  }
  res.json({ logDirectory: logDir, files });
});

// SQLite's own consistency checks. Read-only and safe to run at any time.
router.post('/system/integrity', requirePermission('logs:read'), (req, res) => {
  const db = getDb();
  const integrity = db.pragma('integrity_check').map((row) => row.integrity_check || row[Object.keys(row)[0]]);
  const foreignKeys = db.pragma('foreign_key_check');
  const unbalanced = db
    .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE status = 'POSTED'")
    .get();
  res.json({
    integrity: integrity.join(' '),
    foreignKeyViolations: foreignKeys.length,
    postedEntries: unbalanced.n,
    ok: integrity.length === 1 && String(integrity[0]).toLowerCase() === 'ok' && foreignKeys.length === 0
  });
});


// --------------------------------------------------------------------------
// RECORD LIFECYCLE — deactivate / reactivate / delete
//
// Admin and manager only (see the 'records:*' permissions); every other role
// is refused here, not merely hidden from the screen. Nothing with history can
// ever be deleted: a record that has been invoiced, billed, paid, moved or
// journalled is deactivated instead, and the 409 tells the client to offer
// that. Each action is written to the audit log.
// --------------------------------------------------------------------------
router.post('/records/:type/:id/deactivate', requirePermission('records:deactivate'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = records.setActive({ type: req.params.type, id: req.params.id, companyId, user, active: false });
    res.json({ success: true, ...result });
  } catch (err) {
    records.toHttpError(err, res);
  }
});

router.post('/records/:type/:id/reactivate', requirePermission('records:deactivate'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = records.setActive({ type: req.params.type, id: req.params.id, companyId, user, active: true });
    res.json({ success: true, ...result });
  } catch (err) {
    records.toHttpError(err, res);
  }
});

router.delete('/records/:type/:id', requirePermission('records:delete'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const result = records.remove({ type: req.params.type, id: req.params.id, companyId, user });
    res.json({ success: true, ...result });
  } catch (err) {
    records.toHttpError(err, res);
  }
});

// How much history a record carries, so a screen can explain up front why it
// can only be archived rather than offering a button that will be refused.
router.get('/records/:type/:id/history', requirePermission('records:deactivate'), (req, res) => {
  const { companyId } = getSessionContext(req);
  try {
    const record = records.getRecord(req.params.type, companyId, req.params.id);
    if (!record) return res.status(404).json({ error: 'Record not found.', code: 'NOT_FOUND' });
    const { total, references } = records.countHistory(req.params.type, companyId, req.params.id);
    res.json({ total, references, canDelete: total === 0 });
  } catch (err) {
    records.toHttpError(err, res);
  }
});


// --------------------------------------------------------------------------
// 19b. INDEPENDENT PRINTING PROFILES (Seller & Accounting & Business)
//
// Configured in JENESIS Settings & Access Point. Seller ('seller') and
// Accounting & Business ('admin') each own an independent persisted profile
// row so changes to one can never overwrite the other and preferences survive
// restarts. Only administrators (company:manage) may modify profiles; working
// apps read their own profile when printing receipts or documents.
// --------------------------------------------------------------------------
router.get(
  '/printing/profiles',
  requireAnyPermission('settings:access', 'company:manage', 'sales:read', 'purchases:read', 'accounting:read'),
  (req, res) => {
    const { companyId } = getSessionContext(req);
    try {
      res.json({ profiles: printingProfiles.listProfiles(getDb(), companyId) });
    } catch (err) {
      res.status(400).json(asErrorResponse(err));
    }
  }
);

router.get(
  '/printing/profiles/:profileId',
  requireAnyPermission('settings:access', 'company:manage', 'sales:read', 'purchases:read', 'accounting:read'),
  (req, res) => {
    const { companyId } = getSessionContext(req);
    try {
      res.json(printingProfiles.getProfile(getDb(), companyId, req.params.profileId));
    } catch (err) {
      res.status(err.code === 'INVALID_PRINTING_PROFILE' ? 400 : 500).json(asErrorResponse(err));
    }
  }
);

router.put('/printing/profiles/:profileId', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const layout = (req.body && req.body.layout) ? req.body.layout : req.body;
    const saved = printingProfiles.saveProfile(getDb(), {
      companyId,
      profileId: req.params.profileId,
      layout,
      user
    });
    res.json(saved);
  } catch (err) {
    res.status(err.code === 'INVALID_PRINTING_PROFILE' || err.code === 'INVALID_LAYOUT' ? 400 : 500)
      .json(asErrorResponse(err));
  }
});

router.post('/printing/profiles/:profileId/reset', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const reset = printingProfiles.resetProfile(getDb(), {
      companyId,
      profileId: req.params.profileId,
      user
    });
    res.json(reset);
  } catch (err) {
    res.status(err.code === 'INVALID_PRINTING_PROFILE' ? 400 : 500).json(asErrorResponse(err));
  }
});

// --------------------------------------------------------------------------
// 19c. ADVANCED PRINTING: INDEPENDENT COMPANY LOGOS & DOCUMENT TEMPLATES
//
// Modification 2:
//  - Independent PNG/JPG/JPEG company logos for 'seller' and 'admin'.
//  - Separate customizable document templates:
//      seller: sales_receipt, sales_invoice, payment_receipt
//      admin:  purchase_bill, accounting_report, financial_statement
//  - All write routes require company:manage (admin only, refused in seller
//    and maintenance apps). Read routes are strictly read-only and refused
//    in maintenance.
// --------------------------------------------------------------------------
const TEMPLATE_CLIENT_ERRORS = new Set([
  'INVALID_PRINTING_PROFILE',
  'INVALID_DOCUMENT_TYPE',
  'INVALID_LOGO_FORMAT',
  'LOGO_TOO_LARGE',
  'INVALID_TEMPLATE_CONFIG',
  'CANNOT_DELETE_BUILTIN_TEMPLATE'
]);

function templateErrorStatus(err) {
  if (!err || !err.code) return 500;
  if (err.code === 'TEMPLATE_NOT_FOUND') return 404;
  if (TEMPLATE_CLIENT_ERRORS.has(err.code)) return 400;
  return 500;
}

router.get('/printing/logos',
  requireAnyPermission('settings:access', 'company:manage', 'sales:read', 'purchases:read', 'accounting:read'),
  (req, res) => {
    const { companyId } = getSessionContext(req);
    try {
      res.json({ logos: documentTemplates.listLogos(getDb(), companyId) });
    } catch (err) {
      res.status(templateErrorStatus(err)).json(asErrorResponse(err));
    }
  }
);

router.get('/printing/logos/:profileId',
  requireAnyPermission('settings:access', 'company:manage', 'sales:read', 'purchases:read', 'accounting:read'),
  (req, res) => {
    const { companyId } = getSessionContext(req);
    try {
      res.json(documentTemplates.getLogo(getDb(), companyId, req.params.profileId));
    } catch (err) {
      res.status(templateErrorStatus(err)).json(asErrorResponse(err));
    }
  }
);

router.put('/printing/logos/:profileId', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const { dataUrl, filename } = req.body || {};
    const saved = documentTemplates.saveLogo(getDb(), {
      companyId,
      profileId: req.params.profileId,
      dataUrl,
      filename,
      user
    });
    res.json(saved);
  } catch (err) {
    res.status(templateErrorStatus(err)).json(asErrorResponse(err));
  }
});

router.delete('/printing/logos/:profileId', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const removed = documentTemplates.deleteLogo(getDb(), {
      companyId,
      profileId: req.params.profileId,
      user
    });
    res.json(removed);
  } catch (err) {
    res.status(templateErrorStatus(err)).json(asErrorResponse(err));
  }
});

router.get('/printing/templates',
  requireAnyPermission('settings:access', 'company:manage', 'sales:read', 'purchases:read', 'accounting:read'),
  (req, res) => {
    const { companyId } = getSessionContext(req);
    try {
      const profileId = req.query.profileId ? String(req.query.profileId) : null;
      const documentType = req.query.documentType ? String(req.query.documentType) : null;
      const templates = documentTemplates.listTemplates(getDb(), companyId, { profileId, documentType });
      res.json({ templates });
    } catch (err) {
      res.status(templateErrorStatus(err)).json(asErrorResponse(err));
    }
  }
);

router.get('/printing/templates/active/:profileId/:documentType',
  requireAnyPermission('settings:access', 'company:manage', 'sales:read', 'purchases:read', 'accounting:read'),
  (req, res) => {
    const { companyId } = getSessionContext(req);
    try {
      const bundle = documentTemplates.getActiveTemplateBundle(
        getDb(),
        companyId,
        req.params.profileId,
        req.params.documentType
      );
      res.json(bundle);
    } catch (err) {
      res.status(templateErrorStatus(err)).json(asErrorResponse(err));
    }
  }
);

router.put('/printing/templates/:id', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const body = req.body || {};
    const saved = documentTemplates.saveTemplate(getDb(), {
      companyId,
      id: req.params.id,
      name: body.name,
      config: body.config,
      profileId: body.profileId,
      documentType: body.documentType,
      setDefault: body.setDefault,
      user
    });
    res.json(saved);
  } catch (err) {
    res.status(templateErrorStatus(err)).json(asErrorResponse(err));
  }
});

router.post('/printing/templates/:id/duplicate', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const body = req.body || {};
    const duplicated = documentTemplates.duplicateTemplate(getDb(), {
      companyId,
      id: req.params.id,
      name: body.name,
      user
    });
    res.status(201).json(duplicated);
  } catch (err) {
    res.status(templateErrorStatus(err)).json(asErrorResponse(err));
  }
});

router.post('/printing/templates/:id/activate', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const activated = documentTemplates.activateTemplate(getDb(), {
      companyId,
      id: req.params.id,
      user
    });
    res.json(activated);
  } catch (err) {
    res.status(templateErrorStatus(err)).json(asErrorResponse(err));
  }
});

router.post('/printing/templates/:id/restore', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const restored = documentTemplates.restoreTemplate(getDb(), {
      companyId,
      id: req.params.id,
      user
    });
    res.json(restored);
  } catch (err) {
    res.status(templateErrorStatus(err)).json(asErrorResponse(err));
  }
});

router.delete('/printing/templates/:id', requirePermission('company:manage'), (req, res) => {
  const { companyId, user } = getSessionContext(req);
  try {
    const deleted = documentTemplates.deleteTemplate(getDb(), {
      companyId,
      id: req.params.id,
      user
    });
    res.json(deleted);
  } catch (err) {
    res.status(templateErrorStatus(err)).json(asErrorResponse(err));
  }
});


// --------------------------------------------------------------------------
// 20. JENESIS SELLER — the counter, and nothing but the counter
// --------------------------------------------------------------------------
router.use(sellerRoutes);

module.exports = router;
