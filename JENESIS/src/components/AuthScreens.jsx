import React, { useState } from 'react';
import { Lock, ShieldCheck, RefreshCw } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useI18n } from '../i18n';
import ThemeToggle from './ThemeToggle';
import JenesisLogo from './JenesisLogo';
import { useAppMode } from '../context/AppModeContext';

const inputClass =
  'w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white';

export function errorText(err, t) {
  if (!err) return '';
  if (err.code) {
    const translated = t(`errors.${err.code}`, '');
    if (translated && translated !== `errors.${err.code}`) return translated;
  }
  return err.message || t('errors.GENERIC', 'Something went wrong.');
}

function Shell({ title, intro, children }) {
  const { lang, setLang, t } = useI18n();
  // The sign-in screen belongs to the application that was opened: its logo,
  // its colour and its name.
  const { app } = useAppMode();
  const tone = app ? app.tone : 'brand';
  return (
    <div className="relative min-h-screen w-screen flex items-center justify-center bg-slate-900 p-4">
      {/* Appearance switch: the sign-in screens use the same theme manager. */}
      <div className="absolute top-4 right-4">
        <ThemeToggle variant="button" />
      </div>
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center space-x-3 mb-6 text-white">
          <JenesisLogo tone={tone} size={48} />
          <div>
            <div className="text-sm font-bold tracking-wider">
              {app ? t(app.nameKey) : 'JENESIS ERP & ACCOUNTING'}
            </div>
            <div className="text-xs text-slate-400">{t('auth.app_tagline', 'Business accounting & management')}</div>
          </div>
        </div>
        <div className="bg-white rounded-xl shadow-xl p-6 space-y-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Lock className="w-4 h-4 j-text" /> {title}
            </h1>
            {intro && <p className="text-xs text-slate-500 mt-1">{intro}</p>}
          </div>
          {children}
        </div>
        <div className="mt-4 flex justify-center">
          <select
            aria-label={t('auth.language', 'Language')}
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            className="text-xs bg-slate-800 text-slate-200 border border-slate-700 rounded px-2 py-1"
          >
            <option value="en">English</option>
            <option value="fr">Français</option>
            <option value="rw">Ikinyarwanda</option>
          </select>
        </div>
      </div>
    </div>
  );
}

function ErrorBox({ message }) {
  if (!message) return null;
  return (
    <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
      {message}
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-slate-700">{label}</span>
      {children}
    </label>
  );
}

export function LoginScreen() {
  const { login, authError, startupSelection, returnToStartup } = useApp();
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
      setPassword('');
    }
  };

  return (
    <Shell title={t('auth.login_title', 'Sign in')} intro={t('auth.login_intro', 'Enter your JENESIS username and password.')}>
      {startupSelection && (
        <div
          data-testid="login-connection-summary"
          className="text-xs rounded-md bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between gap-2"
        >
          <span className="truncate text-slate-700 font-medium">
            {startupSelection.mode === 'client'
              ? t('startup.login_banner_client', { address: `${startupSelection.hostAddress}:${startupSelection.hostPort}` })
              : t('startup.login_banner_host', { company: startupSelection.companyName || 'JENESIS' })}
          </span>
          {typeof returnToStartup === 'function' && (
            <button
              type="button"
              data-testid="login-change-db-btn"
              onClick={returnToStartup}
              className="text-blue-700 hover:underline font-semibold shrink-0"
            >
              {t('startup.change_btn')}
            </button>
          )}
        </div>
      )}
      <form onSubmit={submit} className="space-y-3">
        <ErrorBox message={error || authError} />
        <Field label={t('auth.username', 'Username')}>
          <input className={inputClass} autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </Field>
        <Field label={t('auth.password', 'Password')}>
          <input className={inputClass} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <button type="submit" disabled={busy} className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold py-2 rounded-md">
          {busy ? t('auth.signing_in', 'Signing in…') : t('auth.sign_in', 'Sign in')}
        </button>
      </form>
      {!startupSelection && typeof returnToStartup === 'function' && (
        <div className="pt-1 text-center">
          <button
            type="button"
            data-testid="login-change-db-btn"
            onClick={returnToStartup}
            className="text-xs text-blue-700 hover:underline font-semibold"
          >
            {t('startup.change_db_connection')}
          </button>
        </div>
      )}
    </Shell>
  );
}

