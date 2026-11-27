'use strict';
/**
 * lanProxy.js — Encrypted LAN host probing (TLS 1.2+ with SHA-256 certificate
 * fingerprint pinning) and Client-Mode authenticated pass-through proxy (SEC-1).
 *
 * CRITICAL SECURITY & DATABASE RULES:
 *  1. Network clients NEVER open a remote SQLite database file directly over a
 *     shared folder or network drive; all requests go through the Host API.
 *  2. LAN connections default to HTTPS (TLS 1.2+) with cryptographic SHA-256
 *     certificate fingerprint verification performed during the TLS handshake
 *     BEFORE any credentials, Bearer tokens, or business data are transmitted.
 *  3. Untrusted or changed host certificates are NEVER silently accepted.
 *  4. A previously pinned HTTPS host can NEVER be silently downgraded to HTTP.
 *  5. Because the browser talks same-origin to its local shell and the local
 *     shell proxies over pinned TLS to the Host, strict CSP (`connect-src 'self'`)
 *     remains intact and credentials/tokens are never logged or cached.
 */
const http = require('http');
const https = require('https');
const tls = require('tls');
const { URL } = require('url');
const tlsManager = require('./tlsManager');

const EXPECTED_APP_ID = 'genesis-accounting';
const DEFAULT_PROBE_TIMEOUT_MS = 4500;
const DEFAULT_PROXY_TIMEOUT_MS = 20000;

/**
 * HTTPS Agent that enforces exact 256-bit SHA-256 certificate fingerprint
 * pinning inside the TLS handshake BEFORE any HTTP request bytes (headers,
 * tokens, passwords, payloads) are transmitted.
 */
class PinnedHttpsAgent extends https.Agent {
  constructor(expectedFingerprint256, { timeoutMs = DEFAULT_PROXY_TIMEOUT_MS } = {}) {
    super({ keepAlive: false });
    this.expectedFingerprint256 = tlsManager.normalizeFingerprint(expectedFingerprint256);
    this.timeoutMs = timeoutMs;
  }

  createConnection(options, cb) {
    if (!this.expectedFingerprint256) {
      return cb(Object.assign(new Error('No trusted host certificate fingerprint is configured.'), {
        code: 'TLS_UNTRUSTED_CERT'
      }));
    }

    let settled = false;
    const done = (err, sock) => {
      if (settled) return;
      settled = true;
      cb(err, sock);
    };

    const sock = tls.connect({
      host: options.host || options.hostname,
      port: Number(options.port || 443),
      minVersion: 'TLSv1.2',
      // CA-chain verification is replaced by strict cryptographic 256-bit
      // SHA-256 peer certificate pinning in secureConnect BEFORE cb(null, sock)
      // releases the socket to http.ClientRequest.
      rejectUnauthorized: false
    });

    const timer = setTimeout(() => {
      sock.destroy();
      done(Object.assign(new Error('TLS handshake timed out.'), { code: 'ETIMEDOUT' }));
    }, this.timeoutMs);

    sock.once('secureConnect', () => {
      clearTimeout(timer);
      const peer = sock.getPeerCertificate(true);
      const presentedFp = tlsManager.fingerprintFromDer(peer && peer.raw);
      if (!presentedFp || !tlsManager.fingerprintMatches(presentedFp, this.expectedFingerprint256)) {
        const err = Object.assign(
          new Error('Host TLS certificate fingerprint changed or does not match the trusted fingerprint.'),
          {
            code: 'TLS_CERT_CHANGED',
            presentedFingerprint: presentedFp,
            expectedFingerprint: this.expectedFingerprint256
          }
        );
        sock.destroy();
        return done(err);
      }
      return done(null, sock);
    });

    sock.once('error', (err) => {
      clearTimeout(timer);
      done(err);
    });
  }
}

/**
 * Performs a read-only TLS 1.2+ handshake to inspect the peer's certificate
 * WITHOUT transmitting any HTTP request, credentials, or tokens.
 */
