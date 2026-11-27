'use strict';
/**
 * network-config.js — whether the JENESIS service answers on the local network.
 *
 * Default: NO. The service binds the loopback interface only, which is why the
 * accounting data has never been reachable from another machine. Two computers
 * can only exchange Messenger messages (and share one company database) when an
 * administrator or a maintenance user deliberately allows it here — the switch
 * lives in the JENESIS Network & Maintenance application.
 *
 * The choice is stored next to the database (<data>/network.json), never in the
 * installation folder, so it survives updates and is not shared between users.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const CONFIG_NAME = 'network.json';
const LOOPBACK = '127.0.0.1';
const ANY_ADDRESS = '0.0.0.0';

function networkConfigPath(dataDir) {
  return path.join(dataDir || '.', CONFIG_NAME);
}

/** Reads the configuration; anything missing or unreadable means "off". */
function readNetworkConfig(dataDir) {
  const defaults = { allowLan: false, allowInsecureHttpLan: false, tlsPort: null };
  try {
    const raw = fs.readFileSync(networkConfigPath(dataDir), 'utf8');
    const parsed = JSON.parse(raw);
    const tlsPortRaw = parsed && parsed.tlsPort !== undefined && parsed.tlsPort !== null ? Number(parsed.tlsPort) : null;
    const tlsPort = Number.isInteger(tlsPortRaw) && tlsPortRaw >= 1 && tlsPortRaw <= 65535 ? tlsPortRaw : null;
    return {
      allowLan: parsed && parsed.allowLan === true,
      allowInsecureHttpLan: parsed && parsed.allowInsecureHttpLan === true,
      tlsPort,
      updatedAt: parsed && parsed.updatedAt
    };
  } catch (_) {
    return defaults;
  }
}

/** Writes the configuration atomically (a crash must not half-write it). */
function writeNetworkConfig(dataDir, patch = {}) {
  const current = readNetworkConfig(dataDir);
  const target = networkConfigPath(dataDir);
  const temp = `${target}.tmp`;
  const nextAllowLan = patch.allowLan !== undefined ? patch.allowLan === true : current.allowLan;
  const nextInsecureHttp = patch.allowInsecureHttpLan !== undefined
    ? patch.allowInsecureHttpLan === true
    : current.allowInsecureHttpLan;
  let nextTlsPort = current.tlsPort;
  if (patch.tlsPort !== undefined) {
    if (patch.tlsPort === null || patch.tlsPort === '') nextTlsPort = null;
    else {
      const n = Number(patch.tlsPort);
      if (Number.isInteger(n) && n >= 1 && n <= 65535) nextTlsPort = n;
    }
  }
  const payload = JSON.stringify(
    {
      allowLan: nextAllowLan,
      allowInsecureHttpLan: nextInsecureHttp,
      ...(nextTlsPort ? { tlsPort: nextTlsPort } : {}),
      updatedAt: new Date().toISOString()
    },
    null,
    2
  );
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(temp, payload, 'utf8');
  fs.renameSync(temp, target);
  return readNetworkConfig(dataDir);
}

/** Computes the default HTTPS TLS port corresponding to an HTTP port. */
function defaultTlsPort(httpPort = 3000) {
  if (process.env.GENESIS_TLS_PORT) {
    const envPort = Number(process.env.GENESIS_TLS_PORT);
    if (Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535) return envPort;
  }
  const base = Number(httpPort) || 3000;
  if (base === 3000) return 3443;
  const candidate = base + 443;
  return candidate <= 65535 ? candidate : base - 443;
}

/** The address the server binds: the whole network only when it is allowed. */
function bindHost(config) {
  return config && config.allowLan ? ANY_ADDRESS : LOOPBACK;
}

/**
 * The addresses another computer can use to reach this one. Loopback is
 * excluded: those entries are useless to a colleague on the network.
 */
function lanAddresses() {
  const out = [];
  const interfaces = os.networkInterfaces() || {};
  for (const list of Object.values(interfaces)) {
    for (const net of list || []) {
      if (!net || net.family !== 'IPv4' || net.internal) continue;
      out.push(net.address);
    }
  }
  return out.sort();
}

/** The data directory the service uses (the database lives there too). */
function dataDirectoryFromEnv(env = process.env) {
  if (env.GENESIS_DATA_DIR) return env.GENESIS_DATA_DIR;
  if (env.GENESIS_DB_PATH) return path.dirname(env.GENESIS_DB_PATH);
  return null;
}

module.exports = {
  CONFIG_NAME,
  LOOPBACK,
  ANY_ADDRESS,
  networkConfigPath,
  readNetworkConfig,
  writeNetworkConfig,
  defaultTlsPort,
  bindHost,
  lanAddresses,
  dataDirectoryFromEnv
};
