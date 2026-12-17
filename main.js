'use strict';

const {
  app, BrowserWindow, WebContentsView, ipcMain, shell, session, Menu, dialog, screen, clipboard
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// ---------------------------------------------------------------- 路径与数据
// 所有数据（配置 / 各站点登录态 / 缓存）都留在 data 目录，优先放程序旁边，不写 C 盘。
// 打包成安装版后程序可能被装在只读目录，这时退到用户目录，并在界面上写清楚数据在哪。
const ROOT = __dirname; // 打包后是 asar 内部，只读
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR || '';

function pickDataDir() {
  if (process.env.NETDISK_DATA_DIR) return path.resolve(process.env.NETDISK_DATA_DIR);
  const candidates = [];
  if (PORTABLE_DIR) candidates.push(path.join(PORTABLE_DIR, 'data'));
  // 安装版：exe 所在目录可写就放旁边（装到 F 盘时就落在 F 盘）；源码运行放在项目下
  candidates.push(path.join(app.isPackaged ? path.dirname(process.execPath) : ROOT, 'data'));
  candidates.push(path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'NetdiskDesk', 'data'));
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      /* 换下一个 */
    }
  }
  const fallback = path.join(app.getPath('userData'), 'data');
  try { fs.mkdirSync(fallback, { recursive: true }); } catch {}
  return fallback;
}

const DATA_DIR = pickDataDir();
const CONFIG_FILE = path.join(DATA_DIR, 'user-config.json');
try {
  fs.mkdirSync(path.join(DATA_DIR, 'crash'), { recursive: true });
} catch {}
app.setPath('userData', DATA_DIR);
app.setPath('sessionData', DATA_DIR);
app.setPath('crashDumps', path.join(DATA_DIR, 'crash'));

const SMOKE = process.argv.includes('--smoke');

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'sites.json'), 'utf8'));

const DEFAULT_CONFIG = {
  version: 1,
  hidden: [],
  order: [],
  custom: [],
  lastActive: 'baidu',
  zoom: {},
  windowBounds: null,
  autoFree: true,
  maxViews: 7,
  theme: 'dark',
  throttleBg: true,
  favicons: {},
  recent: [],
  lastUpdateCheck: 0,
  lastUpdateResult: null,
  skippedUpdate: ''
};

let config = { ...DEFAULT_CONFIG };

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    config = { ...DEFAULT_CONFIG, ...raw };
    if (!Array.isArray(config.hidden)) config.hidden = [];
    if (!Array.isArray(config.custom)) config.custom = [];
    if (!Array.isArray(config.order)) config.order = [];
    if (!Array.isArray(config.recent)) config.recent = [];
    if (!config.zoom || typeof config.zoom !== 'object') config.zoom = {};
    if (!config.favicons || typeof config.favicons !== 'object') config.favicons = {};
  } catch {
    config = { ...DEFAULT_CONFIG };
  }
}

let saveTimer = null;
function saveConfigNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
  } catch (err) {
    console.error('保存配置失败', err);
  }
}
function saveConfig() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveConfigNow, 120);
}

// ---------------------------------------------------------------- 台账
// 网盘太多记不住：这里记两件事——每家的容量/会员信息，以及"某份东西存在哪"。
// 独立存 data/ledger.json，和 config 分开，坏了一份不影响另一份。
const LEDGER_FILE = path.join(DATA_DIR, 'ledger.json');
const DEFAULT_LEDGER = { version: 1, accounts: {}, items: [], visit: {}, auth: {} };

let ledger = JSON.parse(JSON.stringify(DEFAULT_LEDGER));

function loadLedger() {
  ledger = JSON.parse(JSON.stringify(DEFAULT_LEDGER));
  try {
    const raw = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    if (raw.accounts && typeof raw.accounts === 'object' && !Array.isArray(raw.accounts)) {
      for (const [id, acc] of Object.entries(raw.accounts)) {
        if (acc && typeof acc === 'object') ledger.accounts[id] = acc;
      }
    }
    if (Array.isArray(raw.items)) {
      ledger.items = raw.items
        .filter((it) => it && typeof it === 'object' && it.name)
        .map((it) => ({
          id: String(it.id || 'it-' + Math.random().toString(36).slice(2, 9)),
          siteId: String(it.siteId || ''),
          name: String(it.name).slice(0, 120),
          path: String(it.path || '').slice(0, 600),
          size: String(it.size || '').slice(0, 40),
          tags: Array.isArray(it.tags) ? it.tags.map(String).slice(0, 6) : String(it.tags || '').split(/[,，\s]+/).filter(Boolean).slice(0, 6),
          note: String(it.note || '').slice(0, 300),
          updatedAt: Number(it.updatedAt) || Date.now()
        }));
    }
    if (raw.visit && typeof raw.visit === 'object' && !Array.isArray(raw.visit)) {
      for (const [id, ts] of Object.entries(raw.visit)) {
        if (Number.isFinite(Number(ts))) ledger.visit[id] = Number(ts);
      }
    }
    if (raw.auth && typeof raw.auth === 'object' && !Array.isArray(raw.auth)) {
      for (const [id, a] of Object.entries(raw.auth)) {
        if (!a || typeof a !== 'object') continue;
        const state = a.state === 'ok' || a.state === 'out' || a.state === 'never' ? a.state : 'never';
        ledger.auth[id] = {
          state,
          okAt: Number(a.okAt) || 0,
          outAt: Number(a.outAt) || 0,
          checkedAt: Number(a.checkedAt) || 0,
          lastUrl: String(a.lastUrl || '').slice(0, 300)
        };
      }
    }
  } catch {
    /* 没有台账文件就是首次运行 */
  }
}