function inspectPeerCertificate(address, port, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(info);
    };

    const sock = tls.connect({
      host: address,
      port: Number(port),
      minVersion: 'TLSv1.2',
      rejectUnauthorized: false
    });

    const timer = setTimeout(() => {
      sock.destroy();
      finish(Object.assign(new Error('TLS handshake timed out.'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);

    sock.once('secureConnect', () => {
      try {
        const peer = sock.getPeerCertificate(true);
        const fp = tlsManager.fingerprintFromDer(peer && peer.raw);
        if (!fp) {
          sock.destroy();
          return finish(Object.assign(new Error('Host did not present a valid TLS certificate.'), { code: 'TLS_NO_CERT' }));
        }
        const subjectCN = peer && peer.subject && peer.subject.CN ? peer.subject.CN : null;
        const subjectO = peer && peer.subject && peer.subject.O ? peer.subject.O : null;
        const info = {
          fingerprint256: fp,
          subject: [subjectO ? `O=${subjectO}` : null, subjectCN ? `CN=${subjectCN}` : null].filter(Boolean).join(', ') || 'JENESIS Host',
          validFrom: peer.valid_from || null,
          validTo: peer.valid_to || null,
          tlsProtocol: typeof sock.getProtocol === 'function' ? sock.getProtocol() : 'TLSv1.2+'
        };
        sock.end();
        return finish(null, info);
      } catch (err) {
        sock.destroy();
        return finish(err);
      }
    });

    sock.once('error', (err) => {
      sock.destroy();
      finish(err);
    });
  });
}

/**
 * Normalises and validates a host IP/hostname, TCP port, and protocol.
 * Defaults to HTTPS (TLS 1.2+) on port 3443. Legacy HTTP requires explicit
 * `allowInsecureHttp: true` and is ALWAYS blocked if the host has a pinned HTTPS cert.
 */
function parseHostTarget(address, port, { protocol = null, allowInsecureHttp = false, dataDir = null } = {}) {
  let cleanAddr = String(address || '').trim();
  let cleanPort = port !== undefined && port !== null && String(port).trim() !== '' ? Number(port) : null;

  if (!cleanAddr) {
    return { ok: false, code: 'HOST_ADDRESS_REQUIRED', error: 'Enter the host computer IP address or name.' };
  }

  let resolvedProtocol = protocol === 'http:' || protocol === 'http'
    ? 'http:'
    : (protocol === 'https:' || protocol === 'https' ? 'https:' : null);

  if (/^https?:\/\//i.test(cleanAddr)) {
    try {
      const parsed = new URL(cleanAddr);
      resolvedProtocol = parsed.protocol;
      cleanAddr = parsed.hostname;
      if (parsed.port && cleanPort === null) cleanPort = Number(parsed.port);
    } catch (_) {
      return { ok: false, code: 'HOST_ADDRESS_INVALID', error: 'The host address format is invalid.' };
    }
  } else if (cleanAddr.includes(':') && !cleanAddr.startsWith('[')) {
    const parts = cleanAddr.split(':');
    if (parts.length === 2 && /^\d+$/.test(parts[1])) {
      cleanAddr = parts[0].trim();
      if (cleanPort === null) cleanPort = Number(parts[1]);
    }
  }

  if (!cleanAddr || /[\s/\\?#]/.test(cleanAddr)) {
    return { ok: false, code: 'HOST_ADDRESS_INVALID', error: 'Enter a valid IP address or computer name without spaces or paths.' };
  }

  if (!resolvedProtocol) {
    resolvedProtocol = allowInsecureHttp ? 'http:' : 'https:';
  }

  // Never silently downgrade a previously pinned HTTPS host to unencrypted HTTP!
  if (resolvedProtocol === 'http:') {
    if (dataDir && tlsManager.hasPinnedHttpsForAddress(dataDir, cleanAddr)) {
      return {
        ok: false,
        code: 'TLS_DOWNGRADE_BLOCKED',
        error: 'This host was previously trusted over encrypted HTTPS. Downgrading to unencrypted HTTP is blocked for security.'
      };
    }
    if (!allowInsecureHttp) {
      return {
        ok: false,
        code: 'LAN_HTTPS_REQUIRED',
        error: 'Encrypted HTTPS is required by default. Enable explicit legacy HTTP mode only on an isolated trusted LAN for testing.'
      };
    }
  }

  if (cleanPort === null) cleanPort = resolvedProtocol === 'https:' ? 3443 : 3000;
  if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
    return { ok: false, code: 'HOST_PORT_INVALID', error: 'Enter a valid port number between 1 and 65535.' };
  }

  const baseUrl = `${resolvedProtocol}//${cleanAddr}:${cleanPort}`;
  return {
    ok: true,
    protocol: resolvedProtocol,
    encrypted: resolvedProtocol === 'https:',
    address: cleanAddr,
    port: cleanPort,
    baseUrl
  };
}

function classifyNetworkError(err) {
  const code = err && err.code ? String(err.code) : '';
  const msg = err && err.message ? String(err.message) : '';
  if (code === 'TLS_CERT_CHANGED') {
    return {
      code: 'TLS_CERT_CHANGED',
      error: 'Security warning: the host computer TLS certificate changed unexpectedly. Verify the new fingerprint with the host administrator before reconnecting.'
    };
  }
  if (code === 'TLS_FINGERPRINT_MISMATCH') {
    return {
      code: 'TLS_FINGERPRINT_MISMATCH',
      error: 'The host certificate fingerprint does not match the fingerprint you entered. Connection refused.'
    };
  }
  if (code === 'TLS_UNTRUSTED_CERT' || code === 'TLS_NO_CERT') {
    return {
      code: 'TLS_UNTRUSTED_CERT',
      error: 'The host TLS certificate has not been verified and trusted yet.'
    };
  }
  if (code === 'ERR_SSL_WRONG_VERSION_NUMBER' || msg.toLowerCase().includes('wrong version number') || msg.toLowerCase().includes('packet length too long')) {
    return {
      code: 'TLS_HANDSHAKE_FAILED',
      error: 'The server at this port did not speak HTTPS/TLS. Verify you entered the host HTTPS port (default 3443).'
    };
  }
  if (code === 'ETIMEDOUT' || msg === 'timeout' || msg.toLowerCase().includes('timeout')) {
    return {
      code: 'CONNECTION_TIMEOUT',
      error: 'Connection timed out. Check that the host computer is powered on, on the same network, and that its firewall allows the JENESIS port.'
    };
  }
  if (code === 'ECONNREFUSED') {
    return {
      code: 'HOST_UNREACHABLE',
      error: 'Could not connect to the host service. Verify the host computer is running JENESIS with LAN access enabled and that the port number is correct.'
    };
  }
  if (code === 'ENOTFOUND') {
    return {
      code: 'HOST_NOT_FOUND',
      error: 'Host address not found. Check the IP address or computer name.'
    };
  }
  if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH') {
    return {
      code: 'NETWORK_UNREACHABLE',
      error: 'The local network or host computer is unreachable. Check your network cable or Wi-Fi connection.'
    };
  }
  return {
    code: 'HOST_DISCONNECTED',
    error: 'Could not reach the JENESIS host computer over the network.'
  };
}

