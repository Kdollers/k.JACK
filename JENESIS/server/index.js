const trace = (msg) => {
  if (!process.env.GENESIS_CHILD_LOG) return;
  try { require('fs').appendFileSync(process.env.GENESIS_CHILD_LOG, `${new Date().toISOString()} [trace] ${msg}\n`); } catch (_) { /* ignore */ }
};
trace('loading express');
const express = require('express');
trace('loading cors');
const cors = require('cors');
const networkConfig = require('./network-config');
const path = require('path');
trace('loading routes');
const apiRoutes = require('./routes/api');
trace('loading db module (better-sqlite3)');
const { getDb, closeDb, getActiveDbPath, switchDatabase, DB_PATH } = require('./db');
trace('modules loaded');

const { securityHeaders } = require('./security');
const { attachApplication } = require('./appScope');
const networkDiscovery = require('./network-discovery');
const startupConfig = require('./startupConfig');
const lanProxy = require('./lanProxy');
const tlsManager = require('./tlsManager');
const { createLimiter, clientIp, MINUTE } = require('./rateLimit');
const apiLimiter = createLimiter({ name: 'api', windowMs: MINUTE, max: 1200, keyFn: (req) => clientIp(req) });

const APP_NAME = 'JENESIS Business Management & Accounting Software';
const APP_VERSION = require('../package.json').version;

/**
 * Startup configuration endpoints touch local file paths, database switching,
 * backup folders, and the LAN host switch. They MUST NEVER be accessible from
 * another computer on the network — only from this local machine directly.
 */
