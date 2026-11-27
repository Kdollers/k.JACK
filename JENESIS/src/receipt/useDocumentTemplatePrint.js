/**
 * useDocumentTemplatePrint.js — Loads the active saved template, independent
 * company logo, and printer profile for any of the 6 document types and
 * prints through useReceiptPrinting (Electron desktop or browser fallback).
 *
 * Strictly READ ONLY: never modifies any transaction, invoice, payment, or report.
 */
import { useCallback, useState } from 'react';
import { apiRequest } from '../services/api';
import { buildDocumentHtml } from './buildDocumentHtml.js';
import { defaultTemplateConfig, normaliseTemplateConfig } from './documentTemplates.js';
import useReceiptPrinting from './useReceiptPrinting.js';

function hasSession() {
  try {
    return typeof sessionStorage !== 'undefined' && Boolean(sessionStorage.getItem('genesis_session_token'));
  } catch (_) {
    return false;
  }
}

export default function useDocumentTemplatePrint(profileId = 'seller') {
  const printing = useReceiptPrinting(profileId);
  const [loadingTemplate, setLoadingTemplate] = useState(false);

  const loadActiveBundle = useCallback(async (documentType) => {
    if (!hasSession()) {
      return {
        profileId,
        documentType,
        template: {
          id: `builtin:${profileId}:${documentType}`,
          name: documentType,
          config: defaultTemplateConfig(profileId, documentType)
        },
        logo: { hasLogo: false, dataUrl: null },
        profile: { layout: { printerName: null } }
      };
    }
    setLoadingTemplate(true);
    try {
      const res = await apiRequest(
        `/api/printing/templates/active/${encodeURIComponent(profileId)}/${encodeURIComponent(documentType)}`
      );
      return res;
    } catch (_) {
      return {
        profileId,
        documentType,
        template: {
          id: `builtin:${profileId}:${documentType}`,
          name: documentType,
          config: defaultTemplateConfig(profileId, documentType)
        },
        logo: { hasLogo: false, dataUrl: null },
        profile: { layout: { printerName: null } }
      };
    } finally {
      setLoadingTemplate(false);
    }
  }, [profileId]);

  const printWithTemplate = useCallback(async (documentType, doc, company, labels = {}) => {
    const bundle = await loadActiveBundle(documentType);
    const cfg = normaliseTemplateConfig(
      bundle?.template?.config || defaultTemplateConfig(profileId, documentType),
      profileId,
      documentType
    );
    const html = buildDocumentHtml(doc, company, cfg, {
      profileId,
      documentType,
      logoDataUrl: bundle?.logo?.hasLogo ? bundle.logo.dataUrl : null,
      labels
    });
    const layoutForPrinter = {
      ...cfg,
      printerName: bundle?.profile?.layout?.printerName || null
    };
    const result = await printing.printReceipt(html, layoutForPrinter);
    return {
      ...result,
      templateName: bundle?.template?.name || null,
      html
    };
  }, [loadActiveBundle, printing, profileId]);

  return {
    busy: printing.busy || loadingTemplate,
    loadActiveBundle,
    printWithTemplate
  };
}