let ledgerTimer = null;
function saveLedgerNow() {
  clearTimeout(ledgerTimer);
  ledgerTimer = null;
  try {
    fs.writeFileSync(LEDGER_FILE, JSON.stringify(ledger, null, 2), 'utf8');
  } catch (err) {
    console.error('保存台账失败', err);
  }
}
function saveLedger() {
  clearTimeout(ledgerTimer);
  ledgerTimer = setTimeout(saveLedgerNow, 150);
}

const ACCOUNT_FIELDS = ['totalGB', 'usedGB', 'member', 'expireAt', 'account', 'authMethod', 'stability', 'speedNote', 'note'];

function cleanAccount(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  for (const key of ACCOUNT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const v = patch[key];
    if (key === 'totalGB' || key === 'usedGB') {
      const n = Number(v);
      out[key] = Number.isFinite(n) && n >= 0 ? Math.min(100000000, Math.round(n * 10) / 10) : 0;
    } else if (key === 'expireAt') {
      const s = String(v || '').trim();
      out[key] = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
    } else {
      out[key] = String(v == null ? '' : v).slice(0, 200);
    }
  }
  return out;
}

function ledgerSnapshot() {
  const accounts = ledger.accounts || {};
  const items = ledger.items || [];
  let totalGB = 0;
  let usedGB = 0;
  let registered = 0;
  const now = Date.now();
  let expiring = 0;
  let expired = 0;
  for (const acc of Object.values(accounts)) {
    const t = Number(acc.totalGB) || 0;
    const u = Number(acc.usedGB) || 0;
    if (t > 0 || u > 0) registered++;
    totalGB += t;
    usedGB += u;
    if (acc.expireAt) {
      const at = Date.parse(acc.expireAt + 'T00:00:00');
      if (Number.isFinite(at)) {
        const days = (at - now) / 86400000;
        if (days < 0) expired++;
        else if (days <= 30) expiring++;
      }
    }
  }
  return {
    accounts,
    items,
    visit: ledger.visit || {},
    auth: ledger.auth || {},
    stats: {
      totalGB: Math.round(totalGB * 10) / 10,
      usedGB: Math.round(usedGB * 10) / 10,
      freeGB: Math.max(0, Math.round((totalGB - usedGB) * 10) / 10),
      registered,
      expiring,
      expired,
      items: items.length,
      authOut: Object.values(ledger.auth || {}).filter((a) => a && a.state === 'out').length,
      siteCount: allSites().filter((s) => !config.hidden.includes(s.id)).length
    }
  };
}

