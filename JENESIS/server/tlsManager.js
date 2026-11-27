'use strict';
/**
 * tlsManager.js — Zero-dependency pure-Node TLS certificate manager and
 * certificate fingerprint pinning store for encrypted JENESIS LAN traffic (SEC-1).
 *
 * Generates a real X.509v3 ECDSA P-256 / SHA-256 host certificate using Node's
 * built-in `crypto` module (no external OpenSSL binary required, so it works
 * identically on Windows Electron builds, macOS, and Linux).
 *
 * Security model:
 *  - Host stores private key (0600) and X.509v3 cert in <dataDir>/tls/.
 *  - Host displays its canonical 256-bit SHA-256 certificate fingerprint to the
 *    administrator on the Startup Screen.
 *  - Clients verify the peer certificate's exact SHA-256 fingerprint during the
 *    TLS handshake (before any credentials, tokens, or business data are sent).
 *  - Untrusted certificates are NEVER silently accepted.
 *  - Previously pinned hosts whose certificate changes trigger an explicit
 *    TLS_CERT_CHANGED security warning and block connection until reviewed.
 *  - Previously pinned HTTPS hosts can NEVER be silently downgraded to HTTP.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// ---------------------------------------------------------------------------
// Minimal ASN.1 DER encoder (strictly what is required for X.509v3 ECDSA cert)
// ---------------------------------------------------------------------------

function encodeLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), encodeLength(buf.length), buf]);
}

function derSeq(items) { return derTag(0x30, items); }
function derSet(items) { return derTag(0x31, items); }

function derInt(val) {
  let buf;
  if (Buffer.isBuffer(val)) {
    buf = val;
  } else {
    let n = BigInt(val);
    if (n === 0n) return derTag(0x02, Buffer.from([0x00]));
    const hex = n.toString(16);
    buf = Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
  }
  // Strip redundant leading zero bytes while keeping unsigned sign bit clear
  let start = 0;
  while (start < buf.length - 1 && buf[start] === 0x00) start++;
  buf = buf.subarray(start);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
  return derTag(0x02, buf);
}

function derOid(dotStr) {
  const parts = dotStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    if (v === 0) {
      out.push(0);
    } else {
      const chunks = [];
      chunks.unshift(v & 0x7f);
      v >>= 7;
      while (v > 0) {
        chunks.unshift((v & 0x7f) | 0x80);
        v >>= 7;
      }
      out.push(...chunks);
    }
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8(str) { return derTag(0x0c, Buffer.from(String(str), 'utf8')); }
function derOctet(buf) { return derTag(0x04, buf); }
function derBitString(buf) { return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf])); }
function derBool(v) { return derTag(0x01, Buffer.from([v ? 0xff : 0x00])); }
function derExplicit(num, content) { return derTag(0xa0 | num, content); }

function derGeneralizedTime(date) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const s =
    pad(date.getUTCFullYear(), 4) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return derTag(0x18, Buffer.from(s, 'ascii'));
}

function derName(attrs) {
  // attrs: Array<[oid, value]>
  return derSeq(attrs.map(([oid, val]) => derSet([derSeq([derOid(oid), derUtf8(val)])])));
}

function encodeIpv4(ip) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return Buffer.from(parts);
}

function buildSanExtension(dnsNames, ipAddresses) {
  const entries = [];
  const seenDns = new Set();
  for (const name of dnsNames) {
    const clean = String(name || '').trim();
    if (!clean || seenDns.has(clean)) continue;
    seenDns.add(clean);
    entries.push(derTag(0x82, Buffer.from(clean, 'ascii')));
  }
  const seenIp = new Set();
  for (const ip of ipAddresses) {
    const clean = String(ip || '').trim();
    if (!clean || seenIp.has(clean)) continue;
    const raw = encodeIpv4(clean);
    if (!raw) continue;
    seenIp.add(clean);
    entries.push(derTag(0x87, raw));
  }
  return derSeq([
    derOid('2.5.29.17'), // subjectAltName
    derOctet(derSeq(entries))
  ]);
}

function toPem(label, derBuffer) {
  const b64 = derBuffer.toString('base64');
  const lines = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

/**
 * Generates an ECDSA P-256 / SHA-256 self-signed X.509v3 host certificate.
 */
