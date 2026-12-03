/**
 * API client. Every request carries the session bearer token. The token is kept in
 * sessionStorage (cleared when the window closes) and is never trusted as identity by the
 * backend beyond its session lookup.
 *
 * By default it talks to the JENESIS service running on this computer (same
 * origin). JENESIS Network & Maintenance can point it at another computer on
 * the network
 * instead — that is how several computers share one company and one Messenger.
 * When a remote address is set, requests are absolute and cross-origin; the
 * server only answers for loopback origins and always requires a session token.
 */
const TOKEN_KEY = 'genesis_session_token';
const SERVER_URL_KEY = 'jenesis_server_url';

import { currentAppId } from '../appIdentity';
import {
  reportConnectionFailure,
  reportConnectionRestored,
  isRetryableIdempotencyPath,
  getOrCreatePendingKey,
  clearPendingKey,
  clearAllPendingKeys,
  shouldPreserveIdempotencyKey
} from './connectionMonitor';

/**
 * The address of the JENESIS service, or '' for "the service on this computer".
 * Stored per browser profile, so each window keeps its own choice.
 */
export function getServerUrl() {
  try {
    return (localStorage.getItem(SERVER_URL_KEY) || '').trim();
  } catch (_) {
    return '';
  }
}

/** Sets (or clears, with '') the address of a JENESIS service on the network. */
export function setServerUrl(url) {
  const value = String(url || '').trim().replace(/\/+$/, '');
  try {
    if (value) localStorage.setItem(SERVER_URL_KEY, value);
    else localStorage.removeItem(SERVER_URL_KEY);
  } catch (_) { /* storage is optional */ }
  return value;
}

/** True when this window is using another computer's service. */
export function isRemoteServer() {
  return getServerUrl() !== '';
}

/** Resolves a relative API path against the configured service. */
export function apiUrl(path) {
  const base = getServerUrl();
  if (!base) return path;
  if (/^https?:\/\//i.test(path)) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

let unauthorizedHandler = null;

export function getSessionToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setSessionToken(token) {
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
    clearAllPendingKeys();
  }
}

/** AppContext registers a handler that returns the user to the sign-in screen. */
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export class ApiError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Fills {placeholders} in a translated message from server-provided details. */
export function interpolateVars(str, vars) {
  if (!vars) return str;
  return String(str).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

/**
 * Translates a server error into the active language. Business failures carry a
 * stable machine `code`; the matching errors.CODE dictionary entry wins, and the
 * original English message is the fallback so nothing is ever lost.
 */
export function translateError(t, err) {
  if (!err) return '';
  if (err.code) {
    const key = `errors.${err.code}`;
    const translated = t(key, null);
    if (translated && translated !== key) return interpolateVars(translated, err.details);
  }
  if (err.status === 403) return t('errors.FORBIDDEN', err.message);
  return err.message || String(err);
}

export async function apiRequest(url, options = {}) {
  const token = getSessionToken();
  // Which of the four applications is asking. The service uses it to refuse a
  // request that belongs to another application, so hiding a menu entry is not
  // the only thing keeping them apart.
  const appId = currentAppId();
  const method = String(options.method || 'GET').toUpperCase();
  const extraHeaders = { ...(options.headers || {}) };

  // Attach a retry-safe idempotency key on mutating requests (IDEM-2).
  // If a prior identical attempt timed out or disconnected, the exact same
  // key is reused automatically; once confirmed (2xx or deterministic 4xx),
  // the key is cleared immediately so a genuinely new transaction gets a fresh key.
  let managedFingerprint = null;
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
    options.idempotencyKey !== false &&
    isRetryableIdempotencyPath(url) &&
    !extraHeaders['X-Idempotency-Key'] &&
    !extraHeaders['x-idempotency-key']
  ) {
    if (typeof options.idempotencyKey === 'string') {
      extraHeaders['X-Idempotency-Key'] = options.idempotencyKey;
    } else {
      const pending = getOrCreatePendingKey(method, url, options.body);
      extraHeaders['X-Idempotency-Key'] = pending.key;
      managedFingerprint = pending.fingerprint;
    }
  }

  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(appId ? { 'X-JENESIS-App': appId } : {}),
    ...extraHeaders
  };

  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 25000;
  const controller = typeof AbortController !== 'undefined' && !options.signal ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  let response;
  try {
    response = await fetch(apiUrl(url), {
      ...options,
      headers,
      signal: options.signal || (controller ? controller.signal : undefined)
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    const isTimeout = err && err.name === 'AbortError';
    const code = isTimeout ? 'CONNECTION_TIMEOUT' : 'HOST_DISCONNECTED';
    const message = isTimeout
      ? 'The host computer did not respond in time. The transaction was not confirmed.'
      : 'Connection to the JENESIS host computer was interrupted. The operation was not confirmed.';
    reportConnectionFailure({ code, error: message });
    throw new ApiError(message, { status: 0, code });
  }
  if (timer) clearTimeout(timer);

  const contentType = response.headers.get('content-type');
  let data;
  if (contentType && contentType.includes('application/json')) {
    data = await response.json();
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    const code = data && typeof data === 'object' ? data.code : undefined;
    const details = data && typeof data === 'object' ? data.details : undefined;
    const message = (data && typeof data === 'object' && data.error) || (typeof data === 'string' && data) || 'API Request Failed';
    if (managedFingerprint && !shouldPreserveIdempotencyKey(response.status, code)) {
      clearPendingKey(managedFingerprint);
    }
    if (
      response.status === 503 &&
      (code === 'HOST_DISCONNECTED' ||
        code === 'CONNECTION_TIMEOUT' ||
        code === 'HOST_UNREACHABLE' ||
        code === 'TLS_CERT_CHANGED' ||
        code === 'TLS_UNTRUSTED_CERT')
    ) {
      reportConnectionFailure({ code, error: message, host: data && data.host });
    }
    if ((response.status === 401 || code === 'PASSWORD_CHANGE_REQUIRED') && unauthorizedHandler) {
      unauthorizedHandler({ status: response.status, code });
    }
    throw new ApiError(message, { status: response.status, code, details });
  }

  if (managedFingerprint) {
    clearPendingKey(managedFingerprint);
  }
  reportConnectionRestored();
  return data;
}

/** Downloads a file from an authenticated endpoint (plain navigation cannot send the token). */
export async function downloadAuthenticated(url, fallbackName) {
  const token = getSessionToken();
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) {
    let message = 'Download failed';
    try { message = (await response.json()).error || message; } catch (_) { /* not JSON */ }
    if (response.status === 401 && unauthorizedHandler) unauthorizedHandler({ status: 401 });
    throw new ApiError(message, { status: response.status });
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename="?([^";]+)"?/.exec(disposition);
  const name = match ? match[1] : fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.setAttribute('download', name);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
