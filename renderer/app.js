'use strict';

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};

const state = {
  sites: [],
  activeId: null,
  filter: '全部',
  query: '',
  status: {},
  zoom: 1,
  recent: [],
  theme: 'dark',
  autoFree: true,
  throttleBg: true,
  maxViews: 7,
  settingsOpen: false,
  errorVisible: false,
  dashOpen: false,
  dashQuery: '',
  ledgerFilter: '',
  ledger: { accounts: {}, items: [], visit: {}, auth: {}, stats: {} },
  repo: { owner: 'compassscout', repo: 'netdisk-desk-shell', url: '', ownerUrl: '', releasesUrl: '' },
  update: null,
  lastAuthScan: 0,
  version: ''
};

/* ------------------------------------------------------------------ 工具 */
const visibleSites = () => state.sites.filter((s) => !s.hidden);

function initials(name) {
  const n = String(name).trim();
  if (!n) return '?';
  if (/^[\x00-\x7F]+$/.test(n)) {
    const parts = n.split(/\s+/).filter(Boolean);
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : n.slice(0, 2)).toUpperCase();
  }
  return n.slice(0, 1);
}

function setAvatarContent(node, site) {
  const fav = state.status[site.id] && state.status[site.id].favicon;
  node.replaceChildren();
  if (fav) {
    const img = el('img');
    img.alt = '';
    img.onerror = () => {
      if (img.parentNode === node) node.textContent = initials(site.name);
    };
    img.src = fav;
    node.appendChild(img);
  } else {
    node.textContent = initials(site.name);
  }
}

function avatarEl(site, cls = 'avatar') {
  const a = el('span', cls);
  a.dataset.avatarFor = site.id;
  a.style.setProperty('--c', site.color || '#5b8cff');
  setAvatarContent(a, site);
  return a;
}

function siteById(id) {
  return state.sites.find((s) => s.id === id);
}

/* ------------------------------------------------------------------ 台账工具 */
function fmtSize(gb) {
  const n = Number(gb) || 0;
  if (n <= 0) return '';
  if (n >= 1024) return (n / 1024).toFixed(n >= 10240 ? 0 : 1) + ' TB';
  return (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10) + ' GB';
}

function accountOf(id) {
  const acc = state.ledger && state.ledger.accounts ? state.ledger.accounts[id] : null;
  return acc && typeof acc === 'object' ? acc : null;
}

function authOf(id) {
  const a = state.ledger && state.ledger.auth ? state.ledger.auth[id] : null;
  if (!a || typeof a !== 'object') return { state: 'never' };
  if (a.state !== 'ok' && a.state !== 'out') return { state: 'never', okAt: a.okAt, outAt: a.outAt };
  return a;
}

function fmtWhen(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 登录信息 = 自己填的（方式 + 账号提示）+ 程序看到的痕迹（有 cookie / 跳到过登录页）
function authLine(acc, au) {
  const bits = [];
  if (acc && acc.authMethod) bits.push(acc.authMethod);
  if (acc && acc.account) bits.push(acc.account);
  let tail;
  if (au.state === 'out') tail = au.outAt ? `跳到登录页 · ${fmtWhen(au.outAt)}` : '可能已掉登录';
  else if (au.state === 'ok') tail = au.lastUrl && au.okAt ? `上次正常 ${fmtWhen(au.okAt)}` : '有登录痕迹';
  else tail = '还没登录过';
  return (bits.length ? bits.join(' · ') + ' · ' : '') + tail;
}

function expiryInfo(acc) {
  if (!acc || !acc.expireAt) return null;
  const at = Date.parse(acc.expireAt + 'T00:00:00');
  if (!Number.isFinite(at)) return null;
  const days = Math.floor((at - Date.now()) / 86400000);
  return {
    days,
    expired: days < 0,
    expiring: days >= 0 && days <= 30,
    text: days < 0 ? '已过期' : days === 0 ? '今天到期' : days + ' 天到期'
  };
}

function applyLedger(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return;
  state.ledger = {
    accounts: snapshot.accounts || {},
    items: Array.isArray(snapshot.items) ? snapshot.items : [],
    visit: snapshot.visit || {},
    auth: snapshot.auth || {},
    stats: snapshot.stats || {}
  };
  renderSidebar();
  updateDashBadge();
  if (!$('#dashboard').hidden) {
    renderDashStats();
    renderCharts();
    renderDiskGrid();
    renderLedgerFilter();
    renderLedger();
  }
}

function updateDashBadge() {
  const st = state.ledger.stats || {};
  const authOut = Object.values(state.ledger.auth || {}).filter((a) => a && a.state === 'out').length;
  const n = (Number(st.expiring) || 0) + (Number(st.expired) || 0) + authOut;
  const badge = $('#dashBadge');
  badge.hidden = n === 0;
  badge.textContent = String(n);
}

/* ------------------------------------------------------------------ 侧栏 */
function renderSidebar() {
  const list = $('#siteList');
  const keepScroll = list.scrollTop;
  list.innerHTML = '';

  const q = state.query.trim().toLowerCase();
  let sites = visibleSites().filter((s) => {
    if (state.filter !== '全部' && s.category !== state.filter) return false;
    if (!q) return true;
    return (s.name + ' ' + s.note + ' ' + s.category).toLowerCase().includes(q);
  });

  if (!sites.length) {
    list.appendChild(el('div', 'empty-hint', q ? '没有匹配的站点' : '这里还没有站点'));
    return;
  }

  let lastCat = null;
  for (const s of sites) {
    if (s.category !== lastCat) {
      lastCat = s.category;
      list.appendChild(el('div', 'group-title', lastCat));
    }
    const item = el('div', 'site-item' + (s.id === state.activeId ? ' active' : ''));
    item.dataset.id = s.id;
    item.title = s.url;
    item.appendChild(avatarEl(s));

    const text = el('div', 'site-text');
    text.appendChild(el('div', 'site-name', s.name));
    if (s.note) text.appendChild(el('div', 'site-note', s.note));

    const acc = accountOf(s.id);
    const total = Number(acc && acc.totalGB) || 0;
    const used = Number(acc && acc.usedGB) || 0;
    if (total > 0 || used > 0) {
      const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 100;
      const cap = el('div', 'site-cap');
      const bar = el('div', 'cap-bar');
      const fill = el('div', 'cap-fill' + (pct >= 90 ? ' hot' : ''));
      fill.style.width = pct + '%';
      bar.appendChild(fill);
      cap.appendChild(bar);
      cap.appendChild(el('span', 'cap-num', total > 0 ? pct + '%' : '已用 ' + fmtSize(used)));
      text.appendChild(cap);
    }
    item.appendChild(text);

    const ex = expiryInfo(acc);
    const au = authOf(s.id);
    item.title = s.url + '\n' + authLine(acc, au);
    if (au.state === 'out') {
      item.appendChild(el('span', 'site-exp auth-out', '掉登录'));
    } else if (ex && (ex.expiring || ex.expired)) {
      item.appendChild(el('span', 'site-exp' + (ex.expired ? ' expired' : ''), ex.expired ? '已过期' : ex.days + '天'));
    }
    if (state.status[s.id] && state.status[s.id].loading) item.classList.add('loading');
    item.appendChild(el('span', 'site-dot'));

    item.addEventListener('click', () => activate(s.id));
    item.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      window.shell.contextMenu(s.id);
    });
    list.appendChild(item);
  }

  list.scrollTop = keepScroll;
}

