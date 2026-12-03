'use strict';
/**
 * idempotency.js — Crash-window-safe, durable duplicate-submission protection
 * for financial & stock mutations (IDEM-1).
 *
 * Two-layer ACID design (zero company schema changes):
 *  1. Sidecar SQLite database (<dataDir>/idempotency.db):
 *     - Provides fast atomic concurrency locking (`BEGIN IMMEDIATE` -> 409
 *       IDEMPOTENCY_IN_PROGRESS) and cross-restart response replay with 15-min
 *       TTL and automatic pruning.
 *     - Stale `in_flight` rows from dead PIDs are purged on startup.
 *  2. Same-transaction atomic commit receipt inside the company SQLite database
 *     (using the existing `audit_logs` table with `module = 'IDEMPOTENCY'`,
 *     `action = 'COMMIT'`, `company_id = NULL`, `user_id = NULL` — zero new
 *     tables/columns, excluded from business backups and company audit UI):
 *     - For all synchronous business/financial/inventory mutations, this
 *       middleware opens an outer `BEGIN IMMEDIATE` transaction on the company
 *       database so every inner `db.transaction()` runs as a nested SAVEPOINT.
 *     - On 2xx completion, the commit receipt (status + exact JSON response)
 *       is written into `audit_logs` and committed in the EXACT SAME SQLite
 *       `COMMIT` as the invoice, payment, journal, and stock rows.
 *     - Crash BEFORE `COMMIT`: SQLite rolls back the entire transaction (zero
 *       partial financial/stock rows, zero commit receipt); retry after restart
 *       executes cleanly once.
 *     - Crash AFTER `COMMIT` and BEFORE sidecar write: on restart, the retry
 *       detects the atomically committed receipt in the company DB, heals the
 *       sidecar DB, and replays the exact original response (`X-Idempotency-Replayed: true`)
 *       with ZERO duplicate invoices, payments, journals, or stock movements.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const IN_FLIGHT_TTL_MS = 60 * 1000;    // 60 seconds
const MAX_ENTRIES = 5000;
const RECEIPT_MODULE = 'IDEMPOTENCY';
const RECEIPT_ACTION = 'COMMIT';

function isSensitiveAuthPath(url) {
  const clean = String(url || '').split('?')[0].toLowerCase();
  return (
    clean.startsWith('/api/auth/') ||
    clean.startsWith('/auth/') ||
    clean.startsWith('/api/setup/') ||
    clean.startsWith('/setup/')
  );
}

/**
 * Synchronous business/accounting/inventory routes run inside an outer company
 * SQLite transaction so the business effect and commit receipt commit atomically.
 * System/network-probe/backup-restore routes manage DB files or perform async
 * network I/O and therefore use the sidecar lock without holding a company-DB tx.
 */
function isAtomicCompanyTxEligible(url) {
  const clean = String(url || '').split('?')[0].toLowerCase();
  if (isSensitiveAuthPath(clean)) return false;
  if (clean.startsWith('/api/system/') || clean.startsWith('/system/')) return false;
  if (clean.startsWith('/api/startup/') || clean.startsWith('/startup/')) return false;
  if (clean.startsWith('/api/backup/') || clean.startsWith('/backup/')) return false;
  return true;
}

function commitReceiptId(composite) {
  return `idem_${crypto.createHash('sha256').update(String(composite)).digest('hex')}`;
}

function lookupCompanyCommitReceipt(companyDb, composite) {
  if (!companyDb || !companyDb.open) return null;
  try {
    const id = commitReceiptId(composite);
    const row = companyDb.prepare(`
      SELECT previous_value, new_value
      FROM audit_logs
      WHERE id = ? AND module = ? AND action = ?
    `).get(id, RECEIPT_MODULE, RECEIPT_ACTION);
    if (!row || !row.previous_value || row.new_value == null) return null;
    const meta = JSON.parse(row.previous_value);
    if (!meta || !Number.isInteger(meta.status)) return null;
    if (meta.expiresAt && meta.expiresAt <= Date.now()) {
      try {
        companyDb.prepare(`DELETE FROM audit_logs WHERE id = ? AND module = ? AND action = ?`)
          .run(id, RECEIPT_MODULE, RECEIPT_ACTION);
      } catch (_) { /* ignore */ }
      return null;
    }
    return {
      status: meta.status,
      expiresAt: meta.expiresAt || (Date.now() + DEFAULT_TTL_MS),
      bodyJson: row.new_value
    };
  } catch (_) {
    return null;
  }
}

