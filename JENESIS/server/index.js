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
    const row = getDb().prepare('SELECT name FROM companies ORDER BY created_at ASC LIMIT 1').get();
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
    host: networkConfig.LOOPBACK,
    rebind: null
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

  // Live LAN gate: if the server booted on 0.0.0.0 and an administrator later
  // stops LAN access without restarting, non-loopback clients are refused
  // immediately instead of waiting for a restart.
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
    }
    return next();
  });

  // The app is served from the same origin as the API (desktop window or Vite proxy),
  // so cross-origin access is not needed. Keep CORS for the existing dev workflow only.
  app.use(cors({ origin: /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/ }));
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
    return {
      mode: runtime.mode,
      dataDirectory: runtime.dataDir,
      supportedSchemaVersion: startupConfig.MAX_SUPPORTED_SCHEMA_VERSION,
      activeDatabase,
      databases,
      backup,
      hostNetwork: {
        allowLan: netCfg.allowLan,
        bindHost: runtime.host || networkConfig.bindHost(netCfg),
        port,
        addresses,
        connectionUrl: netCfg.allowLan && addresses.length ? `http://${addresses[0]}:${port}` : null,
        updatedAt: netCfg.updatedAt || null
      },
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
    const allowLan = Boolean(req.body && req.body.allowLan === true);
    const written = networkConfig.writeNetworkConfig(runtime.dataDir, { allowLan });
    const targetBind = networkConfig.bindHost(written);
    let rebound = false;
    if (typeof runtime.rebind === 'function') {
      try {
        rebound = await runtime.rebind(allowLan);
      } catch (err) {
        return res.status(500).json({
          error: err.message || 'Failed to update LAN network listener.',
          code: 'LAN_BIND_FAILED'
        });
      }
    }
    const addresses = networkConfig.lanAddresses();
    const port = runtime.port || Number(process.env.GENESIS_PORT || process.env.PORT || 3000);
    return res.json({
      success: true,
      allowLan: written.allowLan,
      bindHost: runtime.host || targetBind,
      port,
      addresses,
      connectionUrl: written.allowLan && addresses.length ? `http://${addresses[0]}:${port}` : null,
      rebound,
      restartRequired: !rebound,
      state: buildStartupState()
    });
  });

  app.post('/api/startup/client/test', requireLocalStartupAccess, async (req, res) => {
    const { address, port } = req.body || {};
    const result = await lanProxy.probeHost(address, port);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/startup/client/connect', requireLocalStartupAccess, async (req, res) => {
    const { address, port } = req.body || {};
    const probe = await lanProxy.probeHost(address, port);
    if (!probe.ok) {
      return res.status(400).json(probe);
    }
    // Critical safety rule: client mode NEVER opens or uses a local SQLite database.
    closeDb();
    runtime.mode = 'client';
    runtime.remoteBaseUrl = probe.target.baseUrl;
    runtime.remoteTarget = {
      ...probe.target,
      hostInfo: probe.hostInfo
    };
    if (runtime.dataDir) {
      startupConfig.writeStartupConfig(runtime.dataDir, {
        lastConnectionMode: 'client',
        lastHost: { address: probe.target.address, port: probe.target.port }
      });
    }
    return res.json({
      ok: true,
      success: true,
      connected: true,
      target: runtime.remoteTarget,
      hostInfo: probe.hostInfo,
      latencyMs: probe.latencyMs,
      state: buildStartupState()
    });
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
      const probe = await lanProxy.probeHost(runtime.remoteTarget.address, runtime.remoteTarget.port, { timeoutMs: 3500 });
      return res.json({
        mode: 'client',
        connected: probe.ok,
        code: probe.code,
        error: probe.error,
        target: runtime.remoteTarget,
        hostInfo: probe.hostInfo || runtime.remoteTarget.hostInfo || null,
        latencyMs: probe.latencyMs
      });
    }
    const netCfg = networkConfig.readNetworkConfig(runtime.dataDir);
    const activeDb = getActiveDbPath();
    const valid = activeDb === ':memory:' ? true : startupConfig.inspectDatabase(activeDb).valid;
    return res.json({
      mode: 'host',
      connected: valid,
      code: valid ? 'OK' : 'DB_INVALID',
      error: valid ? null : 'Active company database is unavailable.',
      allowLan: netCfg.allowLan,
      port: runtime.port || Number(process.env.GENESIS_PORT || process.env.PORT || 3000),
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
 * Starts the HTTP server.
 *
 * Binds the loopback interface by default: the accounting service is not
 * reachable from the network unless an administrator or a maintenance user
 * turned on "allow other computers to connect" in JENESIS Network & Maintenance, which is
 * recorded next to the database (server/network-config.js).
 *
 * @returns {Promise<{ server: import('http').Server, port: number, host: string, close: () => Promise<void> }>}
 */
function startServer(options = {}) {
  const http = require('http');
  const networkDir = resolveDataDir(options);
  const network = options.network || networkConfig.readNetworkConfig(networkDir);
  const host = options.host || process.env.GENESIS_HOST || networkConfig.bindHost(network);
  const port = options.port !== undefined ? Number(options.port) : Number(process.env.GENESIS_PORT || process.env.PORT || 3000);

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
    host,
    rebind: null
  };

  const app = createApp({ ...options, dataDir: networkDir, runtime });

  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      runtime.port = actualPort;

      const dataDir = networkDiscovery.registryPath ? networkDir : null;
      let beacon = null;
      const companionLanServers = new Map();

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

      // Live Host LAN Start/Stop without dropping the local user's browser session.
      runtime.rebind = async (allowLan) => {
        if (allowLan) {
          if (host === networkConfig.LOOPBACK) {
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
          runtime.host = networkConfig.ANY_ADDRESS;
          startDiscoveryBeacon();
          return true;
        }
        stopDiscoveryBeacon();
        await closeCompanionServers();
        runtime.host = networkConfig.LOOPBACK;
        return true;
      };

      // Start the beacon now if LAN access is already enabled on startup.
      startDiscoveryBeacon();

      resolve({
        server,
        host,
        port: actualPort,
        beacon,
        runtime,
        close: () => new Promise((res) => {
          stopDiscoveryBeacon();
          closeCompanionServers().finally(() => {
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
      closeDb();
      reject(err);
    });
  });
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