function markActiveInList() {
  document.querySelectorAll('.site-item').forEach((n) => {
    n.classList.toggle('active', n.dataset.id === state.activeId);
  });
  document.querySelectorAll('.site-item').forEach((n) => {
    const st = state.status[n.dataset.id];
    n.classList.toggle('loading', !!(st && st.loading));
  });
}

/* ------------------------------------------------------------------ 主区 */
function updateTopbar() {
  const site = siteById(state.activeId);
  const nameEl = $('#curName');
  const avEl = $('#curAvatar');
  if (!site) {
    nameEl.textContent = '未选择站点';
    avEl.style.setProperty('--c', '#2a3140');
    delete avEl.dataset.avatarFor;
    avEl.replaceChildren();
    avEl.textContent = '盘';
    $('#navBack').disabled = true;
    $('#navFwd').disabled = true;
  } else {
    nameEl.textContent = site.name;
    avEl.style.setProperty('--c', site.color || '#5b8cff');
    avEl.dataset.avatarFor = site.id;
    setAvatarContent(avEl, site);
    const st = state.status[site.id] || {};
    $('#navBack').disabled = !st.canGoBack;
    $('#navFwd').disabled = !st.canGoForward;
  }
  const reload = $('#navReload');
  reload.classList.toggle('loading', !!(state.status[state.activeId] && state.status[state.activeId].loading));

  const z = Math.round((state.zoom || 1) * 100);
  $('#curZoom').textContent = z === 100 ? '' : z + '%';

  const st = state.activeId ? state.status[state.activeId] || {} : {};
  let url = st.url || '';
  if (url) {
    try { const u = new URL(url); url = u.host + u.pathname; } catch {}
  }
  $('#curUrl').textContent = url;
}

function showWelcome(show) {
  $('#welcome').hidden = !show;
}

function showError(err) {
  state.errorVisible = true;
  $('#welcome').hidden = true;
  $('#errorPanel').hidden = false;
  $('#errTitle').textContent = '页面没有打开';
  const detail = err ? `${err.desc || '加载失败'}${err.code ? '（' + err.code + '）' : ''}` : '';
  $('#errDesc').textContent =
    (detail ? detail + '。' : '') +
    '常见原因：网络无法访问该站点、需要登录、或站点临时故障。可在设置里「用系统浏览器打开」确认站点本身是否正常。';
  syncOverlay();
  updateTopbar();
}

function hideError() {
  state.errorVisible = false;
  $('#errorPanel').hidden = true;
  syncOverlay();
}

function showEmpty(p) {
  state.activeId = null;
  state.errorVisible = true;
  $('#welcome').hidden = true;
  $('#errorPanel').hidden = false;
  $('#errTitle').textContent = `${p.name || '这个网盘'} 还没配置地址`;
  $('#errDesc').textContent =
    (p.note ? p.note + '。' : '') +
    '这是一个留空占位项。你可以在「设置 → 添加自定义站点」里补上网盘地址，或编辑目录下的 sites.json。';
  syncOverlay();
  updateTopbar();
  markActiveInList();
}

function syncOverlay() {
  window.shell.setOverlay(state.settingsOpen || state.errorVisible || state.dashOpen);
}

async function activate(id) {
  if (!id) return;
  const site = siteById(id);
  if (!site) return;
  if (state.dashOpen) {
    state.dashOpen = false;
    $('#dashboard').hidden = true;
  }
  state.activeId = id;
  hideError();
  showWelcome(false);
  markActiveInList();
  updateTopbar();
  const node = document.querySelector(`.site-item[data-id="${id}"]`);
  if (node) node.scrollIntoView({ block: 'nearest' });
  await window.shell.activate(id);
  if (!state.settingsOpen) window.shell.focusSite();
}

/* ------------------------------------------------------------------ 欢迎卡片 */
function renderQuick() {
  const grid = $('#quickGrid');
  grid.innerHTML = '';
  const sites = visibleSites();
  const pick = [];
  const cn = sites.filter((s) => s.category === '国内').slice(0, 5);
  const intl = sites.filter((s) => s.category === '国际').slice(0, 4);
  pick.push(...cn, ...intl);

  for (const s of pick) {
    const btn = el('button', 'quick-card');
    btn.appendChild(avatarEl(s));
    btn.appendChild(el('span', '', s.name));
    btn.addEventListener('click', () => activate(s.id));
    grid.appendChild(btn);
  }
}

function renderRecent() {
  const wrap = $('#welcomeRecent');
  const grid = $('#recentGrid');
  const ids = (state.recent || []).filter((id) => {
    const s = siteById(id);
    return s && !s.hidden;
  }).slice(0, 6);
  wrap.hidden = ids.length === 0;
  grid.innerHTML = '';
  ids.forEach((id, i) => {
    const s = siteById(id);
    const btn = el('button', 'recent-card');
    btn.appendChild(avatarEl(s));
    btn.appendChild(el('span', '', s.name));
    btn.appendChild(el('span', 'recent-time', i === 0 ? '上次' : `${i + 1}`));
    btn.title = s.url;
    btn.addEventListener('click', () => activate(s.id));
    grid.appendChild(btn);
  });
}

function applyTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.body.classList.toggle('theme-light', state.theme === 'light');
  document.querySelectorAll('#themeSwitch button').forEach((b) => {
    b.classList.toggle('active', b.dataset.theme === state.theme);
  });
}

/* ------------------------------------------------------------------ 设置抽屉 */
function renderManage() {
  const wrap = $('#manageList');
  wrap.innerHTML = '';
  const all = [...state.sites];

  all.forEach((s, i) => {
    const row = el('div', 'm-row');
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', String(i));
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const from = Number(e.dataTransfer.getData('text/plain'));
      if (!Number.isInteger(from) || from === i) return;
      const ids = state.sites.map((x) => x.id);
      const [moved] = ids.splice(from, 1);
      ids.splice(i, 0, moved);
      const sites = await window.shell.reorder(ids);
      applySites(sites);
    });
    row.appendChild(avatarEl(s));
    row.appendChild(el('div', 'm-name', s.name));

    const actions = el('div', 'm-actions');
    const up = el('button', 'tiny-btn', '↑');
    up.title = '上移';
    up.disabled = i === 0;
    up.onclick = () => moveSite(i, -1);
    const down = el('button', 'tiny-btn', '↓');
    down.title = '下移';
    down.disabled = i === all.length - 1;
    down.onclick = () => moveSite(i, 1);
    actions.append(up, down);

    if (s.custom) {
      const del = el('button', 'tiny-btn del', '×');
      del.title = '删除自定义站点';
      del.onclick = async () => {
        if (!confirm(`删除自定义站点「${s.name}」？`)) return;
        const sites = await window.shell.removeSite(s.id);
        applySites(sites);
      };
      actions.appendChild(del);
    }
    row.appendChild(actions);

    const sw = el('button', 'switch' + (s.hidden ? '' : ' on'));
    sw.title = s.hidden ? '已隐藏，点击显示' : '显示中，点击隐藏';
    sw.onclick = async () => {
      state.status[s.id] = state.status[s.id] || {};
      const sites = await window.shell.hideSite(s.id, !s.hidden);
      applySites(sites);
      renderSidebar();
      renderQuick();
      updateTopbar();
      if (!s.hidden && state.activeId === s.id) showWelcome(true);
    };
    row.appendChild(sw);
    wrap.appendChild(row);
  });
}

