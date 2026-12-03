import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Database,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  Monitor,
  Network,
  Plug,
  RefreshCw,
  Server,
  ShieldCheck,
  WifiOff,
  X
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useAppMode } from '../context/AppModeContext';
import { useI18n } from '../i18n';
import JenesisLogo from './JenesisLogo';
import ThemeToggle from './ThemeToggle';

function desktopBridge() {
  if (typeof window === 'undefined') return null;
  return window.genesisDesktop || window.jenesisDesktop || null;
}

function startupErrorMessage(t, code, fallback) {
  if (code) {
    const key = `startup.err_${code}`;
    const translated = t(key, '');
    if (translated && translated !== key) return translated;
  }
  return fallback || t('errors.GENERIC', 'Something went wrong.');
}

async function localStartupCall(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  let body = null;
  try { body = await res.json(); } catch (_) { body = null; }
  return { ok: res.ok, status: res.status, body };
}

function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) < 0) return '';
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Local file/folder browser modal for non-Electron environments (and as a
 * quick path selector), backed by the local-only /api/startup/browse endpoint.
 */
function LocalBrowseModal({ mode, initialPath, onSelect, onClose, t }) {
  const [currentPath, setCurrentPath] = useState(initialPath || '');
  const [manualPath, setManualPath] = useState(initialPath || '');
  const [parentPath, setParentPath] = useState(null);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const loadDir = useCallback(async (target) => {
    setLoading(true);
    setError(null);
    try {
      const res = await localStartupCall('/api/startup/browse', {
        method: 'POST',
        body: JSON.stringify({ path: target || '', mode })
      });
      if (!res.ok || !res.body || !res.body.ok) {
        setError(startupErrorMessage(t, res.body && res.body.code, res.body && res.body.error));
        return;
      }
      setCurrentPath(res.body.currentPath);
      setManualPath(res.body.currentPath);
      setParentPath(res.body.parentPath);
      setEntries(res.body.entries || []);
    } catch (_) {
      setError(t('startup.err_HOST_DISCONNECTED'));
    } finally {
      setLoading(false);
    }
  }, [mode, t]);

  useEffect(() => {
    loadDir(initialPath || '');
  }, [initialPath, loadDir]);

  const handleManualSubmit = (e) => {
    e.preventDefault();
    const cleaned = String(manualPath || '').trim();
    if (!cleaned) return;
    if (mode === 'database' && /\.(db|sqlite|sqlite3)$/i.test(cleaned)) {
      onSelect(cleaned);
    } else {
      loadDir(cleaned);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900 p-4"
      data-testid="startup-browse-modal"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {mode === 'backup' ? t('startup.browse_backup_title') : t('startup.browse_db_title')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {mode === 'backup' ? t('startup.browse_backup_hint') : t('startup.browse_db_hint')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleManualSubmit} className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex gap-2">
          <input
            type="text"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            data-testid="startup-browse-path-input"
            placeholder={mode === 'backup' ? t('startup.backup_path_placeholder') : t('startup.db_path_placeholder')}
            className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="submit"
            data-testid="startup-browse-go-btn"
            className="px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-200 hover:bg-slate-100 text-slate-900"
          >
            {t('startup.open_path')}
          </button>
        </form>

        {error && (
          <div className="mx-5 mt-3 px-3 py-2 text-xs rounded-md bg-red-50 border border-red-200 text-red-700" role="alert">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-1">
          {parentPath && (
            <button
              type="button"
              onClick={() => loadDir(parentPath)}
              className="w-full text-left px-3 py-2 rounded-md text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-2"
            >
              <FolderOpen className="w-4 h-4 text-slate-500" />
              <span>..</span>
            </button>
          )}
          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">{t('common.loading')}</div>
          ) : entries.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">{t('startup.browse_empty')}</div>
          ) : (
            entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                onClick={() => {
                  if (entry.kind === 'directory') loadDir(entry.path);
                  else onSelect(entry.path);
                }}
                className="w-full text-left px-3 py-2 rounded-md text-xs hover:bg-slate-100 flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2 min-w-0">
                  {entry.kind === 'directory' ? (
                    <FolderOpen className="w-4 h-4 text-amber-600 shrink-0" />
                  ) : (
                    <Database className="w-4 h-4 text-blue-600 shrink-0" />
                  )}
                  <span className="truncate font-medium text-slate-900">{entry.name}</span>
                </span>
                {entry.kind === 'file' && (
                  <span className="text-[11px] text-slate-500 shrink-0">{formatBytes(entry.size)}</span>
                )}
              </button>
            ))
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 truncate">{currentPath}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            >
              {t('common.cancel')}
            </button>
            {mode === 'backup' && currentPath && (
              <button
                type="button"
                data-testid="startup-browse-choose-folder-btn"
                onClick={() => onSelect(currentPath)}
                className="px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white"
              >
                {t('startup.use_this_folder')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * StartupScreen — Displayed EVERY TIME JENESIS starts before the sign-in screen.
 *
 * Allows the user to:
 *  1. Select and validate the company database (or browse for an existing one),
 *  2. Choose and validate the backup storage location (never auto-restoring),
 *  3. Configure Host LAN sharing or connect as a Network Client to a Host IP & port,
 *  4. Confirm connection readiness before proceeding to JENESIS authentication.
 */
export default function StartupScreen() {
  const { confirmStartup } = useApp();
  const { app } = useAppMode();
  const { lang, setLang, t } = useI18n();
  const tone = app ? app.tone : 'brand';

  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState('host'); // 'host' | 'client'
  const [selectedDbPath, setSelectedDbPath] = useState('');
  const [inspection, setInspection] = useState(null);
  const [selectedCompanyId, setSelectedCompanyId] = useState('');
  const [dbBusy, setDbBusy] = useState(false);
  const [dbMessage, setDbMessage] = useState(null);
  const [customDbInput, setCustomDbInput] = useState('');

  // Backup storage destination state
  const [backupInput, setBackupInput] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState(null);

  // Host LAN toggle & TLS certificate state
  const [lanBusy, setLanBusy] = useState(false);
  const [lanStatus, setLanStatus] = useState(null);
  const [tlsRegenBusy, setTlsRegenBusy] = useState(false);
  const [fpCopied, setFpCopied] = useState(false);

  // Client connection & TLS verification state (HTTPS default)
  const [clientIp, setClientIp] = useState('');
  const [clientPort, setClientPort] = useState('3443');
  const [clientExpectedFp, setClientExpectedFp] = useState('');
  const [clientAllowInsecureHttp, setClientAllowInsecureHttp] = useState(false);
  const [clientBusy, setClientBusy] = useState('');
  const [clientProbe, setClientProbe] = useState(null);
  const [clientConnected, setClientConnected] = useState(false);

  // Local browse modal ('database' | 'backup' | null)
  const [browseMode, setBrowseMode] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const loadStartupState = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await localStartupCall('/api/startup/state');
      if (!res.ok || !res.body) {
        setLoadError(startupErrorMessage(t, res.body && res.body.code, res.body && res.body.error));
        return;
      }
      const data = res.body;
      setState(data);
      if (data.mode === 'client' && data.clientConnection && data.clientConnection.connected) {
        setMode('client');
        setClientConnected(true);
        if (data.clientConnection.target) {
          const tgt = data.clientConnection.target;
          const isHttp = tgt.protocol === 'http:';
          setClientIp(tgt.address || '');
          setClientPort(String(tgt.port || (isHttp ? 3000 : 3443)));
          setClientAllowInsecureHttp(isHttp);
          setClientProbe({
            ok: true,
            code: 'OK',
            encrypted: !isHttp,
            certificate: tgt.certificate || null,
            target: tgt,
            hostInfo: tgt.hostInfo || null
          });
        }
      } else {
        setMode('host');
        setClientConnected(false);
        if (data.lastHost && data.lastHost.address) {
          const isHttp = data.lastHost.allowInsecureHttp === true || data.lastHost.protocol === 'http:';
          setClientIp(data.lastHost.address);
          setClientPort(String(data.lastHost.port || (isHttp ? 3000 : 3443)));
          setClientAllowInsecureHttp(isHttp);
        }
      }
      if (data.activeDatabase) {
        setSelectedDbPath(data.activeDatabase.path || '');
        setInspection(data.activeDatabase);
      } else if (data.databases && data.databases.length > 0) {
        const first = data.databases[0];
        setSelectedDbPath(first.path || '');
        setInspection(first);
      }
      if (data.backup && data.backup.effectivePath) {
        setBackupInput(data.backup.configuredPath || data.backup.effectivePath);
      }
    } catch (_) {
      setLoadError(t('startup.err_HOST_DISCONNECTED'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadStartupState();
  }, [loadStartupState]);

  const inspectAndSelectCandidate = async (candidatePath, { remember = true } = {}) => {
    const cleaned = String(candidatePath || '').trim();
    if (!cleaned) return;
    setDbBusy(true);
    setDbMessage(null);
    setSelectedDbPath(cleaned);
    try {
      const res = await localStartupCall('/api/startup/databases/inspect', {
        method: 'POST',
        body: JSON.stringify({ path: cleaned, remember })
      });
      const insp = res.body && res.body.inspection ? res.body.inspection : null;
      setInspection(insp);
      if (!res.ok || !insp || !insp.valid) {
        setDbMessage({
          ok: false,
          text: startupErrorMessage(t, insp && insp.code, insp && insp.error)
        });
      } else {
        setDbMessage({
          ok: true,
          text: t('startup.db_validated_ready')
        });
        // Refresh discovered list so remembered file appears cleanly
        const refreshed = await localStartupCall('/api/startup/state');
        if (refreshed.ok && refreshed.body) setState(refreshed.body);
      }
    } catch (_) {
      setDbMessage({ ok: false, text: t('startup.err_HOST_DISCONNECTED') });
    } finally {
      setDbBusy(false);
    }
  };

  const handleBrowseDatabase = async () => {
    const bridge = desktopBridge();
    if (bridge && typeof bridge.pickDatabaseFile === 'function') {
      try {
        const chosen = await bridge.pickDatabaseFile();
        if (chosen) await inspectAndSelectCandidate(chosen, { remember: true });
      } catch (_) {
        setBrowseMode('database');
      }
      return;
    }
    setBrowseMode('database');
  };

  const saveBackupDestination = async (dirPath, { resetDefault = false } = {}) => {
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      const res = await localStartupCall('/api/startup/backup-location', {
        method: 'POST',
        body: JSON.stringify(resetDefault ? { resetDefault: true } : { path: dirPath })
      });
      if (!res.ok) {
        setBackupStatus({
          ok: false,
          text: startupErrorMessage(t, res.body && res.body.code, res.body && res.body.error)
        });
        return;
      }
      const nextBackup = res.body && res.body.backup;
      setState((prev) => (prev ? { ...prev, backup: nextBackup } : prev));
      if (nextBackup && nextBackup.effectivePath) {
        setBackupInput(nextBackup.configuredPath || nextBackup.effectivePath);
      }
      setBackupStatus({
        ok: true,
        text: resetDefault ? t('startup.backup_reset_ok') : t('startup.backup_saved_ok')
      });
    } catch (_) {
      setBackupStatus({ ok: false, text: t('startup.err_HOST_DISCONNECTED') });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleBrowseBackup = async () => {
    const bridge = desktopBridge();
    if (bridge && typeof bridge.pickBackupDirectory === 'function') {
      try {
        const chosen = await bridge.pickBackupDirectory();
        if (chosen) await saveBackupDestination(chosen);
      } catch (_) {
        setBrowseMode('backup');
      }
      return;
    }
    setBrowseMode('backup');
  };

  const handleToggleHostLan = async (allowLan, { allowInsecureHttpLan } = {}) => {
    setLanBusy(true);
    setLanStatus(null);
    try {
      const payload = { allowLan };
      if (allowInsecureHttpLan !== undefined) payload.allowInsecureHttpLan = allowInsecureHttpLan;
      const res = await localStartupCall('/api/startup/host/network', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        setLanStatus({
          ok: false,
          text: startupErrorMessage(t, res.body && res.body.code, res.body && res.body.error)
        });
        return;
      }
      if (res.body && res.body.state) setState(res.body.state);
      setLanStatus({
        ok: true,
        key: allowLan ? 'startup.lan_started' : 'startup.lan_stopped'
      });
    } catch (_) {
      setLanStatus({ ok: false, key: 'startup.err_HOST_DISCONNECTED' });
    } finally {
      setLanBusy(false);
    }
  };

  const handleRegenerateTlsCert = async () => {
    setTlsRegenBusy(true);
    setLanStatus(null);
    try {
      const res = await localStartupCall('/api/startup/host/tls/regenerate', { method: 'POST' });
      if (!res.ok) {
        setLanStatus({
          ok: false,
          text: startupErrorMessage(t, res.body && res.body.code, res.body && res.body.error)
        });
        return;
      }
      if (res.body && res.body.state) setState(res.body.state);
      setLanStatus({ ok: true, key: 'startup.tls_regenerated' });
    } catch (_) {
      setLanStatus({ ok: false, key: 'startup.err_HOST_DISCONNECTED' });
    } finally {
      setTlsRegenBusy(false);
    }
  };

  const handleCopyFingerprint = async (fp) => {
    if (!fp) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(fp);
      }
      setFpCopied(true);
      setTimeout(() => setFpCopied(false), 2000);
    } catch (_) {
      setFpCopied(false);
    }
  };

  const buildClientPayload = ({ trustCertificate = false, trustChangedCertificate = false, expectedFingerprintOverride = null } = {}) => {
    const defaultPort = clientAllowInsecureHttp ? 3000 : 3443;
    const fp = expectedFingerprintOverride !== null ? expectedFingerprintOverride : clientExpectedFp.trim();
    return {
      address: clientIp.trim(),
      port: Number(clientPort) || defaultPort,
      protocol: clientAllowInsecureHttp ? 'http:' : 'https:',
      allowInsecureHttp: clientAllowInsecureHttp,
      ...(fp ? { expectedFingerprint: fp } : {}),
      ...(trustCertificate ? { trustCertificate: true } : {}),
      ...(trustChangedCertificate ? { trustChangedCertificate: true } : {})
    };
  };

  const handleClientTest = async (opts = {}) => {
    setClientBusy('test');
    setClientProbe(null);
    try {
      const res = await localStartupCall('/api/startup/client/test', {
        method: 'POST',
        body: JSON.stringify(buildClientPayload(opts))
      });
      setClientProbe(res.body || { ok: false, code: 'HOST_UNREACHABLE' });
    } catch (_) {
      setClientProbe({ ok: false, code: 'HOST_DISCONNECTED' });
    } finally {
      setClientBusy('');
    }
  };

  const handleClientConnect = async (opts = {}) => {
    setClientBusy('connect');
    try {
      const res = await localStartupCall('/api/startup/client/connect', {
        method: 'POST',
        body: JSON.stringify(buildClientPayload(opts))
      });
      const body = res.body || { ok: false, code: 'HOST_UNREACHABLE' };
      const normalized = { ...body, ok: Boolean(body.ok || body.connected) };
      setClientProbe(normalized);
      if (res.ok && body.connected) {
        setClientConnected(true);
        if (body.state) setState(body.state);
      } else {
        setClientConnected(false);
      }
    } catch (_) {
      setClientConnected(false);
      setClientProbe({ ok: false, code: 'HOST_DISCONNECTED' });
    } finally {
      setClientBusy('');
    }
  };

  const handleClientDisconnect = async () => {
    setClientBusy('disconnect');
    try {
      const res = await localStartupCall('/api/startup/client/disconnect', { method: 'POST' });
      setClientConnected(false);
      setClientProbe(null);
      if (res.ok && res.body && res.body.state) setState(res.body.state);
    } finally {
      setClientBusy('');
    }
  };

  const handleSwitchMode = async (nextMode) => {
    setMode(nextMode);
    if (nextMode === 'host' && clientConnected) {
      await handleClientDisconnect();
    }
  };

  const canContinue = mode === 'host'
    ? Boolean(inspection && inspection.valid && selectedDbPath)
    : Boolean(clientConnected && clientProbe && clientProbe.ok);

  const handleContinue = async () => {
    if (!canContinue) return;
    if (mode === 'host') {
      setDbBusy(true);
      setDbMessage(null);
      try {
        const res = await localStartupCall('/api/startup/databases/select', {
          method: 'POST',
          body: JSON.stringify({ path: selectedDbPath })
        });
        if (!res.ok) {
          const insp = res.body && res.body.inspection ? res.body.inspection : inspection;
          setInspection(insp);
          setDbMessage({
            ok: false,
            text: startupErrorMessage(t, res.body && res.body.code, res.body && res.body.error)
          });
          return;
        }
        const activeDb = res.body && res.body.database;
        const dbActiveCompanies = (activeDb && Array.isArray(activeDb.activeCompanies) && activeDb.activeCompanies)
          || ((activeDb && Array.isArray(activeDb.companies)) ? activeDb.companies.filter((c) => !c.status || c.status === 'ACTIVE') : []);
        const chosenCompany = dbActiveCompanies.find((c) => c.id === selectedCompanyId)
          || dbActiveCompanies[0]
          || (activeDb && activeDb.primaryCompany)
          || null;
        const companyName = (chosenCompany && chosenCompany.name) ||
          (activeDb && activeDb.filename) || '';
        confirmStartup({
          mode: 'host',
          companyId: chosenCompany ? chosenCompany.id : null,
          companyName,
          databasePath: activeDb ? activeDb.path : selectedDbPath,
          backupDirectory: state && state.backup ? state.backup.effectivePath : null
        });
      } catch (_) {
        setDbMessage({ ok: false, text: t('startup.err_HOST_DISCONNECTED') });
      } finally {
        setDbBusy(false);
      }
      return;
    }

    // Client mode: connection was already verified by /api/startup/client/connect
    confirmStartup({
      mode: 'client',
      companyName: (clientProbe && clientProbe.hostInfo && clientProbe.hostInfo.companyName) || '',
      hostAddress: clientIp.trim(),
      hostPort: Number(clientPort) || (clientAllowInsecureHttp ? 3000 : 3443)
    });
  };

  const databases = (state && state.databases) || [];
  const backup = state && state.backup;
  const hostNetwork = state && state.hostNetwork;
  const activeCompanyList = (inspection && Array.isArray(inspection.activeCompanies))
    ? inspection.activeCompanies
    : ((inspection && Array.isArray(inspection.companies))
      ? inspection.companies.filter((c) => !c.status || c.status === 'ACTIVE')
      : []);
  const inactiveCompanyCount = (inspection && Array.isArray(inspection.companies))
    ? inspection.companies.filter((c) => c.status && c.status !== 'ACTIVE').length
    : 0;
  const chosenStartupCompany = activeCompanyList.find((c) => c.id === selectedCompanyId)
    || activeCompanyList[0]
    || (inspection && inspection.primaryCompany)
    || null;
  const selectedCompanyName = chosenStartupCompany
    ? chosenStartupCompany.name
    : (inspection && inspection.filename) || '';

  useEffect(() => {
    if (!activeCompanyList.length) {
      if (selectedCompanyId) setSelectedCompanyId('');
      return;
    }
    if (!activeCompanyList.some((c) => c.id === selectedCompanyId)) {
      setSelectedCompanyId(activeCompanyList[0].id);
    }
  }, [inspection, activeCompanyList.length]);

  return (
    <div className="relative min-h-screen w-screen bg-slate-900 px-4 py-8 flex items-center justify-center">
      <div className="absolute top-4 right-4 flex items-center gap-2">
        <select
          aria-label={t('auth.language', 'Language')}
          value={lang}
          onChange={(e) => setLang(e.target.value)}
          data-testid="startup-language-select"
          className="text-xs bg-slate-800 text-slate-200 border border-slate-700 rounded px-2.5 py-1.5"
        >
          <option value="en">English</option>
          <option value="fr">Français</option>
          <option value="rw">Ikinyarwanda</option>
        </select>
        <ThemeToggle variant="button" />
      </div>

      <div className="w-full max-w-4xl space-y-5">
        {/* Branding Header */}
        <div className="flex flex-col items-center text-center text-white space-y-2">
          <div className="flex items-center gap-3">
            <JenesisLogo tone={tone} size={52} />
            <div className="text-left">
              <div className="text-base font-bold tracking-wider">
                {app ? t(app.nameKey) : t('startup.brand_title')}
              </div>
              <div className="text-xs text-slate-400">
                {t('startup.subtitle')}
              </div>
            </div>
          </div>
        </div>

        {/* Main Card */}
        <div className="bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden">
          {/* Mode Selector Tabs */}
          <div className="p-5 bg-slate-50 border-b border-slate-200">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">
              {t('startup.step_mode')}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                type="button"
                data-testid="startup-mode-host"
                onClick={() => handleSwitchMode('host')}
                className={`p-4 rounded-lg border text-left transition-colors ${
                  mode === 'host'
                    ? 'bg-blue-50 border-blue-500 text-slate-900'
                    : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                  <Server className="w-4 h-4 text-blue-600" />
                  <span>{t('startup.mode_host_title')}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{t('startup.mode_host_desc')}</p>
              </button>

              <button
                type="button"
                data-testid="startup-mode-client"
                onClick={() => handleSwitchMode('client')}
                className={`p-4 rounded-lg border text-left transition-colors ${
                  mode === 'client'
                    ? 'bg-blue-50 border-blue-500 text-slate-900'
                    : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                  <Network className="w-4 h-4 text-blue-600" />
                  <span>{t('startup.mode_client_title')}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{t('startup.mode_client_desc')}</p>
              </button>
            </div>
          </div>

          {loadError && (
            <div className="mx-5 mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2" role="alert">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={loadStartupState}
                className="px-2.5 py-1 rounded bg-white border border-red-200 text-red-700 font-semibold hover:bg-red-100"
              >
                {t('auth.retry')}
              </button>
            </div>
          )}

          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500">{t('common.loading')}</div>
          ) : mode === 'host' ? (
            <div className="p-5 space-y-5">
              {/* 1. Company Database Selection */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Database className="w-4 h-4 text-blue-600" />
                      <span>{t('startup.databases_title')}</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">{t('startup.databases_desc')}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={loadStartupState}
                      className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{t('common.refresh')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="startup-browse-db-btn"
                      onClick={handleBrowseDatabase}
                      className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{t('startup.browse_db_btn')}</span>
                    </button>
                  </div>
                </div>

                {/* Available Company Databases List */}
                <div className="space-y-2" data-testid="startup-db-list">
                  {databases.length === 0 ? (
                    <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                      {t('startup.no_databases_found')}
                    </div>
                  ) : (
                    databases.map((db) => {
                      const isSelected = selectedDbPath === db.path;
                      const companyTitle = (db.primaryCompany && db.primaryCompany.name) || db.filename;
                      return (
                        <button
                          key={db.path}
                          type="button"
                          data-testid={`startup-db-item-${db.filename}`}
                          onClick={() => inspectAndSelectCandidate(db.path, { remember: false })}
                          className={`w-full p-3 rounded-lg border text-left transition-colors flex flex-wrap items-center justify-between gap-2 ${
                            isSelected
                              ? 'bg-blue-50 border-blue-500'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-slate-900 truncate">{companyTitle}</span>
                              {db.primaryCompany && db.primaryCompany.currencyCode && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-slate-100 text-slate-700">
                                  {db.primaryCompany.currencyCode}
                                </span>
                              )}
                              {db.valid ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-100 text-emerald-700">
                                  {t('startup.schema_badge', { version: db.schemaVersion })}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-red-100 text-red-700">
                                  {t('startup.invalid_badge')}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">{db.path}</div>
                          </div>
                          <div className="text-[11px] text-slate-500 shrink-0">
                            {db.size ? formatBytes(db.size) : ''}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Direct path validation form (non-technical fallback + quick paste) */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (customDbInput.trim()) inspectAndSelectCandidate(customDbInput.trim(), { remember: true });
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    value={customDbInput}
                    onChange={(e) => setCustomDbInput(e.target.value)}
                    data-testid="startup-db-path-input"
                    placeholder={t('startup.db_path_placeholder')}
                    className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={dbBusy || !customDbInput.trim()}
                    data-testid="startup-db-validate-btn"
                    className="px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800"
                  >
                    {t('startup.validate_db_btn')}
                  </button>
                </form>

                {/* Selected Company / Validation Feedback */}
                {inspection && (
                  <div
                    data-testid="startup-selected-company"
                    className={`p-3.5 rounded-lg border text-xs space-y-1 ${
                      inspection.valid
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold">
                      {inspection.valid ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                      )}
                      <span>
                        {inspection.valid
                          ? t('startup.selected_company_label', { company: selectedCompanyName })
                          : t('startup.db_validation_failed')}
                      </span>
                    </div>
                    {inspection.valid ? (
                      <div className="text-[11px] text-slate-700 space-y-1.5 pl-6">
                        <div>{t('startup.schema_status_ok', { version: inspection.schemaVersion, supported: inspection.supportedVersion })}</div>
                        {activeCompanyList.length > 1 && (
                          <div className="pt-1">
                            <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                              {t('companies.startup_select_company')}
                            </label>
                            <select
                              data-testid="startup-company-select"
                              value={chosenStartupCompany ? chosenStartupCompany.id : ''}
                              onChange={(e) => setSelectedCompanyId(e.target.value)}
                              className="w-full max-w-md px-2.5 py-1.5 text-xs border border-emerald-300 rounded-md bg-white text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                              {activeCompanyList.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name} ({c.code} · {c.currencyCode || 'USD'})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {inactiveCompanyCount > 0 && (
                          <div className="text-[11px] text-slate-600">
                            {t('companies.startup_inactive_note', { count: inactiveCompanyCount })}
                          </div>
                        )}
                        {inspection.needsMigration && (
                          <div className="text-amber-700 font-medium">{t('startup.migration_notice')}</div>
                        )}
                        <div className="truncate text-slate-500">{inspection.path}</div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-red-700 pl-6" role="alert">
                        {startupErrorMessage(t, inspection.code, inspection.error)}
                      </div>
                    )}
                  </div>
                )}

                {dbMessage && !dbMessage.ok && (!inspection || inspection.valid) && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" role="alert">
                    {dbMessage.text}
                  </div>
                )}
              </div>

              {/* 2. Backup Storage Location & 3. Host LAN Sharing */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
                {/* Backup Destination */}
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-2.5" data-testid="startup-backup-panel">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <HardDrive className="w-4 h-4 text-blue-600" />
                      <span>{t('startup.backup_title')}</span>
                    </h3>
                    {backup && backup.validation && (
                      <span
                        data-testid="startup-backup-status-badge"
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          backup.validation.valid
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {backup.validation.valid ? t('startup.backup_writable') : t('startup.backup_not_writable')}
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-600 break-all bg-white border border-slate-200 rounded px-2.5 py-1.5" data-testid="startup-backup-path">
                    {(backup && (backup.configuredPath || backup.effectivePath)) || t('startup.backup_not_set')}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (backupInput.trim()) saveBackupDestination(backupInput.trim());
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      value={backupInput}
                      onChange={(e) => setBackupInput(e.target.value)}
                      data-testid="startup-backup-path-input"
                      placeholder={t('startup.backup_path_placeholder')}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={backupBusy || !backupInput.trim()}
                      data-testid="startup-backup-save-btn"
                      className="px-2.5 py-1.5 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
                    >
                      {t('common.save')}
                    </button>
                  </form>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="startup-browse-backup-btn"
                      onClick={handleBrowseBackup}
                      disabled={backupBusy}
                      className="px-2.5 py-1 text-xs font-semibold rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 flex items-center gap-1"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{t('startup.change_backup_folder')}</span>
                    </button>
                    {backup && backup.isCustom && (
                      <button
                        type="button"
                        onClick={() => saveBackupDestination('', { resetDefault: true })}
                        disabled={backupBusy}
                        className="px-2.5 py-1 text-xs font-semibold rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-600"
                      >
                        {t('startup.use_default_backup')}
                      </button>
                    )}
                  </div>

                  {backupStatus && (
                    <div
                      data-testid="startup-backup-feedback"
                      className={`text-[11px] px-2.5 py-1.5 rounded border ${
                        backupStatus.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      {backupStatus.text}
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500">{t('startup.backup_safety_note')}</p>
                </div>

                {/* LAN Host Sharing (Encrypted HTTPS by default) */}
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-2.5" data-testid="startup-host-network-panel">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      {hostNetwork && hostNetwork.allowLan ? (
                        <Lock className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <WifiOff className="w-4 h-4 text-slate-500" />
                      )}
                      <span>{t('startup.host_lan_title')}</span>
                    </h3>
                    <span
                      data-testid="startup-lan-status-badge"
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        hostNetwork && hostNetwork.allowLan
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {hostNetwork && hostNetwork.allowLan
                        ? (hostNetwork.tlsActive ? t('startup.lan_https_active') : t('startup.lan_active'))
                        : t('startup.lan_local_only')}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-600">{t('startup.host_lan_desc')}</p>

                  {hostNetwork && (
                    <div className="bg-white border border-slate-200 rounded px-2.5 py-2 text-[11px] space-y-1.5" data-testid="startup-lan-address">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">{t('startup.lan_ip_label')}</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {hostNetwork.addresses && hostNetwork.addresses.length > 0
                            ? hostNetwork.addresses.join(', ')
                            : '127.0.0.1'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">{t('startup.lan_https_port_label')}</span>
                        <span className="font-mono font-semibold text-emerald-700" data-testid="startup-lan-tls-port">
                          {hostNetwork.tlsPort || 3443}
                        </span>
                      </div>
                      {hostNetwork.certificate && hostNetwork.certificate.fingerprint256 && (
                        <div className="pt-1.5 border-t border-slate-200 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-500 font-semibold flex items-center gap-1">
                              <KeyRound className="w-3 h-3 text-emerald-600" />
                              <span>{t('startup.tls_fingerprint_label')}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyFingerprint(hostNetwork.certificate.fingerprint256)}
                              data-testid="startup-copy-fingerprint-btn"
                              className="px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center gap-1"
                            >
                              <Copy className="w-3 h-3" />
                              <span>{fpCopied ? t('startup.copied') : t('startup.copy_btn')}</span>
                            </button>
                          </div>
                          <div
                            data-testid="startup-host-fingerprint"
                            className="font-mono text-[10px] break-all bg-slate-50 border border-slate-200 rounded px-2 py-1 text-slate-800 select-all"
                          >
                            {hostNetwork.certificate.fingerprint256}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="startup-lan-toggle"
                      disabled={lanBusy}
                      onClick={() => handleToggleHostLan(!(hostNetwork && hostNetwork.allowLan))}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md text-white disabled:opacity-50 ${
                        hostNetwork && hostNetwork.allowLan
                          ? 'bg-amber-600 hover:opacity-90'
                          : 'bg-blue-600 hover:bg-blue-700'
                      }`}
                    >
                      {hostNetwork && hostNetwork.allowLan
                        ? t('startup.stop_lan_btn')
                        : t('startup.start_lan_btn')}
                    </button>

                    {hostNetwork && hostNetwork.certificate && (
                      <button
                        type="button"
                        data-testid="startup-tls-regenerate-btn"
                        disabled={tlsRegenBusy || lanBusy}
                        onClick={handleRegenerateTlsCert}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 flex items-center gap-1"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${tlsRegenBusy ? 'animate-spin' : ''}`} />
                        <span>{t('startup.tls_regenerate_btn')}</span>
                      </button>
                    )}
                  </div>

                  {hostNetwork && hostNetwork.allowLan && (
                    <label className="flex items-start gap-2 text-[11px] text-slate-600 pt-1 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="startup-host-legacy-http"
                        checked={Boolean(hostNetwork.allowInsecureHttpLan)}
                        disabled={lanBusy}
                        onChange={(e) => handleToggleHostLan(true, { allowInsecureHttpLan: e.target.checked })}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <span>{t('startup.host_legacy_http_optin')}</span>
                    </label>
                  )}

                  {lanStatus && (
                    <div
                      className={`text-[11px] px-2.5 py-1.5 rounded border ${
                        lanStatus.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      {lanStatus.key ? t(lanStatus.key) : lanStatus.text}
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{t('startup.host_security_note')}</span>
                  </p>
                </div>
              </div>
            </div>
          ) : (
            /* Network Client Mode (Encrypted HTTPS + SHA-256 Certificate Pinning) */
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Monitor className="w-4 h-4 text-blue-600" />
                    <span>{t('startup.client_connect_title')}</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">{t('startup.client_connect_desc')}</p>
                </div>
                <span
                  data-testid="startup-client-protocol-badge"
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1 shrink-0 ${
                    clientAllowInsecureHttp
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  <Lock className="w-3 h-3" />
                  <span>{clientAllowInsecureHttp ? t('startup.protocol_legacy_http') : t('startup.protocol_https_encrypted')}</span>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">{t('startup.host_ip_input')}</span>
                  <input
                    type="text"
                    value={clientIp}
                    onChange={(e) => {
                      setClientIp(e.target.value);
                      if (clientConnected) setClientConnected(false);
                    }}
                    data-testid="startup-client-ip"
                    placeholder="192.168.1.10"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    {clientAllowInsecureHttp ? t('startup.host_port_input') : t('startup.host_https_port_input')}
                  </span>
                  <input
                    type="number"
                    min="1"
                    max="65535"
                    value={clientPort}
                    onChange={(e) => {
                      setClientPort(e.target.value);
                      if (clientConnected) setClientConnected(false);
                    }}
                    data-testid="startup-client-port"
                    placeholder={clientAllowInsecureHttp ? '3000' : '3443'}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </label>
              </div>

              {!clientAllowInsecureHttp && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{t('startup.client_fingerprint_input')}</span>
                  </span>
                  <input
                    type="text"
                    value={clientExpectedFp}
                    onChange={(e) => setClientExpectedFp(e.target.value)}
                    data-testid="startup-client-fingerprint"
                    placeholder={t('startup.client_fingerprint_placeholder')}
                    className="w-full px-3 py-2 font-mono text-xs border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[11px] text-slate-500 block">{t('startup.client_fingerprint_hint')}</span>
                </label>
              )}

              <label className="flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="startup-client-legacy-http"
                  checked={clientAllowInsecureHttp}
                  onChange={(e) => {
                    const nextHttp = e.target.checked;
                    setClientAllowInsecureHttp(nextHttp);
                    setClientProbe(null);
                    if (clientConnected) setClientConnected(false);
                    if (nextHttp && clientPort === '3443') setClientPort('3000');
                    if (!nextHttp && clientPort === '3000') setClientPort('3443');
                  }}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span>{t('startup.client_legacy_http_optin')}</span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="startup-client-test-btn"
                  disabled={Boolean(clientBusy) || !clientIp.trim()}
                  onClick={() => handleClientTest()}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${clientBusy === 'test' ? 'animate-spin' : ''}`} />
                  <span>{t('startup.test_connection_btn')}</span>
                </button>

                <button
                  type="button"
                  data-testid="startup-client-connect-btn"
                  disabled={Boolean(clientBusy) || !clientIp.trim()}
                  onClick={() => handleClientConnect()}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center gap-1.5"
                >
                  <Plug className="w-3.5 h-3.5" />
                  <span>{clientConnected ? t('startup.reconnect_btn') : t('startup.connect_host_btn')}</span>
                </button>

                {clientConnected && (
                  <button
                    type="button"
                    data-testid="startup-client-disconnect-btn"
                    disabled={Boolean(clientBusy)}
                    onClick={handleClientDisconnect}
                    className="px-3.5 py-2 text-xs font-semibold rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                  >
                    {t('startup.disconnect_btn')}
                  </button>
                )}
              </div>

              {/* First-time TLS Certificate Trust Confirmation (TOFU) */}
              {clientProbe && !clientProbe.ok && clientProbe.code === 'TLS_UNTRUSTED_CERT' && clientProbe.certificate && (
                <div
                  data-testid="startup-tls-tofu-panel"
                  className="p-4 rounded-lg border border-amber-200 bg-amber-50 text-xs space-y-2.5"
                >
                  <div className="flex items-center gap-2 font-bold text-amber-900">
                    <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>{t('startup.tls_verify_title')}</span>
                  </div>
                  <p className="text-[11px] text-amber-900">{t('startup.tls_verify_desc')}</p>
                  <div className="bg-white border border-amber-200 rounded p-2.5 space-y-1">
                    <div className="text-[10px] font-semibold text-slate-500">{t('startup.tls_presented_fingerprint')}</div>
                    <div className="font-mono text-[11px] break-all text-slate-900 select-all" data-testid="startup-tls-presented-fp">
                      {clientProbe.certificate.fingerprint256}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="startup-tls-trust-btn"
                      disabled={Boolean(clientBusy)}
                      onClick={() => handleClientConnect({
                        trustCertificate: true,
                        expectedFingerprintOverride: clientProbe.certificate.fingerprint256
                      })}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 hover:opacity-90 disabled:opacity-50 text-white flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{t('startup.tls_trust_connect_btn')}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Security Warning: Previously Pinned Host Certificate Changed! */}
              {clientProbe && !clientProbe.ok && clientProbe.code === 'TLS_CERT_CHANGED' && clientProbe.certificate && (
                <div
                  data-testid="startup-tls-changed-panel"
                  className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs space-y-2.5"
                  role="alert"
                >
                  <div className="flex items-center gap-2 font-bold text-red-900">
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                    <span>{t('startup.tls_changed_title')}</span>
                  </div>
                  <p className="text-[11px] text-red-800">{t('startup.tls_changed_desc')}</p>
                  <div className="bg-white border border-red-200 rounded p-2.5 space-y-2">
                    <div>
                      <div className="text-[10px] font-semibold text-slate-500">{t('startup.tls_previous_fingerprint')}</div>
                      <div className="font-mono text-[10px] break-all text-slate-700">{clientProbe.pinnedFingerprint}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold text-red-700">{t('startup.tls_new_fingerprint')}</div>
                      <div className="font-mono text-[10px] break-all text-red-900 select-all" data-testid="startup-tls-new-fp">
                        {clientProbe.certificate.fingerprint256}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="startup-tls-trust-changed-btn"
                      disabled={Boolean(clientBusy)}
                      onClick={() => handleClientConnect({
                        trustChangedCertificate: true,
                        expectedFingerprintOverride: clientProbe.certificate.fingerprint256
                      })}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-rose-600 hover:opacity-90 disabled:opacity-50 text-white"
                    >
                      {t('startup.tls_accept_changed_btn')}
                    </button>
                  </div>
                </div>
              )}

              {clientProbe && clientProbe.code !== 'TLS_UNTRUSTED_CERT' && clientProbe.code !== 'TLS_CERT_CHANGED' && (
                <div
                  data-testid="startup-client-status"
                  className={`p-3.5 rounded-lg border text-xs space-y-1 ${
                    clientProbe.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    {clientProbe.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                    )}
                    <span>
                      {clientProbe.ok
                        ? (clientConnected ? t('startup.client_connected_ok') : t('startup.client_test_ok'))
                        : t('startup.client_test_failed')}
                    </span>
                  </div>
                  {clientProbe.ok ? (
                    <div className="text-[11px] text-slate-700 pl-6 space-y-0.5">
                      {clientProbe.hostInfo && clientProbe.hostInfo.companyName && (
                        <div>{t('startup.host_company_label', { company: clientProbe.hostInfo.companyName })}</div>
                      )}
                      {clientProbe.target && (
                        <div>{clientProbe.target.baseUrl}{clientProbe.latencyMs !== undefined ? ` (${clientProbe.latencyMs} ms)` : ''}</div>
                      )}
                      {clientProbe.encrypted && clientProbe.certificate && (
                        <div className="text-emerald-700 font-medium">
                          {t('startup.tls_verified_summary', { protocol: clientProbe.tlsProtocol || 'TLS 1.2+' })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-red-700 pl-6" role="alert">
                      {startupErrorMessage(t, clientProbe.code, clientProbe.error)}
                    </div>
                  )}
                </div>
              )}

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <span>{t('startup.client_safety_note')}</span>
              </div>
            </div>
          )}

          {/* Footer: Connection Status Indicator + Continue Button */}
          <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs" data-testid="startup-connection-indicator">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  canContinue ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="font-semibold text-slate-800">
                {canContinue
                  ? (mode === 'host'
                    ? t('startup.status_ready_host', { company: selectedCompanyName })
                    : t('startup.status_ready_client', { address: `${clientIp.trim()}:${clientPort}` }))
                  : (mode === 'host'
                    ? t('startup.status_need_valid_db')
                    : t('startup.status_need_client_connect'))}
              </span>
            </div>

            <button
              type="button"
              data-testid="startup-continue-btn"
              disabled={!canContinue || dbBusy || Boolean(clientBusy)}
              onClick={handleContinue}
              className="px-5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-2"
            >
              <span>{t('startup.continue_btn')}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {browseMode && (
        <LocalBrowseModal
          mode={browseMode}
          initialPath={
            browseMode === 'backup'
              ? (backup && (backup.configuredPath || backup.effectivePath)) || (state && state.dataDirectory) || ''
              : (state && state.dataDirectory) || ''
          }
          onClose={() => setBrowseMode(null)}
          onSelect={async (pickedPath) => {
            const currentBrowse = browseMode;
            setBrowseMode(null);
            if (currentBrowse === 'backup') {
              await saveBackupDestination(pickedPath);
            } else {
              await inspectAndSelectCandidate(pickedPath, { remember: true });
            }
          }}
          t={t}
        />
      )}
    </div>
  );
}
