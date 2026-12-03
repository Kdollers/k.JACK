/**
 * DocumentCustomizationStudio.jsx — Independent Company Logo & Document
 * Template Customization Studio (Modification 2).
 *
 * Scoped strictly to one printing profile ('seller' or 'admin'):
 *   - Seller: Sales Receipts, Sales Invoices, Payment Receipts
 *   - Accounting & Business: Purchase Bills, Accounting Reports, Financial Statements
 *
 * Every change updates the live preview immediately from the exact HTML builder
 * used when printing. Saving, duplicating, activating, or restoring never
 * affects the other application's profile, logo, or templates.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { apiRequest, translateError } from '../services/api';
import {
  PAPER_SIZES,
  FONT_FAMILIES,
  FONT_SIZE_MIN,
  FONT_SIZE_MAX,
  LINE_SPACING_MIN,
  LINE_SPACING_MAX,
  MARGIN_MAX_MM,
  PROFILE_DOCUMENT_TYPES,
  DOCUMENT_TYPE_META,
  LOGO_POSITIONS,
  LOGO_WIDTH_MIN_MM,
  LOGO_WIDTH_MAX_MM,
  LOGO_HEIGHT_MIN_MM,
  LOGO_HEIGHT_MAX_MM,
  SECTION_SPACING_MIN_MM,
  SECTION_SPACING_MAX_MM,
  TEMPLATE_SHOW_FIELDS,
  TEMPLATE_FIELD_LABEL_KEYS,
  isValidLogoFile,
  defaultTemplateConfig,
  normaliseTemplateConfig,
  sampleDocumentForType,
  pageWidthMm
} from '../receipt/documentTemplates.js';
import { buildDocumentHtml } from '../receipt/buildDocumentHtml.js';
import useReceiptPrinting from '../receipt/useReceiptPrinting.js';
import {
  Upload,
  Trash2,
  Save,
  Copy,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Printer,
  Image as ImageIcon,
  FileText,
  Star
} from 'lucide-react';

function SmallField({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-semibold text-slate-600 mb-1">{label}</span>
      {children}
      {hint ? <span className="block text-[10px] text-slate-400 mt-0.5">{hint}</span> : null}
    </label>
  );
}

function NumField({ value, onChange, min, max, step = 1, suffix, disabled, testId }) {
  return (
    <span className="flex items-center space-x-1">
      <input
        type="number"
        data-testid={testId}
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full px-2 py-1.5 border border-slate-300 rounded-md text-xs font-mono focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
      />
      {suffix ? <span className="text-[10px] text-slate-400 whitespace-nowrap">{suffix}</span> : null}
    </span>
  );
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DocumentCustomizationStudio({
  profileId = 'seller',
  mode = 'templates', // 'logo' | 'templates'
  company = {},
  canEdit = true,
  onLogoChanged
}) {
  const { t } = useI18n();
  const printing = useReceiptPrinting(profileId);
  const fileInputRef = useRef(null);
  const frameRef = useRef(null);

  const docTypes = PROFILE_DOCUMENT_TYPES[profileId] || PROFILE_DOCUMENT_TYPES.seller;
  const [activeDocType, setActiveDocType] = useState(docTypes[0]);

  const [logo, setLogo] = useState({ hasLogo: false, dataUrl: null, filename: '', mimeType: null, byteSize: 0 });
  const [templates, setTemplates] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [draftName, setDraftName] = useState('');
  const [draftConfig, setDraftConfig] = useState(() => defaultTemplateConfig(profileId, docTypes[0]));

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null); // { ok: boolean, text: string }

  const showStatus = useCallback((ok, text) => {
    setStatus({ ok, text });
    setTimeout(() => {
      setStatus((prev) => (prev && prev.text === text ? null : prev));
    }, 4000);
  }, []);

  // Load independent logo for THIS profile only
  const loadLogo = useCallback(async () => {
    try {
      const res = await apiRequest(`/api/printing/logos/${encodeURIComponent(profileId)}`);
      if (res) {
        setLogo(res);
        if (typeof onLogoChanged === 'function') onLogoChanged(profileId, res);
      }
    } catch (_) { /* ignore when unauthenticated/offline */ }
  }, [profileId, onLogoChanged]);

  // Load templates for THIS profile only
  const loadTemplates = useCallback(async (preferredId = null, preferredDocType = null) => {
    try {
      const res = await apiRequest(`/api/printing/templates?profileId=${encodeURIComponent(profileId)}`);
      const list = (res && Array.isArray(res.templates)) ? res.templates : [];
      setTemplates(list);

      const targetDocType = preferredDocType || activeDocType;
      const forType = list.filter((item) => item.documentType === targetDocType);
      const chosen =
        (preferredId && forType.find((item) => item.id === preferredId)) ||
        forType.find((item) => item.isDefault) ||
        forType[0] ||
        null;

      if (chosen) {
        setSelectedId(chosen.id);
        setDraftName(chosen.name);
        setDraftConfig(normaliseTemplateConfig(chosen.config, profileId, targetDocType));
      } else {
        setSelectedId(`builtin:${profileId}:${targetDocType}`);
        setDraftName('');
        setDraftConfig(defaultTemplateConfig(profileId, targetDocType));
      }
    } catch (_) {
      setTemplates([]);
    }
  }, [profileId, activeDocType]);

  useEffect(() => {
    loadLogo();
  }, [loadLogo]);

  useEffect(() => {
    loadTemplates(null, activeDocType);
  }, [profileId, activeDocType]);

  const templatesForType = useMemo(
    () => templates.filter((item) => item.documentType === activeDocType),
    [templates, activeDocType]
  );

  const selectedTemplate = useMemo(
    () => templatesForType.find((item) => item.id === selectedId) || templatesForType[0] || null,
    [templatesForType, selectedId]
  );

  const selectTemplate = useCallback((tpl) => {
    if (!tpl) return;
    setSelectedId(tpl.id);
    setDraftName(tpl.name);
    setDraftConfig(normaliseTemplateConfig(tpl.config, profileId, tpl.documentType));
  }, [profileId]);

  const updateConfig = useCallback((patch) => {
    setDraftConfig((prev) => normaliseTemplateConfig({ ...prev, ...patch }, profileId, activeDocType));
  }, [profileId, activeDocType]);

  const updateOverride = useCallback((field, value) => {
    setDraftConfig((prev) => normaliseTemplateConfig({
      ...prev,
      companyOverride: { ...(prev.companyOverride || {}), [field]: value }
    }, profileId, activeDocType));
  }, [profileId, activeDocType]);

  const toggleShow = useCallback((field, checked) => {
    setDraftConfig((prev) => normaliseTemplateConfig({
      ...prev,
      show: { ...(prev.show || {}), [field]: checked }
    }, profileId, activeDocType));
  }, [profileId, activeDocType]);

  // ---------------- Logo upload & removal ----------------
  const handleLogoFile = useCallback((event) => {
    const file = event.target && event.target.files && event.target.files[0];
    if (event.target) event.target.value = '';
    if (!file || !canEdit) return;

    const check = isValidLogoFile(file);
    if (!check.ok) {
      showStatus(false, t(`errors.${check.code}`));
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      setBusy(true);
      try {
        const saved = await apiRequest(`/api/printing/logos/${encodeURIComponent(profileId)}`, {
          method: 'PUT',
          body: JSON.stringify({ dataUrl, filename: file.name })
        });
        setLogo(saved);
        if (typeof onLogoChanged === 'function') onLogoChanged(profileId, saved);
        showStatus(true, t('printing.logo_saved'));
      } catch (err) {
        showStatus(false, translateError(t, err));
      } finally {
        setBusy(false);
      }
    };
    reader.onerror = () => {
      showStatus(false, t('errors.INVALID_LOGO_FORMAT'));
    };
    reader.readAsDataURL(file);
  }, [canEdit, profileId, onLogoChanged, showStatus, t]);

  const handleRemoveLogo = useCallback(async () => {
    if (!canEdit) return;
    setBusy(true);
    try {
      const cleared = await apiRequest(`/api/printing/logos/${encodeURIComponent(profileId)}`, {
        method: 'DELETE'
      });
      setLogo(cleared);
      if (typeof onLogoChanged === 'function') onLogoChanged(profileId, cleared);
      showStatus(true, t('printing.logo_removed'));
    } catch (err) {
      showStatus(false, translateError(t, err));
    } finally {
      setBusy(false);
    }
  }, [canEdit, profileId, onLogoChanged, showStatus, t]);

  // ---------------- Template CRUD actions ----------------
  const handleSaveTemplate = async () => {
    if (!canEdit || !selectedId) return;
    setBusy(true);
    try {
      const saved = await apiRequest(`/api/printing/templates/${encodeURIComponent(selectedId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: draftName,
          config: draftConfig,
          profileId,
          documentType: activeDocType
        })
      });
      await loadTemplates(saved.id, activeDocType);
      showStatus(true, t('printing.template_saved'));
    } catch (err) {
      showStatus(false, translateError(t, err));
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicateTemplate = async () => {
    if (!canEdit || !selectedId) return;
    setBusy(true);
    try {
      const copyName = `${draftName || t(DOCUMENT_TYPE_META[activeDocType].labelKey)} (${t('printing.copy_suffix')})`;
      const dup = await apiRequest(`/api/printing/templates/${encodeURIComponent(selectedId)}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({ name: copyName })
      });
      await loadTemplates(dup.id, activeDocType);
      showStatus(true, t('printing.template_duplicated'));
    } catch (err) {
      showStatus(false, translateError(t, err));
    } finally {
      setBusy(false);
    }
  };

  const handleActivateTemplate = async () => {
    if (!canEdit || !selectedId) return;
    setBusy(true);
    try {
      const active = await apiRequest(`/api/printing/templates/${encodeURIComponent(selectedId)}/activate`, {
        method: 'POST'
      });
      await loadTemplates(active.id, activeDocType);
      showStatus(true, t('printing.template_activated'));
    } catch (err) {
      showStatus(false, translateError(t, err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreTemplate = async () => {
    if (!canEdit || !selectedId) return;
    setBusy(true);
    try {
      const restored = await apiRequest(`/api/printing/templates/${encodeURIComponent(selectedId)}/restore`, {
        method: 'POST'
      });
      await loadTemplates(restored.id, activeDocType);
      showStatus(true, t('printing.template_restored'));
    } catch (err) {
      showStatus(false, translateError(t, err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTemplate = async () => {
    if (!canEdit || !selectedTemplate || selectedTemplate.isBuiltin) return;
    setBusy(true);
    try {
      await apiRequest(`/api/printing/templates/${encodeURIComponent(selectedTemplate.id)}`, {
        method: 'DELETE'
      });
      await loadTemplates(null, activeDocType);
      showStatus(true, t('printing.template_deleted'));
    } catch (err) {
      showStatus(false, translateError(t, err));
    } finally {
      setBusy(false);
    }
  };

  // ---------------- Live Document Preview ----------------
  const labels = useMemo(() => ({
    'printing.phone': t('printing.phone'),
    'printing.tax_id': t('printing.tax_id'),
    'printing.number': t('printing.number'),
    'printing.date': t('printing.date'),
    'printing.due_date': t('common.due_date'),
    'printing.period': t('printing.period_label'),
    'printing.cashier': t('printing.cashier'),
    'printing.customer': t('printing.customer'),
    'printing.transaction_ref': t('printing.transaction_ref'),
    'printing.account': t('printing.account_label'),
    'printing.item': t('common.description'),
    'printing.qty': t('common.qty'),
    'printing.unit_price': t('common.unit_price'),
    'printing.amount': t('common.amount'),
    'printing.subtotal': t('printing.subtotal'),
    'printing.tax': t('printing.tax'),
    'printing.discount': t('printing.discount'),
    'printing.total': t('printing.total'),
    'printing.paid': t('printing.paid'),
    'printing.balance_due': t('printing.balance_due'),
    'printing.balance_remaining': t('printing.balance_remaining'),
    'printing.amount_received': t('printing.amount_received'),
    'printing.change': t('printing.change'),
    'printing.method': t('printing.method'),
    'printing.returned': t('printing.returned'),
    'printing.includes_returns': t('printing.includes_returns')
  }), [t]);

  const sampleDoc = useMemo(
    () => sampleDocumentForType(activeDocType, company?.currencyCode || 'USD'),
    [activeDocType, company?.currencyCode]
  );

  const previewHtml = useMemo(
    () => buildDocumentHtml(sampleDoc, company, draftConfig, {
      profileId,
      documentType: activeDocType,
      logoDataUrl: logo?.hasLogo ? logo.dataUrl : null,
      labels
    }),
    [sampleDoc, company, draftConfig, profileId, activeDocType, logo, labels]
  );

  useEffect(() => {
    if (mode !== 'templates' || !frameRef.current) return;
    try {
      const doc = frameRef.current.contentDocument;
      if (!doc) return;
      doc.open();
      doc.write(previewHtml);
      doc.close();
    } catch (_) { /* best-effort live preview */ }
  }, [mode, previewHtml]);

  const handlePrintSample = async () => {
    const res = await printing.printReceipt(previewHtml, draftConfig);
    showStatus(res.ok, res.ok ? t('printing.sent') : res.error);
  };

  // =========================================================================
  // MODE 1: COMPANY LOGO PANEL
  // =========================================================================
  if (mode === 'logo') {
    return (
      <div className="space-y-4" data-testid={`logo-manager-${profileId}`}>
        {status ? (
          <div
            data-testid="logo-status-banner"
            className={`flex items-start space-x-2 px-3 py-2 rounded-lg text-xs ${
              status.ok
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {status.ok
              ? <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
              : <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />}
            <span>{status.text}</span>
          </div>
        ) : null}

        {!canEdit ? (
          <div className="flex items-start space-x-2 px-3 py-2 rounded-lg text-xs bg-slate-50 text-slate-700 border border-slate-200">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-500" />
            <span>{t('printing.read_only_notice')}</span>
          </div>
        ) : null}

        <section className="border border-slate-200 rounded-xl p-5 bg-white space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
                <ImageIcon className="w-4 h-4 text-slate-500" />
                <span>{t('printing.logo_section_title')}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">{t('printing.logo_section_desc')}</p>
            </div>
            <div className="flex items-center space-x-2">
              <input
                ref={fileInputRef}
                data-testid="logo-file-input"
                type="file"
                accept=".png,.jpg,.jpeg,image/png,image/jpeg"
                disabled={!canEdit || busy}
                onChange={handleLogoFile}
                className="hidden"
              />
              <button
                type="button"
                data-testid="logo-upload-btn"
                disabled={!canEdit || busy}
                onClick={() => fileInputRef.current && fileInputRef.current.click()}
                className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{logo.hasLogo ? t('printing.logo_replace') : t('printing.logo_upload')}</span>
              </button>
              {logo.hasLogo ? (
                <button
                  type="button"
                  data-testid="logo-remove-btn"
                  disabled={!canEdit || busy}
                  onClick={handleRemoveLogo}
                  className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold transition disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('printing.logo_remove')}</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 flex flex-col items-center justify-center min-h-[180px]">
            {logo.hasLogo && logo.dataUrl ? (
              <div className="text-center space-y-3">
                <img
                  data-testid="logo-preview-img"
                  src={logo.dataUrl}
                  alt={t('printing.logo_section_title')}
                  className="max-h-36 max-w-xs mx-auto object-contain bg-white p-2 rounded-lg border border-slate-200 shadow-sm"
                />
                <div className="text-[11px] text-slate-600 space-x-3">
                  {logo.filename ? <span className="font-semibold">{logo.filename}</span> : null}
                  {logo.mimeType ? <span className="font-mono text-slate-500">{logo.mimeType}</span> : null}
                  {logo.byteSize ? <span className="text-slate-500">{formatBytes(logo.byteSize)}</span> : null}
                </div>
              </div>
            ) : (
              <div className="text-center space-y-1" data-testid="logo-empty-state">
                <ImageIcon className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs font-semibold text-slate-700">{t('printing.logo_empty')}</p>
                <p className="text-[11px] text-slate-500">{t('printing.logo_formats_hint')}</p>
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500">{t('printing.logo_isolation_hint')}</p>
        </section>
      </div>
    );
  }

  // =========================================================================
  // MODE 2: DOCUMENT TEMPLATES STUDIO + LIVE IMMEDIATE PREVIEW
  // =========================================================================
  // Render the iframe at its true CSS physical page width (96 dpi = 3.7795 px/mm)
  // and cleanly scale down wide sheets (like A4 = 794px) to fit the preview pane
  // without clipping the right edge, while keeping thermal rolls at crisp 1:1.
  const naturalWidthPx = Math.max(220, Math.round(pageWidthMm(draftConfig) * 3.7795));
  const maxPaneWidthPx = 490;
  const previewScale = naturalWidthPx > maxPaneWidthPx ? (maxPaneWidthPx / naturalWidthPx) : 1;
  const naturalHeightPx = draftConfig.paper === 'A4' ? 1020 : 620;
  const scaledWidthPx = Math.round(naturalWidthPx * previewScale);
  const scaledHeightPx = Math.round(naturalHeightPx * previewScale);

  return (
    <div className="space-y-4" data-testid={`template-studio-${profileId}`}>
      {status ? (
        <div
          data-testid="template-status-banner"
          className={`flex items-start space-x-2 px-3 py-2 rounded-lg text-xs ${
            status.ok
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {status.ok
            ? <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
            : <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />}
          <span>{status.text}</span>
        </div>
      ) : null}

      {!canEdit ? (
        <div className="flex items-start space-x-2 px-3 py-2 rounded-lg text-xs bg-slate-50 text-slate-700 border border-slate-200">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-500" />
          <span>{t('printing.read_only_notice')}</span>
        </div>
      ) : null}

      {/* 1. Document Type Selector (strictly scoped to this profile) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5" role="tablist" aria-label={t('printing.doc_types_title')}>
        {docTypes.map((dt) => {
          const meta = DOCUMENT_TYPE_META[dt];
          const isCurrent = activeDocType === dt;
          const activeForType = templates.find((item) => item.documentType === dt && item.isDefault);
          return (
            <button
              key={dt}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              data-testid={`doctype-tab-${dt}`}
              onClick={() => setActiveDocType(dt)}
              className={`text-left rounded-xl border p-3 transition ${
                isCurrent
                  ? 'border-blue-300 bg-blue-50 shadow-sm'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center space-x-1.5">
                <FileText className="w-3.5 h-3.5 text-slate-600" />
                <span className="text-xs font-bold text-slate-900">{t(meta.labelKey)}</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">{t(meta.descKey)}</p>
              {activeForType ? (
                <div className="mt-1.5 text-[10px] text-slate-600 font-medium">
                  {activeForType.name} · {activeForType.config?.paper}
                </div>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 2. Saved Templates Bar (select, save, duplicate, activate, restore, delete) */}
      <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {templatesForType.map((tpl) => {
              const isChosen = tpl.id === selectedId;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`template-pill-${tpl.id}`}
                  onClick={() => selectTemplate(tpl)}
                  className={`inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition ${
                    isChosen
                      ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <span>{tpl.name}</span>
                  {tpl.isDefault ? (
                    <span
                      data-testid="template-active-badge"
                      className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white"
                    >
                      {t('printing.template_active_tag')}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="template-save-btn"
              disabled={!canEdit || busy}
              onClick={handleSaveTemplate}
              className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t('printing.template_save')}</span>
            </button>

            {selectedTemplate && !selectedTemplate.isDefault ? (
              <button
                type="button"
                data-testid="template-activate-btn"
                disabled={!canEdit || busy}
                onClick={handleActivateTemplate}
                className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition disabled:opacity-50"
              >
                <Star className="w-3.5 h-3.5" />
                <span>{t('printing.template_set_active')}</span>
              </button>
            ) : null}

            <button
              type="button"
              data-testid="template-duplicate-btn"
              disabled={!canEdit || busy}
              onClick={handleDuplicateTemplate}
              className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{t('printing.template_duplicate')}</span>
            </button>

            <button
              type="button"
              data-testid="template-restore-btn"
              disabled={!canEdit || busy}
              onClick={handleRestoreTemplate}
              className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('printing.template_restore')}</span>
            </button>

            {selectedTemplate && !selectedTemplate.isBuiltin ? (
              <button
                type="button"
                data-testid="template-delete-btn"
                disabled={!canEdit || busy}
                onClick={handleDeleteTemplate}
                className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold transition disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('common.delete')}</span>
              </button>
            ) : null}

            <button
              type="button"
              data-testid="template-print-sample-btn"
              disabled={printing.busy}
              onClick={handlePrintSample}
              className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{t('printing.print_sample')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3. Two-column Workspace: Design Controls (left) + Immediate Live Preview (right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-6 space-y-4">
          {/* Template Identity & Paper Format */}
          <section className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">{t('printing.group_general_paper')}</h4>
            <SmallField label={t('printing.template_name')}>
              <input
                type="text"
                data-testid="template-name-input"
                maxLength={80}
                disabled={!canEdit}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
              />
            </SmallField>

            <div>
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">{t('printing.section_paper')}</span>
              <div className="grid grid-cols-4 gap-1.5">
                {Object.values(PAPER_SIZES).map((size) => (
                  <button
                    key={size.id}
                    type="button"
                    disabled={!canEdit}
                    data-testid={`template-paper-${size.id}`}
                    onClick={() => updateConfig({
                      paper: size.id,
                      show: { ...draftConfig.show, cutLine: size.roll }
                    })}
                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition disabled:opacity-60 ${
                      draftConfig.paper === size.id
                        ? 'border-blue-300 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {t(size.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            {draftConfig.paper === 'custom' ? (
              <div className="grid grid-cols-2 gap-2">
                <SmallField label={t('printing.custom_width')}>
                  <NumField value={draftConfig.customWidthMm} min={20} max={400} suffix="mm" disabled={!canEdit}
                    onChange={(v) => updateConfig({ customWidthMm: v })} />
                </SmallField>
                <SmallField label={t('printing.custom_height')}>
                  <NumField value={draftConfig.customHeightMm} min={0} max={2000} suffix="mm" disabled={!canEdit}
                    onChange={(v) => updateConfig({ customHeightMm: v })} />
                </SmallField>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <SmallField label={t('printing.copies')}>
                <NumField value={draftConfig.copies} min={1} max={10} disabled={!canEdit}
                  onChange={(v) => updateConfig({ copies: v })} />
              </SmallField>
              <SmallField label={t('printing.section_spacing')}>
                <NumField value={draftConfig.sectionSpacingMm} min={SECTION_SPACING_MIN_MM} max={SECTION_SPACING_MAX_MM} suffix="mm" disabled={!canEdit}
                  onChange={(v) => updateConfig({ sectionSpacingMm: v })} />
              </SmallField>
            </div>
          </section>

          {/* Logo Size, Position & Alignment */}
          <section className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">{t('printing.group_logo_layout')}</h4>
            <div className="grid grid-cols-2 gap-2">
              <SmallField label={t('printing.logo_width')}>
                <NumField
                  testId="template-logo-width-input"
                  value={draftConfig.logoWidthMm}
                  min={LOGO_WIDTH_MIN_MM}
                  max={LOGO_WIDTH_MAX_MM}
                  suffix="mm"
                  disabled={!canEdit}
                  onChange={(v) => updateConfig({ logoWidthMm: v })}
                />
              </SmallField>
              <SmallField label={t('printing.logo_height')}>
                <NumField
                  testId="template-logo-height-input"
                  value={draftConfig.logoMaxHeightMm}
                  min={LOGO_HEIGHT_MIN_MM}
                  max={LOGO_HEIGHT_MAX_MM}
                  suffix="mm"
                  disabled={!canEdit}
                  onChange={(v) => updateConfig({ logoMaxHeightMm: v })}
                />
              </SmallField>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <SmallField label={t('printing.logo_position')}>
                <select
                  data-testid="template-logo-position-select"
                  disabled={!canEdit}
                  value={draftConfig.logoPosition}
                  onChange={(e) => updateConfig({ logoPosition: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                >
                  {LOGO_POSITIONS.map((p) => (
                    <option key={p.id} value={p.id}>{t(p.labelKey)}</option>
                  ))}
                </select>
              </SmallField>
              <SmallField label={t('printing.logo_align')}>
                <select
                  data-testid="template-logo-align-select"
                  disabled={!canEdit}
                  value={draftConfig.logoAlign}
                  onChange={(e) => updateConfig({ logoAlign: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                >
                  <option value="left">{t('printing.align_left')}</option>
                  <option value="center">{t('printing.align_center')}</option>
                  <option value="right">{t('printing.align_right')}</option>
                </select>
              </SmallField>
            </div>
          </section>

          {/* Company Information Overrides */}
          <section className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
            <div>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">{t('printing.group_company_info')}</h4>
              <p className="text-[10px] text-slate-500 mt-0.5">{t('printing.company_override_hint')}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <SmallField label={t('printing.field_businessName')}>
                <input
                  type="text"
                  data-testid="template-company-name-input"
                  disabled={!canEdit}
                  maxLength={120}
                  placeholder={company?.name || ''}
                  value={draftConfig.companyOverride?.name || ''}
                  onChange={(e) => updateOverride('name', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                />
              </SmallField>
              <SmallField label={t('printing.field_phone')}>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={60}
                  placeholder={company?.phone || ''}
                  value={draftConfig.companyOverride?.phone || ''}
                  onChange={(e) => updateOverride('phone', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                />
              </SmallField>
              <SmallField label={t('printing.field_email')}>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={120}
                  placeholder={company?.email || ''}
                  value={draftConfig.companyOverride?.email || ''}
                  onChange={(e) => updateOverride('email', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                />
              </SmallField>
              <SmallField label={t('printing.field_taxId')}>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={60}
                  placeholder={company?.taxId || ''}
                  value={draftConfig.companyOverride?.taxId || ''}
                  onChange={(e) => updateOverride('taxId', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                />
              </SmallField>
            </div>
            <SmallField label={t('printing.field_address')}>
              <input
                type="text"
                disabled={!canEdit}
                maxLength={220}
                placeholder={company?.address || ''}
                value={draftConfig.companyOverride?.address || ''}
                onChange={(e) => updateOverride('address', e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
              />
            </SmallField>
          </section>

          {/* Titles, Headers, Footers & Custom Messages */}
          <section className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">{t('printing.group_titles_messages')}</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <SmallField label={t('printing.document_title')}>
                <input
                  type="text"
                  data-testid="template-title-input"
                  disabled={!canEdit}
                  maxLength={80}
                  value={draftConfig.title}
                  onChange={(e) => updateConfig({ title: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                />
              </SmallField>
              <SmallField label={t('printing.header_text')}>
                <input
                  type="text"
                  data-testid="template-header-input"
                  disabled={!canEdit}
                  maxLength={240}
                  value={draftConfig.headerText}
                  onChange={(e) => updateConfig({ headerText: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                />
              </SmallField>
            </div>
            <SmallField label={t('printing.custom_message')}>
              <textarea
                rows={2}
                data-testid="template-custom-msg-input"
                disabled={!canEdit}
                maxLength={400}
                value={draftConfig.customMessage}
                onChange={(e) => updateConfig({ customMessage: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
              />
            </SmallField>
            <SmallField label={t('printing.footer_message')}>
              <input
                type="text"
                data-testid="template-footer-input"
                disabled={!canEdit}
                maxLength={240}
                value={draftConfig.footerMessage}
                onChange={(e) => updateConfig({ footerMessage: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
              />
            </SmallField>
          </section>

          {/* Typography, Alignment & Margins */}
          <section className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">{t('printing.section_appearance')}</h4>
            <div className="grid grid-cols-3 gap-2">
              <SmallField label={t('printing.font_family')}>
                <select
                  data-testid="template-font-select"
                  disabled={!canEdit}
                  value={draftConfig.fontFamily}
                  onChange={(e) => updateConfig({ fontFamily: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                >
                  {FONT_FAMILIES.map((f) => (
                    <option key={f.id} value={f.id}>{t(f.labelKey)}</option>
                  ))}
                </select>
              </SmallField>
              <SmallField label={t('printing.font_size')}>
                <NumField
                  value={draftConfig.fontSize}
                  min={FONT_SIZE_MIN}
                  max={FONT_SIZE_MAX}
                  step={0.5}
                  suffix="pt"
                  disabled={!canEdit}
                  onChange={(v) => updateConfig({ fontSize: v })}
                />
              </SmallField>
              <SmallField label={t('printing.line_spacing')}>
                <NumField
                  value={draftConfig.lineSpacing}
                  min={LINE_SPACING_MIN}
                  max={LINE_SPACING_MAX}
                  step={0.05}
                  disabled={!canEdit}
                  onChange={(v) => updateConfig({ lineSpacing: v })}
                />
              </SmallField>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <SmallField label={t('printing.heading_align')}>
                <select
                  disabled={!canEdit}
                  value={draftConfig.align}
                  onChange={(e) => updateConfig({ align: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                >
                  <option value="left">{t('printing.align_left')}</option>
                  <option value="center">{t('printing.align_center')}</option>
                  <option value="right">{t('printing.align_right')}</option>
                </select>
              </SmallField>
              <SmallField label={t('printing.body_align')}>
                <select
                  disabled={!canEdit}
                  value={draftConfig.bodyAlign}
                  onChange={(e) => updateConfig({ bodyAlign: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                >
                  <option value="left">{t('printing.align_left')}</option>
                  <option value="center">{t('printing.align_center')}</option>
                  <option value="right">{t('printing.align_right')}</option>
                </select>
              </SmallField>
            </div>

            <label className="inline-flex items-center space-x-2 text-xs text-slate-700">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={draftConfig.bold}
                onChange={(e) => updateConfig({ bold: e.target.checked })}
              />
              <span>{t('printing.bold')}</span>
            </label>

            <div className="grid grid-cols-4 gap-2">
              <SmallField label={t('printing.margin_top')}>
                <NumField value={draftConfig.marginTopMm} min={0} max={MARGIN_MAX_MM} suffix="mm" disabled={!canEdit}
                  onChange={(v) => updateConfig({ marginTopMm: v })} />
              </SmallField>
              <SmallField label={t('printing.margin_right')}>
                <NumField value={draftConfig.marginRightMm} min={0} max={MARGIN_MAX_MM} suffix="mm" disabled={!canEdit}
                  onChange={(v) => updateConfig({ marginRightMm: v })} />
              </SmallField>
              <SmallField label={t('printing.margin_bottom')}>
                <NumField value={draftConfig.marginBottomMm} min={0} max={MARGIN_MAX_MM} suffix="mm" disabled={!canEdit}
                  onChange={(v) => updateConfig({ marginBottomMm: v })} />
              </SmallField>
              <SmallField label={t('printing.margin_left')}>
                <NumField value={draftConfig.marginLeftMm} min={0} max={MARGIN_MAX_MM} suffix="mm" disabled={!canEdit}
                  onChange={(v) => updateConfig({ marginLeftMm: v })} />
              </SmallField>
            </div>
          </section>

          {/* Visible Document Information */}
          <section className="border border-slate-200 rounded-xl p-4 bg-white space-y-2.5">
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">{t('printing.fields_heading')}</h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {TEMPLATE_SHOW_FIELDS.map((field) => (
                <label key={field} className="inline-flex items-center space-x-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(draftConfig.show && draftConfig.show[field])}
                    onChange={(e) => toggleShow(field, e.target.checked)}
                  />
                  <span>{t(TEMPLATE_FIELD_LABEL_KEYS[field])}</span>
                </label>
              ))}
            </div>
          </section>
        </div>

        {/* Right Column: Immediate Live Preview */}
        <div className="xl:col-span-6">
          <section className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">{t('printing.live_preview_title')}</h4>
                <p className="text-[10px] text-slate-500">{t('printing.live_preview_hint')}</p>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                {draftConfig.paper} · {pageWidthMm(draftConfig)}mm
              </span>
            </div>

            <div className="rounded-lg bg-slate-100 border border-slate-200 p-4 overflow-x-auto flex justify-center">
              <div
                style={{ width: `${scaledWidthPx}px`, height: `${scaledHeightPx}px` }}
                className="relative overflow-hidden bg-white border border-slate-300 rounded shadow-sm flex-shrink-0"
              >
                <iframe
                  ref={frameRef}
                  data-testid="template-live-preview-iframe"
                  title={t('printing.live_preview_title')}
                  style={{
                    width: `${naturalWidthPx}px`,
                    height: `${naturalHeightPx}px`,
                    transform: previewScale < 1 ? `scale(${previewScale})` : undefined,
                    transformOrigin: 'top left'
                  }}
                  className="bg-white border-0 block"
                />
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