async function moveSite(index, delta) {
  const ids = state.sites.map((s) => s.id);
  const to = index + delta;
  if (to < 0 || to >= ids.length) return;
  [ids[index], ids[to]] = [ids[to], ids[index]];
  const sites = await window.shell.reorder(ids);
  applySites(sites);
}

function renderCurrentCard() {
  const card = $('#curCard');
  card.innerHTML = '';
  const site = siteById(state.activeId);
  if (!site) {
    card.appendChild(el('div', 'cc-url', '左侧选择一个站点后，这里会出现它的操作项。'));
    $('#btnClearSite').disabled = true;
    return;
  }
  $('#btnClearSite').disabled = false;
  card.appendChild(avatarEl(site));
  const box = el('div');
  box.appendChild(el('div', 'cc-name', site.name));
  box.appendChild(el('div', 'cc-url', site.url));
  card.appendChild(box);
}

function openSettings(section) {
  state.settingsOpen = true;
  renderManage();
  renderCurrentCard();
  $('#drawer').hidden = false;
  $('#scrim').hidden = false;
  syncOverlay();
  if (section === 'current') $('#secCurrent').scrollIntoView({ block: 'start' });
}

function closeSettings() {
  state.settingsOpen = false;
  $('#drawer').hidden = true;
  $('#scrim').hidden = true;
  syncOverlay();
  if (state.activeId) window.shell.focusSite();
}

/* ------------------------------------------------------------------ 站点数据 */
function applySites(sites) {
  state.sites = sites;
  if (state.activeId && !sites.some((s) => s.id === state.activeId && !s.hidden)) {
    state.activeId = null;
    updateTopbar();
  }
  renderSidebar();
  renderQuick();
  renderRecent();
  renderManage();
  renderCurrentCard();
  updateDashBadge();
  if (!$('#dashboard').hidden) {
    renderDashStats();
    renderDiskGrid();
    renderLedgerFilter();
    renderLedger();
  }
}

/* ------------------------------------------------------------------ 事件 */
function bind() {
  $('#winMin').onclick = () => window.shell.min();
  $('#winMax').onclick = () => window.shell.max();
  $('#winClose').onclick = () => window.shell.close();
  document.querySelector('.titlebar').addEventListener('dblclick', (e) => {
    if (e.target.closest('.win-controls')) return;
    window.shell.max();
  });

  $('#search').addEventListener('input', (e) => {
    state.query = e.target.value;
    renderSidebar();
  });

  $('#filterBar').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-filter]');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    document.querySelectorAll('#filterBar button').forEach((b) => b.classList.toggle('active', b === btn));
    renderSidebar();
  });

  $('#navBack').onclick = () => window.shell.back();
  $('#navFwd').onclick = () => window.shell.forward();
  $('#navReload').onclick = () => {
    hideError();
    window.shell.reload(false);
  };
  $('#btnExternal').onclick = () => window.shell.openExternal();
  $('#btnDevtools').onclick = () => window.shell.devtools();
  $('#btnSiteMenu').onclick = () => openSettings('current');

  $('#btnSettings').onclick = () => openSettings();
  $('#btnAdd').onclick = () => {
    openSettings();
    setTimeout(() => $('#addName').focus(), 120);
  };
  $('#drawerClose').onclick = closeSettings;
  $('#scrim').onclick = closeSettings;

  $('#btnDashboard').onclick = () => (state.dashOpen ? closeDashboard() : openDashboard());
  $('#btnDashClose').onclick = closeDashboard;
  $('#btnOpenDash').onclick = () => {
    closeSettings();
    openDashboard();
  };

  const checkAuth = async (btn) => {
    const old = btn ? btn.textContent : '';
    if (btn) btn.disabled = true;
    try {
      const snap = await window.shell.authRefresh();
      applyLedger(snap);
      const n = Number((snap.stats || {}).authOut) || 0;
      $('#capHint').textContent = n
        ? `检查完成：${n} 家可能掉登录（显示「掉登录」的那些，点「去登录」重登）`
        : '检查完成：没发现掉登录的迹象';
    } catch {
      $('#capHint').textContent = '检查登录状态失败，稍后再试';
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = old;
      }
    }
  };
  $('#btnAuthCheck').onclick = (e) => checkAuth(e.currentTarget);
  $('#btnAuthCheck2').onclick = (e) => checkAuth(e.currentTarget);

  $('#btnOpenOwner').onclick = () => openGh(state.repo.ownerUrl);
  $('#btnOpenRepo').onclick = () => openGh(state.repo.url);
  $('#btnOpenReleases').onclick = () => openGh(state.repo.releasesUrl);
  $('#btnCheckUpdate').onclick = async (e) => {
    const btn = e.currentTarget;
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '检查中…';
    try {
      const u = await window.shell.checkUpdate(true);
      state.update = u;
      renderUpdateInfo(u, true);
    } catch {
      renderUpdateInfo({ ok: false, error: '检查请求失败' }, true);
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  };
  $('#dashSearch').addEventListener('input', (e) => {
    state.dashQuery = e.target.value;
    renderLedger();
    if (e.target.value.trim() && $('#ledgerList').children.length) {
      $('#secLedger').scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  });
  $('#ledgerSiteFilter').addEventListener('change', (e) => {
    state.ledgerFilter = e.target.value;
    renderLedger();
  });
  $('#btnLedgerAdd').onclick = () => openItemModal(null);
  $('#btnLedgerImport').onclick = openImportModal;

  $('#modalClose').onclick = closeModal;
  $('#modalCancel').onclick = closeModal;
  $('#modalOk').onclick = () => modalOnOk && modalOnOk();
  $('#modal').addEventListener('mousedown', (e) => {
    if (e.target.id === 'modal') closeModal();
  });

  $('#btnRetry').onclick = () => {
    hideError();
    if (state.activeId) {
      const site = siteById(state.activeId);
      window.shell.reload(true);
      if (site) window.shell.activate(state.activeId);
    }
  };
  $('#btnBlankReload').onclick = () => {
    $('#blankBar').hidden = true;
    window.shell.reload(true);
  };
  $('#btnBlankExternal').onclick = () => window.shell.openExternal();
  $('#btnErrExternal').onclick = () => window.shell.openExternal();

  $('#btnClearSite').onclick = async () => {
    const site = siteById(state.activeId);
    if (!site) return;
    if (!confirm(`清空「${site.name}」的登录状态和缓存？下次进入需要重新登录。`)) return;
    await window.shell.clearSite(site.id);
    closeSettings();
  };
  $('#btnResetZoom').onclick = () => window.shell.zoom('reset');

  $('#btnAddSubmit').onclick = submitAdd;
  $('#addUrl').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitAdd();
  });

  $('#btnFreeMem').onclick = async () => {
    const n = await window.shell.freeMemory();
    const hint = $('#metaInfo');
    hint.textContent = n > 0 ? `已释放 ${n} 个后台站点，再次点击左侧会重新加载。` : '当前没有可释放的后台站点。';
  };
  $('#btnOpenData').onclick = () => window.shell.openData();
  $('#btnOpenSrc').onclick = () => window.shell.openSource();
  $('#btnExport').onclick = async () => {
    const res = await window.shell.exportConfig();
    if (res.ok) $('#metaInfo').textContent = `配置已导出到 ${res.filePath}`;
    else if (res.error) $('#metaInfo').textContent = `导出失败：${res.error}`;
  };
  $('#btnImport').onclick = async () => {
    const res = await window.shell.importConfig();
    if (!res.ok) {
      if (res.error) $('#metaInfo').textContent = `导入失败：${res.error}`;
      return;
    }
    closeSettings();
  };

  $('#themeSwitch').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-theme]');
    if (!btn) return;
    const cfg = await window.shell.configSet({ theme: btn.dataset.theme });
    applyTheme(cfg.theme);
  });
  $('#autoFreeSwitch').onclick = async () => {
    const cfg = await window.shell.configSet({ autoFree: !state.autoFree });
    state.autoFree = cfg.autoFree;
    $('#autoFreeSwitch').classList.toggle('on', state.autoFree);
  };
  $('#throttleSwitch').onclick = async () => {
    const cfg = await window.shell.configSet({ throttleBg: !state.throttleBg });
    state.throttleBg = cfg.throttleBg;
    $('#throttleSwitch').classList.toggle('on', state.throttleBg);
  };
  $('#maxViews').addEventListener('change', async (e) => {
    const n = Math.min(20, Math.max(2, Number(e.target.value) || 7));
    const cfg = await window.shell.configSet({ maxViews: n });
    state.maxViews = cfg.maxViews;
    e.target.value = cfg.maxViews;
  });

  document.addEventListener('keydown', onKey);
}

