'use strict';
/**
 * startupConfig.js — Persistent startup configuration, read-only JENESIS
 * database validator, company database discovery, and backup destination
 * validation.
 *
 * Stored in <dataDir>/startup-config.json (atomic temp-file + rename), outside
 * individual company databases so it survives switching between companies and
 * works before any company database is opened.
 *
 * CRITICAL SAFETY GUARANTEES:
 *  - inspectDatabase() opens SQLite strictly { readonly: true, fileMustExist: true }.
 *    It NEVER creates a file, NEVER runs initSchema, NEVER runs migrations,
 *    NEVER modifies or overwrites an existing database, and NEVER auto-restores.
 *  - Selecting or changing a backup directory NEVER triggers restoration or
 *    modifies the active company database.
 *  - No passwords, password hashes, tokens, or secrets are ever returned.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { MIGRATIONS } = require('./migrations');

const CONFIG_FILE = 'startup-config.json';
const SQLITE_MAGIC = Buffer.from('SQLite format 3\u0000', 'utf8');
const MAX_SUPPORTED_SCHEMA_VERSION = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);
const REQUIRED_CORE_TABLES = [
  'companies',
  'users',
  'accounts',
  'journal_entries',
  'journal_entry_lines'
];
const DB_EXTENSIONS = new Set(['.db', '.sqlite', '.sqlite3']);

function configPath(dataDir) {
  return path.join(dataDir || '.', CONFIG_FILE);
}

function defaultConfig() {
  return {
    knownDatabases: [],
    lastSelectedDbPath: null,
    backupDirectory: null,
    lastConnectionMode: 'host',
    lastHost: { address: '', port: 3443, protocol: 'https:', allowInsecureHttp: false },
    updatedAt: null
  };
}

function readStartupConfig(dataDir) {
  if (!dataDir) return defaultConfig();
  try {
    const raw = fs.readFileSync(configPath(dataDir), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultConfig();
    const knownDatabases = Array.isArray(parsed.knownDatabases)
      ? parsed.knownDatabases
          .filter((entry) => entry && typeof entry.path === 'string' && entry.path.trim())
          .map((entry) => ({
            path: path.resolve(entry.path.trim()),
            addedAt: entry.addedAt || null,
            lastOpenedAt: entry.lastOpenedAt || null
          }))
      : [];
    const lastHost = parsed.lastHost && typeof parsed.lastHost === 'object'
      ? {
          address: typeof parsed.lastHost.address === 'string' ? parsed.lastHost.address.trim() : '',
          port: Number.isInteger(Number(parsed.lastHost.port)) && Number(parsed.lastHost.port) >= 1 && Number(parsed.lastHost.port) <= 65535
            ? Number(parsed.lastHost.port)
            : 3443,
          protocol: parsed.lastHost.protocol === 'http:' ? 'http:' : 'https:',
          allowInsecureHttp: parsed.lastHost.allowInsecureHttp === true
        }
      : { address: '', port: 3443, protocol: 'https:', allowInsecureHttp: false };
    return {
      knownDatabases,
      lastSelectedDbPath: typeof parsed.lastSelectedDbPath === 'string' && parsed.lastSelectedDbPath.trim()
        ? path.resolve(parsed.lastSelectedDbPath.trim())
        : null,
      backupDirectory: typeof parsed.backupDirectory === 'string' && parsed.backupDirectory.trim()
        ? path.resolve(parsed.backupDirectory.trim())
        : null,
      lastConnectionMode: parsed.lastConnectionMode === 'client' ? 'client' : 'host',
      lastHost,
      updatedAt: parsed.updatedAt || null
    };
  } catch (_) {
    return defaultConfig();
  }
}

function writeStartupConfig(dataDir, patch) {
  if (!dataDir) throw new Error('Data directory is required to store startup configuration.');
  const current = readStartupConfig(dataDir);
  const next = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  const target = configPath(dataDir);
  const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(temp, target);
  return readStartupConfig(dataDir);
}

function registerKnownDatabase(dataDir, dbPath, { markOpened = false } = {}) {
  if (!dataDir || !dbPath || dbPath === ':memory:') return readStartupConfig(dataDir);
  const resolved = path.resolve(String(dbPath).trim());
  const now = new Date().toISOString();
  const cfg = readStartupConfig(dataDir);
  const existing = cfg.knownDatabases.find((e) => e.path === resolved);
  let knownDatabases;
  if (existing) {
    knownDatabases = cfg.knownDatabases.map((e) =>
      e.path === resolved ? { ...e, lastOpenedAt: markOpened ? now : e.lastOpenedAt } : e
    );
  } else {
    knownDatabases = [
      ...cfg.knownDatabases,
      { path: resolved, addedAt: now, lastOpenedAt: markOpened ? now : null }
    ];
  }
  return writeStartupConfig(dataDir, {
    knownDatabases,
    ...(markOpened ? { lastSelectedDbPath: resolved, lastConnectionMode: 'host' } : {})
  });
}

function forgetKnownDatabase(dataDir, dbPath) {
  if (!dataDir || !dbPath) return readStartupConfig(dataDir);
  const resolved = path.resolve(String(dbPath).trim());
  const cfg = readStartupConfig(dataDir);
  const knownDatabases = cfg.knownDatabases.filter((e) => e.path !== resolved);
  const lastSelectedDbPath = cfg.lastSelectedDbPath === resolved ? null : cfg.lastSelectedDbPath;
  return writeStartupConfig(dataDir, { knownDatabases, lastSelectedDbPath });
}

function hasSqliteMagic(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(SQLITE_MAGIC.length);
    const bytesRead = fs.readSync(fd, buf, 0, SQLITE_MAGIC.length, 0);
    return bytesRead === SQLITE_MAGIC.length && buf.equals(SQLITE_MAGIC);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Pure, strictly read-only inspection of a candidate JENESIS SQLite database.
 * NEVER creates a database file, NEVER writes to disk, NEVER runs migrations,
 * and NEVER restores a backup.
 */
