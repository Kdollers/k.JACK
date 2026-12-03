/**
 * useReceiptPrinting.js — the interface's side of receipt printing & independent
 * printing profiles.
 *
 * The web interface cannot reach a printer by itself: it runs in a sandbox.
 * When JENESIS is running as a desktop application the work is done through
 * the small, explicit bridge on window.genesisDesktop, and when it is not —
 * a browser on a networked computer, say — it falls back to the browser's own
 * print dialog so printing still works, just without the OS printer list.
 *
 * The hook never changes a transaction. It renders a document and hands it
 * over. Printing twice gives two pieces of paper, not two sales.
 *
 * Layouts are stored independently per printing profile ('seller' vs 'admin')
 * in BOTH the shared backend database (/api/printing/profiles/:profileId) and,
 * when running inside Electron, the local desktop preferences file
 * (receipt-layouts.json). Saving one profile can never overwrite the other,
 * and saved printer names and preferences survive application and service
 * restarts.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../services/api';
import { isPrintingProfileId } from './receiptLayout.js';

/** The bridge the preload script exposes; absent in a plain browser. */
function bridge() {
  try {
    return typeof window !== 'undefined' && window.genesisDesktop && window.genesisDesktop.isDesktop
      ? window.genesisDesktop
      : null;
  } catch (_) {
    return null;
  }
}

function hasSession() {
  try {
    return typeof sessionStorage !== 'undefined' && Boolean(sessionStorage.getItem('genesis_session_token'));
  } catch (_) {
    return false;
  }
}

export function isDesktopPrinting() {
  return !!bridge();
}

/**
 * @param {string} appId  'seller' | 'admin' (or 'maintenance' | 'settings')
 */
