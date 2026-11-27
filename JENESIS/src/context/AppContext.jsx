import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiRequest, setSessionToken, getSessionToken, setUnauthorizedHandler } from '../services/api';
import { clearAllPendingKeys } from '../services/connectionMonitor';
import { formatMoney } from '../money';

const AppContext = createContext();
const STARTUP_CONFIRMED_KEY = 'jenesis_startup_confirmed';
const STARTUP_SELECTION_KEY = 'jenesis_startup_selection';
const COMPANY_SYNC_KEY = 'jenesis_company_sync_event';

function readSessionSelection() {
  try {
    const raw = sessionStorage.getItem(STARTUP_SELECTION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

/**
 * Authentication states:
 *  - 'startup'         : required every time JENESIS starts — database & host/client selection
 *  - 'checking'        : contacting the selected backend/host after startup confirmation
 *  - 'setup'           : no administrator exists yet (first run)
 *  - 'login'           : sign-in required
 *  - 'change-password' : signed in, but the password must be changed first
 *  - 'ready'           : signed in and usable
 *  - 'error'           : the backend could not be reached
 */
export function AppProvider({ children }) {
  const [startupConfirmed, setStartupConfirmed] = useState(() => {
    try {
      return sessionStorage.getItem(STARTUP_CONFIRMED_KEY) === '1' && Boolean(getSessionToken());
    } catch (_) {
      return false;
    }
  });
  const [startupSelection, setStartupSelection] = useState(() => readSessionSelection());
  const [authState, setAuthState] = useState(() => {
    try {
      return sessionStorage.getItem(STARTUP_CONFIRMED_KEY) === '1' && Boolean(getSessionToken())
        ? 'checking'
        : 'startup';
    } catch (_) {
      return 'startup';
    }
  });
  const [authError, setAuthError] = useState(null);
  const [currentCompany, setCurrentCompany] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [users, setUsers] = useState([]);
  const [activeView, setActiveView] = useState('dashboard');
  const [toast, setToast] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const loading = authState === 'checking';

  const showToast = (message, type = 'success') => {
    setToast({ message, type, id: Date.now() });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  const triggerRefresh = () => setRefreshKey((k) => k + 1);

  const hasPermission = useCallback((perm) => permissions.includes(perm), [permissions]);

  const applySignedIn = (me) => {
    setCurrentUser(me.user);
    setCurrentCompany(me.company || null);
    setCompanies(Array.isArray(me.companies) ? me.companies : (me.company ? [me.company] : []));
    setPermissions(me.permissions || []);
    setAuthState(me.user.must_change_password ? 'change-password' : 'ready');
  };

  const signOutLocally = useCallback((message) => {
    setSessionToken(null);
    setCurrentUser(null);
    setCurrentCompany(null);
    setCompanies([]);
    setPermissions([]);
    setUsers([]);
    setActiveView('dashboard');
    setAuthState('login');
    if (message) setAuthError(message);
  }, []);

  // Any 401 from the API returns the user to sign-in (the server is the source of truth).
  useEffect(() => {
    setUnauthorizedHandler(({ status, code }) => {
      if (code === 'PASSWORD_CHANGE_REQUIRED') {
        setAuthState('change-password');
        return;
      }
      if (code === 'COMPANY_INACTIVE') {
        signOutLocally('The active company was deactivated or archived. Please sign in again.');
        return;
      }
      if (status === 401) signOutLocally('Your session has ended. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [signOutLocally]);

  const confirmStartup = useCallback((selection) => {
    setAuthError(null);
    setStartupSelection(selection || null);
    try {
      sessionStorage.setItem(STARTUP_CONFIRMED_KEY, '1');
      if (selection) sessionStorage.setItem(STARTUP_SELECTION_KEY, JSON.stringify(selection));
      else sessionStorage.removeItem(STARTUP_SELECTION_KEY);
    } catch (_) { /* ignore */ }
    setStartupConfirmed(true);
    setAuthState('checking');
  }, []);

  const returnToStartup = useCallback(() => {
    setSessionToken(null);
    setCurrentUser(null);
    setCurrentCompany(null);
    setCompanies([]);
    setPermissions([]);
    setUsers([]);
    setActiveView('dashboard');
    setAuthError(null);
    try {
      sessionStorage.removeItem(STARTUP_CONFIRMED_KEY);
      sessionStorage.removeItem(STARTUP_SELECTION_KEY);
    } catch (_) { /* ignore */ }
    setStartupConfirmed(false);
    setAuthState('startup');
  }, []);

  // Startup: once the user confirms a validated database or LAN host on the
  // Startup Screen, decide between setup, sign-in, and the application.
  useEffect(() => {
    if (!startupConfirmed) return undefined;
    let cancelled = false;
    async function init() {
      try {
        const status = await apiRequest('/api/setup/status');
        if (cancelled) return;
        if (status.needsSetup) {
          setAuthState('setup');
          return;
        }
        if (!getSessionToken()) {
          setAuthState('login');
          return;
        }
        const me = await apiRequest('/api/auth/me');
        if (cancelled) return;
        applySignedIn(me);
      } catch (err) {
        if (cancelled) return;
        if (err.status === 401) {
          signOutLocally(null);
        } else {
          console.error('Failed to initialise the application', err);
          setAuthError(err.message);
          setAuthState('error');
        }
      }
    }
    init();
    return () => { cancelled = true; };
  }, [startupConfirmed, signOutLocally]);

  // Refresh the company and, for administrators, the user list.
  useEffect(() => {
    if (authState !== 'ready') return;
    let cancelled = false;
    (async () => {
      try {
        const me = await apiRequest('/api/auth/me');
        if (!cancelled) {
          setCurrentCompany(me.company || null);
          setCompanies(Array.isArray(me.companies) ? me.companies : (me.company ? [me.company] : []));
          setPermissions(me.permissions || []);
        }
        if ((me.permissions || []).includes('users:manage')) {
          const list = await apiRequest('/api/auth/users');
          if (!cancelled) setUsers(list);
        } else if (!cancelled) {
          setUsers([]);
        }
      } catch (err) {
        console.error('Failed to refresh application context', err);
      }
    })();
    return () => { cancelled = true; };
  }, [refreshKey, authState]);

  /**
   * Centralized synchronization.
   *
   * JENESIS Settings & Access Point changes the company record, the users, the
   * permissions and the tax rates. The other three applications may already be
   * open and signed in, in other windows, and they must not go on working from
   * a copy of those settings that is hours old.
   *
   * So every change is given a number by the service, and this window compares
   * the number it last saw with the one the service reports. When they differ
   * the window re-reads who the user is, what they may do and which company
   * they are in. That is how deactivating a user, changing a permission or
   * renaming the company takes effect here without a restart.
   *
   * Only a number crosses the wire; each application then asks for the pieces
   * it is allowed to see. Nothing is duplicated in a window.
   */
  useEffect(() => {
    if (authState !== 'ready') return undefined;
    let cancelled = false;
    let lastSeen = null;

    const check = async () => {
      try {
        const { version } = await apiRequest('/api/system/config-version');
        if (cancelled) return;
        if (lastSeen === null) { lastSeen = version; return; }
        if (version === lastSeen) return;
        lastSeen = version;
        // Something in the shared configuration changed. Re-read the session:
        // permissions, company, and then let every screen refresh itself.
        const me = await apiRequest('/api/auth/me');
        if (cancelled) return;
        setCurrentUser(me.user);
        setCurrentCompany(me.company || null);
        setCompanies(Array.isArray(me.companies) ? me.companies : (me.company ? [me.company] : []));
        setPermissions(me.permissions || []);
        if (me.user && me.user.must_change_password) setAuthState('change-password');
        triggerRefresh();
      } catch (_) {
        // A missed check is not an error the user needs to see: the next one
        // is twenty seconds away, and nothing here is the only defence — the
        // service re-reads the permissions on every single request.
      }
    };

    const onStorageSync = (ev) => {
      if (ev && ev.key === COMPANY_SYNC_KEY) {
        apiRequest('/api/auth/me')
          .then((me) => {
            if (cancelled) return;
            setCurrentUser(me.user);
            setCurrentCompany(me.company || null);
            setCompanies(Array.isArray(me.companies) ? me.companies : (me.company ? [me.company] : []));
            setPermissions(me.permissions || []);
            triggerRefresh();
          })
          .catch(() => { /* handled by unauthorizedHandler if session revoked */ });
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', onStorageSync);
    }
    const timer = setInterval(check, 20000);
    check();
    return () => {
      cancelled = true;
      clearInterval(timer);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('storage', onStorageSync);
      }
    };
  }, [authState, triggerRefresh]);

  const login = async (username, password, companyId = null) => {
    setAuthError(null);
    const chosenCompanyId = companyId || (startupSelection && startupSelection.companyId) || undefined;
    const payload = { username, password };
    if (chosenCompanyId) payload.company_id = chosenCompanyId;
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    setSessionToken(res.token);
    const me = await apiRequest('/api/auth/me');
    applySignedIn(me);
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch (_) { /* session may already be gone */ }
    signOutLocally(null);
  };

  const completeSetup = async (form) => {
    setAuthError(null);
    await apiRequest('/api/setup/initialize', { method: 'POST', body: JSON.stringify(form) });
    setAuthState('login');
  };

  const changePassword = async (currentPassword, newPassword) => {
    await apiRequest('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword })
    });
    const me = await apiRequest('/api/auth/me');
    applySignedIn(me);
  };

  const switchCompany = async (comp) => {
    const targetId = typeof comp === 'string' ? comp : (comp && comp.id);
    if (!targetId) return false;
    if (currentCompany && targetId === currentCompany.id) return true;
    const res = await apiRequest(`/api/companies/${encodeURIComponent(targetId)}/switch`, {
      method: 'POST',
      body: JSON.stringify({})
    });
    clearAllPendingKeys();
    setCurrentCompany(res.company || null);
    if (Array.isArray(res.companies)) setCompanies(res.companies);
    if (Array.isArray(res.permissions)) setPermissions(res.permissions);
    try {
      localStorage.setItem(COMPANY_SYNC_KEY, JSON.stringify({ companyId: targetId, at: Date.now() }));
    } catch (_) { /* ignore storage errors */ }
    triggerRefresh();
    return true;
  };

  const refreshCompanyContext = useCallback(async () => {
    try {
      const me = await apiRequest('/api/auth/me');
      if (me && me.company) setCurrentCompany(me.company);
      if (me && Array.isArray(me.companies)) setCompanies(me.companies);
      if (me && Array.isArray(me.permissions)) setPermissions(me.permissions);
      triggerRefresh();
      return me?.company || null;
    } catch (_) {
      return null;
    }
  }, []);

  /**
   * Every amount in JENESIS is printed through src/money.js, so the currency
   * sits beside the figure with a space — "1,400 XAF", not "XAF1,400" —
   * and respects the active company's decimal precision, symbol placement,
   * and thousands/decimal separators. Display only: stored values and
   * accounting balances are never altered.
   */
  const formatCurrency = (val) => formatMoney(val, {
    symbol: currentCompany?.currency_symbol,
    code: currentCompany?.currency_code,
    decimals: currentCompany?.currency_decimals === undefined ? 2 : currentCompany.currency_decimals,
    symbolPlacement: currentCompany?.currency_symbol_placement,
    thousandsSeparator: currentCompany?.currency_thousands_separator,
    decimalSeparator: currentCompany?.currency_decimal_separator
  });

  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    } catch {
      return dateStr;
    }
  };

  return (
    <AppContext.Provider
      value={{
        authState,
        authError,
        startupSelection,
        confirmStartup,
        returnToStartup,
        login,
        logout,
        completeSetup,
        changePassword,
        hasPermission,
        permissions,
        currentCompany,
        setCurrentCompany,
        refreshCompanyContext,
        companies,
        switchCompany,
        currentUser,
        setCurrentUser,
        users,
        activeView,
        setActiveView,
        toast,
        showToast,
        formatCurrency,
        formatDate,
        triggerRefresh,
        refreshKey,
        loading
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within an AppProvider');
  return context;
}