function writeCompanyCommitReceipt(companyDb, composite, statusCode, bodyJson, expiresAt) {
  const id = commitReceiptId(composite);
  const meta = JSON.stringify({ status: statusCode, expiresAt });
  companyDb.prepare(`
    INSERT OR REPLACE INTO audit_logs (
      id, company_id, user_id, user_name, timestamp,
      module, action, record_id, description, previous_value, new_value
    ) VALUES (?, NULL, NULL, NULL, datetime('now'), ?, ?, ?, 'Idempotency commit receipt', ?, ?)
  `).run(id, RECEIPT_MODULE, RECEIPT_ACTION, composite, meta, bodyJson);
}

function pruneExpiredCompanyReceipts(companyDb) {
  if (!companyDb || !companyDb.open || companyDb.inTransaction) return;
  try {
    const now = Date.now();
    const rows = companyDb.prepare(`
      SELECT id, previous_value
      FROM audit_logs
      WHERE module = ? AND action = ?
    `).all(RECEIPT_MODULE, RECEIPT_ACTION);
    const del = companyDb.prepare(`DELETE FROM audit_logs WHERE id = ?`);
    for (const r of rows) {
      try {
        const meta = JSON.parse(r.previous_value || '{}');
        if (meta.expiresAt && meta.expiresAt <= now) del.run(r.id);
      } catch (_) {
        del.run(r.id);
      }
    }
  } catch (_) { /* ignore */ }
}

/**
 * Deterministic crash-injection hook enabled ONLY when the server process is
 * launched explicitly with `GENESIS_TEST_CRASH_POINT` in automated crash-window
 * tests (never set in production).
 */