function httpGetJson(urlString, { timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, pinnedFingerprint = null } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    const agent = isHttps
      ? new PinnedHttpsAgent(pinnedFingerprint, { timeoutMs })
      : false;

    const req = transport.get(
      {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        timeout: timeoutMs,
        agent,
        headers: { Accept: 'application/json', Connection: 'close', 'X-JENESIS-Client-Proxy': '1' }
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (data.length < 200_000) data += chunk;
        });
        res.on('end', () => {
          let body = null;
          try { body = JSON.parse(data); } catch (_) { body = null; }
          resolve({ status: res.statusCode, body });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    });
    req.on('error', reject);
  });
}

/**
 * Tests reachability, verifies TLS certificate fingerprint pinning (for HTTPS),
 * and validates that the target is an authentic JENESIS host computer.
 */
async function probeHost(address, port, {
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  dataDir = null,
  protocol = null,
  allowInsecureHttp = false,
  expectedFingerprint = null,
  trustCertificate = false,
  trustChangedCertificate = false
} = {}) {
  const target = parseHostTarget(address, port, { protocol, allowInsecureHttp, dataDir });
  if (!target.ok) {
    return { ok: false, code: target.code, error: target.error };
  }

  const started = Date.now();
  let verifiedFingerprint = null;
  let certificateInfo = null;
  let pinnedRecord = dataDir ? tlsManager.getPinnedHost(dataDir, target.address, target.port) : null;

  try {
    if (target.encrypted) {
      // Validate user-entered fingerprint format if supplied
      let normalizedExpected = null;
      if (expectedFingerprint && String(expectedFingerprint).trim() !== '') {
        normalizedExpected = tlsManager.normalizeFingerprint(String(expectedFingerprint));
        if (!normalizedExpected) {
          return {
            ok: false,
            code: 'TLS_FINGERPRINT_INVALID',
            error: 'The certificate fingerprint format is invalid. Enter the full 64-character SHA-256 fingerprint displayed on the Host computer.',
            target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: true, baseUrl: target.baseUrl },
            latencyMs: Date.now() - started
          };
        }
      }

      // Step 1: Read peer certificate over TLS handshake ONLY (no HTTP sent yet)
      certificateInfo = await inspectPeerCertificate(target.address, target.port, timeoutMs);
      const presentedFp = certificateInfo.fingerprint256;

      // Step 2: Check against previously pinned host certificate (MITM / change detection!)
      if (pinnedRecord && !tlsManager.fingerprintMatches(presentedFp, pinnedRecord.fingerprint256)) {
        const explicitlyApprovedChange =
          trustChangedCertificate === true &&
          normalizedExpected &&
          tlsManager.fingerprintMatches(normalizedExpected, presentedFp);

        if (!explicitlyApprovedChange) {
          return {
            ok: false,
            code: 'TLS_CERT_CHANGED',
            error: 'SECURITY WARNING: This host computer’s TLS certificate has changed since you last connected. Do NOT continue unless the host administrator confirms the new certificate fingerprint.',
            certChanged: true,
            pinnedFingerprint: pinnedRecord.fingerprint256,
            certificate: certificateInfo,
            target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: true, baseUrl: target.baseUrl },
            latencyMs: Date.now() - started
          };
        }
      }

      // Step 3: If user supplied an expected fingerprint, it MUST match strictly
      if (normalizedExpected && !tlsManager.fingerprintMatches(normalizedExpected, presentedFp)) {
        return {
          ok: false,
          code: 'TLS_FINGERPRINT_MISMATCH',
          error: 'The host certificate fingerprint does not match the fingerprint you entered. Connection refused.',
          expectedFingerprint: normalizedExpected,
          certificate: certificateInfo,
          target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: true, baseUrl: target.baseUrl },
          latencyMs: Date.now() - started
        };
      }

      // Step 4: If host is not yet pinned and user has not supplied/confirmed the fingerprint, REFUSE!
      const alreadyTrusted = Boolean(pinnedRecord && tlsManager.fingerprintMatches(presentedFp, pinnedRecord.fingerprint256));
      const matchedExplicit = Boolean(normalizedExpected && tlsManager.fingerprintMatches(normalizedExpected, presentedFp));
      const confirmedFirstUse = trustCertificate === true && (!normalizedExpected || matchedExplicit);

      if (!alreadyTrusted && !matchedExplicit && !confirmedFirstUse) {
        return {
          ok: false,
          code: 'TLS_UNTRUSTED_CERT',
          error: 'This host presented an unverified TLS certificate. Compare the SHA-256 fingerprint below with the Host computer screen before trusting it.',
          requiresTrustConfirmation: true,
          certificate: certificateInfo,
          target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: true, baseUrl: target.baseUrl },
          latencyMs: Date.now() - started
        };
      }

      verifiedFingerprint = presentedFp;
    }

    // Step 5: Perform pinned HTTPS (or explicit legacy HTTP) health + setup probe
    const health = await httpGetJson(`${target.baseUrl}/api/health`, {
      timeoutMs,
      pinnedFingerprint: verifiedFingerprint
    });
    const latencyMs = Date.now() - started;

    if (health.status === 403 && health.body && health.body.code === 'LAN_ACCESS_DISABLED') {
      return {
        ok: false,
        code: 'LAN_ACCESS_DISABLED',
        error: health.body.error || 'LAN access is currently turned off on this host computer. Ask the host administrator to start LAN access.',
        target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: target.encrypted, baseUrl: target.baseUrl },
        certificate: certificateInfo,
        latencyMs
      };
    }

    if (health.status === 426 && health.body && health.body.code === 'LAN_HTTPS_REQUIRED') {
      return {
        ok: false,
        code: 'LAN_HTTPS_REQUIRED',
        error: health.body.error || 'This host requires an encrypted HTTPS connection.',
        tlsPort: health.body.tlsPort || null,
        target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: target.encrypted, baseUrl: target.baseUrl },
        latencyMs
      };
    }

    if (health.status !== 200 || !health.body || health.body.appId !== EXPECTED_APP_ID) {
      return {
        ok: false,
        code: 'NOT_JENESIS_HOST',
        error: 'Another service answered at this address, not a JENESIS host computer.',
        target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: target.encrypted, baseUrl: target.baseUrl },
        certificate: certificateInfo,
        latencyMs
      };
    }

    let needsSetup = false;
    try {
      const setup = await httpGetJson(`${target.baseUrl}/api/setup/status`, {
        timeoutMs,
        pinnedFingerprint: verifiedFingerprint
      });
      if (setup.status === 200 && setup.body) needsSetup = Boolean(setup.body.needsSetup);
    } catch (_) {
      // Non-fatal
    }

    return {
      ok: true,
      code: 'OK',
      error: null,
      encrypted: target.encrypted,
      tlsProtocol: certificateInfo ? certificateInfo.tlsProtocol : null,
      certificate: certificateInfo,
      pinned: Boolean(pinnedRecord && verifiedFingerprint && tlsManager.fingerprintMatches(verifiedFingerprint, pinnedRecord.fingerprint256)),
      target: {
        address: target.address,
        port: target.port,
        protocol: target.protocol,
        encrypted: target.encrypted,
        baseUrl: target.baseUrl,
        fingerprint256: verifiedFingerprint
      },
      hostInfo: {
        application: health.body.application || 'JENESIS',
        version: health.body.version || null,
        companyName: health.body.companyName || null,
        needsSetup,
        timestamp: health.body.timestamp || null
      },
      latencyMs
    };
  } catch (err) {
    const classified = classifyNetworkError(err);
    return {
      ok: false,
      code: classified.code,
      error: classified.error,
      target: { address: target.address, port: target.port, protocol: target.protocol, encrypted: target.encrypted, baseUrl: target.baseUrl },
      certificate: certificateInfo,
      latencyMs: Date.now() - started
    };
  }
}

