'use strict';
const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
const paths = {
  network: 'M3 7h5v5H3zM16 3h5v5h-5zM16 16h5v5h-5zM8 9h4V5h4M12 9v10h4',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1',
  chart: 'M4 3v17h17M9 15V9m5 6V5m5 10v-4',
  down: 'M6 9l6 6 6-6',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  plus: 'M12 4v16M4 12h16',
  close: 'M5 5l14 14M19 5 5 19',
  spark: 'M10 3l2.5 7L20 13l-7.5 2.5L10 22l-2.5-6.5L1 13l6.5-3L10 3ZM19 2v6m-3-3h6',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  copy: 'M9 9h11v12H9zM15 5V3H4v12h1.5',
  archive: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  refresh: 'M20 9a8 8 0 0 0-14-3L4 9m0-5v5h5m-5 6a8 8 0 0 0 14 3l2-3m0 5v-5h-5',
  help: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0ZM9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 1.8M12 17h.01',
  settings: 'M4 7h5m4 0h7M4 17h10m4 0h2M13 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm5 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  logout: 'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2c6 6 6 14 0 20C6 16 6 8 12 2Z',
  users: 'M12 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM1 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 8m3 4c3 1 4 3 4 5',
  gauge: 'M4 18a10 10 0 1 1 16 0M12 14l5-6M11 14a1 1 0 1 0 2 0 1 1 0 0 0-2 0Z',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
for (const n of document.querySelectorAll('[data-icon]')) n.prepend(icon(n.dataset.icon));
function button(text, onClick, cls = '', glyph) {
  const b = el('button', cls, text);
  if (glyph) b.prepend(icon(glyph));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
function cell(row, title, text) {
  const td = el('td', '', text);
  td.dataset.label = title;
  row.append(td);
  return td;
}
function initials(s) {
  const n = el('span', 'avatar', s.slice(0, 2).toUpperCase());
  n.setAttribute('aria-hidden', 'true');
  n.dataset.tone = String([...s].reduce((a, c) => a + c.charCodeAt(0), 0) % 5);
  return n;
}
let toast;
function message(text = '', failed = false) {
  clearTimeout(toast);
  $('message').textContent = text;
  $('message').className = failed ? 'error' : '';
  if (text) toast = setTimeout(() => message(), failed ? 7000 : 3200);
}
async function copy(value, subject, control) {
  try {
    await navigator.clipboard.writeText(value);
    message(subject + '已复制');
  } catch {
    const input = el('input');
    input.readOnly = true;
    input.value = value;
    input.setAttribute('aria-label', subject);
    control.after(input);
    input.select();
    input.addEventListener('blur', () => input.remove(), { once: true });
    message('请手动复制选中的' + subject);
  }
}
function formatTraffic(bytes) {
  if (bytes == null) return '—';
  const power = Math.min(4, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)));
  return (
    (bytes / 1024 ** power).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) +
    ' ' +
    ['B', 'KB', 'MB', 'GB', 'TB'][power]
  );
}
const localDate = (seconds) =>
  seconds
    ? new Date(seconds * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
    : '待同步';
let invite = new URLSearchParams(location.hash.slice(1)).get('invite');
let currentUser = null,
  sessionRevision = 0,
  requestId = 0;
let lineId = '',
  client = 'clash';
if (invite) history.replaceState(null, '', location.pathname);
function view(name) {
  const auth = ['loginView', 'activateView'].includes(name);
  $('loading').hidden = true;
  $('authShell').hidden = !auth;
  $('workspace').hidden = auth;
  for (const id of ['loginView', 'activateView', 'accountView', 'adminView', 'inventoryView', 'accountsView', 'settingsView'])
    $(id).hidden = id !== name;
  const active = {
    accountView: 'homeLink',
    adminView: 'adminLink',
    inventoryView: 'inventoryLink',
    accountsView: 'accountsLink',
  }[name];
  for (const a of document.querySelectorAll('nav a')) {
    if (a.id === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.title = $(name).querySelector('h1').textContent + ' · 自由翱翔';
}
async function api(path, data) {
  const r = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : {}),
  });
  const body = await r.json();
  if (!r.ok) throw Object.assign(new Error(body.error || '请求失败'), { status: r.status });
  return body;
}
function usageBox(usage = {}, kind, detail = false) {
  usage = usage || {};
  const shared = kind === 'shared';
  const box = el('div', 'usage');
  const key = el('div', 'usage-key', shared ? '共享套餐' : '个人流量');
  key.prepend(icon(shared ? 'globe' : 'gauge'));
  const value = el('div', 'amount', formatTraffic(usage.used_bytes));
  if (usage.quota_bytes != null) value.append(el('span', '', formatTraffic(usage.quota_bytes)));
  box.append(key, value);
  if (usage.quota_bytes > 0 && usage.used_bytes != null) {
    const p = el('progress');
    p.max = usage.quota_bytes;
    p.value = usage.used_bytes;
    p.setAttribute('aria-label', key.textContent + '已用');
    box.append(p);
  }
  const notes = [];
  if (usage.over_quota) {
    box.classList.add('over');
    notes.push('额度已用尽');
  }
  if (usage.status === 'partial') notes.push('接入后统计，历史未补齐');
  if (usage.status === 'stale') notes.push('待同步');
  if (usage.remaining_bytes != null) notes.push('剩余 ' + formatTraffic(usage.remaining_bytes));
  if (usage.reset_at)
    notes.push(usage.reset_at * 1000 <= Date.now() ? '等待新账期' : '重置于 ' + localDate(usage.reset_at));
  if (!notes.length)
    notes.push(usage.used_bytes == null ? '等待用量数据' : shared ? '所有账号共享' : '个人线路用量');
  box.append(el('p', 'hint', notes.join('，')));
  if (detail) {
    if (!shared)
      box.append(
        el(
          'p',
          'hint',
          '上传 ' +
            formatTraffic(usage.upload_bytes) +
            '，下载 ' +
            formatTraffic(usage.download_bytes) +
            '，统计起点 ' +
            localDate(usage.started_at),
        ),
      );
    box.append(
      el(
        'p',
        'hint',
        (shared && usage.source === 'kiwivm' ? 'KiwiVM 账单，' : '') +
          '最近同步 ' +
          localDate(usage.observed_at) +
          '（北京时间）',
      ),
    );
  }
  return box;
}
function lineName(id) {
  return currentUser?.lineLabels?.get(id) || id.toUpperCase();
}
function routingDetails(entry) {
  const box = $('routing');
  box.replaceChildren();
  if (client !== 'clash') {
    const label = client === 'v2' ? 'v2rayN / v2rayNG' : 'Shadowrocket';
    box.append(el('p', 'hint', label + ' 链接仅包含节点。要同时导入智能分流规则，请使用 Clash。'));
    return;
  }
  if (entry.routing !== 'smart') return;
  const summary = el('section', 'routing-summary');
  summary.append(el('h3', '', '智能分流'));
  for (const [glyph, title, destination] of [
    ['spark', 'AI 与首页 IP', '洛杉矶 · ' + lineName(entry.id) + ' ISP'],
    ['globe', '其他公网流量', '默认东京'],
    ['network', '公司内网', 'WireGuard'],
  ]) {
    const row = el('div', 'destination');
    row.append(icon(glyph), el('span', '', title), icon('arrow'), el('strong', '', destination));
    summary.append(row);
  }
  summary.append(el('p', 'hint', '默认自动选择协议。可在 Clash 中为媒体、Telegram 等单独切换地区。'));
  box.append(summary);
}
const clients = { clash: 'Clash', v2: 'v2rayNG', shadowrocket: 'Shadowrocket' };
function subscription(entry) {
  const name = lineName(entry.id);
  $('lineKind').textContent = '个人 ISP';
  $('lineTitle').textContent = name;
  $('lineAddress').textContent = entry.host || '';
  const paths = { clash: entry.clash, v2: entry.v2, shadowrocket: entry.shadowrocket || entry.v2 };
  if (!paths[client]) client = Object.keys(paths).find((k) => paths[k]);
  $('clients').replaceChildren();
  for (const [key, label] of Object.entries(clients)) {
    if (!paths[key]) continue;
    const b = button(label, () => {
      client = key;
      subscription(entry);
    });
    b.setAttribute('aria-pressed', key === client);
    $('clients').append(b);
  }
  routingDetails(entry);
  const url = new URL(paths[client], location.origin);
  const link = el('a', 'button primary', '导入 ' + clients[client]);
  link.prepend(icon('download'));
  link.rel = 'noopener noreferrer';
  link.referrerPolicy = 'no-referrer';
  const suffix =
    entry.routing === 'smart' && client === 'clash' ? '&name=' + encodeURIComponent(name + ' · 智能分流') : '';
  link.href =
    client === 'shadowrocket'
      ? 'shadowrocket://add/sub://' + btoa(url.href) + '?remark=' + encodeURIComponent(name)
      : (client === 'clash' ? 'clash://install-config' : 'v2rayng://install-config/') +
        '?url=' +
        encodeURIComponent(url.href) +
        suffix;
  $('importActions').replaceChildren(
    link,
    button('复制链接', (event) => copy(url.href, '订阅链接', event.currentTarget), '', 'copy'),
  );
  const extra = $('extraLinks');
  extra.replaceChildren();
  for (const [path, title] of [
    [client === 'clash' && entry.routing !== 'smart' && entry.extension, '复制 Clash Verge 全局扩展'],
    [client === 'shadowrocket' && entry.shadowrocket_module, '复制 Telegram 分流模块'],
  ]) {
    if (path)
      extra.append(
        button(
          title,
          (event) => copy(new URL(path, location.origin).href, '链接', event.currentTarget),
          'text-btn',
        ),
      );
  }
}
function renderHome(data) {
  $('personalUsage').replaceChildren(usageBox(data.usage?.personal, 'personal'));
  $('sharedUsage').replaceChildren(usageBox(data.usage?.shared, 'shared'));
  $('quotaAlert').hidden = !data.usage?.shared?.over_quota;
  const entries = data.entries.filter((entry) => entry.id !== 'tx' && entry.kind !== 'tx-direct');
  $('billingCycle').textContent = [
    data.usage?.shared?.source === 'kiwivm'
      ? '共享套餐由全部账号共享，账期以 KiwiVM 为准。'
      : '套餐额度由全部账号共享。',
    entries.some((e) => e.routing === 'smart') ? '东京流量暂未计入用量。' : '',
    '时间均为北京时间。',
  ].join('');
  $('entries').replaceChildren();
  $('linesHeading').replaceChildren(
    data.is_admin ? '全部线路' : '可用线路',
    el('span', 'count', entries.length),
  );
  $('subscription').hidden = !entries.length;
  if (!entries.length) {
    $('entries').append(el('p', 'hint', '暂无可用线路，请联系管理员分配。'));
    return;
  }
  const initial =
    entries.find((e) => e.id === lineId) || entries.find((e) => e.id === data.username) || entries[0];
  function select(entry) {
    lineId = entry.id;
    for (const b of $('entries').children) b.setAttribute('aria-pressed', b.dataset.line === lineId);
    subscription(entry);
  }
  for (const entry of entries) {
    const b = button('', () => select(entry), 'line');
    const title = el('div');
    title.append(
      el('strong', '', lineName(entry.id)),
      el('small', '', entry.id === data.username ? '我的 ISP' : '个人 ISP'),
    );
    b.dataset.line = entry.id;
    b.append(initials(lineName(entry.id)), title, icon('right'));
    $('entries').append(b);
  }
  select(initial);
}
function adminOverview(data) {
  const box = $('accountOverview');
  box.replaceChildren(el('h2', 'table-title', '账号用量'));
  const table = el('table'),
    head = table.createTHead().insertRow(),
    body = table.createTBody();
  const keys = ['账号', '上传', '下载', '合计', '统计状态', '最近同步'];
  for (const text of keys) head.append(el('th', '', text));
  for (const { username, usage: u } of data.accounts) {
    const tr = body.insertRow();
    const status =
      { current: '本账期', partial: '历史未补齐', stale: '待同步', initialized: '本月已用' }[u.status] ||
      '待接入';
    const owner = cell(tr, keys[0]);
    const user = el('span', 'identity');
    user.append(initials(username), username.toUpperCase());
    owner.append(user);
    [u.upload_bytes, u.download_bytes, u.used_bytes].forEach((v, i) => cell(tr, keys[i + 1], formatTraffic(v)));
    cell(tr, keys[4]).append(
      el(
        'span',
        'badge ' + (u.over_quota ? 'bad' : u.status === 'current' ? 'good' : ''),
        u.over_quota ? '已超额' : status,
      ),
    );
    cell(tr, keys[5], localDate(u.observed_at));
  }
  const notes = el('div', 'table-notes');
  notes.append(
    el('p', 'hint', '旧节点未归属流量 ' + formatTraffic(data.legacy?.used_bytes) + '，未分摊到个人。'),
    el('p', 'hint', '个人流量为账号的上传与下载之和。整机账单还包含转发、协议和系统流量。时间均为北京时间。'),
  );
  box.append(table, notes);
}
async function loadAdmin() {
  const selected = $('adminAccount').value,
    revision = sessionRevision,
    id = ++requestId;
  if (!currentUser?.is_admin) return;
  const data = await api('/api/admin/usage' + (selected ? '?account=' + encodeURIComponent(selected) : ''));
  if (revision !== sessionRevision || id !== requestId || location.hash !== '#admin') return;
  $('adminAccount').replaceChildren(
    new Option('全部账号', ''),
    ...data.account_names.map((n) => new Option(n.toUpperCase(), n)),
  );
  $('adminAccount').value = selected;
  adminOverview(data);
  $('adminSharedUsage').replaceChildren(usageBox(data.shared, 'shared', true));
  $('adminAccountDetail').hidden = !selected;
  $('adminAccountDetail').replaceChildren(
    ...(selected && data.accounts[0] ? [usageBox(data.accounts[0].usage, 'personal', true)] : []),
  );
  view('adminView');
}
const accountStatus = {
  active: ['正常', 'good'],
  invited: ['待设置密码', ''],
  expired: ['链接已过期', 'bad'],
  disabled: ['已停用', ''],
};
async function loadAccounts() {
  const revision = sessionRevision,
    id = ++requestId;
  if (!currentUser?.is_admin) return;
  const data = await api('/api/admin/accounts');
  if (revision !== sessionRevision || id !== requestId || location.hash !== '#accounts') return;
  $('accountRows').replaceChildren();
  for (const account of data.accounts) {
    const tr = $('accountRows').insertRow(),
      name = account.username.toUpperCase();
    const user = el('span', 'identity');
    user.append(initials(account.username), name);
    if (account.is_admin) user.append(el('span', 'badge', '管理员'));
    cell(tr, '账号').append(user);
    cell(tr, '可用线路', account.is_admin ? '全部线路' : account.lines.map(lineName).join('、') || '未分配');
    const [text, tone] = accountStatus[account.status];
    cell(tr, '状态').append(el('span', 'badge ' + tone, text));
    cell(tr, '创建时间', new Date(account.created_at * 1000).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }));
    const actions = el('div', 'actions');
    if (account.is_admin) actions.append(el('span', 'hint', '在账号设置中修改密码'));
    else {
      if (account.status !== 'disabled') {
        const reset = button('重置密码', () => openAccount('reset', account.username), 'text-btn');
        reset.setAttribute('aria-label', '重置 ' + name + ' 的密码');
        actions.append(reset);
      }
      const remove = button('删除', () => openAccount('delete', account.username), 'text-btn danger');
      remove.setAttribute('aria-label', '删除账号 ' + name);
      actions.append(remove);
    }
    cell(tr, '操作').append(actions);
  }
  view('accountsView');
}
let accountTask = null,
  accountBusy = false;