function inspectDatabase(filePath) {
  const raw = typeof filePath === 'string' ? filePath.trim() : '';
  if (!raw) {
    return {
      valid: false,
      code: 'DB_PATH_REQUIRED',
      error: 'Please select a JENESIS database file.',
      path: null
    };
  }
  if (raw === ':memory:') {
    return {
      valid: false,
      code: 'DB_INVALID_FORMAT',
      error: 'An in-memory path is not a selectable company database file.',
      path: raw
    };
  }

  const resolved = path.resolve(raw);
  const filename = path.basename(resolved);

  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      return {
        valid: false,
        code: 'DB_INACCESSIBLE',
        error: 'The selected database file cannot be accessed. Check file permissions.',
        path: resolved,
        filename
      };
    }
    return {
      valid: false,
      code: 'DB_NOT_FOUND',
      error: 'The selected database file does not exist or has been moved.',
      path: resolved,
      filename
    };
  }

  if (!stat.isFile()) {
    return {
      valid: false,
      code: 'DB_NOT_A_FILE',
      error: 'The selected path is a folder, not a JENESIS database file.',
      path: resolved,
      filename
    };
  }

  try {
    fs.accessSync(resolved, fs.constants.R_OK);
  } catch (_) {
    return {
      valid: false,
      code: 'DB_INACCESSIBLE',
      error: 'JENESIS does not have permission to read the selected database file.',
      path: resolved,
      filename,
      size: stat.size
    };
  }

  let writable = true;
  try {
    fs.accessSync(resolved, fs.constants.W_OK);
  } catch (_) {
    writable = false;
  }

  if (stat.size < 100) {
    return {
      valid: false,
      code: 'DB_INVALID_FORMAT',
      error: 'The selected file is empty or too small to be a valid JENESIS database.',
      path: resolved,
      filename,
      size: stat.size
    };
  }

  try {
    if (!hasSqliteMagic(resolved)) {
      return {
        valid: false,
        code: 'DB_INVALID_FORMAT',
        error: 'The selected file is not a valid SQLite / JENESIS database.',
        path: resolved,
        filename,
        size: stat.size
      };
    }
  } catch (err) {
    const code = err && (err.code === 'EACCES' || err.code === 'EPERM') ? 'DB_INACCESSIBLE' : 'DB_INVALID_FORMAT';
    return {
      valid: false,
      code,
      error: code === 'DB_INACCESSIBLE'
        ? 'JENESIS cannot read the selected database file due to permission restrictions.'
        : 'The selected file could not be read as a SQLite database.',
      path: resolved,
      filename,
      size: stat.size
    };
  }

  let db = null;
  try {
    // Strictly read-only: never creates files or mutates the header/WAL.
    db = new Database(resolved, { readonly: true, fileMustExist: true });

    const quick = db.pragma('quick_check');
    const quickText = quick.map((r) => String(r.quick_check || Object.values(r)[0] || '')).join(' ').trim().toLowerCase();
    if (quickText !== 'ok') {
      return {
        valid: false,
        code: 'DB_CORRUPTED',
        error: 'The selected database failed integrity verification and appears damaged. Restore from a verified backup using the authorized workflow.',
        path: resolved,
        filename,
        size: stat.size
      };
    }

    const tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
    );
    const missingTables = REQUIRED_CORE_TABLES.filter((t) => !tables.has(t));
    if (missingTables.length > 0) {
      return {
        valid: false,
        code: 'DB_NOT_JENESIS',
        error: 'This SQLite file is not a JENESIS accounting database (required JENESIS tables are missing).',
        path: resolved,
        filename,
        size: stat.size
      };
    }

    let schemaVersion = 0;
    let appliedVersions = [];
    if (tables.has('schema_migrations')) {
      const rows = db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all();
      appliedVersions = rows.map((r) => Number(r.version)).filter((n) => Number.isFinite(n));
      schemaVersion = appliedVersions.length > 0 ? Math.max(...appliedVersions) : 0;
    }

    if (schemaVersion > MAX_SUPPORTED_SCHEMA_VERSION) {
      return {
        valid: false,
        code: 'DB_UNSUPPORTED_VERSION',
        error: `This database uses schema version v${schemaVersion}, which is newer than this JENESIS build supports (v${MAX_SUPPORTED_SCHEMA_VERSION}). Upgrade JENESIS before opening it.`,
        path: resolved,
        filename,
        size: stat.size,
        schemaVersion,
        supportedVersion: MAX_SUPPORTED_SCHEMA_VERSION
      };
    }

    const appliedSet = new Set(appliedVersions);
    const pendingMigrations = MIGRATIONS.filter((m) => !appliedSet.has(m.version)).map((m) => m.version);

    const companyCols = new Set(db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name));
    const hasStatusCol = companyCols.has('status');
    const hasCountryCol = companyCols.has('country');
    const companies = db.prepare(`
      SELECT id, code, name, legal_name, currency_code, currency_symbol${hasStatusCol ? ', status' : ''}${hasCountryCol ? ', country' : ''}
      FROM companies
      ORDER BY created_at ASC, name ASC
    `).all().map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      legalName: c.legal_name || c.name,
      currencyCode: c.currency_code || 'USD',
      currencySymbol: c.currency_symbol || '$',
      country: hasCountryCol ? (c.country || null) : null,
      status: hasStatusCol && c.status ? String(c.status).toUpperCase() : 'ACTIVE'
    }));
    const activeCompanies = companies.filter((c) => c.status === 'ACTIVE');
    const primaryCompany = activeCompanies[0] || companies[0] || null;

    const activeUsersRow = db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').get();
    const activeUsers = Number(activeUsersRow && activeUsersRow.n) || 0;

    if (!writable) {
      return {
        valid: false,
        code: 'DB_READONLY',
        error: 'The selected database file is read-only. Grant write permission before opening it as the active company database.',
        path: resolved,
        filename,
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        schemaVersion,
        supportedVersion: MAX_SUPPORTED_SCHEMA_VERSION,
        companies,
        activeCompanies,
        primaryCompany,
        writable: false
      };
    }

    return {
      valid: true,
      code: 'OK',
      error: null,
      path: resolved,
      filename,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      schemaVersion,
      supportedVersion: MAX_SUPPORTED_SCHEMA_VERSION,
      needsMigration: pendingMigrations.length > 0,
      pendingMigrations,
      companies,
      activeCompanies,
      primaryCompany,
      needsSetup: activeUsers === 0,
      writable: true
    };
  } catch (err) {
    const codeStr = err && err.code ? String(err.code) : '';
    const isPerm = codeStr === 'SQLITE_PERM' || codeStr === 'EACCES' || codeStr === 'EPERM';
    return {
      valid: false,
      code: isPerm ? 'DB_INACCESSIBLE' : 'DB_CORRUPTED',
      error: isPerm
        ? 'JENESIS does not have permission to open this database file.'
        : 'The selected database file could not be opened or is corrupted.',
      path: resolved,
      filename,
      size: stat.size
    };
  } finally {
    if (db) {
      try { db.close(); } catch (_) { /* ignore */ }
    }
  }
}