function isLoopbackRequest(req) {
  if (req.headers && req.headers['x-jenesis-client-proxy']) return false;
  const addr = (req.socket && req.socket.remoteAddress) || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function requireLocalStartupAccess(req, res, next) {
  if (!isLoopbackRequest(req)) {
    return res.status(403).json({
      error: 'Startup database and network configuration can only be changed on the local computer.',
      code: 'LOCAL_ONLY_ENDPOINT'
    });
  }
  return next();
}

function resolveDataDir(options = {}) {
  return options.dataDir ||
    networkConfig.dataDirectoryFromEnv() ||
    (DB_PATH && DB_PATH !== ':memory:' ? path.dirname(DB_PATH) : null);
}

function currentPrimaryCompanyName() {
  try {
    const active = getActiveDbPath();
    if (!active || active === ':memory:') return null;
    const db = getDb();
    const row = db.prepare("SELECT name FROM companies WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE' ORDER BY created_at ASC LIMIT 1").get()
      || db.prepare('SELECT name FROM companies ORDER BY created_at ASC LIMIT 1').get();
    return row ? row.name : null;
  } catch (_) {
    return null;
  }
}

/**
 * Creates the Express application.
 * @param {{ distPath?: string, dataDir?: string, runtime?: object }} options
 */
function createApp(options = {}) {
  const distPath = options.distPath || process.env.GENESIS_DIST_DIR || path.join(__dirname, '..', 'dist');
  const dataDir = resolveDataDir(options);
  const runtime = options.runtime || {
    mode: 'host',
    remoteBaseUrl: null,
    remoteTarget: null,
    dataDir,
    port: Number(process.env.GENESIS_PORT || process.env.PORT || 3000),
    tlsPort: null,
    tlsActive: false,
    tlsCertificate: null,
    host: networkConfig.LOOPBACK,
    rebind: null,
    regenerateTlsCert: null
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  // Which of the four applications is calling, when it says so. Must be
  // attached before authentication so the route guard can hold it to
  // its own boundaries as well as to the user's role.
  app.use(attachApplication);
  // Global per-client limit for the API as a backstop against runaway or hostile clients.
  app.use('/api', apiLimiter.middleware);

  // Live LAN gate + HTTPS enforcement:
  // 1. Non-loopback or client-proxied traffic is refused immediately when LAN
  //    access is turned off (403 LAN_ACCESS_DISABLED).
  // 2. Non-loopback or client-proxied plain HTTP traffic is refused with
  //    426 LAN_HTTPS_REQUIRED unless the host administrator explicitly enabled
  //    legacy HTTP compatibility for isolated trusted LAN testing.
  app.use((req, res, next) => {
    const isRemoteOrClientProxy = !isLoopbackRequest(req) || req.headers['x-jenesis-client-proxy'] === '1';
    if (isRemoteOrClientProxy && runtime.dataDir) {
      const cfg = networkConfig.readNetworkConfig(runtime.dataDir);
      if (!cfg.allowLan) {
        return res.status(403).json({
          error: 'LAN access is currently stopped on this host computer.',
          code: 'LAN_ACCESS_DISABLED'
        });
      }
      const isEncrypted = Boolean(req.socket && req.socket.encrypted);
      if (!isEncrypted && !cfg.allowInsecureHttpLan) {
        const tlsPort = runtime.tlsPort || cfg.tlsPort || networkConfig.defaultTlsPort(runtime.port);
        return res.status(426).json({
          error: 'This JENESIS host requires an encrypted HTTPS (TLS) connection for LAN clients.',
          code: 'LAN_HTTPS_REQUIRED',
          tlsPort
        });
      }
    }
    return next();
  });

  // The app is served from the same origin as the API (desktop window or Vite proxy),
  // so cross-origin access is not needed. Keep CORS for the existing dev workflow only.
  app.use(cors({ origin: /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/ }));
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  // Health check: identifies this specific application so the desktop shell
  // and LAN client computers can verify they reached a genuine JENESIS service.
  // Contains no secrets, tokens, passwords, or database file paths.
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'healthy',
      application: APP_NAME,
      appId: 'genesis-accounting',
      version: APP_VERSION,
      mode: runtime.mode,
      encrypted: Boolean(req.socket && req.socket.encrypted),
      companyName: runtime.mode === 'host' ? currentPrimaryCompanyName() : null,
      timestamp: new Date().toISOString()
    });
  });

  // -------------------------------------------------------------------------
  // Startup Database Selection, Backup Destination & LAN Host/Client Controls
  // (Local machine only — remote LAN clients receive 403 LOCAL_ONLY_ENDPOINT)
  // -------------------------------------------------------------------------
  const buildStartupState = () => {
    const activeDb = getActiveDbPath();
    const cfg = startupConfig.readStartupConfig(runtime.dataDir);
    const databases = startupConfig.discoverDatabases(runtime.dataDir, activeDb);
    const activeDatabase = activeDb && activeDb !== ':memory:'
      ? startupConfig.inspectDatabase(activeDb)
      : null;
    const backup = startupConfig.resolveBackupDirectory(runtime.dataDir, activeDb);
    const netCfg = networkConfig.readNetworkConfig(runtime.dataDir);
    const addresses = networkConfig.lanAddresses();
    const port = runtime.port || Number(process.env.GENESIS_PORT || process.env.PORT || 3000);
    const tlsPort = runtime.tlsPort || netCfg.tlsPort || networkConfig.defaultTlsPort(port);
    const certInfo = runtime.tlsCertificate || (runtime.dataDir ? tlsManager.readHostCertificateInfo(runtime.dataDir) : null);
    const tlsActive = Boolean(runtime.tlsActive);
    const primaryAddress = addresses.length ? addresses[0] : null;
    const httpsUrl = netCfg.allowLan && primaryAddress ? `https://${primaryAddress}:${tlsPort}` : null;
    const httpUrl = netCfg.allowLan && netCfg.allowInsecureHttpLan && primaryAddress ? `http://${primaryAddress}:${port}` : null;
    const trustedHosts = runtime.dataDir ? tlsManager.listPinnedHosts(runtime.dataDir) : [];

    return {
      mode: runtime.mode,
      dataDirectory: runtime.dataDir,
      supportedSchemaVersion: startupConfig.MAX_SUPPORTED_SCHEMA_VERSION,
      activeDatabase,
      databases,
      backup,
      hostNetwork: {
        allowLan: netCfg.allowLan,
        allowInsecureHttpLan: Boolean(netCfg.allowInsecureHttpLan),
        bindHost: runtime.host || networkConfig.bindHost(netCfg),
        port,
        tlsPort,
        tlsActive,
        addresses,
        connectionUrl: httpsUrl || httpUrl,
        httpsConnectionUrl: httpsUrl,
        httpConnectionUrl: httpUrl,
        certificate: certInfo,
        updatedAt: netCfg.updatedAt || null
      },
      trustedHosts,
      clientConnection: runtime.mode === 'client' && runtime.remoteTarget
        ? { connected: true, target: runtime.remoteTarget }
        : { connected: false, target: null },
      lastHost: cfg.lastHost,
      lastConnectionMode: cfg.lastConnectionMode
    };
  };

  app.get('/api/startup/state', requireLocalStartupAccess, (req, res) => {
    res.json(buildStartupState());
  });

  app.post('/api/startup/databases/inspect', requireLocalStartupAccess, (req, res) => {
    const filePath = req.body && req.body.path;
    const inspection = startupConfig.inspectDatabase(filePath);
    if (inspection.valid && req.body && req.body.remember && runtime.dataDir) {
      startupConfig.registerKnownDatabase(runtime.dataDir, inspection.path, { markOpened: false });
    }
    res.status(inspection.valid ? 200 : 400).json({ inspection });
  });

  app.post('/api/startup/databases/select', requireLocalStartupAccess, (req, res) => {
    const filePath = req.body && req.body.path;
    try {
      const result = switchDatabase(filePath, { dataDir: runtime.dataDir });
      runtime.mode = 'host';
      runtime.remoteBaseUrl = null;
      runtime.remoteTarget = null;
      if (runtime.dataDir) {
        startupConfig.registerKnownDatabase(runtime.dataDir, result.path, { markOpened: true });
      }
      res.json({
        success: true,
        switched: result.switched,
        database: result.inspection,
        state: buildStartupState()
      });
    } catch (err) {
      res.status(400).json({
        error: err.message || 'The selected database cannot be opened.',
        code: err.code || 'DB_INVALID',
        inspection: err.inspection || null
      });
    }
  });

  app.post('/api/startup/databases/forget', requireLocalStartupAccess, (req, res) => {
    const filePath = req.body && req.body.path;
    if (runtime.dataDir && filePath) {
      startupConfig.forgetKnownDatabase(runtime.dataDir, filePath);
    }
    res.json({ success: true, state: buildStartupState() });
  });

  app.post('/api/startup/backup-location', requireLocalStartupAccess, (req, res) => {
    const dirPath = req.body && req.body.path;
    if (req.body && req.body.resetDefault) {
      if (runtime.dataDir) startupConfig.writeStartupConfig(runtime.dataDir, { backupDirectory: null });
      return res.json({ success: true, backup: startupConfig.resolveBackupDirectory(runtime.dataDir, getActiveDbPath()) });
    }
    const validation = startupConfig.validateBackupDirectory(dirPath, { activeDbPath: getActiveDbPath() });
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error, code: validation.code, validation });
    }
    if (runtime.dataDir) {
      startupConfig.writeStartupConfig(runtime.dataDir, { backupDirectory: validation.path });
    }
    return res.json({
      success: true,
      backup: startupConfig.resolveBackupDirectory(runtime.dataDir, getActiveDbPath())
    });
  });

  app.post('/api/startup/host/network', requireLocalStartupAccess, async (req, res) => {
    if (!runtime.dataDir) {
      return res.status(500).json({ error: 'The service has no data directory.', code: 'NO_DATA_DIR' });
    }
    const existing = networkConfig.readNetworkConfig(runtime.dataDir);
    const allowLan = Boolean(req.body && req.body.allowLan === true);
    const allowInsecureHttpLan = req.body && req.body.allowInsecureHttpLan !== undefined
      ? Boolean(req.body.allowInsecureHttpLan === true)
      : Boolean(existing.allowInsecureHttpLan);
    const requestedTlsPort = req.body && req.body.tlsPort !== undefined ? req.body.tlsPort : existing.tlsPort;

    const written = networkConfig.writeNetworkConfig(runtime.dataDir, {
      allowLan,
      allowInsecureHttpLan,
      tlsPort: requestedTlsPort
    });

    let rebound = false;
    if (typeof runtime.rebind === 'function') {
      try {
        rebound = await runtime.rebind(allowLan, {
          allowInsecureHttpLan: written.allowInsecureHttpLan,
          tlsPort: written.tlsPort
        });
      } catch (err) {
        return res.status(500).json({
          error: err.message || 'Failed to update LAN network listener.',
          code: 'LAN_BIND_FAILED'
        });
      }
    }

    const state = buildStartupState();
    return res.json({
      success: true,
      allowLan: written.allowLan,
      allowInsecureHttpLan: written.allowInsecureHttpLan,
      bindHost: state.hostNetwork.bindHost,
      port: state.hostNetwork.port,
      tlsPort: state.hostNetwork.tlsPort,
      tlsActive: state.hostNetwork.tlsActive,
      certificate: state.hostNetwork.certificate,
      addresses: state.hostNetwork.addresses,
      connectionUrl: state.hostNetwork.connectionUrl,
      httpsConnectionUrl: state.hostNetwork.httpsConnectionUrl,
      httpConnectionUrl: state.hostNetwork.httpConnectionUrl,
      rebound,
      restartRequired: !rebound,
      state
    });
  });

  app.post('/api/startup/host/tls/regenerate', requireLocalStartupAccess, async (req, res) => {
    if (!runtime.dataDir) {
      return res.status(500).json({ error: 'The service has no data directory.', code: 'NO_DATA_DIR' });
    }
    try {
      if (typeof runtime.regenerateTlsCert === 'function') {
        await runtime.regenerateTlsCert();
      } else {
        const cert = tlsManager.ensureHostCertificate(runtime.dataDir, {
          forceRegenerate: true,
          lanAddresses: networkConfig.lanAddresses()
        });
        runtime.tlsCertificate = {
          fingerprint256: cert.fingerprint256,
          subject: cert.subject,
          validFrom: cert.validFrom,
          validTo: cert.validTo,
          sans: cert.sans
        };
      }
      const state = buildStartupState();
      return res.json({
        success: true,
        certificate: state.hostNetwork.certificate,
        tlsPort: state.hostNetwork.tlsPort,
        tlsActive: state.hostNetwork.tlsActive,
        state
      });
    } catch (err) {
      return res.status(500).json({
        error: err.message || 'Failed to regenerate host TLS certificate.',
        code: 'TLS_REGENERATE_FAILED'
      });
    }
  });

  app.post('/api/startup/client/test', requireLocalStartupAccess, async (req, res) => {
    const {
      address,
      port,
      protocol,
      allowInsecureHttp,
      expectedFingerprint,
      trustCertificate,
      trustChangedCertificate
    } = req.body || {};
    const result = await lanProxy.probeHost(address, port, {
      dataDir: runtime.dataDir,
      protocol: protocol || null,
      allowInsecureHttp: allowInsecureHttp === true,
      expectedFingerprint: expectedFingerprint || null,
      trustCertificate: trustCertificate === true,
      trustChangedCertificate: trustChangedCertificate === true
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/startup/client/connect', requireLocalStartupAccess, async (req, res) => {
    const {
      address,
      port,
      protocol,
      allowInsecureHttp,
      expectedFingerprint,
      trustCertificate,
      trustChangedCertificate
    } = req.body || {};
    const probe = await lanProxy.probeHost(address, port, {
      dataDir: runtime.dataDir,
      protocol: protocol || null,
      allowInsecureHttp: allowInsecureHttp === true,
      expectedFingerprint: expectedFingerprint || null,
      trustCertificate: trustCertificate === true,
      trustChangedCertificate: trustChangedCertificate === true
    });
    if (!probe.ok) {
      return res.status(400).json(probe);
    }

    // Persist verified SHA-256 certificate pin for HTTPS hosts
    if (probe.encrypted && probe.certificate && probe.certificate.fingerprint256 && runtime.dataDir) {
      tlsManager.pinHostFingerprint(runtime.dataDir, {
        address: probe.target.address,
        port: probe.target.port,
        fingerprint256: probe.certificate.fingerprint256,
        subject: probe.certificate.subject,
        validTo: probe.certificate.validTo,
        label: (probe.hostInfo && probe.hostInfo.companyName) || probe.target.address
      });
    }

    // Critical safety rule: client mode NEVER opens or uses a local SQLite database.
    closeDb();
    runtime.mode = 'client';
    runtime.remoteBaseUrl = probe.target.baseUrl;
    runtime.remoteTarget = {
      ...probe.target,
      certificate: probe.certificate || null,
      hostInfo: probe.hostInfo
    };
    if (runtime.dataDir) {
      startupConfig.writeStartupConfig(runtime.dataDir, {
        lastConnectionMode: 'client',
        lastHost: {
          address: probe.target.address,
          port: probe.target.port,
          protocol: probe.target.protocol,
          allowInsecureHttp: !probe.encrypted
        }
      });
    }
    return res.json({
      ok: true,
      success: true,
      connected: true,
      encrypted: probe.encrypted,
      tlsProtocol: probe.tlsProtocol || null,
      certificate: probe.certificate || null,
      target: runtime.remoteTarget,
      hostInfo: probe.hostInfo,
      latencyMs: probe.latencyMs,
      state: buildStartupState()
    });
  });

  app.post('/api/startup/client/trust-host', requireLocalStartupAccess, (req, res) => {
    if (!runtime.dataDir) {
      return res.status(500).json({ error: 'The service has no data directory.', code: 'NO_DATA_DIR' });
    }
    const { address, port, fingerprint256, label } = req.body || {};
    try {
      const record = tlsManager.pinHostFingerprint(runtime.dataDir, {
        address,
        port: Number(port || 3443),
        fingerprint256,
        label: label || null
      });
      return res.json({ success: true, pinned: record, state: buildStartupState() });
    } catch (err) {
      return res.status(400).json({
        error: err.message || 'Invalid host address or certificate fingerprint.',
        code: 'TLS_PIN_INVALID'
      });
    }
  });

  app.post('/api/startup/client/unpin-host', requireLocalStartupAccess, (req, res) => {
    if (!runtime.dataDir) {
      return res.status(500).json({ error: 'The service has no data directory.', code: 'NO_DATA_DIR' });
    }
    const { address, port } = req.body || {};
    const removed = tlsManager.unpinHostFingerprint(runtime.dataDir, address, Number(port || 3443));
    return res.json({ success: true, removed, state: buildStartupState() });
  });

  app.post('/api/startup/client/disconnect', requireLocalStartupAccess, (req, res) => {
    runtime.mode = 'host';
    runtime.remoteBaseUrl = null;
    runtime.remoteTarget = null;
    if (runtime.dataDir) {
      startupConfig.writeStartupConfig(runtime.dataDir, { lastConnectionMode: 'host' });
    }
    res.json({ success: true, state: buildStartupState() });
  });

  app.get('/api/startup/connection-status', requireLocalStartupAccess, async (req, res) => {
    if (runtime.mode === 'client' && runtime.remoteTarget) {
      const probe = await lanProxy.probeHost(runtime.remoteTarget.address, runtime.remoteTarget.port, {
        timeoutMs: 3500,
        dataDir: runtime.dataDir,
        protocol: runtime.remoteTarget.protocol || 'https:',
        allowInsecureHttp: runtime.remoteTarget.protocol === 'http:'
      });
      return res.json({
        mode: 'client',
        connected: probe.ok,
        encrypted: Boolean(runtime.remoteTarget.encrypted),
        code: probe.code,
        error: probe.error,
        certChanged: Boolean(probe.certChanged),
        pinnedFingerprint: probe.pinnedFingerprint || null,
        certificate: probe.certificate || runtime.remoteTarget.certificate || null,
        target: runtime.remoteTarget,
        hostInfo: probe.hostInfo || runtime.remoteTarget.hostInfo || null,
        latencyMs: probe.latencyMs
      });
    }
    const netCfg = networkConfig.readNetworkConfig(runtime.dataDir);
    const activeDb = getActiveDbPath();
    const valid = activeDb === ':memory:' ? true : startupConfig.inspectDatabase(activeDb).valid;
    const port = runtime.port || Number(process.env.GENESIS_PORT || process.env.PORT || 3000);
    return res.json({
      mode: 'host',
      connected: valid,
      code: valid ? 'OK' : 'DB_INVALID',
      error: valid ? null : 'Active company database is unavailable.',
      allowLan: netCfg.allowLan,
      allowInsecureHttpLan: Boolean(netCfg.allowInsecureHttpLan),
      tlsActive: Boolean(runtime.tlsActive),
      tlsPort: runtime.tlsPort || netCfg.tlsPort || networkConfig.defaultTlsPort(port),
      certificate: runtime.tlsCertificate || (runtime.dataDir ? tlsManager.readHostCertificateInfo(runtime.dataDir) : null),
      port,
      addresses: networkConfig.lanAddresses(),
      companyName: currentPrimaryCompanyName()
    });
  });

  app.post('/api/startup/browse', requireLocalStartupAccess, (req, res) => {
    const targetPath = req.body && req.body.path;
    const mode = req.body && req.body.mode === 'backup' ? 'backup' : 'database';
    const listing = startupConfig.browseLocalDirectory(targetPath, { mode });
    res.status(listing.ok ? 200 : 400).json(listing);
  });

  // Client-mode reverse proxy: when connected to a LAN Host, forward all
  // authenticated /api/* traffic to the Host service without touching local SQLite.
  app.use('/api', lanProxy.createLanProxyMiddleware(() => runtime));

  app.use('/api', apiRoutes);

  app.use(express.static(distPath));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  app.get('*', (req, res) => {
    res.sendFile(path.join(distPath, 'index.html'), (err) => {
      if (err) {
        res.status(503).type('html').send(
          '<!DOCTYPE html><html><head><meta charset="utf-8"><title>JENESIS</title></head>' +
          '<body style="font-family:sans-serif;padding:40px">' +
          '<h2>JENESIS interface not built</h2>' +
          '<p>Run <code>npm run build</code> to create the frontend bundle.</p></body></html>'
        );
      }
    });
  });

  return app;
}

/**
 * Starts the local HTTP shell server and — whenever LAN hosting is enabled —
 * the built-in HTTPS (TLS 1.2+) LAN server with a persistent ECDSA P-256 host
 * certificate (SEC-1).
 *
 * Security defaults:
 *  - Local HTTP binds 127.0.0.1 only unless legacy HTTP LAN compatibility is
 *    explicitly opted into (`allowInsecureHttpLan: true`).
 *  - LAN access binds HTTPS (TLS 1.2+) on 0.0.0.0:<tlsPort> (default 3443).
 */
function startServer(options = {}) {
  const http = require('http');
  const https = require('https');
  const networkDir = resolveDataDir(options);
  const network = options.network || networkConfig.readNetworkConfig(networkDir);
  const explicitHost = options.host || process.env.GENESIS_HOST || null;
  // Local HTTP stays loopback-only unless legacy HTTP LAN is explicitly enabled
  const httpBindHost = explicitHost ||
    (network.allowLan && network.allowInsecureHttpLan ? networkConfig.ANY_ADDRESS : networkConfig.LOOPBACK);
  const port = options.port !== undefined ? Number(options.port) : Number(process.env.GENESIS_PORT || process.env.PORT || 3000);
  const explicitTlsPort = options.tlsPort !== undefined
    ? Number(options.tlsPort)
    : (process.env.GENESIS_TLS_PORT ? Number(process.env.GENESIS_TLS_PORT) : null);

  // Ensure the database is opened and migrated before accepting requests.
  trace('opening database');
  getDb();
  trace('database ready');

  const runtime = {
    mode: 'host',
    remoteBaseUrl: null,
    remoteTarget: null,
    dataDir: networkDir,
    port,
    tlsPort: null,
    tlsActive: false,
    tlsCertificate: null,
    host: network.allowLan ? networkConfig.ANY_ADDRESS : httpBindHost,
    rebind: null,
    regenerateTlsCert: null
  };

  const app = createApp({ ...options, dataDir: networkDir, runtime });

  const dataDir = networkDiscovery.registryPath ? networkDir : null;
  let beacon = null;
  let httpsServer = null;
  const companionLanServers = new Map();

  const closeHttpsServer = async () => {
    const srv = httpsServer;
    httpsServer = null;
    runtime.tlsActive = false;
    if (!srv) return;
    await new Promise((done) => {
      try {
        srv.close(() => done());
        if (typeof srv.closeIdleConnections === 'function') srv.closeIdleConnections();
      } catch (_) {
        done();
      }
    });
  };

  const resolvePreferredTlsPort = (overrideTlsPort, baseHttpPort) => {
    if (overrideTlsPort !== undefined && overrideTlsPort !== null) return Number(overrideTlsPort);
    if (explicitTlsPort !== null) return explicitTlsPort;
    if (baseHttpPort === 0) return 0; // Ephemeral test servers avoid port collisions
    return networkConfig.defaultTlsPort(baseHttpPort);
  };

  const startHttpsListener = async ({ forceRegenerate = false, tlsPortOverride = null, baseHttpPort = port } = {}) => {
    if (!networkDir) return null;
    await closeHttpsServer();
    const certData = tlsManager.ensureHostCertificate(networkDir, {
      forceRegenerate,
      lanAddresses: networkConfig.lanAddresses()
    });
    runtime.tlsCertificate = {
      fingerprint256: certData.fingerprint256,
      subject: certData.subject,
      validFrom: certData.validFrom,
      validTo: certData.validTo,
      sans: certData.sans
    };

    const tlsBindHost = options.tlsHost || networkConfig.ANY_ADDRESS;
    const preferred = resolvePreferredTlsPort(tlsPortOverride, baseHttpPort);

    const listenOn = (candidatePort) => new Promise((resListen, rejListen) => {
      const srv = https.createServer({
        key: certData.keyPem,
        cert: certData.certPem,
        minVersion: 'TLSv1.2'
      }, app);
      srv.once('error', rejListen);
      srv.listen(candidatePort, tlsBindHost, () => {
        srv.removeListener('error', rejListen);
        resListen(srv);
      });
    });

    try {
      httpsServer = await listenOn(preferred);
    } catch (err) {
      // If the preferred derived port is busy and wasn't explicitly pinned by caller, fall back to an ephemeral port.
      if (err && err.code === 'EADDRINUSE' && explicitTlsPort === null && tlsPortOverride === null && preferred !== 0) {
        httpsServer = await listenOn(0);
      } else {
        throw err;
      }
    }

    const addr = httpsServer.address();
    runtime.tlsPort = typeof addr === 'object' && addr ? addr.port : preferred;
    runtime.tlsActive = true;
    return httpsServer;
  };

  return (async () => {
    // Bind the HTTPS TLS 1.2+ listener BEFORE the local HTTP health endpoint
    // starts answering so clients never observe a startup race on Host restart.
    if (network.allowLan && networkDir) {
      try {
        await startHttpsListener({ tlsPortOverride: network.tlsPort, baseHttpPort: port });
      } catch (tlsErr) {
        closeDb();
        throw tlsErr;
      }
    }

    return new Promise((resolve, reject) => {
      const server = app.listen(port, httpBindHost, () => {
        const address = server.address();
        const actualPort = typeof address === 'object' && address ? address.port : port;
        runtime.port = actualPort;

        const startDiscoveryBeacon = () => {
          if (beacon && beacon.stop) return;
          beacon = networkDiscovery.startBeacon({
            dataDir,
            port: actualPort,
            computerId: process.env.GENESIS_COMPUTER_ID || require('os').hostname(),
            computerName: require('os').hostname(),
            version: APP_VERSION,
            isAllowed: () => (dataDir ? networkConfig.readNetworkConfig(dataDir).allowLan : false)
          });
        };

        const stopDiscoveryBeacon = () => {
          if (beacon && beacon.stop) {
            try { beacon.stop(); } catch (_) { /* ignore */ }
          }
          beacon = null;
        };

        const closeCompanionServers = async () => {
          const list = [...companionLanServers.values()];
          companionLanServers.clear();
          await Promise.all(list.map((srv) => new Promise((done) => {
            try {
              srv.close(() => done());
              if (typeof srv.closeIdleConnections === 'function') srv.closeIdleConnections();
            } catch (_) {
              done();
            }
          })));
        };

        const syncLegacyHttpCompanions = async (allowLan, allowInsecureHttpLan) => {
          if (!allowLan || !allowInsecureHttpLan) {
            await closeCompanionServers();
            return;
          }
          if (httpBindHost === networkConfig.LOOPBACK) {
            const ips = networkConfig.lanAddresses();
            for (const ip of ips) {
              if (companionLanServers.has(ip)) continue;
              try {
                const srv = http.createServer(app);
                await new Promise((resListen, rejListen) => {
                  srv.once('error', rejListen);
                  srv.listen(actualPort, ip, () => {
                    srv.removeListener('error', rejListen);
                    resListen();
                  });
                });
                companionLanServers.set(ip, srv);
              } catch (_) {
                // Interface may already be bound or unavailable in a sandboxed container.
              }
            }
          }
        };

        // Live Host LAN Start/Stop without dropping the local user's browser session.
        runtime.rebind = async (allowLan, opts = {}) => {
          const allowInsecure = Boolean(opts.allowInsecureHttpLan === true);
          if (allowLan) {
            await startHttpsListener({
              tlsPortOverride: opts.tlsPort !== undefined ? opts.tlsPort : null,
              baseHttpPort: actualPort
            });
            await syncLegacyHttpCompanions(true, allowInsecure);
            runtime.host = networkConfig.ANY_ADDRESS;
            startDiscoveryBeacon();
            return true;
          }
          stopDiscoveryBeacon();
          await closeHttpsServer();
          await closeCompanionServers();
          runtime.host = networkConfig.LOOPBACK;
          return true;
        };

        runtime.regenerateTlsCert = async () => {
          const cfg = networkDir ? networkConfig.readNetworkConfig(networkDir) : { allowLan: false };
          if (cfg.allowLan || runtime.tlsActive) {
            await startHttpsListener({
              forceRegenerate: true,
              tlsPortOverride: runtime.tlsPort,
              baseHttpPort: actualPort
            });
          } else if (networkDir) {
            const cert = tlsManager.ensureHostCertificate(networkDir, {
              forceRegenerate: true,
              lanAddresses: networkConfig.lanAddresses()
            });
            runtime.tlsCertificate = {
              fingerprint256: cert.fingerprint256,
              subject: cert.subject,
              validFrom: cert.validFrom,
              validTo: cert.validTo,
              sans: cert.sans
            };
          }
          return runtime.tlsCertificate;
        };

        // Start the beacon now if LAN access is already enabled on startup.
        startDiscoveryBeacon();

        resolve({
          server,
          get httpsServer() { return httpsServer; },
          host: httpBindHost,
          port: actualPort,
          get tlsPort() { return runtime.tlsPort; },
          beacon,
          runtime,
          close: () => new Promise((res) => {
            stopDiscoveryBeacon();
            Promise.all([closeHttpsServer(), closeCompanionServers()]).finally(() => {
              server.close(() => {
                closeDb();
                res();
              });
              // Drop idle keep-alive sockets so shutdown is not delayed.
              if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
            });
          })
        });
      });
      server.on('error', (err) => {
        closeHttpsServer().finally(() => {
          closeDb();
          reject(err);
        });
      });
    });
  })();
}

module.exports = { createApp, startServer, networkConfig, APP_NAME, APP_VERSION, DB_PATH };

if (require.main === module) {
  // Optional startup trace for the desktop shell (GENESIS_CHILD_LOG). Helps diagnose
  // why a packaged backend exits; it records progress and the exit code only.
  const childLog = (msg) => {
    if (!process.env.GENESIS_CHILD_LOG) return;
    try { require('fs').appendFileSync(process.env.GENESIS_CHILD_LOG, `${new Date().toISOString()} ${msg}\n`); } catch (_) { /* ignore */ }
  };
  childLog(`backend process started (node ${process.version}, pid ${process.pid}, port ${process.env.GENESIS_PORT || '?'})`);
  process.on('exit', (code) => childLog(`backend process exiting with code ${code}`));
  process.on('uncaughtException', (err) => { childLog(`uncaught exception: ${err && err.stack ? err.stack : err}`); process.exit(1); });
  startServer()
    .then(({ host, port, close }) => {
      childLog(`listening on http://${host}:${port}`);
      console.log(`JENESIS server running at http://${host}:${port}`);
      const shutdown = () => {
        close().then(() => process.exit(0));
      };
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
      // Electron parent asks us to stop by closing stdin / sending a message.
      if (process.send) process.on('message', (m) => { if (m === 'shutdown') shutdown(); });
    })
    .catch((err) => {
      childLog(`startup failed: ${err && err.stack ? err.stack : err}`);
      console.error('JENESIS server failed to start:', err.message);
      process.exit(1);
    });
}