export default function useReceiptPrinting(appId) {
  const [printers, setPrinters] = useState([]);
  const [printersError, setPrintersError] = useState(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refreshPrinters = useCallback(async () => {
    const b = bridge();
    if (!b || !b.listPrinters) {
      // No bridge: the browser's own dialog will be used instead.
      if (mounted.current) { setPrinters([]); setPrintersError(null); setReady(true); }
      return { printers: [], error: null };
    }
    try {
      const result = await b.listPrinters();
      const list = (result && result.printers) || [];
      if (mounted.current) {
        setPrinters(list);
        setPrintersError((result && result.error) || null);
        setReady(true);
      }
      return result;
    } catch (err) {
      if (mounted.current) {
        setPrinters([]);
        setPrintersError(err && err.message ? err.message : String(err));
        setReady(true);
      }
      return { printers: [], error: String(err) };
    }
  }, []);

  useEffect(() => { refreshPrinters(); }, [refreshPrinters]);

  /**
   * Loads the saved layout for this profile/application.
   * Reads from the shared backend printing_profiles table (when signed in) and
   * the Electron desktop store (when running on desktop), so saved settings
   * survive both application and service restarts.
   */
  const loadLayout = useCallback(async () => {
    const b = bridge();
    let desktopLayout = null;
    if (b && b.loadReceiptLayout) {
      try {
        desktopLayout = await b.loadReceiptLayout(appId);
      } catch (_) {
        desktopLayout = null;
      }
    }

    if (isPrintingProfileId(appId) && hasSession()) {
      try {
        const res = await apiRequest(`/api/printing/profiles/${encodeURIComponent(appId)}`);
        if (res && res.layout) {
          if (res.saved) {
            return {
              ...res.layout,
              // Preserve a local desktop printer name if the server profile has
              // not named a specific printer yet.
              printerName: res.layout.printerName || (desktopLayout && desktopLayout.printerName) || null
            };
          }
          // Server has no explicit override yet: honour desktop layout if saved,
          // otherwise return the profile's default layout from the server.
          return desktopLayout || res.layout;
        }
      } catch (_) {
        // Offline or unauthenticated fallback: use desktop layout if present.
      }
    }

    return desktopLayout;
  }, [appId]);

  /**
   * Saves the layout for THIS profile only.
   * Persists to the backend SQLite database (enforcing company:manage) and, in
   * desktop mode, also writes the local Electron preferences file.
   */
  const saveLayout = useCallback(async (layout) => {
    const b = bridge();
    let serverSaved = false;

    if (isPrintingProfileId(appId) && hasSession()) {
      try {
        await apiRequest(`/api/printing/profiles/${encodeURIComponent(appId)}`, {
          method: 'PUT',
          body: JSON.stringify({ layout })
        });
        serverSaved = true;
      } catch (err) {
        // An explicit authorization refusal (403) must NOT be bypassed by
        // saving locally.
        if (err && (err.status === 401 || err.status === 403)) {
          return false;
        }
      }
    }

    let desktopSaved = false;
    if (b && b.saveReceiptLayout) {
      try {
        desktopSaved = Boolean(await b.saveReceiptLayout(appId, layout));
      } catch (_) {
        desktopSaved = false;
      }
    }

    return serverSaved || desktopSaved;
  }, [appId]);

  /**
   * Resets THIS profile only back to its defaults, leaving the other profile
   * completely untouched.
   */
  const resetLayout = useCallback(async (fallbackLayout) => {
    const b = bridge();
    let serverResult = null;

    if (isPrintingProfileId(appId) && hasSession()) {
      try {
        serverResult = await apiRequest(`/api/printing/profiles/${encodeURIComponent(appId)}/reset`, {
          method: 'POST'
        });
      } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          return { ok: false, layout: null };
        }
      }
    }

    const nextLayout = (serverResult && serverResult.layout) || fallbackLayout || null;
    if (b && b.saveReceiptLayout && nextLayout) {
      try {
        await b.saveReceiptLayout(appId, nextLayout);
      } catch (_) { /* best-effort desktop sync */ }
    }

    return { ok: Boolean(serverResult || (b && b.saveReceiptLayout)), layout: nextLayout };
  }, [appId]);

  /**
   * Prints a finished receipt.
   * Returns { ok: true } or { ok: false, error } — never throws, because a
   * failed print must be reported to the user, not crash the till.
   */
  const printReceipt = useCallback(async (html, layout) => {
    const b = bridge();
    setBusy(true);
    try {
      if (b && b.printReceipt) {
        const result = await b.printReceipt({
          html,
          printerName: layout && layout.printerName ? layout.printerName : null,
          silent: true,
          copies: (layout && layout.copies) || 1
        });
        if (result && result.success) return { ok: true };
        return { ok: false, error: (result && result.error) || 'The printer did not accept the receipt.' };
      }
      // No bridge: fall back to the browser's print dialog so a receipt can
      // still be produced from any computer on the network.
      return await printViaBrowser(html);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  /** Prints a test receipt, so a printer can be checked before it is needed. */
  const printTest = useCallback(async (layout) => {
    const b = bridge();
    setBusy(true);
    try {
      if (b && b.printTestReceipt) {
        const result = await b.printTestReceipt({
          printerName: layout && layout.printerName ? layout.printerName : null,
          layout: layout || null
        });
        if (result && result.success) return { ok: true };
        return { ok: false, error: (result && result.error) || 'The test page was not printed.' };
      }
      return { ok: false, error: 'A test page needs the JENESIS desktop application.' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  return {
    ready,
    busy,
    printers,
    printersError,
    desktop: !!bridge(),
    refreshPrinters,
    loadLayout,
    saveLayout,
    resetLayout,
    printReceipt,
    printTest
  };
}

/**
 * Prints through the browser's own dialog, in a hidden frame so the document
 * on screen is not disturbed. This is the fallback for a computer that is
 * using JENESIS over the network rather than as an installed application.
 */
function printViaBrowser(html) {
  return new Promise((resolve) => {
    let frame = null;
    try {
      frame = document.createElement('iframe');
      frame.style.position = 'fixed';
      frame.style.right = '0';
      frame.style.bottom = '0';
      frame.style.width = '0';
      frame.style.height = '0';
      frame.style.border = '0';
      document.body.appendChild(frame);

      frame.onload = () => {
        try {
          frame.contentWindow.focus();
          frame.contentWindow.print();
          resolve({ ok: true, via: 'browser' });
        } catch (err) {
          resolve({ ok: false, error: err && err.message ? err.message : String(err) });
        } finally {
          // Leave the frame a moment: removing it too early cancels the dialog.
          setTimeout(() => { try { frame.remove(); } catch (_) {} }, 1000);
        }
      };
      frame.srcdoc = html;
    } catch (err) {
      try { if (frame) frame.remove(); } catch (_) {}
      resolve({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  });
}