/**
 * Validates that a backup destination exists, is a directory (never a database
 * file), and is actually writable by writing and removing a tiny probe file.
 * Never restores anything and never touches the active company database.
 */
function validateBackupDirectory(dirPath, { activeDbPath = null } = {}) {
  const raw = typeof dirPath === 'string' ? dirPath.trim() : '';
  if (!raw) {
    return {
      valid: false,
      code: 'BACKUP_DIR_REQUIRED',
      error: 'Please choose a backup storage folder.',
      path: null,
      writable: false
    };
  }

  const resolved = path.resolve(raw);
  if (activeDbPath && activeDbPath !== ':memory:' && path.resolve(activeDbPath) === resolved) {
    return {
      valid: false,
      code: 'BACKUP_DIR_NOT_DIRECTORY',
      error: 'The backup destination must be a folder, not the active company database file.',
      path: resolved,
      writable: false
    };
  }

  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (err) {
    const isPerm = err && (err.code === 'EACCES' || err.code === 'EPERM');
    return {
      valid: false,
      code: isPerm ? 'BACKUP_DIR_NOT_WRITABLE' : 'BACKUP_DIR_NOT_FOUND',
      error: isPerm
        ? 'The selected backup folder cannot be accessed due to permission restrictions.'
        : 'The selected backup folder does not exist. Choose an existing local, external, or network folder.',
      path: resolved,
      writable: false
    };
  }

  if (!stat.isDirectory()) {
    return {
      valid: false,
      code: 'BACKUP_DIR_NOT_DIRECTORY',
      error: 'The selected backup destination must be a folder, not a file. Selecting a backup file never restores it automatically.',
      path: resolved,
      writable: false
    };
  }

  // Real writability check: create and delete a tiny temp probe file.
  const probeName = `.jenesis-backup-probe-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
  const probePath = path.join(resolved, probeName);
  try {
    fs.writeFileSync(probePath, 'ok', { flag: 'wx' });
    fs.unlinkSync(probePath);
  } catch (_) {
    try { if (fs.existsSync(probePath)) fs.unlinkSync(probePath); } catch (_2) { /* ignore */ }
    return {
      valid: false,
      code: 'BACKUP_DIR_NOT_WRITABLE',
      error: 'JENESIS cannot write to the selected backup folder. Check permissions or drive availability.',
      path: resolved,
      writable: false
    };
  }

  let existingBackupCount = 0;
  try {
    existingBackupCount = fs.readdirSync(resolved).filter((f) => /\.(db|json)$/i.test(f)).length;
  } catch (_) {
    existingBackupCount = 0;
  }

  return {
    valid: true,
    code: 'OK',
    error: null,
    path: resolved,
    writable: true,
    existingBackupCount
  };
}

/**
 * Resolves the active backup directory: uses the persisted backupDirectory if
 * configured and valid, otherwise falls back to <dataDir>/backups.
 */
function resolveBackupDirectory(dataDir, activeDbPath = null) {
  const cfg = readStartupConfig(dataDir);
  const defaultDir = dataDir
    ? path.join(dataDir, 'backups')
    : (activeDbPath && activeDbPath !== ':memory:' ? path.join(path.dirname(activeDbPath), 'backups') : null);

  if (cfg.backupDirectory) {
    const check = validateBackupDirectory(cfg.backupDirectory, { activeDbPath });
    return {
      configuredPath: cfg.backupDirectory,
      effectivePath: check.valid ? check.path : defaultDir,
      isCustom: true,
      validation: check,
      defaultPath: defaultDir
    };
  }

  if (defaultDir) {
    try { fs.mkdirSync(defaultDir, { recursive: true }); } catch (_) { /* ignore */ }
  }
  const check = defaultDir
    ? validateBackupDirectory(defaultDir, { activeDbPath })
    : { valid: false, code: 'BACKUP_DIR_NOT_FOUND', error: 'No backup directory configured.', path: null, writable: false };

  return {
    configuredPath: null,
    effectivePath: defaultDir,
    isCustom: false,
    validation: check,
    defaultPath: defaultDir
  };
}

/**
 * Discovers candidate company databases in dataDir + registered paths,
 * inspecting each strictly read-only. Never exposes backups/ files as active
 * company databases so backups are never confused with live databases.
 */
function discoverDatabases(dataDir, activeDbPath = null) {
  const cfg = readStartupConfig(dataDir);
  const candidates = new Map();

  const addCandidate = (p, source, meta = {}) => {
    if (!p || p === ':memory:') return;
    const resolved = path.resolve(p);
    if (!candidates.has(resolved)) {
      candidates.set(resolved, { path: resolved, source, ...meta });
    } else if (meta.lastOpenedAt && !candidates.get(resolved).lastOpenedAt) {
      candidates.get(resolved).lastOpenedAt = meta.lastOpenedAt;
    }
  };

  if (activeDbPath && activeDbPath !== ':memory:') {
    addCandidate(activeDbPath, 'active');
  }
  for (const entry of cfg.knownDatabases) {
    addCandidate(entry.path, 'saved', { addedAt: entry.addedAt, lastOpenedAt: entry.lastOpenedAt });
  }
  if (dataDir && fs.existsSync(dataDir)) {
    try {
      for (const name of fs.readdirSync(dataDir)) {
        const ext = path.extname(name).toLowerCase();
        if (!DB_EXTENSIONS.has(ext)) continue;
        const full = path.join(dataDir, name);
        try {
          if (fs.statSync(full).isFile()) addCandidate(full, 'discovered');
        } catch (_) { /* ignore unreadable entries */ }
      }
    } catch (_) { /* ignore */ }
  }

  const activeResolved = activeDbPath && activeDbPath !== ':memory:' ? path.resolve(activeDbPath) : null;
  const list = [];
  for (const entry of candidates.values()) {
    const info = inspectDatabase(entry.path);
    list.push({
      ...info,
      source: entry.source,
      lastOpenedAt: entry.lastOpenedAt || null,
      isActive: activeResolved !== null && info.path === activeResolved
    });
  }

  // Sort: active first, then valid before invalid, then by company/filename.
  list.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a.valid !== b.valid) return a.valid ? -1 : 1;
    const na = (a.primaryCompany && a.primaryCompany.name) || a.filename || '';
    const nb = (b.primaryCompany && b.primaryCompany.name) || b.filename || '';
    return na.localeCompare(nb);
  });

  return list;
}

/**
 * Local-only directory browser for non-Electron startup selection (lets a user
 * browse folders and pick a .db file or backup destination without typing raw
 * paths or opening Command Prompt). Read-only.
 */
function browseLocalDirectory(targetDir, { mode = 'database' } = {}) {
  const startDir = targetDir && String(targetDir).trim()
    ? path.resolve(String(targetDir).trim())
    : os.homedir();

  let stat;
  try {
    stat = fs.statSync(startDir);
  } catch (err) {
    return {
      ok: false,
      code: err && (err.code === 'EACCES' || err.code === 'EPERM') ? 'DIR_INACCESSIBLE' : 'DIR_NOT_FOUND',
      error: 'The requested folder cannot be opened.',
      currentPath: startDir,
      parentPath: path.dirname(startDir),
      entries: []
    };
  }

  const dir = stat.isDirectory() ? startDir : path.dirname(startDir);
  const parent = path.dirname(dir);

  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (_) {
    return {
      ok: false,
      code: 'DIR_INACCESSIBLE',
      error: 'JENESIS does not have permission to view this folder.',
      currentPath: dir,
      parentPath: parent !== dir ? parent : null,
      entries: []
    };
  }

  const dirs = [];
  const files = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const full = path.join(dir, name);
    try {
      const s = fs.statSync(full);
      if (s.isDirectory()) {
        dirs.push({ name, path: full, kind: 'directory' });
      } else if (mode === 'database' && s.isFile() && DB_EXTENSIONS.has(path.extname(name).toLowerCase())) {
        files.push({ name, path: full, kind: 'file', size: s.size, modifiedAt: s.mtime.toISOString() });
      }
    } catch (_) {
      // Skip entries we cannot stat (system folders, broken links)
    }
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  return {
    ok: true,
    currentPath: dir,
    parentPath: parent !== dir ? parent : null,
    entries: [...dirs, ...files]
  };
}

module.exports = {
  CONFIG_FILE,
  MAX_SUPPORTED_SCHEMA_VERSION,
  REQUIRED_CORE_TABLES,
  configPath,
  readStartupConfig,
  writeStartupConfig,
  registerKnownDatabase,
  forgetKnownDatabase,
  inspectDatabase,
  validateBackupDirectory,
  resolveBackupDirectory,
  discoverDatabases,
  browseLocalDirectory
};