function accountError(text = '') {
  const box = $('accountForm').querySelector('.form-error');
  box.textContent = text;
  box.hidden = !text;
}
function openAccount(kind, username) {
  const removing = kind === 'delete';
  accountTask = { action: kind, username };
  $('accountTitle').textContent = (removing ? '删除账号 ' : '重置密码 · ') + username.toUpperCase();
  $('resetInfo').hidden = removing;
  $('deleteInfo').hidden = $('deleteConfirm').hidden = !removing;
  $('deleteName').textContent = username;
  $('deleteInput').required = removing;
  $('inviteResult').hidden = $('inviteCopy').hidden = true;
  $('accountCancel').textContent = '取消';
  $('accountSubmit').hidden = false;
  $('accountSubmit').className = removing ? 'danger' : 'primary';
  $('accountSubmit').textContent = removing ? '删除账号' : '重置密码';
  accountError();
  $('accountDialog').showModal();
  if (removing) $('deleteInput').focus();
}
async function submitAccount() {
  const task = accountTask,
    revision = sessionRevision;
  if (!task || accountBusy) return;
  const confirm = $('deleteInput').value.trim().toLowerCase();
  if (task.action === 'delete' && confirm !== task.username) return accountError('输入的账号名不一致');
  accountError();
  accountBusy = $('accountSubmit').disabled = true;
  try {
    const result = await api('/api/admin/accounts', task.action === 'delete' ? { ...task, confirm } : task);
    if (revision !== sessionRevision) return;
    if (task.action === 'delete') {
      $('accountDialog').close();
      message('账号 ' + task.username.toUpperCase() + ' 已删除');
    } else {
      // The server keeps only a hash, so this is the one chance to copy the link.
      $('resetInfo').hidden = $('accountSubmit').hidden = true;
      $('inviteResult').hidden = $('inviteCopy').hidden = false;
      $('inviteLink').value = location.origin + '/#invite=' + result.invite;
      $('inviteExpires').textContent =
        '只能使用一次，' + localDate(result.expires) + ' 前有效（北京时间）。关闭后无法再次查看，可以重新生成。';
      $('inviteCopy').textContent = '复制链接';
      $('accountCancel').textContent = '完成';
      $('inviteCopy').focus();
    }
    loadAccounts().catch(loadError);
  } catch (e) {
    if (revision !== sessionRevision) return;
    if (e.status === 401 || e.status === 403) {
      $('accountDialog').close();
      loadError(e);
    } else accountError(e.message || '操作失败，请重试');
  } finally {
    accountBusy = $('accountSubmit').disabled = false;
  }
}
// Legacy inventory scripts expose load/clear but expect the removed routeCenter DOM.
// Keep login, subscriptions and logout independent of a missing or outdated admin UI.
function inventoryUI() {
  const ui = window.egressInventory;
  return typeof ui?.canLeave === 'function' ? ui : null;
}
function clearAdmin() {
  for (const k of ['accountOverview', 'adminAccountDetail', 'adminSharedUsage', 'accountRows']) $(k).replaceChildren();
  $('adminAccount').replaceChildren(new Option('全部账号', ''));
  $('adminLink').hidden = $('inventoryLink').hidden = $('accountsLink').hidden = true;
  inventoryUI()?.clear();
}
function clearSession() {
  sessionRevision++;
  requestId++;
  currentUser = null;
  $('profileMenu').removeAttribute('aria-label');
  lineId = '';
  client = 'clash';
  clearAdmin();
  for (const k of [
    'entries',
    'personalUsage',
    'sharedUsage',
    'importActions',
    'routing',
    'clients',
    'extraLinks',
    'accountName',
    'avatar',
    'lineTitle',
    'lineAddress',
  ])
    $(k).replaceChildren();
  for (const f of document.forms) f.reset();
  for (const modal of document.querySelectorAll('dialog[open]')) modal.close();
  history.replaceState(null, '', location.pathname + location.search);
  view('loginView');
}
async function load() {
  const id = ++requestId;
  const data = await api('/api/me');
  if (id !== requestId) return;
  if (currentUser && (currentUser.username !== data.username || !data.is_admin)) clearAdmin();
  const inventory = inventoryUI();
  currentUser = {
    username: data.username,
    is_admin: data.is_admin,
    lineLabels: new Map(data.entries.map((entry) => [entry.id, entry.line_label])),
  };
  $('accountName').textContent = data.username.toUpperCase();
  $('profileMenu').setAttribute('aria-label', data.username.toUpperCase() + ' 的账号菜单');
  $('avatar').textContent = data.username.slice(0, 2).toUpperCase();
  $('adminLink').hidden = !data.is_admin || !data.usage?.account_mode;
  $('inventoryLink').hidden = !data.is_admin || !inventory;
  $('accountsLink').hidden = !data.is_admin;
  if (data.is_admin && !inventory) {
    if (location.hash === '#inventory') history.replaceState(null, '', location.pathname + location.search);
    message('出口台账未能加载，请刷新页面后重试。', true);
  }
  if (location.hash === '#inventory' && data.is_admin && inventory) {
    view('inventoryView');
    await inventory.load();
    return;
  }
  if (location.hash === '#admin' && data.is_admin && data.usage?.account_mode) return loadAdmin();
  if (location.hash === '#accounts' && data.is_admin) return loadAccounts();
  if (location.hash === '#settings') {
    view('settingsView');
    return;
  }
  if (['#inventory', '#admin', '#accounts'].includes(location.hash)) {
    history.replaceState(null, '', location.pathname + location.search);
    message('没有该页面的访问权限', true);
  }
  renderHome(data);
  view('accountView');
}
function loadError(err) {
  if (err.status === 401) return currentUser ? clearSession() : view('loginView');
  if (err.status === 403) clearAdmin();
  if (!currentUser) view('loginView');
  else if (!$('loading').hidden || err.status === 403) {
    history.replaceState(null, '', location.pathname + location.search);
    load().catch(() => view('loginView'));
  }
  message(err.message || '加载失败，请重试', true);
}
async function action(control, task) {
  control.disabled = true;
  message();
  try {
    await task();
  } catch (e) {
    if (e.status === 401 && currentUser && control.form !== $('passwordForm')) clearSession();
    if (e.status === 403 && currentUser) loadError(e);
    else message(e.message, true);
  } finally {
    control.disabled = false;
  }
}
function menu(open) {
  $('userMenu').hidden = !open;
  $('profileMenu').setAttribute('aria-expanded', open);
}
$('profileMenu').onclick = () => menu($('userMenu').hidden);
document.addEventListener('click', (event) => {
  if (!event.target.closest('#profileMenu')) menu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') menu(false);
});
$('help').onclick = () => $('helpDialog').showModal();
$('helpDialog').querySelector('[data-close]').onclick = () => $('helpDialog').close();
for (const id of ['loginForm', 'activateForm', 'passwordForm']) {
  $(id).addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget,
      data = Object.fromEntries(new FormData(form));
    action(form.querySelector('[type=submit]'), async () => {
      if (id === 'activateForm') {
        if (data.password !== data.confirmation) throw Error('两次输入的密码不一致');
        await api('/api/activate', { password: data.password, invite });
        invite = null;
      } else if (id === 'loginForm') await api('/api/login', data);
      else {
        await api('/api/password', data);
        clearSession();
        message('密码已修改，请重新登录');
        return;
      }
      form.reset();
      await load();
      window.scrollTo(0, 0);
    });
  });
}
$('logout').onclick = (e) =>
  action(e.currentTarget, async () => {
    await api('/api/logout', {});
    clearSession();
  });