export function SetupScreen() {
  const { completeSetup } = useApp();
  const { t } = useI18n();
  const [form, setForm] = useState({ company_name: '', full_name: '', email: '', username: '', password: '', confirm: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (form.password !== form.confirm) {
      setError(t('auth.password_mismatch', 'The passwords do not match.'));
      return;
    }
    setBusy(true);
    try {
      await completeSetup({
        company_name: form.company_name,
        full_name: form.full_name,
        email: form.email,
        username: form.username,
        password: form.password
      });
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('auth.setup_title', 'Set up JENESIS')} intro={t('auth.setup_intro', 'Create the company and the first administrator account. This step is available only once.')}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBox message={error} />
        <Field label={t('auth.company_name', 'Company name')}>
          <input className={inputClass} required value={form.company_name} onChange={set('company_name')} />
        </Field>
        <Field label={t('auth.full_name', 'Administrator full name')}>
          <input className={inputClass} required value={form.full_name} onChange={set('full_name')} />
        </Field>
        <Field label={t('auth.email', 'Email (optional)')}>
          <input className={inputClass} type="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field label={t('auth.username', 'Username')}>
          <input className={inputClass} required autoComplete="username" value={form.username} onChange={set('username')} />
        </Field>
        <Field label={t('auth.password', 'Password')}>
          <input className={inputClass} type="password" required autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        <p className="text-[11px] text-slate-500">{t('auth.password_hint', 'At least 10 characters. Do not use your username.')}</p>
        <Field label={t('auth.confirm_password', 'Confirm password')}>
          <input className={inputClass} type="password" required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
        </Field>
        <button type="submit" disabled={busy} className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold py-2 rounded-md flex items-center justify-center gap-2">
          <ShieldCheck className="w-4 h-4" />
          {busy ? t('auth.creating', 'Creating…') : t('auth.create_admin', 'Create administrator and continue')}
        </button>
      </form>
    </Shell>
  );
}

export function ChangePasswordScreen() {
  const { changePassword, logout, currentUser } = useApp();
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (next !== confirm) {
      setError(t('auth.password_mismatch', 'The passwords do not match.'));
      return;
    }
    setBusy(true);
    try {
      await changePassword(current, next);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('auth.change_password_title', 'Change your password')} intro={t('auth.change_password_intro', 'Your password must be changed before you can use JENESIS.')}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBox message={error} />
        <p className="text-xs text-slate-600">{currentUser?.full_name} (@{currentUser?.username})</p>
        <Field label={t('auth.current_password', 'Current password')}>
          <input className={inputClass} type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label={t('auth.new_password', 'New password')}>
          <input className={inputClass} type="password" required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label={t('auth.confirm_password', 'Confirm password')}>
          <input className={inputClass} type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <p className="text-[11px] text-slate-500">{t('auth.password_hint', 'At least 10 characters. Do not use your username.')}</p>
        <button type="submit" disabled={busy} className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold py-2 rounded-md">
          {t('auth.change_password', 'Change password')}
        </button>
        <button type="button" onClick={logout} className="w-full text-xs text-slate-600 hover:text-slate-900">
          {t('auth.sign_out', 'Sign out')}
        </button>
      </form>
    </Shell>
  );
}

export function BackendUnavailable({ message }) {
  const { returnToStartup } = useApp();
  const { t } = useI18n();
  return (
    <Shell title={t('auth.unavailable_title', 'JENESIS cannot reach its local service')} intro={t('auth.unavailable_intro', 'The accounting service did not respond. Close JENESIS and start it again. If the problem continues, check the log file in your JENESIS data folder.')}>
      <ErrorBox message={message} />
      <div className="space-y-2">
        <button type="button" onClick={() => window.location.reload()} className="w-full bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold py-2 rounded-md flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4" /> {t('auth.retry', 'Try again')}
        </button>
        {typeof returnToStartup === 'function' && (
          <button
            type="button"
            onClick={returnToStartup}
            className="w-full border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold py-2 rounded-md"
          >
            {t('startup.change_db_connection')}
          </button>
        )}
      </div>
    </Shell>
  );
}
