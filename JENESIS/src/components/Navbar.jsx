import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useShortcuts } from '../context/ShortcutsContext';
import { useI18n } from '../i18n';
import { useAppMode } from '../context/AppModeContext';
import { canUseCalculator, canUseMessenger } from '../appIdentity';
import JenesisLogo from './JenesisLogo';
import ThemeToggle from './ThemeToggle';
import { comboFor } from '../shortcuts';
import {
  Building2,
  Globe2,
  User,
  ChevronDown,
  PlusCircle,
  Calendar,
  Check,
  ShieldCheck,
  Layers,
  Calculator,
  // The Messenger button in the header: it used to be drawn without being
  // imported, which threw "ReferenceError: MessageSquare is not defined" and
  // took the whole interface down with it as soon as a user signed in.
  MessageSquare
} from 'lucide-react';

export default function Navbar() {
  const { currentCompany, companies, switchCompany, currentUser, logout, setActiveView, hasPermission, showToast } = useApp();
  const { lang, setLang, t } = useI18n();

  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  // Calculator and Messenger are owned by the shortcut layer so the header
  // buttons and the keyboard always open exactly the same panel.
  const {
    toggleCalculator,
    toggleMessenger,
    messengerOpen,
    messengerUnread,
    refreshMessengerUnread
  } = useShortcuts();

  // The language is named by its code, not by a country flag: English is EN,
  // French is FR and Kinyarwanda is RW. A flag would say "United Kingdom",
  // which is a country and not the English language.
  const languages = [
    { code: 'en', label: 'English', flag: 'EN' },
    { code: 'fr', label: 'Français', flag: 'FR' },
    { code: 'rw', label: 'Ikinyarwanda', flag: 'RW' }
  ];

  const currentLang = languages.find((l) => l.code === lang) || languages[0];

  // The header carries the identity of the application this window is.
  const { app } = useAppMode();
  const appTone = app ? app.tone : 'brand';
  const calculatorAllowed = canUseCalculator(app?.id);
  const messengerAllowed = canUseMessenger(app?.id);

  // The badge is refreshed on a timer only in applications that offer
  // Messenger (Seller and Accounting & Business). Settings & Access Point and
  // Network & Maintenance never show or poll Messenger.
  useEffect(() => {
    if (!messengerAllowed) return undefined;
    refreshMessengerUnread?.();
    const id = setInterval(() => refreshMessengerUnread?.(), 30000);
    return () => clearInterval(id);
  }, [refreshMessengerUnread, messengerAllowed]);

  const roleColors = {
    admin: 'bg-red-900/60 text-red-200 border-red-700',
    accountant: 'bg-emerald-900/60 text-emerald-200 border-emerald-700',
    sales: 'bg-blue-900/60 text-blue-200 border-blue-700',
    purchases: 'bg-amber-900/60 text-amber-200 border-amber-700',
    inventory: 'bg-purple-900/60 text-purple-200 border-purple-700',
    manager: 'bg-indigo-900/60 text-indigo-200 border-indigo-700'
  };

  return (
    <header className="h-14 bg-slate-900 border-b border-slate-800 text-white flex items-center justify-between px-4 select-none z-30 relative shadow-md">
      {/* Brand & Active Company */}
      <div className="flex items-center space-x-4">
        <div className="flex items-center space-x-2">
          {/* The JENESIS mark — a J, in the colour of this application. */}
          <JenesisLogo tone={appTone} size={32} />
          <div>
            <div className="flex items-center space-x-1.5">
              <span className="font-extrabold text-base tracking-wide text-white">
                {app ? t(app.nameKey) : 'JENESIS'}
              </span>
              <span className="text-[10px] uppercase font-bold tracking-widest px-1.5 py-0.5 rounded j-bg-soft j-text border j-border">
                ERP 1.0
              </span>
            </div>
          </div>
        </div>

        <div className="h-5 w-px bg-slate-700 hidden sm:block" />

        {/* Company Dropdown */}
        <div className="relative">
          <button
            data-testid="navbar-company-switcher"
            onClick={() => {
              setCompanyMenuOpen(!companyMenuOpen);
              setLangMenuOpen(false);
              setUserMenuOpen(false);
            }}
            className="flex items-center space-x-2 text-xs font-medium text-slate-200 hover:text-white bg-slate-800/80 hover:bg-slate-800 px-2.5 py-1.5 rounded border border-slate-700 transition"
          >
            <Building2 className="w-3.5 h-3.5 text-blue-400" />
            <span className="max-w-[180px] truncate" data-testid="navbar-active-company-name">{currentCompany?.name || 'JENESIS'}</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {companyMenuOpen && (
            <div className="absolute left-0 mt-1 w-64 bg-slate-800 border border-slate-700 rounded-lg shadow-xl py-1 z-50 text-xs" data-testid="navbar-company-menu">
              <div className="px-3 py-1.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-700/60">
                {t('common.select_company')}
              </div>
              {companies.map((c) => (
                <button
                  key={c.id}
                  data-testid={`navbar-company-option-${c.code || c.id}`}
                  onClick={async () => {
                    setCompanyMenuOpen(false);
                    if (c.id === currentCompany?.id) return;
                    try {
                      await switchCompany(c);
                      showToast(t('companies.switched_toast', { name: c.name }), 'success');
                    } catch (err) {
                      showToast(err?.message || t('common.error'), 'error');
                    }
                  }}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-700 transition ${
                    c.id === currentCompany?.id ? 'text-blue-400 font-semibold bg-slate-750' : 'text-slate-200'
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="truncate">{c.name}</div>
                    {c.code && <div className="text-[10px] font-mono text-slate-400">{c.code} · {c.currency_code || 'USD'}</div>}
                  </div>
                  {c.id === currentCompany?.id && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                </button>
              ))}
              {hasPermission('company:manage') && (!app || (Array.isArray(app.views) && app.views.includes('settings'))) && (
                <div className="border-t border-slate-700/60 pt-1 mt-1">
                  <button
                    data-testid="navbar-manage-companies-btn"
                    onClick={() => {
                      setActiveView('settings');
                      setCompanyMenuOpen(false);
                    }}
                    className="w-full text-left px-3 py-1.5 text-blue-400 hover:text-blue-300 hover:bg-slate-700 flex items-center space-x-1.5"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>{t('companies.manage_companies_btn')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Controls: Date, Calculator, Language, User Switcher */}
      <div className="flex items-center space-x-3">
        {/* Date Display */}
        <div className="hidden lg:flex items-center space-x-1.5 text-xs text-slate-400 bg-slate-800/40 px-2 py-1 rounded border border-slate-800">
          <Calendar className="w-3.5 h-3.5 text-slate-400" />
          <span>{new Date().toISOString().split('T')[0]}</span>
        </div>

        {/* Built-in Calculator (Seller and Accounting & Business only — computes amounts, never posts) */}
        {calculatorAllowed && (
          <button
            onClick={toggleCalculator}
            title={`${t('calculator.title')} (${comboFor('calculator')})`}
            aria-label={t('calculator.title')}
            data-testid="navbar-calculator-btn"
            className="flex items-center space-x-1.5 text-xs font-medium text-slate-200 hover:text-white bg-slate-800/80 hover:bg-slate-800 px-2.5 py-1.5 rounded border border-slate-700 transition"
          >
            <Calculator className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden sm:inline">{t('calculator.title')}</span>
          </button>
        )}

        {/* JENESIS Messenger — Seller and Accounting & Business only. */}
        {messengerAllowed && (
          <button
            onClick={toggleMessenger}
            title={`${t('messenger.title')} (${comboFor('messenger')})`}
            aria-label={t('messenger.title')}
            aria-haspopup="dialog"
            aria-expanded={messengerOpen}
            data-testid="navbar-messenger-btn"
            className={`relative flex items-center space-x-1.5 text-xs font-medium text-slate-200 hover:text-white px-2.5 py-1.5 rounded border transition ${
              messengerOpen ? 'bg-emerald-700 border-emerald-600' : 'bg-slate-800/80 hover:bg-slate-800 border-slate-700'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden sm:inline">{t('messenger.title')}</span>
            {messengerUnread > 0 && (
              <span
                className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center"
                aria-label={t('messenger.unread_badge', { count: messengerUnread })}
              >
                {messengerUnread > 99 ? '99+' : messengerUnread}
              </span>
            )}
          </button>
        )}

        {/* Appearance: Light / Dark / System (same theme manager as Settings) */}
        <ThemeToggle variant="button" />

        {/* Language Switcher */}
        <div className="relative">
          <button
            onClick={() => {
              setLangMenuOpen(!langMenuOpen);
              setCompanyMenuOpen(false);
              setUserMenuOpen(false);
            }}
            className="flex items-center space-x-1.5 text-xs font-medium text-slate-200 hover:text-white bg-slate-800/80 hover:bg-slate-800 px-2.5 py-1.5 rounded border border-slate-700 transition"
          >
            <span>{currentLang.flag}</span>
            <span className="hidden sm:inline">{currentLang.label}</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {langMenuOpen && (
            <div className="absolute right-0 mt-1 w-44 bg-slate-800 border border-slate-700 rounded-lg shadow-xl py-1 z-50 text-xs">
              <div className="px-3 py-1.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-700/60">
                {t('common.language')}
              </div>
              {languages.map((l) => (
                <button
                  key={l.code}
                  onClick={() => {
                    setLang(l.code);
                    setLangMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-700 transition ${
                    lang === l.code ? 'text-blue-400 font-semibold bg-slate-750' : 'text-slate-200'
                  }`}
                >
                  <span className="flex items-center space-x-2">
                    <span>{l.flag}</span>
                    <span>{l.label}</span>
                  </span>
                  {lang === l.code && <Check className="w-3.5 h-3.5 text-blue-400" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* User Switcher / Profile */}
        <div className="relative">
          <button
            onClick={() => {
              setUserMenuOpen(!userMenuOpen);
              setCompanyMenuOpen(false);
              setLangMenuOpen(false);
            }}
            className="flex items-center space-x-2 text-xs font-medium text-slate-200 hover:text-white bg-slate-800/80 hover:bg-slate-800 px-2.5 py-1.5 rounded border border-slate-700 transition"
          >
            <div className="w-5 h-5 rounded-full bg-slate-700 flex items-center justify-center text-slate-300">
              <User className="w-3.5 h-3.5" />
            </div>
            <div className="text-left hidden md:block">
              <div className="text-[11px] font-semibold text-white leading-tight">{currentUser.full_name}</div>
            </div>
            <span
              className={`text-[9px] uppercase px-1.5 py-0.2 rounded border font-semibold ${
                roleColors[currentUser.role] || 'bg-slate-800 text-slate-300 border-slate-600'
              }`}
            >
              {currentUser.role}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {userMenuOpen && (
            <div className="absolute right-0 mt-1 w-64 bg-slate-800 border border-slate-700 rounded-lg shadow-xl py-1 z-50 text-xs">
              <div className="px-3 py-2 border-b border-slate-700/60">
                <div className="font-semibold text-white text-xs">{currentUser.full_name}</div>
                <div className="text-[11px] text-slate-400">@{currentUser.username} • {currentUser.email || 'user@jenesis.app'}</div>
              </div>
              <div className="px-3 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                {t('auth.account', 'Account')}
              </div>
              <button
                onClick={() => {
                  setUserMenuOpen(false);
                  logout();
                }}
                className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-700 transition"
              >
                {t('auth.sign_out', 'Sign out')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
