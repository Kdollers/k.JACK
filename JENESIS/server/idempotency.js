'use strict';
/**
 * idempotency.js — Durable, restart-safe duplicate-submission protection for
 * financial & stock mutations (IDEM-1).
 *
 * Uses a dedicated sidecar SQLite database (<dataDir>/idempotency.db) outside
 * the company accounting database so:
 *  - company accounting schemas, historical records, and backups remain untouched,
 *  - completed transaction responses survive Host process crashes & restarts,
 *  - concurrent requests with the same X-Idempotency-Key cannot execute twice
 *    (atomic BEGIN IMMEDIATE lock -> 409 IDEMPOTENCY_IN_PROGRESS),
 *  - incomplete/interrupted in-flight rows from prior PIDs are cleaned up on
 *    startup and NEVER replayed as successful,
 *  - entries expire after 15 minutes (default) with automatic pruning,
 *  - authentication endpoints (/auth/*, /setup/*) are never cached so tokens,
 *    passwords, and secrets are never persisted in the idempotency store.
 */

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const IN_FLIGHT_TTL_MS = 60 * 1000;    // 60 seconds
const MAX_ENTRIES = 5000;

function isSensitiveAuthPath(url) {
  const clean = String(url || '').split('?')[0].toLowerCase();
  return (
    clean.startsWith('/api/auth/') ||
    clean.startsWith('/auth/') ||
    clean.startsWith('/api/setup/') ||
    clean.startsWith('/setup/')
  );
}

