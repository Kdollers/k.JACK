import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { useI18n } from '../i18n';
import { apiRequest } from '../services/api';
import { formatMoney } from '../money';
import {
  Coins,
  Plus,
  Search,
  Edit3,
  Power,
  ShieldCheck,
  ShieldAlert,
  ArrowRightLeft,
  Calendar,
  X,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Globe,
  Lock
} from 'lucide-react';

const THOUSANDS_OPTIONS = [
  { value: ',', key: 'currencies.sep_comma' },
  { value: ' ', key: 'currencies.sep_space' },
  { value: '.', key: 'currencies.sep_dot' },
  { value: '', key: 'currencies.sep_none' }
];

const DECIMAL_OPTIONS = [
  { value: '.', key: 'currencies.sep_dot' },
  { value: ',', key: 'currencies.sep_comma' }
];

const PLACEMENT_OPTIONS = [
  { value: 'auto', key: 'currencies.placement_auto' },
  { value: 'before', key: 'currencies.placement_before' },
  { value: 'after', key: 'currencies.placement_after' }
];

export default function CurrencyManagementPanel() {
  const { currentCompany, hasPermission, showToast, refreshCompanyContext } = useApp();
  const { t } = useI18n();

  const canWrite = hasPermission('fx:write');
  const canManageCompany = hasPermission('company:manage');

  const [section, setSection] = useState('currencies'); // 'currencies' | 'rates'
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState({ standard: [], currencies: [] });
  const [currencies, setCurrencies] = useState([]);
  const [rates, setRates] = useState([]);
  const [baseStatus, setBaseStatus] = useState(null);

  // Filters
  const [search, setSearch] = useState('');
  const [showInactiveCurrencies, setShowInactiveCurrencies] = useState(true);
  const [rateFilterFrom, setRateFilterFrom] = useState('');
  const [rateFilterTo, setRateFilterTo] = useState('');
  const [showInactiveRates, setShowInactiveRates] = useState(false);

  // Currency modal
  const [currencyModal, setCurrencyModal] = useState(null); // { mode: 'create' | 'edit', item? }
  const [isoSearch, setIsoSearch] = useState('');
  const [currencyForm, setCurrencyForm] = useState({
    code: '',
    name: '',
    symbol: '',
    decimals: 2,
    symbol_placement: 'auto',
    thousands_separator: ',',
    decimal_separator: '.'
  });
  const [savingCurrency, setSavingCurrency] = useState(false);

  // Base currency modal
  const [showBaseModal, setShowBaseModal] = useState(false);
  const [baseForm, setBaseForm] = useState({
    code: '',
    name: '',
    symbol: '',
    decimals: 2,
    symbol_placement: 'auto',
    thousands_separator: ',',
    decimal_separator: '.',
    acknowledged: false
  });
  const [savingBase, setSavingBase] = useState(false);

  // Rate modal
  const [rateModal, setRateModal] = useState(null); // { mode: 'create' | 'edit', item? }
  const [rateForm, setRateForm] = useState({
    from_code: '',
    to_code: '',
    rate: '',
    effective_date: new Date().toISOString().split('T')[0],
    source: '',
    notes: ''
  });
  const [savingRate, setSavingRate] = useState(false);

  // Quick converter
  const [convAmount, setConvAmount] = useState('1000');
  const [convFrom, setConvFrom] = useState('');
  const [convTo, setConvTo] = useState('');
  const [convDate, setConvDate] = useState(new Date().toISOString().split('T')[0]);
  const [convResult, setConvResult] = useState(null);
  const [convError, setConvError] = useState('');

  const baseCode = String(currentCompany?.currency_code || baseStatus?.baseCurrency || 'USD').toUpperCase();

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [catData, curData, statusData, rateData] = await Promise.all([
        apiRequest('/api/fx/catalog'),
        apiRequest(`/api/fx/currencies?include_inactive=${showInactiveCurrencies ? '1' : '0'}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`),
        apiRequest('/api/fx/base-currency/status'),
        apiRequest(`/api/fx/rates?include_inactive=${showInactiveRates ? '1' : '0'}${rateFilterFrom ? `&from=${encodeURIComponent(rateFilterFrom)}` : ''}${rateFilterTo ? `&to=${encodeURIComponent(rateFilterTo)}` : ''}`)
      ]);
      setCatalog(catData || { standard: [], currencies: [] });
      setCurrencies(Array.isArray(curData) ? curData : []);
      setBaseStatus(statusData || null);
      setRates(Array.isArray(rateData) ? rateData : []);
    } catch (err) {
      showToast(err.message || t('common.error'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showInactiveCurrencies, search, showInactiveRates, rateFilterFrom, rateFilterTo, currentCompany?.id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activeCurrencies = useMemo(
    () => currencies.filter((c) => Number(c.active) !== 0),
    [currencies]
  );

  const configuredCodes = useMemo(
    () => new Set(currencies.map((c) => String(c.code || '').toUpperCase())),
    [currencies]
  );

  const baseCurrencyRow = useMemo(
    () => currencies.find((c) => Number(c.is_base) === 1 || c.code === baseCode) || null,
    [currencies, baseCode]
  );

  const filteredCatalog = useMemo(() => {
    const list = Array.isArray(catalog.currencies) ? catalog.currencies : [];
    const q = isoSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
  }, [catalog.currencies, isoSearch]);

  const openCreateCurrency = (preset = null) => {
    setIsoSearch('');
    setCurrencyForm({
      code: preset ? preset.code : '',
      name: preset ? preset.name : '',
      symbol: preset ? preset.symbol : '',
      decimals: preset ? preset.decimals : 2,
      symbol_placement: preset ? (preset.symbol_placement || 'auto') : 'auto',
      thousands_separator: preset && preset.thousands_separator !== undefined ? preset.thousands_separator : ',',
      decimal_separator: preset && preset.decimal_separator !== undefined ? preset.decimal_separator : '.'
    });
    setCurrencyModal({ mode: 'create' });
  };

  const openEditCurrency = (item) => {
    setCurrencyForm({
      code: item.code,
      name: item.name,
      symbol: item.symbol || item.code,
      decimals: Number.isFinite(Number(item.decimals)) ? Number(item.decimals) : 2,
      symbol_placement: String(item.symbol_placement || 'auto').toLowerCase(),
      thousands_separator: item.thousands_separator !== undefined && item.thousands_separator !== null ? item.thousands_separator : ',',
      decimal_separator: item.decimal_separator !== undefined && item.decimal_separator !== null ? item.decimal_separator : '.'
    });
    setCurrencyModal({ mode: 'edit', item });
  };

  const handleSelectIso = (isoCode) => {
    const found = (catalog.currencies || []).find((c) => c.code === isoCode);
    if (!found) {
      setCurrencyForm((prev) => ({ ...prev, code: isoCode }));
      return;
    }
    setCurrencyForm({
      code: found.code,
      name: found.name,
      symbol: found.symbol || found.code,
      decimals: found.decimals,
      symbol_placement: found.symbol_placement || 'auto',
      thousands_separator: found.thousands_separator !== undefined ? found.thousands_separator : ',',
      decimal_separator: found.decimal_separator !== undefined ? found.decimal_separator : '.'
    });
  };

  const handleSaveCurrency = async (e) => {
    e.preventDefault();
    setSavingCurrency(true);
    try {
      if (currencyModal.mode === 'create') {
        await apiRequest('/api/fx/currencies', {
          method: 'POST',
          body: JSON.stringify({
            ...currencyForm,
            decimals: Number(currencyForm.decimals)
          })
        });
        showToast(t('currencies.toast_created', { code: currencyForm.code }), 'success');
      } else {
        await apiRequest(`/api/fx/currencies/${encodeURIComponent(currencyModal.item.id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: currencyForm.name,
            symbol: currencyForm.symbol,
            decimals: Number(currencyForm.decimals),
            symbol_placement: currencyForm.symbol_placement,
            thousands_separator: currencyForm.thousands_separator,
            decimal_separator: currencyForm.decimal_separator
          })
        });
        showToast(t('currencies.toast_updated', { code: currencyForm.code }), 'success');
        if (currencyModal.item.is_base) {
          await refreshCompanyContext();
        }
      }
      setCurrencyModal(null);
      await loadAll();
    } catch (err) {
      showToast(err.message || t('common.error'), 'error');
    } finally {
      setSavingCurrency(false);
    }
  };

  const handleQuickAddStandard = async (preset) => {
    if (!canWrite) return;
    try {
      await apiRequest('/api/fx/currencies', {
        method: 'POST',
        body: JSON.stringify({
          code: preset.code,
          name: preset.name,
          symbol: preset.symbol,
          decimals: preset.decimals,
          symbol_placement: preset.symbol_placement || 'auto',
          thousands_separator: preset.thousands_separator !== undefined ? preset.thousands_separator : ',',
          decimal_separator: preset.decimal_separator !== undefined ? preset.decimal_separator : '.'
        })
      });
      showToast(t('currencies.toast_created', { code: preset.code }), 'success');
      await loadAll();
    } catch (err) {
      showToast(err.message || t('common.error'), 'error');
    }
  };

  const handleToggleCurrencyActive = async (item) => {
    if (!canWrite || item.is_base) return;
    const nextActive = Number(item.active) === 0;
    try {
      await apiRequest(`/api/fx/currencies/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ active: nextActive })
      });
      showToast(
        nextActive
          ? t('currencies.toast_activated', { code: item.code })
          : t('currencies.toast_deactivated', { code: item.code }),
        'success'
      );
      await loadAll();
    } catch (err) {
      showToast(err.message || t('common.error'), 'error');
    }
  };

  const openBaseCurrencyModal = () => {
    const current = baseCurrencyRow || {
      code: baseCode,
      name: baseCode,
      symbol: currentCompany?.currency_symbol || baseCode,
      decimals: currentCompany?.currency_decimals ?? 2,
      symbol_placement: currentCompany?.currency_symbol_placement || 'auto',
      thousands_separator: currentCompany?.currency_thousands_separator ?? ',',
      decimal_separator: currentCompany?.currency_decimal_separator ?? '.'
    };
    setBaseForm({
      code: current.code,
      name: current.name,
      symbol: current.symbol || current.code,
      decimals: current.decimals,
      symbol_placement: current.symbol_placement || 'auto',
      thousands_separator: current.thousands_separator ?? ',',
      decimal_separator: current.decimal_separator ?? '.',
      acknowledged: false
    });
    setShowBaseModal(true);
  };

  const handleSelectBaseIso = (isoCode) => {
    const existing = currencies.find((c) => c.code === isoCode);
    const preset = existing || (catalog.currencies || []).find((c) => c.code === isoCode);
    if (!preset) {
      setBaseForm((prev) => ({ ...prev, code: isoCode }));
      return;
    }
    setBaseForm((prev) => ({
      ...prev,
      code: preset.code,
      name: preset.name,
      symbol: preset.symbol || preset.code,
      decimals: preset.decimals,
      symbol_placement: preset.symbol_placement || 'auto',
      thousands_separator: preset.thousands_separator !== undefined ? preset.thousands_separator : ',',
      decimal_separator: preset.decimal_separator !== undefined ? preset.decimal_separator : '.'
    }));
  };

  const handleSaveBaseCurrency = async (e) => {
    e.preventDefault();
    if (!baseForm.acknowledged) return;
    setSavingBase(true);
    try {
      await apiRequest('/api/fx/base-currency', {
        method: 'POST',
        body: JSON.stringify({
          code: baseForm.code,
          name: baseForm.name,
          symbol: baseForm.symbol,
          decimals: Number(baseForm.decimals),
          symbol_placement: baseForm.symbol_placement,
          thousands_separator: baseForm.thousands_separator,
          decimal_separator: baseForm.decimal_separator
        })
      });
      showToast(t('currencies.toast_base_updated', { code: baseForm.code }), 'success');
      setShowBaseModal(false);
      await refreshCompanyContext();
      await loadAll();
    } catch (err) {
      showToast(err.message || t('common.error'), 'error');
    } finally {
      setSavingBase(false);
    }
  };

  const openCreateRate = () => {
    const firstForeign = activeCurrencies.find((c) => c.code !== baseCode);
    setRateForm({
      from_code: firstForeign ? firstForeign.code : '',
      to_code: baseCode,
      rate: '',
      effective_date: new Date().toISOString().split('T')[0],
      source: '',
      notes: ''
    });
    setRateModal({ mode: 'create' });
  };

  const openEditRate = (item) => {
    setRateForm({
      from_code: item.from_code,
      to_code: item.to_code,
      rate: String(item.rate),
      effective_date: item.effective_date,
      source: item.source || '',
      notes: item.notes || ''
    });
    setRateModal({ mode: 'edit', item });
  };

  const handleSaveRate = async (e) => {
    e.preventDefault();
    setSavingRate(true);
    try {
      if (rateModal.mode === 'create') {
        await apiRequest('/api/fx/rates', {
          method: 'POST',
          body: JSON.stringify({
            from_code: rateForm.from_code,
            to_code: rateForm.to_code,
            rate: Number(rateForm.rate),
            effective_date: rateForm.effective_date,
            source: rateForm.source,
            notes: rateForm.notes
          })
        });
        showToast(t('currencies.toast_rate_saved'), 'success');
      } else {
        await apiRequest(`/api/fx/rates/${encodeURIComponent(rateModal.item.id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            rate: Number(rateForm.rate),
            effective_date: rateForm.effective_date,
            source: rateForm.source,
            notes: rateForm.notes
          })
        });
        showToast(t('currencies.toast_rate_updated'), 'success');
      }
      setRateModal(null);
      await loadAll();
    } catch (err) {
      showToast(err.message || t('common.error'), 'error');
    } finally {
      setSavingRate(false);
    }
  };

  const handleToggleRateActive = async (item) => {
    if (!canWrite) return;
    const isCurrentlyActive = Number(item.active) !== 0;
    try {
      const endpoint = isCurrentlyActive
        ? `/api/fx/rates/${encodeURIComponent(item.id)}/deactivate`
        : `/api/fx/rates/${encodeURIComponent(item.id)}/reactivate`;
      await apiRequest(endpoint, { method: 'POST', body: JSON.stringify({}) });
      showToast(
        isCurrentlyActive ? t('currencies.toast_rate_deactivated') : t('currencies.toast_rate_reactivated'),
        'success'
      );
      await loadAll();
    } catch (err) {
      showToast(err.message || t('common.error'), 'error');
    }
  };

  const handleConvert = async (e) => {
    e.preventDefault();
    setConvError('');
    setConvResult(null);
    if (!convFrom || !convTo) return;
    try {
      const res = await apiRequest(
        `/api/fx/convert?amount=${encodeURIComponent(convAmount)}&from=${encodeURIComponent(convFrom)}&to=${encodeURIComponent(convTo)}&date=${encodeURIComponent(convDate)}`
      );
      setConvResult(res);
    } catch (err) {
      setConvError(err.message || t('common.error'));
    }
  };

  const formatSample = (cfg, value) => formatMoney(value, {
    symbol: cfg.symbol || cfg.code,
    code: cfg.code,
    decimals: Number(cfg.decimals),
    symbolPlacement: cfg.symbol_placement,
    thousandsSeparator: cfg.thousands_separator,
    decimalSeparator: cfg.decimal_separator
  });

  return (
    <div className="space-y-4" data-testid="currency-management-panel">
      {/* Base Currency & Safety Status Banner */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Coins className="w-5 h-5 text-blue-600" />
              <h2 className="text-base font-bold text-slate-900">{t('currencies.title')}</h2>
              <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold border border-blue-200">
                {currentCompany?.name}
              </span>
              {!canWrite && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold border border-slate-200">
                  {t('currencies.read_only_badge')}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">{t('currencies.subtitle')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs">
              <div className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                {t('currencies.base_currency_label')}
              </div>
              <div className="flex items-center space-x-2 mt-0.5">
                <span className="font-mono font-bold text-sm text-slate-900" data-testid="base-currency-code">
                  {baseCode}
                </span>
                <span className="text-slate-500">•</span>
                <span className="font-mono text-slate-700" data-testid="base-currency-preview">
                  {formatSample(baseCurrencyRow || {
                    code: baseCode,
                    symbol: currentCompany?.currency_symbol || baseCode,
                    decimals: currentCompany?.currency_decimals ?? 2,
                    symbol_placement: currentCompany?.currency_symbol_placement || 'auto',
                    thousands_separator: currentCompany?.currency_thousands_separator ?? ',',
                    decimal_separator: currentCompany?.currency_decimal_separator ?? '.'
                  }, 1400.5)}
                </span>
              </div>
            </div>

            {canManageCompany && (
              <button
                type="button"
                data-testid="base-currency-change-btn"
                disabled={Boolean(baseStatus && !baseStatus.canChange)}
                onClick={openBaseCurrencyModal}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition ${
                  baseStatus && !baseStatus.canChange
                    ? 'bg-slate-100 text-slate-600 border border-slate-200 cursor-not-allowed'
                    : 'bg-blue-600 hover:bg-blue-500 text-white'
                }`}
              >
                {baseStatus && !baseStatus.canChange ? <Lock className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                <span>{t('currencies.change_base_btn')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Base Currency Lock / Safety Explanation */}
        {baseStatus && (
          <div
            data-testid="base-currency-status-banner"
            className={`mt-4 p-3 rounded-lg border text-xs flex items-start space-x-2.5 ${
              baseStatus.canChange
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {baseStatus.canChange ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
            )}
            <div>
              <div className="font-semibold">
                {baseStatus.canChange
                  ? t('currencies.base_unlocked_title')
                  : t('currencies.base_locked_title')}
              </div>
              <p className="mt-0.5 opacity-90">
                {baseStatus.canChange
                  ? t('currencies.base_unlocked_desc')
                  : t('currencies.base_locked_desc', { count: baseStatus.totalBlockingRecords || 0 })}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Section Switcher: Currencies vs Exchange Rates */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
        <div className="flex space-x-2">
          <button
            type="button"
            data-testid="currencies-subtab-list"
            onClick={() => setSection('currencies')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center space-x-2 transition ${
              section === 'currencies'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Coins className="w-3.5 h-3.5" />
            <span>{t('currencies.tab_currencies')} ({currencies.length})</span>
          </button>
          <button
            type="button"
            data-testid="currencies-subtab-rates"
            onClick={() => setSection('rates')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center space-x-2 transition ${
              section === 'rates'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>{t('currencies.tab_rates')} ({rates.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={loadAll}
          className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 flex items-center space-x-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('common.refresh')}</span>
        </button>
      </div>

      {/* SECTION 1: CURRENCIES */}
      {section === 'currencies' && (
        <div className="space-y-4">
          {/* Standard Regional & International Presets Quick-Add */}
          {canWrite && Array.isArray(catalog.standard) && catalog.standard.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-800">{t('currencies.standard_presets_title')}</h3>
                  <p className="text-[11px] text-slate-500">{t('currencies.standard_presets_desc')}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mt-2">
                {catalog.standard.map((preset) => {
                  const exists = configuredCodes.has(preset.code);
                  return (
                    <button
                      key={preset.code}
                      type="button"
                      data-testid={`currency-quickadd-${preset.code}`}
                      disabled={exists}
                      onClick={() => handleQuickAddStandard(preset)}
                      className={`text-left p-2.5 rounded-lg border text-xs transition ${
                        exists
                          ? 'bg-slate-50 border-slate-200 text-slate-600 cursor-default'
                          : 'bg-white border-slate-200 hover:bg-blue-50 text-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold">{preset.code}</span>
                        {exists ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Plus className="w-3.5 h-3.5 text-blue-600" />
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">{preset.name}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Toolbar */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center space-x-3 flex-1">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    data-testid="currency-search-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('currencies.search_placeholder')}
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <label className="flex items-center space-x-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="currency-show-inactive"
                    checked={showInactiveCurrencies}
                    onChange={(e) => setShowInactiveCurrencies(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>{t('currencies.show_inactive')}</span>
                </label>
              </div>

              {canWrite && (
                <button
                  type="button"
                  data-testid="currency-add-btn"
                  onClick={() => openCreateCurrency()}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('currencies.add_btn')}</span>
                </button>
              )}
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4">{t('currencies.col_code')}</th>
                    <th className="py-2.5 px-4">{t('currencies.col_name')}</th>
                    <th className="py-2.5 px-4">{t('currencies.col_symbol')}</th>
                    <th className="py-2.5 px-4 text-center">{t('currencies.col_decimals')}</th>
                    <th className="py-2.5 px-4">{t('currencies.col_preview')}</th>
                    <th className="py-2.5 px-4">{t('common.status')}</th>
                    {canWrite && <th className="py-2.5 px-4 text-right">{t('common.actions')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {currencies.length === 0 ? (
                    <tr>
                      <td colSpan={canWrite ? 7 : 6} className="py-8 text-center text-slate-400">
                        {t('currencies.empty_list')}
                      </td>
                    </tr>
                  ) : (
                    currencies.map((c) => {
                      const isActive = Number(c.active) !== 0;
                      const isBase = Number(c.is_base) === 1;
                      return (
                        <tr
                          key={c.id}
                          data-testid={`currency-row-${c.code}`}
                          className={`hover:bg-slate-50 ${!isActive ? 'opacity-60' : ''}`}
                        >
                          <td className="py-2.5 px-4 font-mono font-bold text-slate-900">
                            <div className="flex items-center space-x-2">
                              <span>{c.code}</span>
                              {isBase && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-semibold">
                                  {t('currencies.base_badge')}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-slate-800 font-medium">{c.name}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-700">{c.symbol || c.code}</td>
                          <td className="py-2.5 px-4 text-center font-mono text-slate-700">{c.decimals}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-700">
                            <div>{formatSample(c, 1400.5)}</div>
                            <div className="text-[10px] text-slate-400">{formatSample(c, -1400.5)}</div>
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                                isActive
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {isActive ? t('currencies.status_active') : t('currencies.status_inactive')}
                            </span>
                          </td>
                          {canWrite && (
                            <td className="py-2.5 px-4 text-right">
                              <div className="inline-flex items-center space-x-1.5">
                                <button
                                  type="button"
                                  data-testid={`currency-edit-${c.code}`}
                                  onClick={() => openEditCurrency(c)}
                                  className="px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 inline-flex items-center space-x-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>{t('common.edit')}</span>
                                </button>
                                {!isBase && (
                                  <button
                                    type="button"
                                    data-testid={`currency-toggle-${c.code}`}
                                    onClick={() => handleToggleCurrencyActive(c)}
                                    className={`px-2 py-1 rounded border inline-flex items-center space-x-1 ${
                                      isActive
                                        ? 'border-amber-200 text-amber-700 bg-amber-50 hover:opacity-90'
                                        : 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:opacity-90'
                                    }`}
                                  >
                                    <Power className="w-3 h-3" />
                                    <span>{isActive ? t('currencies.deactivate') : t('currencies.activate')}</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: EXCHANGE RATES */}
      {section === 'rates' && (
        <div className="space-y-4">
          {/* Rate Convention Banner */}
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-xs text-blue-900 flex items-start space-x-3">
            <ArrowRightLeft className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
            <div>
              <div className="font-bold">{t('currencies.rate_convention_title')}</div>
              <p className="mt-0.5">
                {t('currencies.rate_convention_desc', { base: baseCode })}
              </p>
            </div>
          </div>

          {/* Live Effective-Date Converter */}
          <form
            onSubmit={handleConvert}
            className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end text-xs"
          >
            <div>
              <label className="block text-slate-600 font-semibold mb-1">{t('common.amount')}</label>
              <input
                type="number"
                step="any"
                value={convAmount}
                onChange={(e) => setConvAmount(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-semibold mb-1">{t('currencies.from_currency')}</label>
              <select
                value={convFrom}
                onChange={(e) => setConvFrom(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
              >
                <option value="">—</option>
                {activeCurrencies.map((c) => (
                  <option key={c.code} value={c.code}>{c.code}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 font-semibold mb-1">{t('currencies.to_currency')}</label>
              <select
                value={convTo}
                onChange={(e) => setConvTo(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
              >
                <option value="">—</option>
                {activeCurrencies.map((c) => (
                  <option key={c.code} value={c.code}>{c.code}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 font-semibold mb-1">{t('currencies.effective_date')}</label>
              <input
                type="date"
                value={convDate}
                onChange={(e) => setConvDate(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <button
                type="submit"
                className="w-full px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-semibold"
              >
                {t('currencies.convert_btn')}
              </button>
            </div>
            <div className="min-h-[32px] flex flex-col justify-center">
              {convResult && (
                <div className="font-mono font-bold text-emerald-700">
                  {formatMoney(convResult.converted, {
                    code: convResult.to,
                    decimals: (currencies.find((c) => c.code === convResult.to)?.decimals ?? 2)
                  })}
                  <div className="text-[10px] font-normal text-slate-500">
                    1 {convResult.from} = {convResult.rate} {convResult.to} ({convResult.effectiveDate})
                  </div>
                </div>
              )}
              {convError && <div className="text-rose-600 text-[11px]">{convError}</div>}
            </div>
          </form>

          {/* Rates Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={rateFilterFrom}
                  onChange={(e) => setRateFilterFrom(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                >
                  <option value="">{t('currencies.all_from')}</option>
                  {currencies.map((c) => (
                    <option key={c.code} value={c.code}>{c.code}</option>
                  ))}
                </select>
                <select
                  value={rateFilterTo}
                  onChange={(e) => setRateFilterTo(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                >
                  <option value="">{t('currencies.all_to')}</option>
                  {currencies.map((c) => (
                    <option key={c.code} value={c.code}>{c.code}</option>
                  ))}
                </select>
                <label className="flex items-center space-x-1.5 text-slate-600 cursor-pointer ml-1">
                  <input
                    type="checkbox"
                    data-testid="rate-show-inactive"
                    checked={showInactiveRates}
                    onChange={(e) => setShowInactiveRates(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>{t('currencies.show_inactive_rates')}</span>
                </label>
              </div>

              {canWrite && (
                <button
                  type="button"
                  data-testid="rate-add-btn"
                  onClick={openCreateRate}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('currencies.add_rate_btn')}</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4">{t('currencies.col_pair')}</th>
                    <th className="py-2.5 px-4">{t('currencies.col_rate')}</th>
                    <th className="py-2.5 px-4">{t('currencies.effective_date')}</th>
                    <th className="py-2.5 px-4">{t('currencies.col_source')}</th>
                    <th className="py-2.5 px-4">{t('common.status')}</th>
                    {canWrite && <th className="py-2.5 px-4 text-right">{t('common.actions')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rates.length === 0 ? (
                    <tr>
                      <td colSpan={canWrite ? 6 : 5} className="py-8 text-center text-slate-400">
                        {t('currencies.empty_rates')}
                      </td>
                    </tr>
                  ) : (
                    rates.map((r) => {
                      const isActive = Number(r.active) !== 0;
                      return (
                        <tr
                          key={r.id}
                          data-testid={`rate-row-${r.from_code}-${r.to_code}-${r.effective_date}`}
                          className={`hover:bg-slate-50 ${!isActive ? 'opacity-60' : ''}`}
                        >
                          <td className="py-2.5 px-4 font-mono font-bold text-slate-900">
                            {r.from_code} → {r.to_code}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-800">
                            1 {r.from_code} = <span className="font-bold">{r.rate}</span> {r.to_code}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-700">
                            <span className="inline-flex items-center space-x-1">
                              <Calendar className="w-3 h-3 text-slate-400" />
                              <span>{r.effective_date}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">
                            <div>{r.source || '—'}</div>
                            {r.notes && <div className="text-[10px] text-slate-400">{r.notes}</div>}
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                                isActive
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {isActive ? t('currencies.status_active') : t('currencies.status_inactive')}
                            </span>
                          </td>
                          {canWrite && (
                            <td className="py-2.5 px-4 text-right">
                              <div className="inline-flex items-center space-x-1.5">
                                <button
                                  type="button"
                                  data-testid={`rate-edit-${r.id}`}
                                  onClick={() => openEditRate(r)}
                                  className="px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 inline-flex items-center space-x-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>{t('common.edit')}</span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`rate-toggle-${r.id}`}
                                  onClick={() => handleToggleRateActive(r)}
                                  className={`px-2 py-1 rounded border inline-flex items-center space-x-1 ${
                                    isActive
                                      ? 'border-amber-200 text-amber-700 bg-amber-50 hover:opacity-90'
                                      : 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:opacity-90'
                                  }`}
                                >
                                  <Power className="w-3 h-3" />
                                  <span>{isActive ? t('currencies.deactivate') : t('currencies.activate')}</span>
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT CURRENCY MODAL */}
      {currencyModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm">
                {currencyModal.mode === 'create' ? t('currencies.modal_create_title') : t('currencies.modal_edit_title')}
              </h3>
              <button type="button" onClick={() => setCurrencyModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCurrency} className="p-5 space-y-3.5 text-xs">
              {currencyModal.mode === 'create' ? (
                <div className="space-y-2">
                  <label className="block text-slate-600 font-semibold">{t('currencies.iso_select_label')} *</label>
                  <input
                    type="text"
                    value={isoSearch}
                    onChange={(e) => setIsoSearch(e.target.value)}
                    placeholder={t('currencies.iso_filter_placeholder')}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                  <select
                    required
                    data-testid="currency-input-code"
                    value={currencyForm.code}
                    onChange={(e) => handleSelectIso(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="">— {t('currencies.iso_select_placeholder')} —</option>
                    {filteredCatalog.map((iso) => (
                      <option key={iso.code} value={iso.code} disabled={configuredCodes.has(iso.code)}>
                        {iso.code} — {iso.name} ({iso.symbol}){configuredCodes.has(iso.code) ? ` [${t('currencies.already_added')}]` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.col_code')}</label>
                  <input
                    type="text"
                    disabled
                    data-testid="currency-input-code"
                    value={currencyForm.code}
                    className="w-full px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-md font-mono font-bold text-slate-700"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.col_name')} *</label>
                  <input
                    type="text"
                    required
                    data-testid="currency-input-name"
                    value={currencyForm.name}
                    onChange={(e) => setCurrencyForm({ ...currencyForm, name: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.col_symbol')} *</label>
                  <input
                    type="text"
                    required
                    data-testid="currency-input-symbol"
                    value={currencyForm.symbol}
                    onChange={(e) => setCurrencyForm({ ...currencyForm, symbol: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.col_decimals')}</label>
                  <select
                    data-testid="currency-input-decimals"
                    value={currencyForm.decimals}
                    onChange={(e) => setCurrencyForm({ ...currencyForm, decimals: Number(e.target.value) })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                  >
                    {[0, 1, 2, 3, 4].map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.symbol_placement')}</label>
                  <select
                    data-testid="currency-input-placement"
                    value={currencyForm.symbol_placement}
                    onChange={(e) => setCurrencyForm({ ...currencyForm, symbol_placement: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  >
                    {PLACEMENT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{t(opt.key)}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.thousands_separator')}</label>
                  <select
                    data-testid="currency-input-thousands"
                    value={currencyForm.thousands_separator}
                    onChange={(e) => setCurrencyForm({ ...currencyForm, thousands_separator: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  >
                    {THOUSANDS_OPTIONS.map((opt) => (
                      <option key={opt.key} value={opt.value}>{t(opt.key)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.decimal_separator')}</label>
                  <select
                    data-testid="currency-input-decimal-sep"
                    value={currencyForm.decimal_separator}
                    onChange={(e) => setCurrencyForm({ ...currencyForm, decimal_separator: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  >
                    {DECIMAL_OPTIONS.map((opt) => (
                      <option key={opt.key} value={opt.value}>{t(opt.key)}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Live Display Preview */}
              {currencyForm.code && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                  <div className="text-[10px] uppercase font-bold text-slate-500">{t('currencies.live_preview')}</div>
                  <div className="flex items-center justify-between font-mono text-sm font-bold text-slate-900">
                    <span data-testid="currency-live-preview-pos">{formatSample(currencyForm, 1400.5)}</span>
                    <span className="text-rose-600" data-testid="currency-live-preview-neg">{formatSample(currencyForm, -1400.5)}</span>
                  </div>
                </div>
              )}

              <div className="border-t border-slate-200 pt-3 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setCurrencyModal(null)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingCurrency}
                  data-testid="currency-save-btn"
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-md font-semibold disabled:opacity-60"
                >
                  {t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CHANGE BASE CURRENCY MODAL */}
      {showBaseModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm">{t('currencies.base_modal_title')}</h3>
              <button type="button" onClick={() => setShowBaseModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBaseCurrency} className="p-5 space-y-3.5 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 flex items-start space-x-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                <div>
                  <div className="font-bold">{t('currencies.base_warning_title')}</div>
                  <p className="mt-0.5">{t('currencies.base_warning_desc')}</p>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">{t('currencies.new_base_currency')} *</label>
                <select
                  required
                  data-testid="base-currency-select"
                  value={baseForm.code}
                  onChange={(e) => handleSelectBaseIso(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                >
                  {(catalog.currencies || []).map((iso) => (
                    <option key={iso.code} value={iso.code}>
                      {iso.code} — {iso.name} ({iso.symbol})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.col_symbol')}</label>
                  <input
                    type="text"
                    required
                    value={baseForm.symbol}
                    onChange={(e) => setBaseForm({ ...baseForm, symbol: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.col_decimals')}</label>
                  <select
                    value={baseForm.decimals}
                    onChange={(e) => setBaseForm({ ...baseForm, decimals: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  >
                    {[0, 1, 2, 3, 4].map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.symbol_placement')}</label>
                  <select
                    value={baseForm.symbol_placement}
                    onChange={(e) => setBaseForm({ ...baseForm, symbol_placement: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  >
                    {PLACEMENT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{t(opt.key)}</option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-start space-x-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="base-currency-ack"
                  checked={baseForm.acknowledged}
                  onChange={(e) => setBaseForm({ ...baseForm, acknowledged: e.target.checked })}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span className="text-slate-700">{t('currencies.base_confirm_checkbox')}</span>
              </label>

              <div className="border-t border-slate-200 pt-3 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowBaseModal(false)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!baseForm.acknowledged || savingBase}
                  data-testid="base-currency-confirm-btn"
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-md font-semibold disabled:opacity-50"
                >
                  {t('currencies.base_confirm_btn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD / EDIT EXCHANGE RATE MODAL */}
      {rateModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm">
                {rateModal.mode === 'create' ? t('currencies.rate_modal_create') : t('currencies.rate_modal_edit')}
              </h3>
              <button type="button" onClick={() => setRateModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRate} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.from_currency')} *</label>
                  <select
                    required
                    disabled={rateModal.mode === 'edit'}
                    data-testid="rate-input-from"
                    value={rateForm.from_code}
                    onChange={(e) => setRateForm({ ...rateForm, from_code: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
                  >
                    <option value="">—</option>
                    {activeCurrencies.map((c) => (
                      <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.to_currency')} *</label>
                  <select
                    required
                    disabled={rateModal.mode === 'edit'}
                    data-testid="rate-input-to"
                    value={rateForm.to_code}
                    onChange={(e) => setRateForm({ ...rateForm, to_code: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
                  >
                    <option value="">—</option>
                    {activeCurrencies.map((c) => (
                      <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.exchange_rate')} *</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    data-testid="rate-input-value"
                    value={rateForm.rate}
                    onChange={(e) => setRateForm({ ...rateForm, rate: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                    placeholder={'610.00'}
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('currencies.effective_date')} *</label>
                  <input
                    type="date"
                    required
                    data-testid="rate-input-date"
                    value={rateForm.effective_date}
                    onChange={(e) => setRateForm({ ...rateForm, effective_date: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {rateForm.from_code && rateForm.to_code && Number(rateForm.rate) > 0 && (
                <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 font-mono text-xs text-blue-900 font-semibold">
                  1 {rateForm.from_code} = {rateForm.rate} {rateForm.to_code}
                </div>
              )}

              <div>
                <label className="block text-slate-600 font-semibold mb-1">{t('currencies.col_source')}</label>
                <input
                  type="text"
                  data-testid="rate-input-source"
                  value={rateForm.source}
                  onChange={(e) => setRateForm({ ...rateForm, source: e.target.value })}
                  placeholder={t('currencies.source_placeholder')}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">{t('common.notes')}</label>
                <input
                  type="text"
                  data-testid="rate-input-notes"
                  value={rateForm.notes}
                  onChange={(e) => setRateForm({ ...rateForm, notes: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>

              <div className="border-t border-slate-200 pt-3 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setRateModal(null)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingRate}
                  data-testid="rate-save-btn"
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-md font-semibold disabled:opacity-60"
                >
                  {t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