async function submitAdd() {
  const name = $('#addName').value.trim();
  const url = $('#addUrl').value.trim();
  const hint = $('#addHint');
  hint.classList.remove('ok');
  if (!name) {
    hint.textContent = '请填写名称';
    return;
  }
  if (!/^https?:\/\//i.test(url)) {
    hint.textContent = '地址需要以 http:// 或 https:// 开头';
    return;
  }
  const res = await window.shell.addSite({ name, url });
  if (!res.ok) {
    hint.textContent = res.error || '添加失败';
    return;
  }
  hint.classList.add('ok');
  hint.textContent = '已添加，正在打开…';
  $('#addName').value = '';
  $('#addUrl').value = '';
  applySites(res.sites);
  setTimeout(() => {
    closeSettings();
    activate(res.id);
    hint.textContent = '';
  }, 350);
}

function onKey(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  const alt = e.altKey;

  // Alt 系：网页焦点时由主进程转发；外壳焦点时在这里处理，保持一致
  if (alt && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    $('#search').focus();
    $('#search').select();
    return;
  }
  if (alt && e.key.toLowerCase() === 'h') {
    e.preventDefault();
    state.dashOpen ? closeDashboard() : openDashboard();
    return;
  }
  if (alt && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    document.body.classList.toggle('side-collapsed');
    return;
  }
  if (alt && e.key === ',') {
    e.preventDefault();
    state.settingsOpen ? closeSettings() : openSettings();
    return;
  }
  if (alt && /^[1-9]$/.test(e.key)) {
    e.preventDefault();
    const target = visibleSites()[Number(e.key) - 1];
    if (target) activate(target.id);
    return;
  }

  if (e.key === 'Escape') {
    if (!$('#modal').hidden) closeModal();
    else if (state.settingsOpen) closeSettings();
    else if (state.dashOpen) closeDashboard();
    else if (state.errorVisible) {
      hideError();
      if (state.activeId) window.shell.activate(state.activeId);
    }
    return;
  }
  if (ctrl && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    $('#search').focus();
    $('#search').select();
    return;
  }
  if (ctrl && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    document.body.classList.toggle('side-collapsed');
    return;
  }
  if (ctrl && e.key === 'Tab') {
    e.preventDefault();
    cycle(e.shiftKey ? -1 : 1);
    return;
  }
  if (ctrl && /^[1-9]$/.test(e.key)) {
    e.preventDefault();
    const site = visibleSites()[Number(e.key) - 1];
    if (site) activate(site.id);
    return;
  }
  if (ctrl && e.key === ',') {
    e.preventDefault();
    state.settingsOpen ? closeSettings() : openSettings();
    return;
  }
  if (e.key === 'F5') {
    e.preventDefault();
    hideError();
    window.shell.reload(ctrl);
    return;
  }
  if (ctrl && e.key.toLowerCase() === 'r') {
    e.preventDefault();
    hideError();
    window.shell.reload(e.shiftKey);
    return;
  }
  if (e.key === 'F12' || (ctrl && e.shiftKey && e.key.toLowerCase() === 'i')) {
    e.preventDefault();
    window.shell.devtools();
    return;
  }
  if (e.altKey && e.key === 'ArrowLeft') {
    e.preventDefault();
    window.shell.back();
    return;
  }
  if (e.altKey && e.key === 'ArrowRight') {
    e.preventDefault();
    window.shell.forward();
    return;
  }
  if (ctrl && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    window.shell.zoom(0.1);
    return;
  }
  if (ctrl && e.key === '-') {
    e.preventDefault();
    window.shell.zoom(-0.1);
    return;
  }
  if (ctrl && e.key === '0') {
    e.preventDefault();
    window.shell.zoom('reset');
  }
}

function cycle(delta) {
  const list = visibleSites();
  if (!list.length) return;
  const i = list.findIndex((s) => s.id === state.activeId);
  const next = list[(i + delta + list.length) % list.length];
  activate(next.id);
}

/* ------------------------------------------------------------------ 总览台 */
function openDashboard() {
  if (state.settingsOpen) closeSettings();
  state.dashOpen = true;
  state.errorVisible = false;
  $('#errorPanel').hidden = true;
  $('#blankBar').hidden = true;
  $('#welcome').hidden = true;
  $('#dashboard').hidden = false;
  renderDashStats();
  renderCharts();
  renderDiskGrid();
  renderLedgerFilter();
  renderLedger();
  updateDashBadge();
  syncOverlay();
  // 打开总览台顺手体检一次登录状态，一分钟内重复打开就跳过，别每次都扫
  if (Date.now() - state.lastAuthScan > 60000) {
    state.lastAuthScan = Date.now();
    window.shell.authRefresh().then((snap) => applyLedger(snap)).catch(() => {});
  }
}

function closeDashboard() {
  state.dashOpen = false;
  $('#dashboard').hidden = true;
  syncOverlay();
  if (state.activeId) window.shell.focusSite();
}

function statCard(label, value, unit, cls) {
  const card = el('div', 'stat-card' + (cls ? ' ' + cls : ''));
  card.appendChild(el('div', 'stat-label', label));
  const v = el('div', 'stat-value');
  v.textContent = value;
  if (unit) {
    const small = document.createElement('small');
    small.textContent = unit;
    v.appendChild(small);
  }
  card.appendChild(v);
  return card;
}

