'use strict';
/**
 * lanProxy.js — LAN host connectivity probing and Client-Mode authenticated
 * pass-through proxy.
 *
 * CRITICAL DATABASE SAFETY RULE:
 *   Network clients NEVER open a remote SQLite database file directly over a
 *   shared folder or network drive. Instead, the client's local JENESIS shell
 *   forwards every authenticated /api/* request over HTTP to the Host computer's
 *   JENESIS API service. The Host computer remains the sole owner of SQLite
 *   reads, writes, locks, transactions, authentication, and RBAC.
 *
 *   Because the browser talks same-origin to its local shell and the local shell
 *   proxies to the LAN host:
 *     - strict Content-Security-Policy (connect-src 'self') remains untouched,
 *     - no credentials or tokens are logged or cached by the proxy,
 *     - when the host goes offline, the proxy returns 503 HOST_DISCONNECTED
 *       and NEVER silently creates or falls back to a local database.
 */
const http = require('http');
const https = require('https');
const { URL } = require('url');

const EXPECTED_APP_ID = 'genesis-accounting';
const DEFAULT_PROBE_TIMEOUT_MS = 4500;
const DEFAULT_PROXY_TIMEOUT_MS = 20000;

/**
 * Normalises and validates a host IP/hostname and TCP port.
 */
function parseHostTarget(address, port) {
  let cleanAddr = String(address || '').trim();
  let cleanPort = port !== undefined && port !== null && String(port).trim() !== '' ? Number(port) : null;

  if (!cleanAddr) {
    return { ok: false, code: 'HOST_ADDRESS_REQUIRED', error: 'Enter the host computer IP address or name.' };
  }

  // Strip optional http:// or https:// prefix if user pasted a full URL
  let protocol = 'http:';
  if (/^https?:\/\//i.test(cleanAddr)) {
    try {
      const parsed = new URL(cleanAddr);
      protocol = parsed.protocol;
      cleanAddr = parsed.hostname;
      if (parsed.port && cleanPort === null) cleanPort = Number(parsed.port);
    } catch (_) {
      return { ok: false, code: 'HOST_ADDRESS_INVALID', error: 'The host address format is invalid.' };
    }
  } else if (cleanAddr.includes(':') && !cleanAddr.startsWith('[')) {
    // Handle host:port pasted into the IP field
    const parts = cleanAddr.split(':');
    if (parts.length === 2 && /^\d+$/.test(parts[1])) {
      cleanAddr = parts[0].trim();
      if (cleanPort === null) cleanPort = Number(parts[1]);
    }
  }

  if (!cleanAddr || /[\s/\\?#]/.test(cleanAddr)) {
    return { ok: false, code: 'HOST_ADDRESS_INVALID', error: 'Enter a valid IP address or computer name without spaces or paths.' };
  }

  if (cleanPort === null) cleanPort = 3000;
  if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
    return { ok: false, code: 'HOST_PORT_INVALID', error: 'Enter a valid port number between 1 and 65535.' };
  }

  const baseUrl = `${protocol}//${cleanAddr}:${cleanPort}`;
  return { ok: true, protocol, address: cleanAddr, port: cleanPort, baseUrl };
}

function classifyNetworkError(err) {
  const code = err && err.code ? String(err.code) : '';
  const msg = err && err.message ? String(err.message) : '';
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

function httpGetJson(urlString, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.get(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        timeout: timeoutMs,
        agent: false,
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
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
  });
}

/**
 * Probes a candidate JENESIS Host over HTTP and verifies its identity.
 */
async function probeHost(address, port, { timeoutMs = DEFAULT_PROBE_TIMEOUT_MS } = {}) {
  const target = parseHostTarget(address, port);
  if (!target.ok) {
    return { ok: false, code: target.code, error: target.error, target: null };
  }

  const started = Date.now();
  try {
    const health = await httpGetJson(`${target.baseUrl}/api/health`, timeoutMs);
    const latencyMs = Date.now() - started;

    if (health.status === 403 && health.body && health.body.code === 'LAN_ACCESS_DISABLED') {
      return {
        ok: false,
        code: 'LAN_ACCESS_DISABLED',
        error: 'The host computer is running JENESIS, but LAN access is currently turned off by its administrator.',
        target: { address: target.address, port: target.port, baseUrl: target.baseUrl },
        latencyMs
      };
    }

    if (health.status !== 200 || !health.body || health.body.appId !== EXPECTED_APP_ID) {
      return {
        ok: false,
        code: 'NOT_JENESIS_HOST',
        error: 'Another service answered at this address, not a JENESIS host computer.',
        target: { address: target.address, port: target.port, baseUrl: target.baseUrl },
        latencyMs
      };
    }

    // Check /api/setup/status so the client knows whether the host database is ready
    let needsSetup = false;
    try {
      const setup = await httpGetJson(`${target.baseUrl}/api/setup/status`, timeoutMs);
      if (setup.status === 200 && setup.body && typeof setup.body.needsSetup === 'boolean') {
        needsSetup = setup.body.needsSetup;
      }
    } catch (_) { /* optional */ }

    return {
      ok: true,
      code: 'OK',
      error: null,
      target: { address: target.address, port: target.port, baseUrl: target.baseUrl },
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
      target: { address: target.address, port: target.port, baseUrl: target.baseUrl },
      latencyMs: Date.now() - started
    };
  }
}

/**
 * Express middleware that proxies authenticated /api/* traffic to the remote
 * Host computer whenever this instance is running in Client mode.
 *
 * Local-only endpoints (/api/health and /api/startup/*) are NEVER proxied so
 * the local Startup Screen and connection monitor always stay controllable even
 * while the host computer is offline.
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

    const transport = parsed.protocol === 'https:' ? https : http;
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
        code: classified.code === 'CONNECTION_TIMEOUT' ? 'CONNECTION_TIMEOUT' : 'HOST_DISCONNECTED',
        host: state.remoteBaseUrl
      });
    };

    const upstream = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: req.method,
        headers: forwardHeaders,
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
  parseHostTarget,
  classifyNetworkError,
  probeHost,
  createLanProxyMiddleware
};