function openSidecarDb(dataDir) {
  let dbPath = ':memory:';
  if (dataDir && typeof dataDir === 'string') {
    fs.mkdirSync(dataDir, { recursive: true });
    dbPath = path.join(dataDir, 'idempotency.db');
  }
  const db = new Database(dbPath);
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
  }
  db.pragma('busy_timeout = 10000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS idempotency_entries (
      composite_key TEXT PRIMARY KEY,
      db_scope      TEXT NOT NULL,
      user_id       TEXT NOT NULL,
      method        TEXT NOT NULL,
      url           TEXT NOT NULL,
      idem_key      TEXT NOT NULL,
      state         TEXT NOT NULL,
      status_code   INTEGER,
      response_json TEXT,
      created_at    INTEGER NOT NULL,
      expires_at    INTEGER NOT NULL,
      process_pid   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_idem_expires ON idempotency_entries(expires_at);
    CREATE INDEX IF NOT EXISTS idx_idem_scope   ON idempotency_entries(db_scope);
  `);
  // Any 'in_flight' row left behind by a previous crashed/restarted Host process
  // represents an unconfirmed/interrupted call and must NEVER replay as success.
  db.prepare(`DELETE FROM idempotency_entries WHERE state = 'in_flight' AND process_pid != ?`).run(process.pid);
  db.prepare(`DELETE FROM idempotency_entries WHERE expires_at <= ?`).run(Date.now());
  return { db, dbPath };
}

function createIdempotencyStore({
  dataDir = null,
  ttlMs = DEFAULT_TTL_MS,
  maxEntries = MAX_ENTRIES
} = {}) {
  const { db, dbPath } = openSidecarDb(dataDir);
  let closed = false;

  const stmtPruneExpired = db.prepare(`DELETE FROM idempotency_entries WHERE expires_at <= ?`);
  const stmtCount = db.prepare(`SELECT COUNT(*) AS n FROM idempotency_entries`);
  const stmtPruneOverflow = db.prepare(`
    DELETE FROM idempotency_entries
    WHERE composite_key IN (
      SELECT composite_key FROM idempotency_entries
      ORDER BY created_at ASC
      LIMIT ?
    )
  `);
  const stmtSelect = db.prepare(`
    SELECT state, status_code, response_json, expires_at
    FROM idempotency_entries
    WHERE composite_key = ?
  `);
  const stmtInsertInFlight = db.prepare(`
    INSERT INTO idempotency_entries (
      composite_key, db_scope, user_id, method, url, idem_key,
      state, status_code, response_json, created_at, expires_at, process_pid
    ) VALUES (?, ?, ?, ?, ?, ?, 'in_flight', NULL, NULL, ?, ?, ?)
  `);
  const stmtMarkDone = db.prepare(`
    UPDATE idempotency_entries
    SET state = 'done', status_code = ?, response_json = ?, expires_at = ?
    WHERE composite_key = ?
  `);
  const stmtDeleteKey = db.prepare(`DELETE FROM idempotency_entries WHERE composite_key = ?`);
  const stmtDeleteInFlight = db.prepare(`
    DELETE FROM idempotency_entries
    WHERE composite_key = ? AND state = 'in_flight'
  `);
  const stmtClearAll = db.prepare(`DELETE FROM idempotency_entries`);
  const stmtClearScope = db.prepare(`DELETE FROM idempotency_entries WHERE db_scope = ?`);

  function prune() {
    if (closed) return;
    const now = Date.now();
    stmtPruneExpired.run(now);
    const total = stmtCount.get().n;
    if (total > maxEntries) {
      stmtPruneOverflow.run(total - maxEntries);
    }
  }

  // Atomic check-and-claim using BEGIN IMMEDIATE so two concurrent requests
  // with the same key cannot both pass the gate.
  const claimOrLookup = db.transaction((composite, dbScope, userId, method, url, idemKey) => {
    const now = Date.now();
    stmtPruneExpired.run(now);

    const existing = stmtSelect.get(composite);
    if (existing) {
      if (existing.expires_at > now) {
        if (existing.state === 'in_flight') {
          return { action: 'in_flight' };
        }
        if (existing.state === 'done' && existing.status_code != null && existing.response_json != null) {
          return {
            action: 'replay',
            status: existing.status_code,
            bodyJson: existing.response_json
          };
        }
      }
      // Expired or malformed record: remove and reclaim cleanly
      stmtDeleteKey.run(composite);
    }

    stmtInsertInFlight.run(
      composite, dbScope, userId, method, url, idemKey,
      now, now + IN_FLIGHT_TTL_MS, process.pid
    );
    return { action: 'proceed' };
  });

  function clear(scope = null) {
    if (closed) return;
    if (scope) stmtClearScope.run(String(scope));
    else stmtClearAll.run();
  }

  function close() {
    if (closed) return;
    closed = true;
    try { db.close(); } catch (_) { /* ignore */ }
  }

  function size() {
    if (closed) return 0;
    return stmtCount.get().n;
  }

  function middleware(getScopePrefix) {
    return (req, res, next) => {
      if (closed) return next();
      if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
      if (isSensitiveAuthPath(req.originalUrl || req.url)) return next();

      const rawKey = req.headers && req.headers['x-idempotency-key'];
      if (!rawKey || typeof rawKey !== 'string') return next();
      const key = rawKey.trim().slice(0, 128);
      if (!key) return next();

      const userId = req.auth && req.auth.user ? String(req.auth.user.id) : 'anon';
      const scope = typeof getScopePrefix === 'function' ? String(getScopePrefix() || '') : '';
      const urlPath = req.originalUrl || req.url || '';
      const composite = `${scope}|${userId}|${req.method}|${urlPath}|${key}`;

      let decision;
      try {
        decision = claimOrLookup.immediate(composite, scope, userId, req.method, urlPath, key);
      } catch (err) {
        // Never silently swallow lock errors — fail safely without duplicating
        return res.status(503).json({
          error: 'Could not verify idempotency state on the host. Please retry safely.',
          code: 'IDEMPOTENCY_UNAVAILABLE'
        });
      }

      if (decision.action === 'in_flight') {
        return res.status(409).json({
          error: 'This operation is already being processed by the host. Wait before retrying to avoid duplicate entries.',
          code: 'IDEMPOTENCY_IN_PROGRESS'
        });
      }

      if (decision.action === 'replay') {
        let parsedBody = null;
        try {
          parsedBody = JSON.parse(decision.bodyJson);
        } catch (_) {
          // Corrupted cached JSON: delete and do not pretend success
          stmtDeleteKey.run(composite);
          return next();
        }
        res.setHeader('X-Idempotency-Replayed', 'true');
        return res.status(decision.status).json(parsedBody);
      }

      let finalized = false;
      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (!finalized && !closed) {
          finalized = true;
          try {
            if (res.statusCode < 500) {
              const serialized = JSON.stringify(body === undefined ? null : body);
              stmtMarkDone.run(res.statusCode, serialized, Date.now() + ttlMs, composite);
              // Opportunistic overflow pruning
              const total = stmtCount.get().n;
              if (total > maxEntries) stmtPruneOverflow.run(total - maxEntries);
            } else {
              // 5xx failure: transaction did not commit -> remove in-flight lock
              stmtDeleteKey.run(composite);
            }
          } catch (_) {
            // Never fail the already-committed response on cache write error
            try { stmtDeleteInFlight.run(composite); } catch (_2) { /* ignore */ }
          }
        }
        return originalJson(body);
      };

      res.on('close', () => {
        if (!finalized && !closed) {
          finalized = true;
          try { stmtDeleteInFlight.run(composite); } catch (_) { /* ignore */ }
        }
      });

      return next();
    };
  }

  return { middleware, clear, prune, close, size, dbPath };
}

module.exports = { createIdempotencyStore, isSensitiveAuthPath };