function renderDashStats() {
  const box = $('#dashStats');
  box.replaceChildren();
  const st = state.ledger.stats || {};
  const total = Number(st.totalGB) || 0;
  const used = Number(st.usedGB) || 0;
  const free = Number(st.freeGB) || 0;
  const authOut = Object.values(state.ledger.auth || {}).filter((a) => a && a.state === 'out').length;
  box.append(
    statCard('在用网盘', String(st.siteCount != null ? st.siteCount : visibleSites().length), '个'),
    statCard('已登记容量', total > 0 ? fmtSize(total) : '—', total > 0 ? '' : '待登记'),
    statCard('已用', used > 0 ? fmtSize(used) : '—'),
    statCard('剩余', total > 0 ? fmtSize(free) : '—', '', total > 0 && used / total >= 0.9 ? 'warn' : ''),
    statCard('30 天内到期', String(Number(st.expiring) || 0), '个', Number(st.expiring) ? 'warn' : ''),
    statCard('已过期', String(Number(st.expired) || 0), '个', Number(st.expired) ? 'bad' : ''),
    statCard('掉登录', String(authOut), '个', authOut ? 'warn' : '')
  );
  const registered = Number(st.registered) || 0;
  $('#capHint').textContent = registered
    ? `已登记 ${registered} 家 · 台账在 data/ledger.json`
    : '点「登记」填容量、会员到期、账号，之后这里就是总账';}

/* 容量看板：一个环、一条到期时间轴、一条占用对比条，全用 SVG / CSS，不引第三方库 */
function renderCharts() {
  renderDonut();
  renderExpiry();
  renderStack();
}

function renderDonut() {
  const box = $('#chartDonut');
  if (!box) return;
  const st = state.ledger.stats || {};
  const total = Number(st.totalGB) || 0;
  const used = Number(st.usedGB) || 0;
  const free = Math.max(0, total - used);
  const pct = total > 0 ? Math.min(1, used / total) : 0;
  const r = 46;
  const c = 2 * Math.PI * r;
  const dash = (pct * c).toFixed(2);
  const rest = (c - pct * c).toFixed(2);
  const hot = pct >= 0.9;
  box.innerHTML = `
    <div class="chart-title">总容量使用率</div>
    <div class="donut-wrap">
      <svg viewBox="0 0 120 120" class="donut" role="img" aria-label="总容量使用率">
        <circle cx="60" cy="60" r="${r}" class="donut-track"></circle>
        <circle cx="60" cy="60" r="${r}" class="donut-arc${hot ? ' hot' : ''}" stroke-dasharray="${dash} ${rest}" transform="rotate(-90 60 60)"></circle>
      </svg>
      <div class="donut-center">
        <b>${total > 0 ? Math.round(pct * 100) + '%' : '—'}</b>
        <span>${total > 0 ? fmtSize(used) + ' / ' + fmtSize(total) : '还没登记容量'}</span>
      </div>
    </div>
    <div class="chart-foot">
      <span><i class="key-dot"></i>已用 ${total > 0 ? fmtSize(used) : '—'}</span>
      <span><i class="key-dot free"></i>剩余 ${total > 0 ? fmtSize(free) : '—'}</span>
    </div>`;
}

function renderExpiry() {
  const box = $('#chartExpiry');
  if (!box) return;
  box.replaceChildren(el('div', 'chart-title', '会员到期时间轴'));
  const rows = visibleSites()
    .map((s) => ({ s, acc: accountOf(s.id) }))
    .filter((x) => x.acc && x.acc.expireAt);
  if (!rows.length) {
    box.appendChild(el('div', 'chart-empty', '还没有网盘填到期日。点下面「登记」填一下，这里就会按剩余天数排出来。'));
    return;
  }
  rows.sort((a, b) => String(a.acc.expireAt).localeCompare(String(b.acc.expireAt)));
  box.appendChild(el('div', 'chart-axis', '<span>现在</span><span>6 个月</span><span>1 年</span>'));
  const list = el('div', 'exp-list');
  for (const { s, acc } of rows) {
    const ex = expiryInfo(acc);
    const days = ex ? Math.max(0, ex.days) : 0;
    const w = ex && ex.expired ? 100 : Math.min(100, Math.max(2, (days / 365) * 100));
    const row = el('div', 'exp-row');
    row.title = `${s.name} · ${acc.expireAt}${ex ? ' · ' + ex.text : ''}`;
    row.appendChild(el('span', 'exp-name', s.name));
    const track = el('div', 'exp-track');
    const fill = el('div', 'exp-fill' + (ex && ex.expired ? ' expired' : ex && ex.expiring ? ' warn' : ''));
    fill.style.width = w + '%';
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el('span', 'exp-date' + (ex && ex.expired ? ' expired' : ''), acc.expireAt));
    row.appendChild(el('span', 'exp-left' + (ex && ex.expired ? ' expired' : ex && ex.expiring ? ' warn' : ''), ex ? (ex.expired ? '已过期' : ex.text) : ''));
    list.appendChild(row);
  }
  box.appendChild(list);
}

function renderStack() {
  const box = $('#chartStack');
  if (!box) return;
  box.replaceChildren(el('div', 'chart-title', '各网盘占用对比'));
  const rows = visibleSites()
    .map((s) => ({ s, acc: accountOf(s.id) }))
    .filter((x) => x.acc && (Number(x.acc.totalGB) || 0) > 0)
    .sort((a, b) => (Number(b.acc.usedGB) || 0) - (Number(a.acc.usedGB) || 0));
  const totalUsed = rows.reduce((n, x) => n + (Number(x.acc.usedGB) || 0), 0);
  if (!rows.length || totalUsed <= 0) {
    box.appendChild(el('div', 'chart-empty', '登记了容量、再填上「已用」，这里就能看出每家占了多少、哪家快满了。'));
    return;
  }
  const bar = el('div', 'stack-bar');
  const legend = el('div', 'stack-legend');
  for (const { s, acc } of rows) {
    const used = Number(acc.usedGB) || 0;
    if (used <= 0) continue;
    const total = Number(acc.totalGB) || 0;
    const ownPct = total > 0 ? Math.round((used / total) * 100) : 0;
    const color = s.color || '#5b6b8c';
    const share = Math.round((used / totalUsed) * 100);

    const seg = el('div', 'stack-seg');
    seg.style.background = color;
    seg.style.flexGrow = String(used);
    seg.title = `${s.name} · 已用 ${fmtSize(used)} / ${fmtSize(total)} · ${ownPct}%`;
    bar.appendChild(seg);

    const item = el('div', 'stack-item');
    const chip = el('i', 'stack-chip');
    chip.style.background = color;
    item.appendChild(chip);
    item.appendChild(el('span', 'stack-name', s.name));
    item.appendChild(el('span', 'stack-val', `${fmtSize(used)} · 自身 ${ownPct}% · 占总量 ${share}%`));
    if (ownPct >= 90) item.appendChild(el('span', 'stack-warn', '快满'));
    legend.appendChild(item);
  }
  box.append(bar, legend);
}

function renderDiskGrid() {
  const grid = $('#diskGrid');
  grid.replaceChildren();
  const sites = visibleSites();
  if (!sites.length) {
    grid.appendChild(el('div', 'empty-hint', '没有在用站点，先在设置里显示或添加网盘'));
    return;
  }
  for (const s of sites) grid.appendChild(diskCard(s));
}

