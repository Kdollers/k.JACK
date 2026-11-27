import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useI18n } from '../i18n';
import {
  subscribeConnection,
  reportConnectionFailure,
  reportConnectionRestored
} from '../services/connectionMonitor';

/**
 * ConnectionBanner — Displays live host connectivity warnings & recovery
 * actions inside the signed-in interface.
 *
 * When a Client computer loses contact with the Host (offline host, cable/Wi-Fi
 * drop, stopped service, timeout), the user is warned immediately that
 * transactions are paused and not duplicated, and can reconnect once the host
 * returns without ever creating a second local database.
 */
export default function ConnectionBanner() {
  const { startupSelection, returnToStartup, triggerRefresh } = useApp();
  const { t } = useI18n();
  const [conn, setConn] = useState({ disconnected: false, code: null, error: null });
  const [checking, setChecking] = useState(false);
  const [restoredNotice, setRestoredNotice] = useState(false);

  const isClientMode = Boolean(startupSelection && startupSelection.mode === 'client');

  useEffect(() => {
    return subscribeConnection((next) => {
      setConn(next);
    });
  }, []);

  const checkNow = useCallback(async ({ manual = false } = {}) => {
    if (manual) setChecking(true);
    try {
      const res = await fetch('/api/startup/connection-status', {
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) return;
      const body = await res.json();
      if (body && body.mode === 'client') {
        if (!body.connected) {
          reportConnectionFailure({ code: body.code, error: body.error });
        } else if (conn.disconnected) {
          reportConnectionRestored();
          setRestoredNotice(true);
          triggerRefresh();
          setTimeout(() => setRestoredNotice(false), 5000);
        }
      }
    } catch (_) {
      if (isClientMode) {
        reportConnectionFailure({ code: 'HOST_DISCONNECTED' });
      }
    } finally {
      if (manual) setChecking(false);
    }
  }, [conn.disconnected, isClientMode, triggerRefresh]);

  useEffect(() => {
    if (!isClientMode) return undefined;
    const timer = setInterval(() => { checkNow({ manual: false }); }, 15000);
    return () => clearInterval(timer);
  }, [isClientMode, checkNow]);

  if (restoredNotice && !conn.disconnected) {
    return (
      <div
        data-testid="connection-restored-banner"
        className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 text-xs text-emerald-800 flex items-center justify-center gap-2"
      >
        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
        <span className="font-semibold">{t('startup.connection_restored')}</span>
      </div>
    );
  }

  if (!conn.disconnected) return null;

  const isCertChanged = conn.code === 'TLS_CERT_CHANGED';

  return (
    <div
      role="alert"
      data-testid="connection-lost-banner"
      className="bg-red-50 border-b border-red-200 px-4 py-2.5 text-xs text-red-800 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2">
        {isCertChanged ? (
          <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
        ) : (
          <WifiOff className="w-4 h-4 text-red-700 shrink-0" />
        )}
        <div>
          <span className="font-bold">
            {isCertChanged ? t('startup.tls_changed_title') : t('startup.connection_lost_title')}
          </span>{' '}
          <span>
            {isCertChanged ? t('startup.err_TLS_CERT_CHANGED') : t('startup.connection_lost_body')}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="connection-reconnect-btn"
          disabled={checking}
          onClick={() => checkNow({ manual: true })}
          className="px-3 py-1 rounded bg-white border border-red-200 text-red-700 font-semibold hover:bg-red-100 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          <span>{t('startup.reconnect_btn')}</span>
        </button>
        <button
          type="button"
          data-testid="connection-return-startup-btn"
          onClick={returnToStartup}
          className="px-3 py-1 rounded bg-rose-600 hover:opacity-90 text-white font-semibold flex items-center gap-1"
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>{t('startup.change_connection_btn')}</span>
        </button>
      </div>
    </div>
  );
}