function generateSelfSignedCert({ commonName = null, ipAddresses = [], validityDays = 1095 } = {}) {
  const hostname = (os.hostname() || 'jenesis-host').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 48);
  const cn = commonName || `JENESIS Host (${hostname})`;

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1'
  });

  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

  // Positive 16-byte random serial number
  const serialBytes = crypto.randomBytes(16);
  serialBytes[0] &= 0x7f;
  if (serialBytes[0] === 0) serialBytes[0] = 0x01;

  const now = new Date();
  const notBefore = new Date(now.getTime() - 5 * 60 * 1000); // 5 min clock-skew allowance
  const notAfter = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);

  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2)
  const sigAlg = derSeq([derOid('1.2.840.10045.4.3.2')]);

  const subject = derName([
    ['2.5.4.10', 'JENESIS'],
    ['2.5.4.3', cn]
  ]);

  // BasicConstraints: CA:FALSE (critical)
  const basicConstraintsExt = derSeq([
    derOid('2.5.29.19'),
    derBool(true),
    derOctet(derSeq([]))
  ]);

  // KeyUsage: digitalSignature (bit 0 => 0x80 with 7 unused bits -> 0x07, 0x80)
  const keyUsageExt = derSeq([
    derOid('2.5.29.15'),
    derBool(true),
    derOctet(derTag(0x03, Buffer.from([0x07, 0x80])))
  ]);

  // ExtendedKeyUsage: id-kp-serverAuth (1.3.6.1.5.5.7.3.1)
  const ekuExt = derSeq([
    derOid('2.5.29.37'),
    derOctet(derSeq([derOid('1.3.6.1.5.5.7.3.1')]))
  ]);

  const sanExt = buildSanExtension(
    ['localhost', hostname],
    ['127.0.0.1', ...ipAddresses]
  );

  const extensions = derExplicit(3, derSeq([
    basicConstraintsExt,
    keyUsageExt,
    ekuExt,
    sanExt
  ]));

  const tbsCertificate = derSeq([
    derExplicit(0, derInt(2)), // v3
    derInt(serialBytes),
    sigAlg,
    subject, // issuer == subject (self-signed)
    derSeq([derGeneralizedTime(notBefore), derGeneralizedTime(notAfter)]),
    subject,
    spkiDer,
    extensions
  ]);

  const signature = crypto.sign('sha256', tbsCertificate, privateKey);
  const certDer = derSeq([tbsCertificate, sigAlg, derBitString(signature)]);
  const certPem = toPem('CERTIFICATE', certDer);

  // Self-verify using Node's native OpenSSL-backed X509Certificate parser
  const parsed = new crypto.X509Certificate(certPem);
  if (!parsed.verify(publicKey)) {
    throw new Error('Generated TLS certificate failed signature self-verification.');
  }

  return {
    certPem,
    keyPem,
    fingerprint256: parsed.fingerprint256,
    subject: parsed.subject,
    validFrom: parsed.validFrom,
    validTo: parsed.validTo
  };
}

// ---------------------------------------------------------------------------
// Fingerprint utilities
// ---------------------------------------------------------------------------

/**
 * Normalizes a SHA-256 certificate fingerprint to canonical colon-separated
 * uppercase hex (e.g. "AA:BB:CC:..."). Returns null if invalid (not 64 hex chars).
 */
function normalizeFingerprint(input) {
  if (!input || typeof input !== 'string') return null;
  const hex = input.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  if (hex.length !== 64) return null;
  const pairs = [];
  for (let i = 0; i < 64; i += 2) pairs.push(hex.slice(i, i + 2));
  return pairs.join(':');
}

function fingerprintFromDer(derBuffer) {
  if (!derBuffer || !Buffer.isBuffer(derBuffer) || derBuffer.length === 0) return null;
  const hex = crypto.createHash('sha256').update(derBuffer).digest('hex').toUpperCase();
  return normalizeFingerprint(hex);
}