/**
 * Express middleware that proxies authenticated /api/* traffic to the remote
 * Host computer whenever this instance is running in Client mode.
 *
 * For HTTPS hosts, every request uses `PinnedHttpsAgent`, enforcing exact
 * 256-bit SHA-256 certificate verification during the TLS handshake BEFORE
 * any Authorization header or login body is transmitted.
 */
function createLanProxyMiddleware(getRuntimeState, { timeoutMs = DEFAULT_PROXY_TIMEOUT_MS } = {}) {
  return (req, res, next) => {
    const state = typeof getRuntimeState === 'function' ? getRuntimeState() : null;
    if (!state || state.mode !== 'client' || !state.remoteBaseUrl) return next();

    // Never proxy local health or local startup control endpoints
    if (req.path === '/health' || req.path === '/startup' || req.path.startsWith('/startup/')) {
      return next();
    }

    let parsed;
    try {
      parsed = new URL(`${state.remoteBaseUrl}/api${req.url}`);
    } catch (_) {
      return res.status(503).json({
        error: 'The configured host address is invalid.',
        code: 'HOST_DISCONNECTED'
      });
    }

    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;

    let agent = false;
    if (isHttps) {
      const targetFp = state.remoteTarget && state.remoteTarget.fingerprint256;
      const pinned = state.dataDir && state.remoteTarget
        ? tlsManager.getPinnedHost(state.dataDir, state.remoteTarget.address, state.remoteTarget.port)
        : null;
      const expectedFp = (pinned && pinned.fingerprint256) || targetFp;
      if (!expectedFp) {
        return res.status(503).json({
          error: 'Host TLS certificate is not trusted. Reconnect and verify the host certificate fingerprint.',
          code: 'TLS_UNTRUSTED_CERT'
        });
      }
      agent = new PinnedHttpsAgent(expectedFp, { timeoutMs });
    }

    const forwardHeaders = {
      accept: req.headers.accept || 'application/json'
    };
    if (req.headers['content-type']) forwardHeaders['content-type'] = req.headers['content-type'];
    if (req.headers.authorization) forwardHeaders.authorization = req.headers.authorization;
    if (req.headers['x-jenesis-app']) forwardHeaders['x-jenesis-app'] = req.headers['x-jenesis-app'];
    if (req.headers['x-idempotency-key']) forwardHeaders['x-idempotency-key'] = req.headers['x-idempotency-key'];
    forwardHeaders['x-jenesis-client-proxy'] = '1';

    let bodyBuffer = null;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
        bodyBuffer = Buffer.from(JSON.stringify(req.body), 'utf8');
        forwardHeaders['content-type'] = 'application/json';
        forwardHeaders['content-length'] = String(bodyBuffer.length);
      } else if (typeof req.body === 'string' && req.body.length > 0) {
        bodyBuffer = Buffer.from(req.body, 'utf8');
        forwardHeaders['content-length'] = String(bodyBuffer.length);
      }
    }

    let responded = false;
    const failProxy = (err) => {
      if (responded || res.headersSent) return;
      responded = true;
      const classified = classifyNetworkError(err);
      res.status(503).json({
        error: classified.error,
        code: classified.code,
        host: state.remoteBaseUrl,
        ...(err && err.presentedFingerprint ? { presentedFingerprint: err.presentedFingerprint } : {}),
        ...(err && err.expectedFingerprint ? { pinnedFingerprint: err.expectedFingerprint } : {})
      });
    };

    const upstream = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: req.method,
        headers: forwardHeaders,
        agent,
        timeout: timeoutMs
      },
      (upRes) => {
        if (responded) return;
        responded = true;
        const passHeaders = ['content-type', 'content-disposition', 'cache-control', 'retry-after', 'x-idempotency-replayed'];
        for (const h of passHeaders) {
          if (upRes.headers[h] !== undefined) res.setHeader(h, upRes.headers[h]);
        }
        res.status(upRes.statusCode || 502);
        upRes.pipe(res);
      }
    );

    upstream.on('timeout', () => {
      upstream.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    });
    upstream.on('error', failProxy);

    if (bodyBuffer) upstream.write(bodyBuffer);
    upstream.end();
  };
}

module.exports = {
  EXPECTED_APP_ID,
  PinnedHttpsAgent,
  inspectPeerCertificate,
  parseHostTarget,
  classifyNetworkError,
  probeHost,
  createLanProxyMiddleware
};
