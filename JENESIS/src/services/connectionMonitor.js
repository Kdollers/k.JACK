/**
 * connectionMonitor.js — Lightweight client-side connection health tracker and
 * idempotency-key generator.
 *
 * Kept separate from src/services/api.js so test stubs for api.js remain
 * untouched while the real API client and ConnectionBanner share live host
 * reachability state.
 */

const listeners = new Set();

let state = {
  disconnected: false,
  code: null,
  error: null,
  host: null,
  updatedAt: null
};

function notify() {
  for (const fn of listeners) {
    try { fn({ ...state }); } catch (_) { /* ignore */ }
  }
}

export function getConnectionState() {
  return { ...state };
}

export function subscribeConnection(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  fn({ ...state });
  return () => listeners.delete(fn);
}

export function reportConnectionFailure({ code, error, host } = {}) {
  state = {
    disconnected: true,
    code: code || 'HOST_DISCONNECTED',
    error: error || null,
    host: host || null,
    updatedAt: Date.now()
  };
  notify();
}

export function reportConnectionRestored() {
  if (!state.disconnected) return;
  state = {
    disconnected: false,
    code: null,
    error: null,
    host: null,
    updatedAt: Date.now()
  };
  notify();
}

/**
 * Generates a unique idempotency key for a user-initiated financial/stock
 * mutation so retrying after a network hiccup never creates duplicate records.
 */
export function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