$('refreshUsage').onclick = (e) => action(e.currentTarget, load);
$('adminAccount').onchange = (e) => action(e.currentTarget, loadAdmin);
$('refreshAdmin').onclick = (e) => action(e.currentTarget, loadAdmin);
$('refreshAccounts').onclick = (e) => action(e.currentTarget, loadAccounts);
$('accountForm').addEventListener('submit', (event) => {
  event.preventDefault();
  submitAccount();
});
for (const b of $('accountDialog').querySelectorAll('[data-close]'))
  b.onclick = () => accountBusy || $('accountDialog').close();
$('accountDialog').addEventListener('cancel', (event) => {
  if (accountBusy) event.preventDefault();
});
$('accountDialog').addEventListener('close', () => {
  accountTask = null;
  $('accountForm').reset();
  $('inviteLink').value = '';
});
$('inviteCopy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('inviteLink').value);
    $('inviteCopy').textContent = '已复制';
  } catch {
    $('inviteLink').select();
    $('inviteExpires').textContent = '无法自动复制，请手动复制选中的链接。';
  }
};
$('rotate').onclick = (e) => {
  if (!window.confirm('重置后所有旧链接会立即失效。确认重置并在所有设备上重新导入吗？')) return;
  action(e.currentTarget, async () => {
    await api('/api/rotate-token', {});
    await load();
    message('已重置，请在各设备重新导入订阅。');
  });
};
window.addEventListener('hashchange', (event) => {
  const inventory = inventoryUI();
  if (inventory && !inventory.canLeave()) {
    history.replaceState(null, '', event.oldURL);
    return;
  }
  $('passwordForm').reset();
  inventory?.clear();
  message();
  window.scrollTo(0, 0);
  load().catch(loadError);
});
document.addEventListener('DOMContentLoaded', () => {
  if (invite) view('activateView');
  else load().catch(loadError);
});