// ---------------------------------------------------------------- 登录状态
// 只做两件很保守的事：看这个分区里还有没有 cookie，以及主框架是否跳到了登录页。
// 结论写成 ok / out / never 三态，不尝试判断 cookie 是否真的还有效。
const LOGIN_HINT = /(login|log-in|signin|sign-in|passport|sso|oauth|authorize|captcha|sign_in)|[/.]auth[/?#]/i;

function looksLoginUrl(url) {
  try {
    const u = new URL(url);
    return LOGIN_HINT.test((u.hostname + u.pathname + u.search).toLowerCase());
  } catch {
    return false;
  }
}

async function cookieCount(id, url) {
  try {
    const cookies = await session.fromPartition(partitionFor(id)).cookies.get({ url });
    return Array.isArray(cookies) ? cookies.length : 0;
  } catch {
    return 0;
  }
}

function setAuth(id, state, url) {
  const prev = ledger.auth[id] || {};
  const now = Date.now();
  const next = {
    state,
    okAt: state === 'ok' ? now : Number(prev.okAt) || 0,
    outAt: state === 'out' ? (prev.state === 'out' ? Number(prev.outAt) || now : now) : Number(prev.outAt) || 0,
    checkedAt: now,
    lastUrl: String(url || prev.lastUrl || '').slice(0, 300)
  };
  ledger.auth[id] = next;
  saveLedger();
  if (prev.state !== state) {
    send('ledger:auth', { id, auth: next });
    pushLedger();
  }
}

// 主动体检：有 cookie → ok（除非刚被判掉登录）；没 cookie 但登录过 → out；从没登录过 → never
async function refreshAuth(id) {
  const site = allSites().find((s) => s.id === id);
  if (!site || !site.url) return null;
  const n = await cookieCount(id, site.url);
  const prev = ledger.auth[id] || { state: 'never' };
  let state;
  if (n === 0) state = prev.okAt || prev.outAt ? 'out' : 'never';
  else state = prev.state === 'out' ? 'out' : 'ok';
  // 本来就好好的、这次只是例行体检：别把「上次正常」的时间刷成现在
  if (state === 'ok' && prev.state === 'ok') {
    ledger.auth[id] = { ...prev, checkedAt: Date.now() };
    saveLedger();
    return ledger.auth[id];
  }
  setAuth(id, state, prev.lastUrl);
  return ledger.auth[id];
}

function pushLedger() {
  send('ledger:data', ledgerSnapshot());
}

function resolveSite(token) {
  const t = String(token || '').trim().toLowerCase();
  if (!t) return null;
  const list = allSites();
  return (
    list.find((s) => s.id.toLowerCase() === t) ||
    list.find((s) => s.name.toLowerCase() === t) ||
    list.find((s) => s.name.toLowerCase().includes(t)) ||
    null
  );
}

// ---------------------------------------------------------------- 站点表
function allSites() {
  const list = [...catalog, ...config.custom];
  const idx = new Map(config.order.map((id, i) => [id, i]));
  return list.sort((a, b) => {
    const ia = idx.has(a.id) ? idx.get(a.id) : 1000 + list.indexOf(a);
    const ib = idx.has(b.id) ? idx.get(b.id) : 1000 + list.indexOf(b);
    return ia - ib;
  });
}

function siteMeta() {
  return allSites().map((s) => ({
    id: s.id,
    name: s.name,
    url: s.url,
    category: s.category || '自定义',
    color: s.color || '#5b6b8c',
    note: s.note || '',
    authHint: s.authHint || '',
    custom: !catalog.some((c) => c.id === s.id),
    hidden: config.hidden.includes(s.id)
  }));
}

// ---------------------------------------------------------------- 窗口与视图
let win = null;
let activeId = null;
let overlayOpen = false;
const views = new Map(); // id -> WebContentsView
let stageRect = { x: 300, y: 88, width: 1100, height: 780 };

function touchView(id) {
  const v = views.get(id);
  if (v) v.__lastUsed = Date.now();
}

function releaseView(id) {
  const v = views.get(id);
  if (!v) return false;
  v.__disposed = true;
  try { if (win) win.contentView.removeChildView(v); } catch {}
  try { v.webContents.close(); } catch {}
  views.delete(id);
  return true;
}

// 超过上限时释放最久未用的后台视图（正在加载的跳过），降低内存占用
function pruneViews() {
  if (config.autoFree === false) return 0;
  const limit = Math.min(20, Math.max(2, Number(config.maxViews) || 7));
  const excess = views.size - limit;
  if (excess <= 0) return 0;
  const bg = [...views.entries()]
    .filter(([id]) => id !== activeId)
    .map(([id, v]) => ({ id, t: v.__lastUsed || 0 }))
    .sort((a, b) => a.t - b.t);
  let freed = 0;
  for (const { id } of bg) {
    if (freed >= excess) break;
    const v = views.get(id);
    if (v && v.__loading) continue;
    if (releaseView(id)) freed++;
  }
  return freed;
}

const UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

function partitionFor(id) {
  return `persist:netdisk-${id}`;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function currentZoom(id) {
  const v = id && views.get(id);
  return v ? Number(v.webContents.getZoomFactor()) || 1 : 1;
}

// 活动站点不节流；后台站点按配置决定是否节流（省 CPU / 电量）
function applyThrottling() {
  const throttle = config.throttleBg !== false;
  for (const [id, v] of views) {
    try { v.webContents.setBackgroundThrottling(throttle && id !== activeId); } catch {}
  }
}

function createView(site, crashCount = 0) {
  const view = new WebContentsView({
    webPreferences: {
      partition: partitionFor(site.id),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
      backgroundThrottling: config.throttleBg !== false,
      zoomFactor: Number(config.zoom[site.id]) || 1
    }
  });
  view.setBackgroundColor('#0f1116');
  view.__lastUsed = Date.now();
  view.__loading = true;
  view.__loadSeq = 0;
  view.__crashes = crashCount;

  const wc = view.webContents;
  wc.setUserAgent(UA);

  // 站内弹窗（登录、授权、分享）用同一分区新窗口打开，登录态共享
  wc.setWindowOpenHandler(({ url }) => {
    if (!url || url.startsWith('devtools://')) return { action: 'deny' };
    if (/^https?:\/\//i.test(url)) openPopup(url, site);
    else shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  wc.on('did-start-loading', () => {
    view.__loading = true;
    view.__loadSeq = (view.__loadSeq || 0) + 1;
    send('site:status', { id: site.id, loading: true, blank: false });
  });
  wc.on('did-stop-loading', () => {
    view.__loading = false;
    send('site:status', { id: site.id, loading: false });
    // 页面加载完成却近乎空白时给个提示（JS 崩掉 / 站点挂了的常见表现）
    const seq = view.__loadSeq;
    setTimeout(() => {
      if (view.__disposed || !views.has(site.id) || activeId !== site.id || view.__loadSeq !== seq) return;
      const url = wc.getURL();
      if (!/^https?:\/\//i.test(url)) return;
      wc.executeJavaScript(
        '(()=>{const b=document.body;return !b||(b.innerText.trim().length<3&&b.children.length<2)})()',
        true
      ).then((empty) => {
        if (empty && !view.__disposed && views.has(site.id) && activeId === site.id && view.__loadSeq === seq) {
          send('site:status', { id: site.id, blank: true });
        }
      }).catch(() => {});
    }, 1800);
  });
  wc.on('page-title-updated', (_e, title) => send('site:status', { id: site.id, title }));
  wc.on('page-favicon-updated', (_e, icons) => {
    const fav = icons && icons[0];
    if (fav && config.favicons[site.id] !== fav) {
      config.favicons[site.id] = fav;
      saveConfig();
    }
    send('site:status', { id: site.id, favicon: fav });
  });
  wc.on('did-navigate', (_e, url, code) => {
    send('site:status', { id: site.id, url, canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() });
    // 主框架跳到登录/授权页 = 掉登录的典型表现；跳开登录页且有 cookie = 刚登好
    if (looksLoginUrl(url)) setAuth(site.id, 'out', url);
    else cookieCount(site.id, site.url).then((n) => { if (n > 0) setAuth(site.id, 'ok', url); }).catch(() => {});
  });
  wc.on('did-navigate-in-page', (_e, url) =>
    send('site:status', { id: site.id, url, canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() })
  );
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = 主动中断
    send('site:status', { id: site.id, loading: false, error: { code, desc, url } });
  });
  wc.on('render-process-gone', () => {
    if (view.__disposed) return;
    view.__loading = false;
    send('site:status', { id: site.id, loading: false, error: { code: 0, desc: '页面进程已退出' } });
    // 当前站点意外崩溃时自动重建，最多两次并逐步退避，避免死循环
    if (activeId === site.id && view.__crashes < 2) {
      const nextCrash = view.__crashes + 1;
      setTimeout(() => {
        if (activeId !== site.id || !views.has(site.id)) return;
        const target = allSites().find((s) => s.id === site.id);
        if (!target) return;
        releaseView(site.id);
        const rebuilt = createView(target, nextCrash);
        if (win) {
          try { win.contentView.addChildView(rebuilt); } catch {}
        }
        activate(site.id, { noop: true });
        send('site:status', { id: site.id, loading: false });
      }, 700 * nextCrash);
    }
  });

  // 站内快捷键。注意：Ctrl+B/K/,/1-9 在聊天框里有原生含义（加粗、插入链接等），
  // 这里一律不拦截；需要这些功能时用 Alt 系组合键，避免抢站点输入框。
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const alt = input.alt;

    // Alt 系：网页焦点时也能唤起外壳功能，且不与站点输入冲突
    if (alt && input.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (win) {
        win.webContents.focus();
        win.webContents.send('ui:focus-search');
      }
      return;
    }
    if (alt && input.key.toLowerCase() === 'b') {
      event.preventDefault();
      send('ui:toggle-sidebar');
      return;
    }
    if (alt && input.key.toLowerCase() === 'h') {
      event.preventDefault();
      send('ui:dashboard');
      return;
    }
    if (alt && input.key === ',') {
      event.preventDefault();
      send('ui:settings');
      return;
    }
    if (alt && /^[1-9]$/.test(input.key)) {
      event.preventDefault();
      const list = allSites().filter((s) => !config.hidden.includes(s.id));
      const target = list[Number(input.key) - 1];
      if (target) activate(target.id);
      return;
    }

    // 浏览器级导航：站点基本不会占用
    if (alt && input.key === 'ArrowLeft') {
      event.preventDefault();
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      return;
    }
    if (alt && input.key === 'ArrowRight') {
      event.preventDefault();
      if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      return;
    }
    if (input.key === 'F12' || (ctrl && input.shift && input.key.toLowerCase() === 'i')) {
      event.preventDefault();
      wc.openDevTools({ mode: 'detach' });
      return;
    }
    if (ctrl && input.key === 'Tab') {
      event.preventDefault();
      cycleFromMain(input.shift ? -1 : 1);
      return;
    }

    // 页面缩放：浏览器级，站点极少占用
    if (!ctrl) return;
    if (input.key === '=' || input.key === '+') {
      event.preventDefault();
      setZoom(site.id, (wc.getZoomFactor() || 1) + 0.1);
    } else if (input.key === '-') {
      event.preventDefault();
      setZoom(site.id, (wc.getZoomFactor() || 1) - 0.1);
    } else if (input.key === '0') {
      event.preventDefault();
      setZoom(site.id, 1);
    }
  });

  wc.loadURL(site.url).catch(() => {});
  views.set(site.id, view);
  return view;
}

function openPopup(url, site, parent = null, depth = 0) {
  if (!/^https?:\/\//i.test(url)) {
    shell.openExternal(url).catch(() => {});
    return null;
  }
  const popup = new BrowserWindow({
    width: 560,
    height: 720,
    parent: parent || win || undefined,
    autoHideMenuBar: true,
    backgroundColor: '#0f1116',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    title: site ? site.name : '登录',
    webPreferences: {
      partition: partitionFor(site ? site.id : 'default'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  popup.webContents.setUserAgent(UA);
  popup.loadURL(url).catch(() => {});

  // OAuth 授权链常会在弹窗里再开第二、第三个窗口（同意授权 / 跳转回调）。
  // 这些子窗口必须留在同一个 persist 分区里，否则登录态写不回主视图。
  popup.webContents.setWindowOpenHandler(({ url: u }) => {
    if (!u || u.startsWith('devtools://')) return { action: 'deny' };
    if (depth < 6) openPopup(u, site, popup, depth + 1);
    else shell.openExternal(u).catch(() => {});
    return { action: 'deny' };
  });
  return popup;
}

function layoutActive() {
  const view = activeId ? views.get(activeId) : null;
  if (!view) return;
  const r = stageRect;
  const bounds = {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.max(1, Math.round(r.width)),
    height: Math.max(1, Math.round(r.height))
  };
  try {
    view.setVisible(!overlayOpen);
  } catch {
    /* 旧版本没有 setVisible，靠 bounds 兜底 */
  }
  view.setBounds(overlayOpen ? { x: -20000, y: 0, width: 100, height: 100 } : bounds);
}

function activate(id, opts = {}) {
  const site = allSites().find((s) => s.id === id);
  if (!site) return null;

  // 留空占位（本地还没有的网盘）：不创建空白视图，给界面一个明确提示
  if (!site.url || !/^https?:\/\//i.test(site.url)) {
    if (activeId) {
      const prev = views.get(activeId);
      if (prev && win) {
        try { win.contentView.removeChildView(prev); } catch {}
        try { prev.setVisible(false); } catch {}
      }
    }
    activeId = null;
    send('site:empty', { id, name: site.name, note: site.note || '' });
    return null;
  }

  if (activeId && activeId !== id) {
    const prev = views.get(activeId);
    if (prev && win) {
      try { win.contentView.removeChildView(prev); } catch {}
      try { prev.setVisible(false); } catch {}
    }
  }

  let view = views.get(id);
  if (!view) view = createView(site);

  const same = activeId === id;
  if (win && !same) {
    try { win.contentView.addChildView(view); } catch {}
  }
  activeId = id;
  touchView(id);
  view.setVisible(true);
  layoutActive();
  config.lastActive = id;
  config.recent = [id, ...(config.recent || []).filter((x) => x !== id)].slice(0, 8);
  saveConfig();
  ledger.visit[id] = Date.now();
  saveLedger();
  refreshAuth(id).catch(() => {});
  pruneViews();
  applyThrottling();

  send('site:active', {
    id,
    noop: opts.noop === true,
    zoom: currentZoom(id),
    recent: config.recent,
    canGoBack: view.webContents.navigationHistory.canGoBack(),
    canGoForward: view.webContents.navigationHistory.canGoForward()
  });
  if (!opts.noop) view.webContents.focus();
  return view;
}

function cycleFromMain(delta) {
  const list = allSites().filter((s) => !config.hidden.includes(s.id));
  if (!list.length) return;
  const i = list.findIndex((s) => s.id === activeId);
  const next = list[(i + delta + list.length) % list.length];
  activate(next.id);
}

function setZoom(id, value) {
  const view = views.get(id);
  const z = Math.min(3, Math.max(0.5, Math.round(value * 100) / 100));
  if (view) view.webContents.setZoomFactor(z);
  config.zoom[id] = z;
  saveConfig();
  send('site:zoom', { id, zoom: z });
}

// ---------------------------------------------------------------- 启动
// 副屏被拔掉后，保存的坐标可能落到屏幕外，导致窗口"开了却看不见"。
function safeBounds(saved) {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay().workArea;
  let width = saved && Number(saved.width) > 800 ? Number(saved.width) : 1440;
  let height = saved && Number(saved.height) > 600 ? Number(saved.height) : 900;
  width = Math.min(width, primary.width);
  height = Math.min(height, primary.height);

  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) {
    return { x: primary.x + Math.round((primary.width - width) / 2), y: primary.y + Math.round((primary.height - height) / 2), width, height };
  }

  // 窗口至少有一部分落在某个显示器工作区内才算可见
  const margin = 80;
  const visible = displays.some((d) => {
    const a = d.workArea;
    const overlapX = Math.min(saved.x + width, a.x + a.width) - Math.max(saved.x, a.x);
    const overlapY = Math.min(saved.y + height, a.y + a.height) - Math.max(saved.y, a.y);
    return overlapX > margin && overlapY > margin;
  });
  if (visible) return { x: saved.x, y: saved.y, width, height };

  return {
    x: primary.x + Math.round((primary.width - width) / 2),
    y: primary.y + Math.round((primary.height - height) / 2),
    width,
    height
  };
}

function createWindow() {
  loadConfig();
  loadLedger();

  const bounds = safeBounds(config.windowBounds);
  win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 960,
    minHeight: 600,
    show: false,
    frame: false,
    backgroundColor: '#0b0d11',
    title: '网盘桌面壳',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  Menu.setApplicationMenu(null);
  win.loadFile(path.join(ROOT, 'renderer', 'index.html'));

  if (SMOKE) {
    win.webContents.on('console-message', (_e, level, message) => {
      console.log('[renderer]', level, message);
    });
  }

  win.once('ready-to-show', () => {
    if (!SMOKE) win.show();
  });

  win.on('resize', layoutActive);
  win.on('maximize', () => send('win:state', { maximized: true }));
  win.on('unmaximize', () => send('win:state', { maximized: false }));

  win.on('close', () => {
    if (!win.isMaximized() && !win.isMinimized()) {
      const b = win.getBounds();
      config.windowBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    saveConfigNow();
    saveLedgerNow();
  });

  win.on('closed', () => {
    for (const id of [...views.keys()]) releaseView(id);
    views.clear();
    win = null;
  });

  if (SMOKE) {
    // 冒烟测试：不连外网，只验证 WebContentsView 能创建、加载、取标题
    const probe = new WebContentsView({ webPreferences: { partition: 'persist:smoke' } });
    win.contentView.addChildView(probe);
    probe.setBounds({ x: 0, y: 0, width: 400, height: 300 });
    probe.webContents.once('did-finish-load', () => {
      console.log('SMOKE OK title=' + probe.webContents.getTitle());
      setTimeout(() => app.exit(0), 1500);
    });
    probe.webContents.loadURL('data:text/html,<title>smoke</title><h1>ok</h1>');
  }
}

// ---------------------------------------------------------------- IPC
ipcMain.handle('app:init', () => ({
  sites: siteMeta(),
  activeId,
  lastActive: config.lastActive,
  dataDir: DATA_DIR,
  version: app.getVersion(),
  packaged: app.isPackaged,
  platform: process.platform,
  repo: { owner: REPO.owner, repo: REPO.name, url: REPO_URL, ownerUrl: OWNER_URL, releasesUrl: RELEASES_URL },
  zoom: currentZoom(activeId),
  autoFree: config.autoFree !== false,
  maxViews: Number(config.maxViews) || 7,
  theme: config.theme || 'dark',
  throttleBg: config.throttleBg !== false,
  favicons: config.favicons || {},
  recent: config.recent || [],
  ledger: ledgerSnapshot()
}));

ipcMain.handle('site:activate', (_e, id) => {
  activate(id);
  return true;
});

ipcMain.handle('site:back', () => {
  const v = activeId && views.get(activeId);
  if (v && v.webContents.navigationHistory.canGoBack()) v.webContents.navigationHistory.goBack();
});
ipcMain.handle('site:forward', () => {
  const v = activeId && views.get(activeId);
  if (v && v.webContents.navigationHistory.canGoForward()) v.webContents.navigationHistory.goForward();
});
ipcMain.handle('site:reload', (_e, hard) => {
  const v = activeId && views.get(activeId);
  if (!v) return;
  if (hard) v.webContents.reloadIgnoringCache();
  else v.webContents.reload();
});
ipcMain.handle('site:go-home', () => {
  const v = activeId && views.get(activeId);
  const site = allSites().find((s) => s.id === activeId);
  if (v && site) v.webContents.loadURL(site.url);
});
ipcMain.handle('site:external', () => {
  const site = allSites().find((s) => s.id === activeId);
  if (site) shell.openExternal(site.url);
});
ipcMain.handle('site:devtools', () => {
  const v = activeId && views.get(activeId);
  if (v) v.webContents.openDevTools({ mode: 'detach' });
});
ipcMain.handle('site:zoom', (_e, value) => {
  const v = activeId && views.get(activeId);
  if (!v) return;
  if (value === 'reset') setZoom(activeId, 1);
  else setZoom(activeId, v.webContents.getZoomFactor() + value);
});
ipcMain.handle('site:clear', async (_e, id) => {
  const s = session.fromPartition(partitionFor(id));
  await s.clearStorageData();
  await s.clearCache();
  if (config.favicons[id]) {
    delete config.favicons[id];
    saveConfig();
  }
  setAuth(id, 'never', '');
  const v = views.get(id);
  if (v) v.webContents.reload();
  send('site:status', { id, favicon: null });
  return true;
});
ipcMain.handle('site:forget', (_e, id) => {
  releaseView(id);
  if (activeId === id) activeId = null;
  return true;
});
ipcMain.handle('site:free', () => {
  let n = 0;
  for (const id of [...views.keys()]) {
    if (id === activeId) continue;
    if (releaseView(id)) n++;
  }
  return n;
});

ipcMain.handle('site:hide', (_e, { id, hidden }) => {
  const set = new Set(config.hidden);
  if (hidden) {
    set.add(id);
    if (activeId === id) {
      const next = allSites().find((s) => !set.has(s.id));
      if (next) activate(next.id);
    }
  } else {
    set.delete(id);
  }
  config.hidden = [...set];
  saveConfig();
  return siteMeta();
});

ipcMain.handle('site:add', (_e, { name, url, category }) => {
  const clean = String(url || '').trim();
  if (!/^https?:\/\//i.test(clean)) return { ok: false, error: '地址需要以 http:// 或 https:// 开头' };
  if (!name || !String(name).trim()) return { ok: false, error: '请填写名称' };
  const id = 'custom-' + Date.now().toString(36);
  config.custom.push({
    id,
    name: String(name).trim().slice(0, 24),
    url: clean,
    category: category || '自定义',
    color: '#5b6b8c',
    note: '自定义站点'
  });
  config.order = [...config.order, id];
  saveConfig();
  return { ok: true, id, sites: siteMeta() };
});

ipcMain.handle('site:remove', (_e, id) => {
  config.custom = config.custom.filter((s) => s.id !== id);
  config.hidden = config.hidden.filter((x) => x !== id);
  config.order = config.order.filter((x) => x !== id);
  if (activeId === id) {
    releaseView(id);
    activeId = null;
  }
  saveConfig();
  return siteMeta();
});

ipcMain.handle('site:order', (_e, ids) => {
  config.order = Array.isArray(ids) ? ids : [];
  saveConfig();
  return siteMeta();
});

ipcMain.handle('ui:bounds', (_e, rect) => {
  stageRect = rect;
  layoutActive();
});
ipcMain.handle('ui:overlay', (_e, open) => {
  overlayOpen = !!open;
  layoutActive();
});
ipcMain.handle('ui:focus-site', () => {
  const v = activeId && views.get(activeId);
  if (v) v.webContents.focus();
});

ipcMain.handle('app:open-data', () => shell.openPath(DATA_DIR));
ipcMain.handle('app:open-source', () => shell.openPath(ROOT));

// ---------------------------------------------------------------- 仓库与更新
// 只做两件事：查 GitHub Releases 里有没有比当前版本新的 tag，然后把下载页打开。
// 不自动下载、不静默安装——安装包由你自己决定什么时候装。
const REPO = { owner: 'compassscout', name: 'netdisk-desk-shell' };
const REPO_URL = `https://github.com/${REPO.owner}/${REPO.name}`;
const OWNER_URL = `https://github.com/${REPO.owner}`;
const RELEASES_URL = `${REPO_URL}/releases/latest`;

function parseVer(v) {
  return String(v || '')
    .replace(/^v/i, '')
    .split(/[.+\-]/)
    .map((n) => parseInt(n, 10) || 0);
}

function isNewer(a, b) {
  const x = parseVer(a);
  const y = parseVer(b);
  for (let i = 0; i < 3; i++) {
    const xi = x[i] || 0;
    const yi = y[i] || 0;
    if (xi !== yi) return xi > yi;
  }
  return false;
}

async function checkUpdate({ force = false } = {}) {
  const now = Date.now();
  const cached = config.lastUpdateResult;
  if (!force && cached && now - Number(config.lastUpdateCheck || 0) < 6 * 3600 * 1000) {
    return { ...cached, cached: true };
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.name}/releases/latest`, {
      headers: { 'user-agent': `netdisk-desk-shell/${app.getVersion()}`, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) {
      const hint = res.status === 404 ? '仓库还没有发布版本' : `GitHub 返回 ${res.status}`;
      return { ok: false, error: hint, current: app.getVersion(), repo: REPO_URL };
    }
    const j = await res.json();
    const latest = String(j.tag_name || '').replace(/^v/i, '');
    const exe = (j.assets || []).find((a) => /\.exe$/i.test(a.name || ''));
    const out = {
      ok: true,
      current: app.getVersion(),
      latest,
      hasUpdate: isNewer(latest, app.getVersion()),
      url: j.html_url || RELEASES_URL,
      download: exe ? exe.browser_download_url : '',
      notes: String(j.body || '').slice(0, 1500),
      publishedAt: j.published_at || '',
      checkedAt: now
    };
    config.lastUpdateCheck = now;
    config.lastUpdateResult = out;
    saveConfig();
    return out;
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err), current: app.getVersion(), repo: REPO_URL };
  }
}

ipcMain.handle('app:check-update', (_e, force) => checkUpdate({ force: force !== false }));
ipcMain.handle('app:repo-info', () => ({
  owner: REPO.owner,
  repo: REPO.name,
  url: REPO_URL,
  ownerUrl: OWNER_URL,
  releasesUrl: RELEASES_URL,
  version: app.getVersion(),
  packaged: app.isPackaged,
  dataDir: DATA_DIR
}));
// 只允许打开 GitHub 的页面，别的地方一律拒绝
ipcMain.handle('app:open-url', (_e, url) => {
  const s = String(url || '');
  if (!/^https:\/\/(www\.)?github\.com\//i.test(s)) return { ok: false, error: '只允许打开 GitHub 页面' };
  shell.openExternal(s).catch(() => {});
  return { ok: true };
});

// ---------------------------------------------------------------- 台账 IPC
ipcMain.handle('ledger:get', () => ledgerSnapshot());

// 登录状态体检：不打开站点也能读分区里的 cookie，全量扫一遍很快
ipcMain.handle('auth:refresh', async () => {
  for (const s of allSites()) {
    if (!s.url) continue;
    await refreshAuth(s.id);
  }
  const snap = ledgerSnapshot();
  send('ledger:data', snap);
  return snap;
});

ipcMain.handle('auth:refresh-one', async (_e, id) => {
  await refreshAuth(id);
  const snap = ledgerSnapshot();
  send('ledger:data', snap);
  return snap;
});

ipcMain.handle('ledger:account', (_e, payload) => {
  const site = resolveSite(payload && payload.id);
  const key = site ? site.id : String((payload && payload.id) || '');
  if (!key) return ledgerSnapshot();
  const cur = ledger.accounts[key] || {};
  const next = { ...cur, ...cleanAccount(payload && payload.patch) };
  next.updatedAt = Date.now();
  const empty = ACCOUNT_FIELDS.every((f) => next[f] === undefined || next[f] === '' || next[f] === 0);
  if (empty) delete ledger.accounts[key];
  else ledger.accounts[key] = next;
  saveLedgerNow();
  const snap = ledgerSnapshot();
  send('ledger:data', snap);
  return snap;
});

ipcMain.handle('ledger:account-clear', (_e, id) => {
  const site = resolveSite(id);
  const key = site ? site.id : String(id || '');
  if (ledger.accounts[key]) {
    delete ledger.accounts[key];
    saveLedgerNow();
  }
  const snap = ledgerSnapshot();
  send('ledger:data', snap);
  return snap;
});

ipcMain.handle('ledger:item-save', (_e, item) => {
  if (!item || !item.name || !String(item.name).trim()) {
    return { ok: false, error: '名称不能为空', snapshot: ledgerSnapshot() };
  }
  const site = resolveSite(item.siteId);
  const clean = {
    id: item.id && /^it-/.test(String(item.id)) ? String(item.id) : 'it-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    siteId: site ? site.id : '',
    name: String(item.name).trim().slice(0, 120),
    path: String(item.path || '').trim().slice(0, 600),
    size: String(item.size || '').trim().slice(0, 40),
    tags: Array.isArray(item.tags)
      ? item.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6)
      : String(item.tags || '').split(/[,，\s]+/).filter(Boolean).slice(0, 6),
    note: String(item.note || '').trim().slice(0, 300),
    updatedAt: Date.now()
  };
  const idx = ledger.items.findIndex((x) => x.id === clean.id);
  if (idx >= 0) ledger.items[idx] = clean;
  else ledger.items.unshift(clean);
  saveLedgerNow();
  const snap = ledgerSnapshot();
  send('ledger:data', snap);
  return { ok: true, id: clean.id, snapshot: snap };
});

ipcMain.handle('ledger:item-remove', (_e, id) => {
  const before = ledger.items.length;
  ledger.items = ledger.items.filter((x) => x.id !== id);
  if (ledger.items.length !== before) saveLedgerNow();
  const snap = ledgerSnapshot();
  send('ledger:data', snap);
  return snap;
});

ipcMain.handle('ledger:items-import', (_e, text) => {
  const lines = String(text || '').split(/\r?\n/);
  let added = 0;
  let skipped = 0;
  for (const line of lines) {
    const raw = line.trim();
    if (!raw || raw.startsWith('#')) continue;
    const parts = raw.split(/\s*[|｜\t]\s*/).filter((p) => p !== '');
    let name = '';
    let site = null;
    let rest = [];
    if (parts.length >= 2 && resolveSite(parts[0])) {
      site = resolveSite(parts[0]);
      name = parts[1];
      rest = parts.slice(2);
    } else if (parts.length >= 1) {
      name = parts[0];
      rest = parts.slice(1);
      for (let i = 0; i < rest.length; i++) {
        const hit = resolveSite(rest[i]);
        if (hit) {
          site = hit;
          rest = rest.slice(0, i).concat(rest.slice(i + 1));
          break;
        }
      }
    }
    if (!name || !String(name).trim()) {
      skipped++;
      continue;
    }
    const [path = '', size = '', tags = '', note = ''] = rest;
    ledger.items.unshift({
      id: 'it-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      siteId: site ? site.id : '',
      name: String(name).trim().slice(0, 120),
      path: String(path).trim().slice(0, 600),
      size: String(size).trim().slice(0, 40),
      tags: String(tags).split(/[,，]+/).map((t) => t.trim()).filter(Boolean).slice(0, 6),
      note: String(note).trim().slice(0, 300),
      updatedAt: Date.now()
    });
    added++;
  }
  if (added) saveLedgerNow();
  const snap = ledgerSnapshot();
  send('ledger:data', snap);
  return { ok: true, added, skipped, snapshot: snap };
});

ipcMain.handle('ledger:item-open', (_e, payload) => {
  const site = resolveSite(payload && payload.siteId);
  const text = String((payload && (payload.path || payload.name)) || '');
  if (text) {
    try { clipboard.writeText(text); } catch {}
  }
  if (site && site.url) activate(site.id);
  return { ok: !!site, copied: !!text, siteName: site ? site.name : '' };
});

ipcMain.handle('site:context', (_e, id) => {
  const site = allSites().find((s) => s.id === id);
  if (!site || !win) return;
  const menu = Menu.buildFromTemplate([
    { label: '打开此站点', click: () => activate(id) },
    {
      label: '刷新',
      click: () => {
        const v = views.get(id);
        if (v) v.webContents.reload();
      }
    },
    { label: '用系统浏览器打开', click: () => shell.openExternal(site.url) },
    { type: 'separator' },
    {
      label: '清空本站登录状态',
      click: () => {
        const s = session.fromPartition(partitionFor(id));
        s.clearStorageData().then(() => s.clearCache()).then(() => {
          const v = views.get(id);
          if (v) v.webContents.reload();
        }).catch(() => {});
      }
    },
    {
      label: site.hidden ? '显示站点' : '隐藏站点',
      click: () => {
        const set = new Set(config.hidden);
        if (site.hidden) set.delete(id);
        else set.add(id);
        config.hidden = [...set];
        if (!site.hidden && activeId === id) {
          const next = allSites().find((s) => !set.has(s.id));
          if (next) activate(next.id);
        }
        saveConfig();
        send('site:meta', { sites: siteMeta() });
      }
    }
  ]);
  menu.popup({ window: win });
  return true;
});

ipcMain.handle('app:export-config', async () => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '导出配置',
    defaultPath: path.join(DATA_DIR, 'netdisk-config-backup.json'),
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (canceled || !filePath) return { ok: false };
  try {
    const snapshot = { ...config, exportedAt: new Date().toISOString() };
    fs.writeFileSync(filePath, JSON.stringify(snapshot, null, 2), 'utf8');
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

ipcMain.handle('app:import-config', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '导入配置',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (canceled || !filePaths.length) return { ok: false };
  try {
    const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    if (!raw || typeof raw !== 'object') throw new Error('文件内容不是有效的配置对象');
    // 只接受已知字段，避免导入异常结构
    const clean = {};
    for (const key of ['hidden', 'order', 'custom', 'lastActive', 'zoom', 'windowBounds', 'autoFree', 'maxViews', 'theme', 'throttleBg', 'favicons', 'recent']) {
      if (Object.prototype.hasOwnProperty.call(raw, key)) clean[key] = raw[key];
    }
    if (!Array.isArray(clean.hidden)) clean.hidden = [];
    if (!Array.isArray(clean.custom)) clean.custom = [];
    if (!Array.isArray(clean.order)) clean.order = [];
    if (!Array.isArray(clean.recent)) clean.recent = [];
    if (!clean.zoom || typeof clean.zoom !== 'object') clean.zoom = {};
    if (!clean.favicons || typeof clean.favicons !== 'object') clean.favicons = {};
    config = { ...DEFAULT_CONFIG, ...clean };
    saveConfigNow();
    // 释放所有视图，让导入后的站点按新配置重新加载
    for (const id of [...views.keys()]) releaseView(id);
    activeId = null;
    send('site:meta', {
      sites: siteMeta(),
      reset: true,
      theme: config.theme || 'dark',
      autoFree: config.autoFree !== false,
      maxViews: Number(config.maxViews) || 7,
      throttleBg: config.throttleBg !== false,
      recent: config.recent || []
    });
    return { ok: true, sites: siteMeta() };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

function configSnapshot() {
  return {
    autoFree: config.autoFree !== false,
    maxViews: Number(config.maxViews) || 7,
    theme: config.theme || 'dark',
    throttleBg: config.throttleBg !== false
  };
}
ipcMain.handle('app:config-get', () => configSnapshot());
ipcMain.handle('app:config-set', (_e, patch) => {
  if (patch && typeof patch === 'object') {
    if (typeof patch.autoFree === 'boolean') config.autoFree = patch.autoFree;
    if (Number.isFinite(patch.maxViews)) config.maxViews = Math.min(20, Math.max(2, Math.round(patch.maxViews)));
    if (patch.theme === 'dark' || patch.theme === 'light') config.theme = patch.theme;
    if (typeof patch.throttleBg === 'boolean') config.throttleBg = patch.throttleBg;
    saveConfigNow();
    applyThrottling();
  }
  return configSnapshot();
});

ipcMain.handle('win:min', () => win && win.minimize());
ipcMain.handle('win:max', () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.handle('win:close', () => win && win.close());

// ---------------------------------------------------------------- 全局
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
// 关掉投屏/媒体路由，避免 Chromium 监听本地端口触发 Windows 防火墙弹窗
app.commandLine.appendSwitch('disable-features', 'Translate,CalculateNativeWinOcclusion,MediaRouter');
app.userAgentFallback = UA;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    // 站点会话统一 UA / 允许第三方登录 cookie
    session.defaultSession.setUserAgent(UA);
    createWindow();
    // 启动后静默查一次新版；查不到就安静待着，不打扰
    setTimeout(() => {
      checkUpdate({ force: false })
        .then((u) => {
          if (u && u.ok && u.hasUpdate) send('app:update', u);
        })
        .catch(() => {});
    }, 5000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());

  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}