function maybeTriggerTestCrash(req, stage) {
  const envStage = process.env.GENESIS_TEST_CRASH_POINT;
  if (!envStage || envStage !== stage) return;
  const headerStage = req && req.headers && req.headers['x-jenesis-test-crash'];
  if (headerStage !== stage) return;
  process.kill(process.pid, 'SIGKILL');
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
  // is removed from the sidecar DB. If its business transaction committed before
  // the crash, the atomic commit receipt inside the company DB guarantees safe
  // recovery on retry; if it crashed before COMMIT, SQLite rolled it back.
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

  function middleware(getScopePrefix, { getCompanyDb = null } = {}) {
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
          stmtDeleteKey.run(composite);
          return next();
        }
        res.setHeader('X-Idempotency-Replayed', 'true');
        return res.status(decision.status).json(parsedBody);
      }

      // Cross-DB crash-window recovery: check whether the company DB ALREADY
      // atomically committed this operation + its commit receipt before a crash
      // prevented the sidecar DB write from completing.
      let companyDb = null;
      let txOpen = false;
      const eligibleForAtomicTx = typeof getCompanyDb === 'function' && isAtomicCompanyTxEligible(urlPath);
      if (eligibleForAtomicTx) {
        try {
          companyDb = getCompanyDb();
        } catch (_) {
          companyDb = null;
        }
      }

      if (companyDb && companyDb.open) {
        const recovered = lookupCompanyCommitReceipt(companyDb, composite);
        if (recovered) {
          let parsedRecovered = null;
          try {
            parsedRecovered = JSON.parse(recovered.bodyJson);
          } catch (_) {
            parsedRecovered = null;
          }
          if (parsedRecovered !== null) {
            // Heal the sidecar DB immediately so subsequent replays use fast path
            try {
              stmtMarkDone.run(recovered.status, recovered.bodyJson, recovered.expiresAt, composite);
            } catch (_) {
              try { stmtDeleteInFlight.run(composite); } catch (_2) { /* ignore */ }
            }
            res.setHeader('X-Idempotency-Replayed', 'true');
            return res.status(recovered.status).json(parsedRecovered);
          }
        }

        // Open outer SQLite transaction so ALL inner db.transaction() business
        // writes and our commit receipt commit atomically in ONE SQLite COMMIT.
        if (!companyDb.inTransaction) {
          try {
            pruneExpiredCompanyReceipts(companyDb);
            companyDb.exec('BEGIN IMMEDIATE');
            txOpen = true;
          } catch (_) {
            try { stmtDeleteInFlight.run(composite); } catch (_2) { /* ignore */ }
            return res.status(503).json({
              error: 'Could not start atomic idempotent transaction on host. Please retry safely.',
              code: 'IDEMPOTENCY_UNAVAILABLE'
            });
          }
        }
      }

      const rollbackCompanyTx = () => {
        if (!txOpen) return;
        txOpen = false;
        try {
          if (companyDb && companyDb.open && companyDb.inTransaction) {
            companyDb.exec('ROLLBACK');
          }
        } catch (_) { /* ignore */ }
      };

      let finalized = false;
      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (!finalized && !closed) {
          finalized = true;
          const isSuccess = res.statusCode >= 200 && res.statusCode < 300;
          const expiresAt = Date.now() + ttlMs;
          const serialized = JSON.stringify(body === undefined ? null : body);

          if (isSuccess) {
            // 1) Atomically commit BOTH business transaction AND commit receipt in companyDb
            if (txOpen) {
              try {
                maybeTriggerTestCrash(req, 'before_commit');
                writeCompanyCommitReceipt(companyDb, composite, res.statusCode, serialized, expiresAt);
                companyDb.exec('COMMIT');
                txOpen = false;
              } catch (commitErr) {
                rollbackCompanyTx();
                try { stmtDeleteKey.run(composite); } catch (_) { /* ignore */ }
                res.status(500);
                return originalJson({
                  error: 'Failed to commit transaction atomically. No records were saved; please retry.',
                  code: 'ATOMIC_COMMIT_FAILED'
                });
              }
              // Crash window proof point: companyDb is durably committed; sidecar NOT written yet
              maybeTriggerTestCrash(req, 'after_business_commit');
            }

            // 2) Persist fast-path replay entry in sidecar DB
            try {
              stmtMarkDone.run(res.statusCode, serialized, expiresAt, composite);
              const total = stmtCount.get().n;
              if (total > maxEntries) stmtPruneOverflow.run(total - maxEntries);
            } catch (_) {
              try { stmtDeleteInFlight.run(composite); } catch (_2) { /* ignore */ }
            }
          } else {
            // Non-2xx (4xx validation/RBAC or 5xx error): rollback any uncommitted work
            rollbackCompanyTx();
            try {
              stmtDeleteKey.run(composite);
            } catch (_) { /* ignore */ }
          }
        }
        return originalJson(body);
      };

      const originalEnd = typeof res.end === 'function' ? res.end.bind(res) : null;
      if (originalEnd) {
        res.end = (...args) => {
          if (!finalized && !closed) {
            finalized = true;
            if (txOpen) {
              if (res.statusCode >= 200 && res.statusCode < 300) {
                try {
                  companyDb.exec('COMMIT');
                  txOpen = false;
                } catch (_) {
                  rollbackCompanyTx();
                }
              } else {
                rollbackCompanyTx();
              }
            }
            try { stmtDeleteInFlight.run(composite); } catch (_) { /* ignore */ }
          }
          return originalEnd(...args);
        };
      }

      if (typeof res.on === 'function') {
        res.on('close', () => {
          if (!finalized && !closed) {
            finalized = true;
            rollbackCompanyTx();
            try { stmtDeleteInFlight.run(composite); } catch (_) { /* ignore */ }
          }
        });
      }

      try {
        return next();
      } catch (err) {
        if (!finalized) {
          finalized = true;
          rollbackCompanyTx();
          try { stmtDeleteKey.run(composite); } catch (_) { /* ignore */ }
        }
        throw err;
      }
    };
  }

  return { middleware, clear, prune, close, size, dbPath };
}

module.exports = {
  createIdempotencyStore,
  isSensitiveAuthPath,
  isAtomicCompanyTxEligible,
  commitReceiptId
};