function diskCard(site) {
  const acc = accountOf(site.id);
  const ex = expiryInfo(acc);
  const card = el('div', 'disk-card' + (site.id === state.activeId ? ' is-active' : ''));
  const top = el('div', 'disk-top');
  top.appendChild(avatarEl(site));

  const title = el('div', 'disk-title');
  title.appendChild(el('div', 'disk-name', site.name));
  const bits = [acc && acc.account, acc && acc.member, acc && acc.stability, site.category].filter(Boolean);
  const meta = el('div', 'disk-meta');
  meta.textContent = bits.length ? bits.join(' · ') : site.note || site.category;
  title.appendChild(meta);
  top.appendChild(title);

  if (ex) {
    top.appendChild(el('span', 'disk-tag ' + (ex.expired ? 'expired' : ex.expiring ? 'expiring' : ''), ex.expired ? '已过期' : ex.days + ' 天'));
  }
  card.appendChild(top);

  const total = Number(acc && acc.totalGB) || 0;
  const used = Number(acc && acc.usedGB) || 0;
  const row = el('div', 'cap-row');
  if (total > 0 || used > 0) {
    const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 100;
    const bar = el('div', 'cap-bar');
    const fill = el('div', 'cap-fill' + (pct >= 90 ? ' hot' : ''));
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    row.appendChild(bar);
    const txt = el('span', 'cap-text');
    txt.textContent = total > 0 ? `${fmtSize(used) || '0 GB'} / ${fmtSize(total)} · ${pct}%` : '已用 ' + fmtSize(used);
    row.appendChild(txt);
  } else {
    row.appendChild(el('span', 'cap-text empty', '未登记容量'));
  }
  card.appendChild(row);

  // 登录信息：自己填的方式和账号提示 + 程序看到的痕迹
  const au = authOf(site.id);
  const authRow = el('div', 'disk-auth' + (au.state === 'out' ? ' out' : ''));
  authRow.appendChild(el('span', 'auth-dot ' + au.state));
  const authText = el('span', 'auth-text');
  authText.textContent = authLine(acc, au);
  authText.title = au.state === 'out'
    ? '这个分区里没有登录痕迹，或者主框架跳到了登录页——多半要重新登一次'
    : '按分区里的 cookie 和跳转判断，只是提示，不代表账号一定有效';
  authRow.appendChild(authText);
  card.appendChild(authRow);

  const acts = el('div', 'disk-actions');
  const open = el('button', 'btn primary', au.state === 'out' ? '去登录' : '打开');
  open.onclick = () => activate(site.id);
  const edit = el('button', 'btn', acc ? '改登记' : '登记');
  edit.onclick = () => editAccount(site);
  const add = el('button', 'btn', '记一条');
  add.title = '在文件台账里记一条这个网盘的路径';
  add.onclick = () => openItemModal(null, site.id);
  acts.append(open, edit, add);
  if (acc) {
    const clr = el('button', 'icon-btn');
    clr.title = '清除这家网盘的登记';
    clr.innerHTML =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12"/></svg>';
    clr.onclick = async () => {
      if (!confirm(`清除「${site.name}」的容量 / 会员登记？文件台账条目不受影响。`)) return;
      const snap = await window.shell.ledgerAccountClear(site.id);
      applyLedger(snap);
    };
    acts.appendChild(clr);
  }
  card.appendChild(acts);
  return card;
}

function renderLedgerFilter() {
  const sel = $('#ledgerSiteFilter');
  const keep = state.ledgerFilter;
  sel.replaceChildren();
  const all = el('option', '', '全部网盘');
  all.value = '';
  sel.appendChild(all);
  const counted = new Map();
  for (const it of state.ledger.items) counted.set(it.siteId, (counted.get(it.siteId) || 0) + 1);
  for (const s of visibleSites()) {
    const n = counted.get(s.id) || 0;
    if (!n) continue;
    const o = el('option', '', `${s.name}（${n}）`);
    o.value = s.id;
    sel.appendChild(o);
  }
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : '';
  state.ledgerFilter = sel.value;
}

