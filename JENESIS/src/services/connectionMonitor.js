/**
 * connectionMonitor.js — Lightweight client-side connection health tracker and
 * durable per-attempt idempotency-key manager (IDEM-2).
 *
 * Kept separate from src/services/api.js so test stubs for api.js remain
 * untouched while the real API client and ConnectionBanner share live host
 * reachability state and retry-safe idempotency keys.
 */

const PENDING_KEYS_STORAGE = 'jenesis_pending_idem_keys';
const PENDING_KEY_TTL_MS = 15 * 60 * 1000; // Matches server 15-minute TTL
const MAX_PENDING_KEYS = 100;

const listeners = new Set();
const memoryPendingKeys = new Map();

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

function stableStringify(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function canonicalizeBody(body) {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed) return '';
    try {
      return stableStringify(JSON.parse(trimmed));
    } catch (_) {
      return trimmed;
    }
  }
  if (typeof body === 'object') {
    try { return stableStringify(body); } catch (_) { return String(body); }
  }
  return String(body);
}

/**
 * Deterministic 64-bit dual-lane FNV-1a hex digest for fast, zero-dependency
 * request payload fingerprinting (works identically in browser & Node).
 */
function hashPayload(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = String(input || '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function isRetryableIdempotencyPath(url) {
  const clean = String(url || '').replace(/^https?:\/\/[^/]+/i, '').split('?')[0].toLowerCase();
  if (!clean) return false;
  if (clean.startsWith('/api/auth/') || clean.startsWith('/auth/')) return false;
  if (clean.startsWith('/api/setup/') || clean.startsWith('/setup/')) return false;
  if (clean.startsWith('/api/startup/') || clean.startsWith('/startup/')) return false;
  return true;
}

export function computeMutationFingerprint(method, url, body) {
  const cleanMethod = String(method || 'POST').toUpperCase();
  const cleanUrl = String(url || '').replace(/^https?:\/\/[^/]+/i, '');
  const canonical = canonicalizeBody(body);
  return `${cleanMethod}|${cleanUrl}|${hashPayload(canonical)}`;
}

function loadPendingMap() {
  const now = Date.now();
  const map = new Map();

  // Merge sessionStorage (survives page reloads within the same tab session)
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(PENDING_KEYS_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const [fp, entry] of Object.entries(parsed)) {
            if (entry && typeof entry.key === 'string' && entry.expiresAt > now) {
              map.set(fp, entry);
            }
          }
        }
      }
    }
  } catch (_) { /* ignore */ }

  // Merge in-memory map
  for (const [fp, entry] of memoryPendingKeys.entries()) {
    if (entry && entry.expiresAt > now) {
      map.set(fp, entry);
    } else {
      memoryPendingKeys.delete(fp);
    }
  }

  return map;
}

function savePendingMap(map) {
  const now = Date.now();
  memoryPendingKeys.clear();
  const entries = [...map.entries()]
    .filter(([, v]) => v && v.expiresAt > now)
    .sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));

  while (entries.length > MAX_PENDING_KEYS) entries.shift();

  const obj = {};
  for (const [fp, entry] of entries) {
    memoryPendingKeys.set(fp, entry);
    obj[fp] = entry;
  }

  try {
    if (typeof sessionStorage !== 'undefined') {
      if (entries.length === 0) sessionStorage.removeItem(PENDING_KEYS_STORAGE);
      else sessionStorage.setItem(PENDING_KEYS_STORAGE, JSON.stringify(obj));
    }
  } catch (_) { /* ignore storage quota / privacy errors */ }
}

/**
 * Returns the preserved X-Idempotency-Key if an identical interrupted/pending
 * mutation exists, otherwise creates and persists a fresh key for this attempt.
 */
export function getOrCreatePendingKey(method, url, body) {
  const fp = computeMutationFingerprint(method, url, body);
  const map = loadPendingMap();
  const existing = map.get(fp);
  if (existing && existing.expiresAt > Date.now()) {
    return { key: existing.key, fingerprint: fp, reused: true };
  }
  const key = generateIdempotencyKey();
  const now = Date.now();
  map.set(fp, { key, createdAt: now, expiresAt: now + PENDING_KEY_TTL_MS });
  savePendingMap(map);
  return { key, fingerprint: fp, reused: false };
}

/**
 * Clears the pending key for a mutation once the host confirms completion
 * (2xx success or deterministic 4xx business outcome), so a subsequent
 * intentional identical submission gets a brand-new key.
 */
export function clearPendingKey(fingerprint) {
  if (!fingerprint) return;
  const map = loadPendingMap();
  if (map.delete(fingerprint)) {
    savePendingMap(map);
  }
}

export function clearAllPendingKeys() {
  memoryPendingKeys.clear();
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(PENDING_KEYS_STORAGE);
    }
  } catch (_) { /* ignore */ }
}

/** True when an HTTP status represents an unconfirmed/transient failure where the key MUST be preserved. */
export function shouldPreserveIdempotencyKey(status, code) {
  if (!status || status === 0) return true;
  if (status === 408 || status === 502 || status === 503 || status === 504) return true;
  if (status === 409 && code === 'IDEMPOTENCY_IN_PROGRESS') return true;
  if (status === 503 && (code === 'HOST_DISCONNECTED' || code === 'CONNECTION_TIMEOUT' || code === 'IDEMPOTENCY_UNAVAILABLE')) return true;
  return false;
}
