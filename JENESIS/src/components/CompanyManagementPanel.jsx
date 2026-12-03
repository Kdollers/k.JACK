import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { useI18n } from '../i18n';
import { apiRequest } from '../services/api';
import {
  Building2,
  Plus,
  Search,
  Edit3,
  Eye,
  Archive,
  RotateCcw,
  PauseCircle,
  PlayCircle,
  Trash2,
  ShieldAlert,
  CheckCircle2,
  ArrowRightLeft,
  X,
  AlertTriangle
} from 'lucide-react';

const EMPTY_FORM = {
  name: '',
  code: '',
  legal_name: '',
  registration_number: '',
  tax_id: '',
  country: '',
  address: '',
  phone: '',
  email: '',
  currency_code: 'USD',
  currency_symbol: '$',
  currency_decimals: 2,
  fiscal_year_start: '01-01',
  fiscal_year_end: '12-31',
  default_language: 'en',
  inventory_valuation_method: 'WEIGHTED_AVERAGE',
  tax_inclusive_pricing: 0,
  require_goods_receipt: 0,
  default_tax_rate: 18
};

const CURRENCY_SYMBOLS = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  RWF: 'FRw',
  XAF: 'FCFA',
  XOF: 'CFA',
  KES: 'KSh',
  UGX: 'USh',
  TZS: 'TSh',
  ZAR: 'R',
  CAD: 'CA$'
};

function companyErrorText(t, err) {
  const code = err && err.code;
  if (code) {
    const key = `companies.err_${code}`;
    const translated = t(key);
    if (translated && translated !== key) return translated;
  }
  return (err && err.message) || t('common.error');
}

function guardReasonText(t, code) {
  if (!code) return '';
  const key = `companies.err_${code}`;
  const translated = t(key);
  return translated && translated !== key ? translated : code;
}