function fingerprintMatches(a, b) {
  const na = normalizeFingerprint(a);
  const nb = normalizeFingerprint(b);
  if (!na || !nb) return false;
  const ba = Buffer.from(na, 'utf8');
  const bb = Buffer.from(nb, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ---------------------------------------------------------------------------
// Host certificate persistence (<dataDir>/tls/)
// ---------------------------------------------------------------------------

function tlsDirectory(dataDir) {
  if (!dataDir) return null;
  return path.join(dataDir, 'tls');
}

function certPaths(dataDir) {
  const dir = tlsDirectory(dataDir);
  if (!dir) return null;
  return {
    dir,
    certPath: path.join(dir, 'host-cert.pem'),
    keyPath: path.join(dir, 'host-key.pem')
  };
}

function inspectExistingCert(certPem, keyPem) {
  try {
    const x509 = new crypto.X509Certificate(certPem);
    const priv = crypto.createPrivateKey(keyPem);
    if (!x509.checkPrivateKey(priv)) return null;
    const validToMs = Date.parse(x509.validTo);
    // Reject if already expired or expiring within 24 hours
    if (!Number.isFinite(validToMs) || validToMs <= Date.now() + 24 * 60 * 60 * 1000) return null;
    return {
      certPem,
      keyPem,
      fingerprint256: x509.fingerprint256,
      subject: x509.subject,
      validFrom: x509.validFrom,
      validTo: x509.validTo
    };
  } catch (_) {
    return null;
  }
}

/**
 * Loads the persisted host TLS certificate from <dataDir>/tls/, or generates
 * and persists a new one if missing/invalid/expired or forceRegenerate is true.
 */
function ensureHostCertificate(dataDir, { ipAddresses = [], lanAddresses = null, forceRegenerate = false } = {}) {
  const ips = Array.isArray(lanAddresses) && lanAddresses.length ? lanAddresses : ipAddresses;
  const paths = certPaths(dataDir);
  if (!paths) {
    return generateSelfSignedCert({ ipAddresses: ips });
  }

  if (!forceRegenerate && fs.existsSync(paths.certPath) && fs.existsSync(paths.keyPath)) {
    try {
      const certPem = fs.readFileSync(paths.certPath, 'utf8');
      const keyPem = fs.readFileSync(paths.keyPath, 'utf8');
      const valid = inspectExistingCert(certPem, keyPem);
      if (valid) return { ...valid, certPath: paths.certPath, keyPath: paths.keyPath };
    } catch (_) {
      // Fall through to regenerate
    }
  }

  fs.mkdirSync(paths.dir, { recursive: true });
  const generated = generateSelfSignedCert({ ipAddresses: ips });
  fs.writeFileSync(paths.certPath, generated.certPem, { encoding: 'utf8', mode: 0o644 });
  fs.writeFileSync(paths.keyPath, generated.keyPem, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(paths.keyPath, 0o600); } catch (_) { /* Windows ignores POSIX chmod */ }
  return { ...generated, certPath: paths.certPath, keyPath: paths.keyPath };
}

function readHostCertificateInfo(dataDir) {
  const paths = certPaths(dataDir);
  if (!paths || !fs.existsSync(paths.certPath) || !fs.existsSync(paths.keyPath)) return null;
  try {
    const certPem = fs.readFileSync(paths.certPath, 'utf8');
    const keyPem = fs.readFileSync(paths.keyPath, 'utf8');
    const valid = inspectExistingCert(certPem, keyPem);
    if (!valid) return null;
    return {
      fingerprint256: valid.fingerprint256,
      subject: valid.subject,
      validFrom: valid.validFrom,
      validTo: valid.validTo
    };
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Client-side Certificate Fingerprint Pinning Store (<dataDir>/tls/trusted-hosts.json)
// ---------------------------------------------------------------------------

function trustedHostsPath(dataDir) {
  const dir = tlsDirectory(dataDir);
  return dir ? path.join(dir, 'trusted-hosts.json') : null;
}

function hostPinKey(address, port) {
  return `${String(address || '').trim().toLowerCase()}:${Number(port)}`;
}

function readTrustedHosts(dataDir) {
  const file = trustedHostsPath(dataDir);
  if (!file || !fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeTrustedHosts(dataDir, map) {
  const file = trustedHostsPath(dataDir);
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(map, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

function getPinnedHost(dataDir, address, port) {
  const all = readTrustedHosts(dataDir);
  return all[hostPinKey(address, port)] || null;
}

/**
 * Checks whether ANY HTTPS pin exists for `address` (even on another port),
 * used to prevent silent HTTPS -> HTTP downgrade attacks.
 */
function hasPinnedHttpsForAddress(dataDir, address) {
  const prefix = `${String(address || '').trim().toLowerCase()}:`;
  const all = readTrustedHosts(dataDir);
  return Object.keys(all).some((k) => k.startsWith(prefix) && all[k] && all[k].fingerprint256);
}

function listPinnedHosts(dataDir) {
  return Object.values(readTrustedHosts(dataDir));
}

function pinHostFingerprint(dataDir, addressOrOpts, portArg, optsArg = {}) {
  let address = addressOrOpts;
  let port = portArg;
  let opts = optsArg || {};
  if (addressOrOpts && typeof addressOrOpts === 'object') {
    address = addressOrOpts.address;
    port = addressOrOpts.port;
    opts = addressOrOpts;
  }
  const normalized = normalizeFingerprint(opts.fingerprint256);
  if (!normalized) {
    throw new Error('Invalid SHA-256 certificate fingerprint.');
  }
  if (!address || !Number.isInteger(Number(port))) {
    throw new Error('Valid host address and port are required.');
  }
  const all = readTrustedHosts(dataDir);
  const key = hostPinKey(address, port);
  const record = {
    address: String(address).trim(),
    port: Number(port),
    fingerprint256: normalized,
    companyName: opts.companyName || opts.label || null,
    subject: opts.subject || null,
    validTo: opts.validTo || null,
    pinnedAt: new Date().toISOString()
  };
  all[key] = record;
  writeTrustedHosts(dataDir, all);
  return record;
}

function unpinHostFingerprint(dataDir, address, port) {
  const all = readTrustedHosts(dataDir);
  const key = hostPinKey(address, port);
  if (all[key]) {
    delete all[key];
    writeTrustedHosts(dataDir, all);
    return true;
  }
  return false;
}

module.exports = {
  generateSelfSignedCert,
  ensureHostCertificate,
  readHostCertificateInfo,
  normalizeFingerprint,
  fingerprintFromDer,
  fingerprintMatches,
  getPinnedHost,
  listPinnedHosts,
  hasPinnedHttpsForAddress,
  pinHostFingerprint,
  unpinHostFingerprint,
  readTrustedHosts
};
