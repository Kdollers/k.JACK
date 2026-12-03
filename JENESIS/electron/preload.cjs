'use strict';
/**
 * Preload script: the ONLY bridge between the JENESIS web interface and Electron.
 * It exposes a small, read-only API. No Node.js, filesystem, shell or generic
 * IPC access is available to the renderer.
 */
const { contextBridge, ipcRenderer } = require('electron');

// Which application this window was opened as: the shortcut adds ?app=seller,
// ?app=maintenance, ?app=admin or ?app=settings to the address. Read-only,
// and it changes nothing but the identity of the interface (name, colour, menu).
const appMode = (() => {
  try {
    const value = new URLSearchParams(window.location.search).get('app');
    return ['seller', 'maintenance', 'admin', 'settings'].includes(String(value).toLowerCase())
      ? String(value).toLowerCase()
      : null;
  } catch (_) {
    return null;
  }
})();

contextBridge.exposeInMainWorld('genesisDesktop', {
  isDesktop: true,
  app: appMode,
  getAppInfo: () => ipcRenderer.invoke('genesis:get-app-info'),
  // Appearance only: the main process accepts 'light', 'dark' or 'system' and
  // ignores anything else. It grants no other capability.
  setTheme: (theme) => ipcRenderer.invoke('genesis:set-theme', theme),
  // Maintenance only: restarts the local service so a network change takes
  // effect. No arguments, no data, and it is refused outside the desktop shell.
  restartBackend: () => ipcRenderer.invoke('genesis:restart-backend'),
  // Start-up diagnostics only: the interface reports the stage it reached
  // ('ready', 'asset-error', 'render-error', ...) and one short line of detail.
  // The main process writes it to desktop.log so a failed start can always be
  // explained afterwards. It grants no capability and returns nothing.
  reportStartup: (stage, detail) =>
    ipcRenderer.invoke('genesis:startup-report', {
      stage: String(stage || '').slice(0, 40),
      detail: String(detail || '').slice(0, 400)
    }),

  // --- Receipt printing ---------------------------------------------------
  // Printing needs the operating system's print spooler, which the renderer
  // cannot reach. These four calls ask the main process to do it. None of them
  // can read or change a transaction: they render a document and print it.
  listPrinters: () => ipcRenderer.invoke('genesis:list-printers'),
  // Prints a finished receipt document to a named printer.
  printReceipt: (options) => ipcRenderer.invoke('genesis:print-receipt', options || {}),
  // Prints a test receipt, so a printer can be checked before it is needed.
  printTestReceipt: (options) => ipcRenderer.invoke('genesis:print-test-receipt', options || {}),
  // Layouts are remembered per computer AND per application, so the Seller's
  // till roll and the Admin's back-office printer keep their own settings.
  loadReceiptLayout: (appId) => ipcRenderer.invoke('genesis:load-receipt-layout', String(appId || '')),
  saveReceiptLayout: (appId, layout) =>
    ipcRenderer.invoke('genesis:save-receipt-layout', String(appId || ''), layout || {}),

  // --- Startup database & backup location pickers -------------------------
  // Narrow OS dialogs returning only the selected file or folder path (or null
  // if cancelled). The backend validates every selection strictly read-only.
  pickDatabaseFile: () => ipcRenderer.invoke('genesis:pick-database-file'),
  pickBackupDirectory: () => ipcRenderer.invoke('genesis:pick-backup-directory')
});