export default function CompanyManagementPanel() {
  const { currentCompany, switchCompany, showToast, triggerRefresh, refreshKey, hasPermission } = useApp();
  const { t } = useI18n();

  const canManage = hasPermission('company:manage');
  const [companiesList, setCompaniesList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Create / Edit modal state
  const [formModalMode, setFormModalMode] = useState(null); // 'create' | 'edit' | null
  const [editingCompanyId, setEditingCompanyId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [formBusy, setFormBusy] = useState(false);

  // Details modal state
  const [detailsCompany, setDetailsCompany] = useState(null);

  // Lifecycle modal state (deactivate | reactivate | archive | restore)
  const [lifecycleAction, setLifecycleAction] = useState(null); // { type, company }
  const [lifecycleReason, setLifecycleReason] = useState('');
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState('');

  // Permanent deletion modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirmCode, setDeleteConfirmCode] = useState('');
  const [deleteConfirmPhrase, setDeleteConfirmPhrase] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const fetchManagedCompanies = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter && statusFilter !== 'ALL') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const qs = params.toString();
      const data = await apiRequest(`/api/companies/manage${qs ? `?${qs}` : ''}`);
      setCompaniesList(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(companyErrorText(t, err), 'error');
    } finally {
      setLoading(false);
    }
  }, [canManage, statusFilter, search, showToast, t]);

  useEffect(() => {
    fetchManagedCompanies();
  }, [fetchManagedCompanies, refreshKey]);

  if (!canManage) return null;

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setEditingCompanyId(null);
    setFormError('');
    setFormModalMode('create');
  };

  const openEditModal = (comp) => {
    setForm({
      name: comp.name || '',
      code: comp.code || '',
      legal_name: comp.legal_name || '',
      registration_number: comp.registration_number || '',
      tax_id: comp.tax_id || '',
      country: comp.country || '',
      address: comp.address || '',
      phone: comp.phone || '',
      email: comp.email || '',
      currency_code: comp.currency_code || 'USD',
      currency_symbol: comp.currency_symbol || '$',
      currency_decimals: comp.currency_decimals === undefined ? 2 : comp.currency_decimals,
      fiscal_year_start: comp.fiscal_year_start || '01-01',
      fiscal_year_end: comp.fiscal_year_end || '12-31',
      default_language: comp.default_language || 'en',
      inventory_valuation_method: comp.inventory_valuation_method || 'WEIGHTED_AVERAGE',
      tax_inclusive_pricing: comp.tax_inclusive_pricing ? 1 : 0,
      require_goods_receipt: comp.require_goods_receipt ? 1 : 0,
      default_tax_rate: 18
    });
    setEditingCompanyId(comp.id);
    setFormError('');
    setFormModalMode('edit');
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    setFormBusy(true);
    setFormError('');
    try {
      if (formModalMode === 'create') {
        const created = await apiRequest('/api/companies', {
          method: 'POST',
          body: JSON.stringify(form)
        });
        showToast(t('companies.created_toast', { name: created.name, code: created.code }), 'success');
      } else if (formModalMode === 'edit' && editingCompanyId) {
        await apiRequest(`/api/companies/${encodeURIComponent(editingCompanyId)}`, {
          method: 'PUT',
          body: JSON.stringify(form)
        });
        showToast(t('companies.updated_toast', { name: form.name }), 'success');
      }
      setFormModalMode(null);
      setEditingCompanyId(null);
      await fetchManagedCompanies();
      triggerRefresh();
    } catch (err) {
      setFormError(companyErrorText(t, err));
    } finally {
      setFormBusy(false);
    }
  };

  const handleSwitchTo = async (comp) => {
    try {
      await switchCompany(comp);
      showToast(t('companies.switched_toast', { name: comp.name }), 'success');
      await fetchManagedCompanies();
    } catch (err) {
      showToast(companyErrorText(t, err), 'error');
    }
  };

  const handleLifecycleConfirm = async (e) => {
    e.preventDefault();
    if (!lifecycleAction) return;
    setLifecycleBusy(true);
    setLifecycleError('');
    const { type, company } = lifecycleAction;
    try {
      await apiRequest(`/api/companies/${encodeURIComponent(company.id)}/${type}`, {
        method: 'POST',
        body: JSON.stringify(lifecycleReason.trim() ? { reason: lifecycleReason.trim() } : {})
      });
      const toastKey = {
        deactivate: 'companies.deactivated_toast',
        reactivate: 'companies.reactivated_toast',
        archive: 'companies.archived_toast',
        restore: 'companies.restored_toast'
      }[type];
      showToast(t(toastKey, { name: company.name }), 'success');
      setLifecycleAction(null);
      setLifecycleReason('');
      await fetchManagedCompanies();
      triggerRefresh();
    } catch (err) {
      setLifecycleError(companyErrorText(t, err));
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handlePermanentDelete = async (e) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      const res = await apiRequest(`/api/companies/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({
          password: deletePassword,
          confirmCode: deleteConfirmCode,
          confirmPhrase: deleteConfirmPhrase
        })
      });
      showToast(
        t('companies.deleted_toast', { name: deleteTarget.name, code: deleteTarget.code }),
        'success'
      );
      setDeleteTarget(null);
      setDeletePassword('');
      setDeleteConfirmCode('');
      setDeleteConfirmPhrase('');
      await fetchManagedCompanies();
      triggerRefresh();
      return res;
    } catch (err) {
      setDeleteError(companyErrorText(t, err));
      return null;
    } finally {
      setDeleteBusy(false);
    }
  };

  const statusBadgeClass = (status) => {
    if (status === 'DEACTIVATED') return 'bg-amber-100 text-amber-800 border-amber-200';
    if (status === 'ARCHIVED') return 'bg-slate-200 text-slate-700 border-slate-300';
    return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  };

  const statusLabel = (status) => {
    if (status === 'DEACTIVATED') return t('companies.status_deactivated');
    if (status === 'ARCHIVED') return t('companies.status_archived');
    return t('companies.status_active');
  };

  const handleCurrencyChange = (nextCode) => {
    const upper = nextCode.toUpperCase().slice(0, 3);
    setForm((prev) => ({
      ...prev,
      currency_code: upper,
      currency_symbol: CURRENCY_SYMBOLS[upper] || prev.currency_symbol || upper
    }));
  };

  const deleteReady = Boolean(
    deleteTarget &&
    deletePassword.length > 0 &&
    deleteConfirmCode.trim().toUpperCase() === String(deleteTarget.code || '').toUpperCase() &&
    deleteConfirmPhrase.trim() === 'DELETE'
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-5" data-testid="company-management-panel">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-start gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" />
            <span>{t('companies.directory_title')}</span>
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">{t('companies.directory_subtitle')}</p>
        </div>
        <button
          type="button"
          data-testid="company-create-btn"
          onClick={openCreateModal}
          className="bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{t('companies.create_company_btn')}</span>
        </button>
      </div>

      {/* Search & Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            data-testid="company-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('companies.search_placeholder')}
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 text-[11px]">
          {['ALL', 'ACTIVE', 'DEACTIVATED', 'ARCHIVED'].map((st) => (
            <button
              key={st}
              type="button"
              data-testid={`company-filter-${st}`}
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded font-semibold transition ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(`companies.filter_${st.toLowerCase()}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Company List */}
      {loading && companiesList.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500">{t('common.loading')}</div>
      ) : companiesList.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
          {t('companies.no_companies_found')}
        </div>
      ) : (
        <div className="space-y-3" data-testid="company-directory-list">
          {companiesList.map((comp) => {
            const isCurrent = comp.is_active_session || (currentCompany && comp.id === currentCompany.id);
            const guards = comp.guards || {};
            const stats = comp.stats || {};
            return (
              <div
                key={comp.id}
                data-testid={`company-row-${comp.code}`}
                className={`rounded-lg border p-4 transition ${
                  isCurrent ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{comp.name}</span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-semibold">
                        {comp.code}
                      </span>
                      <span
                        data-testid={`company-status-${comp.code}`}
                        className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded border ${statusBadgeClass(comp.status)}`}
                      >
                        {statusLabel(comp.status)}
                      </span>
                      {isCurrent && (
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-blue-600 text-white flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{t('companies.current_session_badge')}</span>
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span>{t('companies.currency_label')}: <strong>{comp.currency_code} ({comp.currency_symbol})</strong></span>
                      {comp.country && <span>{t('companies.country_label')}: <strong>{comp.country}</strong></span>}
                      {comp.registration_number && <span>{t('companies.reg_number_short')}: <strong className="font-mono">{comp.registration_number}</strong></span>}
                      {comp.tax_id && <span>{t('common.tax_id')}: <strong className="font-mono">{comp.tax_id}</strong></span>}
                      <span>{t('companies.fiscal_year_short')}: <strong className="font-mono">{comp.fiscal_year_start || '01-01'} → {comp.fiscal_year_end || '12-31'}</strong></span>
                    </div>

                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5">
                      <span>{t('companies.stat_users')}: {stats.users || 0}</span>
                      <span>{t('companies.stat_invoices')}: {stats.salesInvoices || 0}</span>
                      <span>{t('companies.stat_bills')}: {stats.purchaseInvoices || 0}</span>
                      <span>{t('companies.stat_journals')}: {stats.journalEntries || 0}</span>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {comp.status === 'ACTIVE' && !isCurrent && (
                      <button
                        type="button"
                        data-testid={`company-switch-${comp.code}`}
                        onClick={() => handleSwitchTo(comp)}
                        className="px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        <span>{t('companies.switch_btn')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid={`company-details-${comp.code}`}
                      onClick={() => setDetailsCompany(comp)}
                      className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold flex items-center gap-1"
                    >
                      <Eye className="w-3 h-3" />
                      <span>{t('companies.details_btn')}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`company-edit-${comp.code}`}
                      onClick={() => openEditModal(comp)}
                      className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold flex items-center gap-1"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>{t('common.edit')}</span>
                    </button>

                    {comp.status === 'ACTIVE' && (
                      <button
                        type="button"
                        data-testid={`company-deactivate-${comp.code}`}
                        disabled={!guards.canDeactivate}
                        title={!guards.canDeactivate ? guardReasonText(t, guards.deactivateBlockedReason) : t('companies.deactivate_btn')}
                        onClick={() => {
                          setLifecycleAction({ type: 'deactivate', company: comp });
                          setLifecycleReason('');
                          setLifecycleError('');
                        }}
                        className="px-2.5 py-1.5 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-40 disabled:cursor-not-allowed text-amber-800 font-semibold flex items-center gap-1"
                      >
                        <PauseCircle className="w-3 h-3" />
                        <span>{t('companies.deactivate_btn')}</span>
                      </button>
                    )}

                    {comp.status === 'DEACTIVATED' && (
                      <button
                        type="button"
                        data-testid={`company-reactivate-${comp.code}`}
                        onClick={() => {
                          setLifecycleAction({ type: 'reactivate', company: comp });
                          setLifecycleReason('');
                          setLifecycleError('');
                        }}
                        className="px-2.5 py-1.5 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold flex items-center gap-1"
                      >
                        <PlayCircle className="w-3 h-3" />
                        <span>{t('companies.reactivate_btn')}</span>
                      </button>
                    )}

                    {comp.status !== 'ARCHIVED' && (
                      <button
                        type="button"
                        data-testid={`company-archive-${comp.code}`}
                        disabled={!guards.canArchive}
                        title={!guards.canArchive ? guardReasonText(t, guards.archiveBlockedReason) : t('companies.archive_btn')}
                        onClick={() => {
                          setLifecycleAction({ type: 'archive', company: comp });
                          setLifecycleReason('');
                          setLifecycleError('');
                        }}
                        className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold flex items-center gap-1"
                      >
                        <Archive className="w-3 h-3" />
                        <span>{t('companies.archive_btn')}</span>
                      </button>
                    )}

                    {comp.status === 'ARCHIVED' && (
                      <button
                        type="button"
                        data-testid={`company-restore-${comp.code}`}
                        onClick={() => {
                          setLifecycleAction({ type: 'restore', company: comp });
                          setLifecycleReason('');
                          setLifecycleError('');
                        }}
                        className="px-2.5 py-1.5 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('companies.restore_btn')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid={`company-delete-${comp.code}`}
                      disabled={!guards.canDelete}
                      title={!guards.canDelete ? guardReasonText(t, guards.deleteBlockedReason) : t('companies.permanent_delete_btn')}
                      onClick={() => {
                        setDeleteTarget(comp);
                        setDeletePassword('');
                        setDeleteConfirmCode('');
                        setDeleteConfirmPhrase('');
                        setDeleteError('');
                      }}
                      className="px-2.5 py-1.5 rounded-md border border-red-200 bg-white hover:bg-red-50 disabled:opacity-35 disabled:cursor-not-allowed text-red-700 font-semibold flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{t('companies.permanent_delete_btn')}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Company Modal */}
      {formModalMode && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" data-testid="company-form-modal">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between shrink-0">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-400" />
                <span>{formModalMode === 'create' ? t('companies.create_modal_title') : t('companies.edit_modal_title')}</span>
              </h3>
              <button type="button" onClick={() => setFormModalMode(null)} className="text-slate-400 hover:text-white p-1 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="p-5 overflow-y-auto space-y-4 text-xs">
              {formError && (
                <div role="alert" data-testid="company-form-error" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('settings.company_name')} *</label>
                  <input
                    type="text"
                    required
                    data-testid="company-input-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('companies.code_label')} *</label>
                  <input
                    type="text"
                    required
                    data-testid="company-input-code"
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                    placeholder={t('companies.code_placeholder')}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono uppercase focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('settings.legal_name')}</label>
                  <input
                    type="text"
                    data-testid="company-input-legal-name"
                    value={form.legal_name}
                    onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('companies.reg_number_label')}</label>
                  <input
                    type="text"
                    data-testid="company-input-reg-number"
                    value={form.registration_number}
                    onChange={(e) => setForm({ ...form, registration_number: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('common.tax_id')}</label>
                  <input
                    type="text"
                    data-testid="company-input-tax-id"
                    value={form.tax_id}
                    onChange={(e) => setForm({ ...form, tax_id: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('companies.country_label')}</label>
                  <input
                    type="text"
                    data-testid="company-input-country"
                    value={form.country}
                    onChange={(e) => setForm({ ...form, country: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('common.phone')}</label>
                  <input
                    type="text"
                    data-testid="company-input-phone"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('common.email')}</label>
                  <input
                    type="email"
                    data-testid="company-input-email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">{t('common.address')}</label>
                <input
                  type="text"
                  data-testid="company-input-address"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('settings.currency_code')} *</label>
                  <input
                    type="text"
                    required
                    maxLength={3}
                    data-testid="company-input-currency-code"
                    value={form.currency_code}
                    onChange={(e) => handleCurrencyChange(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono uppercase focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('settings.currency_symbol')}</label>
                  <input
                    type="text"
                    data-testid="company-input-currency-symbol"
                    value={form.currency_symbol}
                    onChange={(e) => setForm({ ...form, currency_symbol: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('settings.decimals')}</label>
                  <input
                    type="number"
                    min={0}
                    max={4}
                    data-testid="company-input-currency-decimals"
                    value={form.currency_decimals}
                    onChange={(e) => setForm({ ...form, currency_decimals: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('companies.fiscal_start_label')}</label>
                  <input
                    type="text"
                    data-testid="company-input-fy-start"
                    value={form.fiscal_year_start}
                    onChange={(e) => setForm({ ...form, fiscal_year_start: e.target.value })}
                    placeholder="01-01"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('companies.fiscal_end_label')}</label>
                  <input
                    type="text"
                    data-testid="company-input-fy-end"
                    value={form.fiscal_year_end}
                    onChange={(e) => setForm({ ...form, fiscal_year_end: e.target.value })}
                    placeholder="12-31"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('settings.valuation_method')}</label>
                  <select
                    data-testid="company-input-valuation"
                    value={form.inventory_valuation_method}
                    onChange={(e) => setForm({ ...form, inventory_valuation_method: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="WEIGHTED_AVERAGE">{t('settings.weighted_average')}</option>
                    <option value="FIFO">{t('settings.fifo')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{t('common.language')}</label>
                  <select
                    data-testid="company-input-language"
                    value={form.default_language}
                    onChange={(e) => setForm({ ...form, default_language: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="en">English (EN)</option>
                    <option value="fr">Français (FR)</option>
                    <option value="rw">Ikinyarwanda (RW)</option>
                  </select>
                </div>
                {formModalMode === 'create' && (
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">{t('companies.default_tax_rate_label')}</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.1"
                      data-testid="company-input-tax-rate"
                      value={form.default_tax_rate}
                      onChange={(e) => setForm({ ...form, default_tax_rate: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-5 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.tax_inclusive_pricing)}
                    onChange={(e) => setForm({ ...form, tax_inclusive_pricing: e.target.checked ? 1 : 0 })}
                    className="rounded border-slate-300"
                  />
                  <span className="text-slate-700 font-medium">{t('companies.tax_inclusive_label')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.require_goods_receipt)}
                    onChange={(e) => setForm({ ...form, require_goods_receipt: e.target.checked ? 1 : 0 })}
                    className="rounded border-slate-300"
                  />
                  <span className="text-slate-700 font-medium">{t('settings.require_goods_receipt')}</span>
                </label>
              </div>

              <div className="border-t border-slate-200 pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFormModalMode(null)}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={formBusy}
                  data-testid="company-form-submit"
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-semibold"
                >
                  {formBusy
                    ? t('common.loading')
                    : (formModalMode === 'create' ? t('companies.create_company_btn') : t('common.save'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Company Details Modal */}
      {detailsCompany && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" data-testid="company-details-modal">
          <div className="bg-white rounded-xl shadow-2xl max-w-xl w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-400" />
                <span>{detailsCompany.name} ({detailsCompany.code})</span>
              </h3>
              <button type="button" onClick={() => setDetailsCompany(null)} className="text-slate-400 hover:text-white p-1 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
                <div><span className="text-slate-500">{t('companies.status_label')}:</span> <strong>{statusLabel(detailsCompany.status)}</strong></div>
                <div><span className="text-slate-500">{t('settings.legal_name')}:</span> <strong>{detailsCompany.legal_name || '—'}</strong></div>
                <div><span className="text-slate-500">{t('companies.reg_number_label')}:</span> <strong className="font-mono">{detailsCompany.registration_number || '—'}</strong></div>
                <div><span className="text-slate-500">{t('common.tax_id')}:</span> <strong className="font-mono">{detailsCompany.tax_id || '—'}</strong></div>
                <div><span className="text-slate-500">{t('companies.country_label')}:</span> <strong>{detailsCompany.country || '—'}</strong></div>
                <div><span className="text-slate-500">{t('companies.currency_label')}:</span> <strong>{detailsCompany.currency_code} ({detailsCompany.currency_symbol})</strong></div>
                <div><span className="text-slate-500">{t('common.phone')}:</span> <strong>{detailsCompany.phone || '—'}</strong></div>
                <div><span className="text-slate-500">{t('common.email')}:</span> <strong>{detailsCompany.email || '—'}</strong></div>
                <div className="col-span-2"><span className="text-slate-500">{t('common.address')}:</span> <strong>{detailsCompany.address || '—'}</strong></div>
                <div><span className="text-slate-500">{t('companies.fiscal_year_short')}:</span> <strong className="font-mono">{detailsCompany.fiscal_year_start || '01-01'} → {detailsCompany.fiscal_year_end || '12-31'}</strong></div>
                <div><span className="text-slate-500">{t('settings.valuation_method')}:</span> <strong>{detailsCompany.inventory_valuation_method}</strong></div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  [t('companies.stat_users'), detailsCompany.stats?.users || 0],
                  [t('companies.stat_customers'), detailsCompany.stats?.customers || 0],
                  [t('companies.stat_suppliers'), detailsCompany.stats?.suppliers || 0],
                  [t('companies.stat_products'), detailsCompany.stats?.products || 0],
                  [t('companies.stat_invoices'), detailsCompany.stats?.salesInvoices || 0],
                  [t('companies.stat_journals'), detailsCompany.stats?.journalEntries || 0]
                ].map(([label, val]) => (
                  <div key={label} className="p-2.5 rounded-lg border border-slate-200 bg-white">
                    <div className="text-[10px] text-slate-500">{label}</div>
                    <div className="text-sm font-bold text-slate-900">{val}</div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setDetailsCompany(null)}
                  className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-md font-semibold"
                >
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Deactivate / Reactivate / Archive / Restore Confirmation Modal */}
      {lifecycleAction && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" data-testid="company-lifecycle-modal">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm">{t(`companies.confirm_${lifecycleAction.type}_title`)}</h3>
              <button type="button" onClick={() => setLifecycleAction(null)} className="text-slate-400 hover:text-white p-1 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleLifecycleConfirm} className="p-5 space-y-3.5 text-xs">
              <p className="text-slate-700 leading-relaxed">
                {t(`companies.confirm_${lifecycleAction.type}_desc`, {
                  name: lifecycleAction.company.name,
                  code: lifecycleAction.company.code
                })}
              </p>

              {(lifecycleAction.type === 'deactivate' || lifecycleAction.type === 'archive') && (
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('companies.reason_optional')}</label>
                  <input
                    type="text"
                    data-testid="company-lifecycle-reason"
                    value={lifecycleReason}
                    onChange={(e) => setLifecycleReason(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {lifecycleError && (
                <div role="alert" className="p-2.5 rounded bg-red-50 border border-red-200 text-red-700">
                  {lifecycleError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setLifecycleAction(null)}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md text-slate-700 font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={lifecycleBusy}
                  data-testid="company-lifecycle-confirm"
                  className={`px-4 py-1.5 rounded-md text-white font-semibold disabled:opacity-50 ${
                    lifecycleAction.type === 'deactivate'
                      ? 'bg-amber-600 hover:opacity-90'
                      : lifecycleAction.type === 'archive'
                        ? 'bg-slate-700 hover:bg-slate-800'
                        : 'bg-emerald-600 hover:opacity-90'
                  }`}
                >
                  {lifecycleBusy ? t('common.loading') : t(`companies.${lifecycleAction.type}_btn`)}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permanent Deletion Confirmation Modal (Non-Default Danger Action) */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" data-testid="company-delete-modal">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full overflow-hidden border border-red-200">
            <div className="bg-red-700 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <ShieldAlert className="w-4 h-4" />
                <span>{t('companies.delete_modal_title')}</span>
              </h3>
              <button type="button" onClick={() => setDeleteTarget(null)} className="text-slate-200 hover:text-white p-1 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePermanentDelete} className="p-5 space-y-3.5 text-xs">
              <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-900 space-y-1.5" role="alert">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                  <span>{t('companies.delete_warning_headline', { name: deleteTarget.name, code: deleteTarget.code })}</span>
                </div>
                <p className="text-[11px] leading-relaxed">{t('companies.delete_warning_body')}</p>
                <p className="text-[11px] font-semibold text-red-800">{t('companies.delete_backup_notice')}</p>
              </div>

              {deleteError && (
                <div role="alert" data-testid="company-delete-error" className="p-2.5 rounded bg-red-50 border border-red-200 text-red-700">
                  {deleteError}
                </div>
              )}

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  {t('companies.delete_confirm_code_label', { code: deleteTarget.code })}
                </label>
                <input
                  type="text"
                  required
                  data-testid="company-delete-code-input"
                  value={deleteConfirmCode}
                  onChange={(e) => setDeleteConfirmCode(e.target.value)}
                  placeholder={deleteTarget.code}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono uppercase focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  {t('companies.delete_confirm_phrase_label')}
                </label>
                <input
                  type="text"
                  required
                  data-testid="company-delete-phrase-input"
                  value={deleteConfirmPhrase}
                  onChange={(e) => setDeleteConfirmPhrase(e.target.value)}
                  placeholder={'DELETE'}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  {t('companies.delete_password_label')}
                </label>
                <input
                  type="password"
                  required
                  data-testid="company-delete-password-input"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md text-slate-700 font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={deleteBusy || !deleteReady}
                  data-testid="company-delete-confirm-btn"
                  className="px-4 py-1.5 rounded-md bg-rose-600 hover:opacity-90 disabled:opacity-40 text-white font-semibold"
                >
                  {deleteBusy ? t('common.loading') : t('companies.confirm_permanent_delete_btn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