function renderLedger() {
  const list = $('#ledgerList');
  list.replaceChildren();
  const q = state.dashQuery.trim().toLowerCase();
  let items = state.ledger.items.slice();
  if (state.ledgerFilter) items = items.filter((i) => i.siteId === state.ledgerFilter);
  if (q) {
    items = items.filter((i) => {
      const s = siteById(i.siteId);
      const hay = [i.name, i.path, i.size, (i.tags || []).join(' '), i.note, s ? s.name : ''].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }
  $('#ledgerCount').textContent = state.ledger.items.length ? `${items.length} / ${state.ledger.items.length} 条` : '';
  if (!items.length) {
    list.appendChild(
      el(
        'div',
        'empty-hint',
        q || state.ledgerFilter
          ? '没有匹配的条目'
          : '还没有条目。点「添加条目」记第一条，比如：片头工程 · 夸克 · /素材/工程/片头.prproj'
      )
    );
    return;
  }
  for (const it of items) list.appendChild(ledgerRow(it));
}

function ledgerRow(it) {
  const row = el('div', 'ledger-row');
  const site = siteById(it.siteId);
  if (site) {
    row.appendChild(avatarEl(site));
  } else {
    const a = el('span', 'avatar');
    a.style.setProperty('--c', '#3a4356');
    a.textContent = '?';
    a.title = '未绑定网盘';
    row.appendChild(a);
  }

  const main = el('div', 'ledger-main');
  main.appendChild(el('div', 'ledger-name', it.name));
  const p = el('div', 'ledger-path');
  p.textContent = it.path || (site ? site.name + '（未填路径）' : '未指定网盘');
  main.appendChild(p);
  row.appendChild(main);

  if (it.size) row.appendChild(el('span', 'ledger-size', it.size));

  const tags = el('div', 'ledger-tags');
  (it.tags || []).slice(0, 3).forEach((t) => tags.appendChild(el('span', 'ledger-tag', t)));
  row.appendChild(tags);

  const acts = el('div', 'ledger-actions');
  const open = el('button', 'tiny-btn', '↗');
  open.title = '打开所在网盘并复制路径';
  open.onclick = () => openLedgerItem(it);
  const edit = el('button', 'tiny-btn', '✎');
  edit.title = '编辑';
  edit.onclick = () => openItemModal(it);
  const del = el('button', 'tiny-btn del', '×');
  del.title = '删除';
  del.onclick = async () => {
    if (!confirm(`删除台账条目「${it.name}」？`)) return;
    const snap = await window.shell.ledgerItemRemove(it.id);
    applyLedger(snap);
  };
  acts.append(open, edit, del);
  row.appendChild(acts);
  return row;
}

async function openLedgerItem(it) {
  const res = await window.shell.ledgerItemOpen({ siteId: it.siteId, path: it.path || it.name });
  if (state.dashOpen && res && res.copied && !res.siteName) {
    $('#capHint').textContent = '已复制路径（这条没绑定网盘，粘到你记得的地方吧）';
  }
}

function editAccount(site) {
  const acc = accountOf(site.id) || {};
  openModal({
    title: `登记 · ${site.name}`,
    hint: '只存数字和备注，纯本地，不登录、不上传',
    fields: [
      { key: 'totalGB', label: '总容量（GB，1TB = 1024GB）', type: 'number', half: true, value: acc.totalGB || '', placeholder: '例如 2048' },
      { key: 'usedGB', label: '已用（GB）', type: 'number', half: true, value: acc.usedGB || '', placeholder: '例如 1500' },
      { key: 'member', label: '会员 / 套餐', type: 'text', value: acc.member || '', placeholder: '例如 超级会员年卡' },
      { key: 'expireAt', label: '到期日', type: 'date', value: acc.expireAt || '' },
      {
        key: 'account',
        label: '账号提示',
        type: 'text',
        value: acc.account || '',
        placeholder: site.authHint ? `这家支持：${site.authHint}。填手机尾号 / 邮箱，方便认号` : '手机尾号 / 邮箱，用来认号'
      },
      {
        key: 'authMethod',
        label: '登录方式',
        type: 'select',
        value: acc.authMethod || '',
        options: [
          { value: '', label: '未标注' },
          { value: '手机号 + 短信', label: '手机号 + 短信验证码' },
          { value: '手机号 + 密码', label: '手机号 + 密码' },
          { value: '扫码', label: '扫码（App 扫）' },
          { value: '微信', label: '微信授权' },
          { value: 'QQ', label: 'QQ 授权' },
          { value: '淘宝 / 支付宝', label: '淘宝 / 支付宝' },
          { value: '邮箱 + 密码', label: '邮箱 + 密码' },
          { value: 'Apple ID', label: 'Apple ID' },
          { value: 'Google / 微软账号', label: 'Google / 微软账号' },
          { value: 'SSO / 企业账号', label: 'SSO / 企业账号' }
        ]
      },
      {
        key: 'stability',
        label: '稳定性',
        type: 'select',
        value: acc.stability || '',
        options: [
          { value: '', label: '未标注' },
          { value: '运营商', label: '运营商（电信 / 移动 / 联通）' },
          { value: '大厂', label: '大厂（百度 / 阿里 / 腾讯）' },
          { value: '老牌', label: '老牌（115 等）' },
          { value: '小厂', label: '小厂 / 低价盘' },
          { value: '自建', label: '自建（NAS / 对象存储）' }
        ]
      },
      { key: 'speedNote', label: '限速 / 上传说明', type: 'text', value: acc.speedNote || '', placeholder: '例如 上传单文件≤4G，非会员限速' },
      { key: 'note', label: '备注', type: 'textarea', value: acc.note || '', placeholder: '放什么内容、在做什么项目、续费提醒…' }
    ],
    onSubmit: async (v) => {
      const snap = await window.shell.ledgerAccount(site.id, v);
      applyLedger(snap);
      return true;
    }
  });
}

function openItemModal(item, presetSiteId) {
  const it = item || {};
  const opts = [{ value: '', label: '不绑定网盘' }].concat(visibleSites().map((s) => ({ value: s.id, label: s.name })));
  openModal({
    title: item ? '编辑台账条目' : '在台账里记一条',
    hint: '条目只存名字和路径，文件本身还在网盘里',
    fields: [
      { key: 'name', label: '名称', type: 'text', value: it.name || '', placeholder: '例如 许家印片头工程' },
      { key: 'siteId', label: '在哪个网盘', type: 'select', value: it.siteId || presetSiteId || '', options: opts },
      { key: 'path', label: '路径', type: 'text', value: it.path || '', placeholder: '例如 /素材/工程/片头.prproj' },
      { key: 'size', label: '大小', type: 'text', half: true, value: it.size || '', placeholder: '例如 1.2G' },
      { key: 'tags', label: '标签（逗号分隔）', type: 'text', half: true, value: (it.tags || []).join(',') },
      { key: 'note', label: '备注', type: 'text', value: it.note || '' }
    ],
    onSubmit: async (v) => {
      const res = await window.shell.ledgerItemSave(Object.assign({ id: it.id }, v));
      if (!res.ok) {
        modalHint(res.error || '保存失败', 'err');
        return false;
      }
      applyLedger(res.snapshot);
      return true;
    }
  });
}

function openImportModal() {
  openModal({
    title: '批量导入台账',
    hint: '一行一条：网盘 | 名称 | 路径 | 大小 | 标签（后三项可留空）',
    okText: '导入',
    fields: [
      {
        key: 'text',
        label: '粘贴内容',
        type: 'textarea',
        value: '',
        placeholder:
          '夸克 | 许家印片头工程 | /素材/工程/片头.prproj | 320M | 项目\n115 | 老片素材包 | /归档/老片/ | 40G | 素材'
      }
    ],
    onSubmit: async (v) => {
      const res = await window.shell.ledgerItemsImport(v.text);
      applyLedger(res.snapshot);
      modalHint(`已导入 ${res.added} 条${res.skipped ? `，跳过 ${res.skipped} 行` : ''}`, 'ok');
      setTimeout(closeModal, 900);
      return false;
    }
  });
}

/* ------------------------------------------------------------------ 弹窗 */
let modalOnOk = null;

function modalHint(text, kind) {
  const h = $('#modalHint');
  h.textContent = text || '';
  h.className = 'modal-hint' + (kind === 'ok' ? ' ok' : kind === 'err' ? ' err' : '');
}

function openModal(cfg) {
  const body = $('#modalBody');
  body.replaceChildren();
  const inputs = {};
  let pendingRow = null;

  const buildField = (f) => {
    const wrap = el('div', 'field');
    if (f.label) wrap.appendChild(el('label', '', f.label));
    let input;
    if (f.type === 'select') {
      input = el('select');
      for (const o of f.options || []) {
        const opt = el('option', '', o.label);
        opt.value = o.value;
        input.appendChild(opt);
      }
      input.value = f.value != null ? String(f.value) : '';
    } else if (f.type === 'textarea') {
      input = el('textarea');
      input.value = f.value || '';
      if (f.placeholder) input.placeholder = f.placeholder;
    } else {
      input = el('input');
      input.type = f.type || 'text';
      if (f.type === 'number') {
        input.min = '0';
        input.step = '0.1';
      }
      if (f.placeholder) input.placeholder = f.placeholder;
      if (f.value != null) input.value = f.value;
    }
    inputs[f.key] = input;
    wrap.appendChild(input);
    return wrap;
  };

  for (const f of cfg.fields) {
    const node = buildField(f);
    if (f.half) {
      if (!pendingRow) {
        pendingRow = el('div', 'field-row');
        body.appendChild(pendingRow);
      }
      pendingRow.appendChild(node);
      if (pendingRow.children.length >= 2) pendingRow = null;
    } else {
      pendingRow = null;
      body.appendChild(node);
    }
  }

  $('#modalTitle').textContent = cfg.title || '编辑';
  $('#modalOk').textContent = cfg.okText || '保存';
  modalHint(cfg.hint || '');
  $('#modal').hidden = false;
  const first = Object.values(inputs)[0];
  if (first) setTimeout(() => first.focus(), 60);

  modalOnOk = async () => {
    const values = {};
    for (const [k, inp] of Object.entries(inputs)) values[k] = inp.value;
    const btn = $('#modalOk');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const done = await cfg.onSubmit(values);
      if (done) closeModal();
    } catch (err) {
      modalHint(String((err && err.message) || err), 'err');
    } finally {
      btn.disabled = false;
    }
  };
}

function closeModal() {
  $('#modal').hidden = true;
  modalOnOk = null;
  modalHint('');
}

/* ------------------------------------------------------------------ 来源与更新 */
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderUpdateInfo(u, manual) {
  const box = $('#updateInfo');
  if (!box) return;
  const cur = state.version || '—';
  if (!u) {
    box.className = 'meta';
    box.textContent = `版本 ${cur} · 数据目录 ${state.initDataDir || ''}`;
    return;
  }
  if (!u.ok) {
    box.className = 'meta';
    box.textContent = manual ? `版本 ${cur} · 检查失败：${u.error || '网络不通或无发布版本'}` : `版本 ${cur}`;
    return;
  }
  if (u.hasUpdate) {
    box.className = 'meta update-new';
    box.innerHTML = `发现新版本 <b>${esc(u.latest)}</b>（当前 ${esc(u.current)}） · <a href="#" id="updateLink">去下载</a>`;
    const a = $('#updateLink');
    if (a) {
      a.onclick = (ev) => {
        ev.preventDefault();
        window.shell.openUrl(u.download || u.url);
      };
    }
    $('#gearDot').hidden = false;
    return;
  }
  box.className = 'meta';
  box.textContent = `版本 ${cur} · 已是最新${u.checkedAt ? '（检查于 ' + fmtWhen(u.checkedAt) + '）' : ''}`;
  $('#gearDot').hidden = true;
}

function openGh(url) {
  if (url) window.shell.openUrl(url).catch(() => {});
}

/* ------------------------------------------------------------------ 启动 */
async function boot() {
  bind();

  const init = await window.shell.init();
  state.sites = init.sites;
  if (init.favicons && typeof init.favicons === 'object') {
    for (const [id, fav] of Object.entries(init.favicons)) {
      state.status[id] = state.status[id] || {};
      state.status[id].favicon = fav;
    }
  }
  state.recent = Array.isArray(init.recent) ? init.recent : [];
  state.autoFree = init.autoFree !== false;
  state.throttleBg = init.throttleBg !== false;
  state.maxViews = Number(init.maxViews) || 7;
  if (init.ledger && typeof init.ledger === 'object') {
    state.ledger = {
      accounts: init.ledger.accounts || {},
      items: Array.isArray(init.ledger.items) ? init.ledger.items : [],
      visit: init.ledger.visit || {},
      auth: init.ledger.auth || {},
      stats: init.ledger.stats || {}
    };
  }
  if (typeof init.zoom === 'number') state.zoom = init.zoom;
  state.version = init.version || '';
  state.initDataDir = init.dataDir || '';
  if (init.repo && init.repo.url) state.repo = init.repo;
  $('#repoOwner').textContent = '@' + state.repo.owner;
  $('#repoName').textContent = `${state.repo.owner}/${state.repo.repo}`;
  renderUpdateInfo(null);
  $('#metaInfo').textContent = `版本 ${init.version}${init.packaged ? ' · 安装版' : ' · 源码运行'} · 数据目录 ${init.dataDir}`;

  applyTheme(init.theme || 'dark');
  $('#autoFreeSwitch').classList.toggle('on', state.autoFree);
  $('#throttleSwitch').classList.toggle('on', state.throttleBg);
  $('#maxViews').value = state.maxViews;

  renderSidebar();
  renderQuick();
  renderRecent();
  updateTopbar();
  updateDashBadge();

  // 舞台尺寸同步给原生视图
  const stage = $('#stage');
  const push = () => {
    const r = stage.getBoundingClientRect();
    window.shell.setBounds({ x: r.x, y: r.y, width: r.width, height: r.height });
  };
  new ResizeObserver(push).observe(stage);
  window.addEventListener('resize', push);
  push();

  // 原生状态回调
  window.shell.onSiteEmpty((p) => showEmpty(p));

  window.shell.onSiteStatus((p) => {
    const st = (state.status[p.id] = state.status[p.id] || {});
    Object.assign(st, p);
    if (p.blank !== undefined && p.id === state.activeId) {
      $('#blankBar').hidden = !p.blank;
    }
    if (p.error) {
      if (p.id === state.activeId) showError(p.error);
      return;
    }
    if (p.loading === false && p.id === state.activeId) {
      state.errorVisible = false;
      $('#errorPanel').hidden = true;
      syncOverlay();
    }
    if (p.id === state.activeId) updateTopbar();
    markActiveInList();
    if (p.favicon) {
      const site = siteById(p.id);
      if (site) {
        document.querySelectorAll(`[data-avatar-for="${CSS.escape(p.id)}"]`).forEach((node) => {
          setAvatarContent(node, site);
        });
      }
    }
  });

  window.shell.onSiteActive((p) => {
    if (state.dashOpen) {
      state.dashOpen = false;
      $('#dashboard').hidden = true;
    }
    state.activeId = p.id;
    $('#blankBar').hidden = true;
    if (typeof p.zoom === 'number') state.zoom = p.zoom;
    if (Array.isArray(p.recent)) {
      state.recent = p.recent;
      renderRecent();
    }
    state.errorVisible = false;
    $('#errorPanel').hidden = true;
    showWelcome(false);
    updateTopbar();
    markActiveInList();
    renderCurrentCard();
    syncOverlay();
  });

  window.shell.onSiteZoom((p) => {
    if (p.id === state.activeId) {
      state.zoom = p.zoom;
      updateTopbar();
    }
  });

  window.shell.onWinState(() => {});

  window.shell.onFocusSearch(() => {
    $('#search').focus();
    $('#search').select();
  });

  window.shell.onSiteMeta((p) => {
    if (p.reset) {
      state.activeId = null;
      state.status = {};
      state.errorVisible = false;
      $('#errorPanel').hidden = true;
      state.recent = Array.isArray(p.recent) ? p.recent : [];
      state.autoFree = p.autoFree !== false;
      state.throttleBg = p.throttleBg !== false;
      state.maxViews = Number(p.maxViews) || 7;
      applyTheme(p.theme || 'dark');
      $('#autoFreeSwitch').classList.toggle('on', state.autoFree);
      $('#throttleSwitch').classList.toggle('on', state.throttleBg);
      $('#maxViews').value = state.maxViews;
      showWelcome(true);
      updateTopbar();
    }
    applySites(p.sites);
  });

  window.shell.onToggleSidebar(() => {
    document.body.classList.toggle('side-collapsed');
  });

  window.shell.onSettings(() => {
    state.settingsOpen ? closeSettings() : openSettings();
  });

  window.shell.onDashboard(() => {
    state.dashOpen ? closeDashboard() : openDashboard();
  });

  window.shell.onLedgerData((snap) => applyLedger(snap));

  window.shell.onUpdate((u) => {
    state.update = u;
    renderUpdateInfo(u, false);
  });

  // 某个站点掉登录 / 刚登好：只更新那一条，不整页重画
  window.shell.onLedgerAuth((p) => {
    if (!p || !p.id) return;
    state.ledger.auth = state.ledger.auth || {};
    state.ledger.auth[p.id] = p.auth;
    renderSidebar();
    updateDashBadge();
    if (!$('#dashboard').hidden) {
      renderDashStats();
      renderDiskGrid();
    }
  });

  // 打开上次的站点
  const last =
    init.activeId ||
    (state.sites.find((s) => !s.hidden && s.id === init.lastActive) || {}).id ||
    (state.sites.find((s) => !s.hidden && s.id === 'baidu') || {}).id;
  if (last) {
    activate(last);
  } else {
    showWelcome(true);
  }
}

boot();