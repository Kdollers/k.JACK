'use strict';
/**
 * idempotency.js — Duplicate-submission protection for financial & stock
 * mutations after LAN interruptions or retries.
 *
 * When a client sends `X-Idempotency-Key` on a mutating request (POST/PUT/DELETE):
 *  - The key is scoped to (activeDbPath, authenticatedUserId, method, path, key)
 *    so one user's key can never collide with another user or another company DB.
 *  - While the first request is still running, a duplicate retry returns 409
 *    (IDEMPOTENCY_IN_PROGRESS) instead of executing the transaction twice.
 *  - Once the first request finishes, an identical retry within the TTL window
 *    replays the exact original status & JSON response without re-running the
 *    accounting or inventory operation.
 *  - No tokens, passwords, or secrets are stored.
 */

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_ENTRIES = 2000;

function createIdempotencyStore({ ttlMs = DEFAULT_TTL_MS, maxEntries = MAX_ENTRIES } = {}) {
  const entries = new Map();

  function prune() {
    const now = Date.now();
    for (const [k, v] of entries) {
      if (v.expiresAt && v.expiresAt <= now) entries.delete(k);
    }
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
  }

  function clear() {
    entries.clear();
  }

  function middleware(getScopePrefix) {
    return (req, res, next) => {
      if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
      const rawKey = req.headers['x-idempotency-key'];
      if (!rawKey || typeof rawKey !== 'string') return next();
      const key = rawKey.trim().slice(0, 128);
      if (!key) return next();

      prune();
      const userId = req.auth && req.auth.user ? req.auth.user.id : 'anon';
      const scope = typeof getScopePrefix === 'function' ? String(getScopePrefix() || '') : '';
      const composite = `${scope}|${userId}|${req.method}|${req.originalUrl}|${key}`;

      const existing = entries.get(composite);
      if (existing) {
        if (existing.state === 'in_flight') {
          return res.status(409).json({
            error: 'This operation is already being processed by the host. Wait before retrying to avoid duplicate entries.',
            code: 'IDEMPOTENCY_IN_PROGRESS'
          });
        }
        res.setHeader('X-Idempotency-Replayed', 'true');
        return res.status(existing.status).json(existing.body);
      }

      entries.set(composite, { state: 'in_flight', expiresAt: Date.now() + 60 * 1000 });

      const originalJson = res.json.bind(res);
      res.json = (body) => {
        // Cache confirmed results (2xx and deterministic 4xx business outcomes);
        // never cache 5xx infrastructure errors so genuine recovery can proceed
        // ONLY after checking server state.
        if (res.statusCode < 500) {
          entries.set(composite, {
            state: 'done',
            status: res.statusCode,
            body,
            expiresAt: Date.now() + ttlMs
          });
        } else {
          entries.delete(composite);
        }
        return originalJson(body);
      };

      res.on('close', () => {
        const current = entries.get(composite);
        if (current && current.state === 'in_flight') {
          entries.delete(composite);
        }
      });

      return next();
    };
  }

  return { middleware, clear, prune, size: () => entries.size };
}

module.exports = { createIdempotencyStore };
