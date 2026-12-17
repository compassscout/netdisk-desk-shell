'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shell', {
  init: () => ipcRenderer.invoke('app:init'),

  activate: (id) => ipcRenderer.invoke('site:activate', id),
  back: () => ipcRenderer.invoke('site:back'),
  forward: () => ipcRenderer.invoke('site:forward'),
  reload: (hard) => ipcRenderer.invoke('site:reload', hard),
  goHome: () => ipcRenderer.invoke('site:go-home'),
  openExternal: () => ipcRenderer.invoke('site:external'),
  devtools: () => ipcRenderer.invoke('site:devtools'),
  zoom: (v) => ipcRenderer.invoke('site:zoom', v),
  clearSite: (id) => ipcRenderer.invoke('site:clear', id),
  forgetSite: (id) => ipcRenderer.invoke('site:forget', id),
  freeMemory: () => ipcRenderer.invoke('site:free'),
  hideSite: (id, hidden) => ipcRenderer.invoke('site:hide', { id, hidden }),
  addSite: (data) => ipcRenderer.invoke('site:add', data),
  removeSite: (id) => ipcRenderer.invoke('site:remove', id),
  reorder: (ids) => ipcRenderer.invoke('site:order', ids),

  setBounds: (rect) => ipcRenderer.invoke('ui:bounds', rect),
  setOverlay: (open) => ipcRenderer.invoke('ui:overlay', open),
  focusSite: () => ipcRenderer.invoke('ui:focus-site'),

  openData: () => ipcRenderer.invoke('app:open-data'),
  openSource: () => ipcRenderer.invoke('app:open-source'),
  configGet: () => ipcRenderer.invoke('app:config-get'),
  configSet: (patch) => ipcRenderer.invoke('app:config-set', patch),
  contextMenu: (id) => ipcRenderer.invoke('site:context', id),
  exportConfig: () => ipcRenderer.invoke('app:export-config'),
  importConfig: () => ipcRenderer.invoke('app:import-config'),

  ledgerGet: () => ipcRenderer.invoke('ledger:get'),
  ledgerAccount: (id, patch) => ipcRenderer.invoke('ledger:account', { id, patch }),
  ledgerAccountClear: (id) => ipcRenderer.invoke('ledger:account-clear', id),
  ledgerItemSave: (item) => ipcRenderer.invoke('ledger:item-save', item),
  ledgerItemRemove: (id) => ipcRenderer.invoke('ledger:item-remove', id),
  ledgerItemsImport: (text) => ipcRenderer.invoke('ledger:items-import', text),
  ledgerItemOpen: (payload) => ipcRenderer.invoke('ledger:item-open', payload),
  authRefresh: () => ipcRenderer.invoke('auth:refresh'),
  authRefreshOne: (id) => ipcRenderer.invoke('auth:refresh-one', id),
  checkUpdate: (force) => ipcRenderer.invoke('app:check-update', force !== false),
  repoInfo: () => ipcRenderer.invoke('app:repo-info'),
  openUrl: (url) => ipcRenderer.invoke('app:open-url', url),

  min: () => ipcRenderer.invoke('win:min'),
  max: () => ipcRenderer.invoke('win:max'),
  close: () => ipcRenderer.invoke('win:close'),

  onSiteStatus: (cb) => ipcRenderer.on('site:status', (_e, p) => cb(p)),
  onSiteEmpty: (cb) => ipcRenderer.on('site:empty', (_e, p) => cb(p)),
  onSiteActive: (cb) => ipcRenderer.on('site:active', (_e, p) => cb(p)),
  onSiteZoom: (cb) => ipcRenderer.on('site:zoom', (_e, p) => cb(p)),
  onWinState: (cb) => ipcRenderer.on('win:state', (_e, p) => cb(p)),
  onFocusSearch: (cb) => ipcRenderer.on('ui:focus-search', () => cb()),
  onToggleSidebar: (cb) => ipcRenderer.on('ui:toggle-sidebar', () => cb()),
  onSettings: (cb) => ipcRenderer.on('ui:settings', () => cb()),
  onDashboard: (cb) => ipcRenderer.on('ui:dashboard', () => cb()),
  onLedgerData: (cb) => ipcRenderer.on('ledger:data', (_e, p) => cb(p)),
  onLedgerAuth: (cb) => ipcRenderer.on('ledger:auth', (_e, p) => cb(p)),
  onUpdate: (cb) => ipcRenderer.on('app:update', (_e, p) => cb(p)),
  onSiteMeta: (cb) => ipcRenderer.on('site:meta', (_e, p) => cb(p))
});