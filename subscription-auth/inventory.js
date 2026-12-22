'use strict';
(() => {
  const url = '/api/admin/egress-inventory',
    routeUrl = '/api/admin/egress-routes';
  const protocols = ['socks5', 'http', 'https'],
    perPage = 12;
  const limit = 192 * 1024;
  const endpointText = (t) => (t.ip.includes(':') ? '[' + t.ip + ']' : t.ip) + ':' + t.port;
  const cellText = (t) => t.protocol.toUpperCase() + '  ' + endpointText(t);
  const labels = { pending: '等待网关', applying: '检测中', applied: '已生效', failed: '应用失败' };
  const reasons = {
    invalid: '地址或凭据格式不正确',
    preflight: '未通过 HTTPS 检测',
    config: '配置检查失败',
    reload: '重载失败，已回退',
    rollback: '回退异常，请检查网关',
    stale: '配置已变化，请重试',
  };
  let saved = null,
    routes = null,
    page = 1,
    generation = 0,
    pollId = 0,
    timer,
    busy = false;
  let editing = null,
    target = null,
    dirty = false,
    plan = null;

  function showError(error, modal) {
    if (error.status === 401 || error.status === 403) {
      loadError(error);
      return;
    }
    if (modal?.open) {
      const box = modal.querySelector('.form-error');
      box.textContent = error.message;
      box.hidden = false;
      box.scrollIntoView({ block: 'nearest' });
    } else message(error.message, true);
  }
  async function request(path = url, method = 'GET', data) {
    const r = await fetch(path, {
      method,
      cache: 'no-store',
      credentials: 'same-origin',
      ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
    });
    const result = await r.json();
    if (!r.ok) throw Object.assign(new Error(result.error || '读取失败，请刷新重试'), { status: r.status });
    return result;
  }
  async function run(control, task) {
    if (busy) return;
    const active = generation,
      modal = control.closest('dialog');
    busy = true;
    const locked = Array.from(
      (modal || $('inventoryView')).querySelectorAll('input:enabled, button:enabled, select:enabled'),
    );
    if (modal) modal.querySelector('.form-error').hidden = true;
    for (const c of locked) c.disabled = true;
    try {
      await task(() => active === generation);
    } catch (err) {
      if (active === generation) showError(err, modal);
    } finally {
      if (active === generation) {
        busy = false;
        for (const c of locked) c.disabled = false;
        if (modal === $('routeDialog') && modal.open) routeState();
        if (modal === $('migration')) $('inventoryApply').disabled = !plan?.proposed.changes.length;
        if (!modal) {
          $('inventoryAdd').disabled = $('migrationOpen').disabled = !saved;
          if (saved) render();
        }
      }
    }
  }
  function resetPlan() {
    plan = null;
    $('inventoryPlan').hidden = true;
    $('inventoryDiff').replaceChildren();
  }
  function dismiss(modal) {
    modal.close();
    modal.querySelector('.form-error').hidden = true;
    if (modal === $('editor')) {
      $('endpointForm').reset();
      $('protocolFields').replaceChildren();
      $('protocolPick').replaceChildren();
      $('owner').replaceChildren();
      dirty = false;
      editing = null;
    } else if (modal === $('routeDialog')) {
      target = null;
      $('routeForm').reset();
      $('routeLine').replaceChildren();
      $('routeTarget').replaceChildren();
      $('routeAddress').replaceChildren();
      $('routeStatus').textContent = '';
    } else {
      resetPlan();
      for (const id of ['inventoryFile', 'inventoryImportPassphrase', 'inventoryBackupPassphrase'])
        $(id).value = '';
      $('inventoryMode').value = 'merge';
    }
  }
  const modals = [$('editor'), $('routeDialog'), $('migration')];
  for (const modal of modals) {
    const cancel = () => {
      if (busy) return;
      if (modal === $('editor') && !canLeave()) return;
      dismiss(modal);
    };
    modal.oncancel = (e) => {
      e.preventDefault();
      cancel();
    };
    for (const b of modal.querySelectorAll('[data-close]')) b.onclick = cancel;
  }
  window.addEventListener('beforeunload', (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  function canLeave() {
    return !dirty || (!busy && window.confirm('放弃这次未保存的修改？'));
  }
  function clear() {
    generation++;
    pollId++;
    clearTimeout(timer);
    busy = false;
    saved = null;
    routes = null;
    modals.forEach(dismiss);
    for (const id of ['inventoryRows', 'routeRows', 'inventoryStats', 'inventoryCount', 'rowCount', 'empty'])
      $(id).replaceChildren();
    $('inventorySearch').value = '';
    $('inventoryFilter').value = '';
    $('inventoryStatus').hidden = $('routeTab').hidden = $('pager').hidden = $('empty').hidden = true;
    $('inventoryRows').closest('table').hidden = true;
    for (const c of document.querySelectorAll(
      '#inventoryView button, #inventoryView select, #inventoryView input, dialog button, dialog input, dialog select',
    ))
      c.disabled = false;
    $('inventoryAdd').disabled = $('migrationOpen').disabled = true;
    page = 1;
    tab(false);
  }
  function tab(status) {
    $('listPane').hidden = $('filters').hidden = status;
    $('routePane').hidden = $('routeRefresh').hidden = !status;
    $('listTab').setAttribute('aria-pressed', !status);
    $('routeTab').setAttribute('aria-pressed', status);
  }
  function identity(entry) {
    const name = entry.account.toUpperCase();
    const b = button('', () => openEditor('account', entry), 'identity plain');
    const text = el('span', 'identity-text');
    text.append(el('strong', '', entry.label || name));
    if (entry.label && entry.label.toUpperCase() !== name) text.append(el('small', '', name));
    b.title = '编辑账号 ' + name + (entry.note ? ' · ' + entry.note : '');
    b.setAttribute('aria-label', '编辑账号 ' + name);
    b.append(initials(entry.account), text);
    return b;
  }
  function record(entry, endpoint) {
    const tr = el('tr'),
      configs = endpoint?.protocols || {};
    const keys = protocols.filter((k) => configs[k]);
    cell(tr, '账号').append(identity(entry));
    const addr = cell(tr, '出口 IP');
    if (endpoint) {
      const clip = button(
        '',
        (event) => copy(endpoint.ip, 'IP', event.currentTarget),
        'plain icon-only copy-ip',
        'copy',
      );
      clip.setAttribute('aria-label', '复制 IP ' + endpoint.ip);
      clip.title = '复制 IP';
      const wrap = el('span', 'ip');
      wrap.append(el('code', '', endpoint.ip), clip);
      addr.append(wrap);
    } else addr.append(el('span', 'hint', '未添加 IP'));
    const tags = cell(tr, '协议与端口'),
      users = cell(tr, '用户名');
    if (!keys.length) {
      tags.append(el('span', 'badge', '未配置'));
      users.append(el('span', 'hint', '—'));
    }
    for (const key of keys) {
      const c = configs[key];
      const line = el('div', 'protocol-line');
      line.append(el('span', 'badge ' + key, key.toUpperCase()), el('code', '', c.port));
      const username = el('code', 'username', c.username || '—');
      if (!c.username) username.classList.add('muted');
      username.title = key.toUpperCase() + ' ' + (c.username || '未设置用户名');
      tags.append(line);
      users.append(username);
    }
    const actions = el('div', 'actions');
    if (endpoint) {
      actions.append(button('编辑', () => openEditor('edit', entry, endpoint), 'text-btn'));
      if (routes?.ready && keys.length)
        actions.append(button('应用', () => openRoute(entry, endpoint), 'soft'));
      else actions.append(button('添加 IP', () => openEditor('add', entry), 'soft'));
    } else actions.append(button('添加 IP', () => openEditor('add', entry), 'soft', 'plus'));
    cell(tr, '操作').append(actions);
    return tr;
  }
  function resetFilters() {
    page = 1;
    $('inventorySearch').value = '';
    $('inventoryFilter').value = '';
    render();
  }
  function reveal(row) {
    if (!row) return;
    row.classList.add('recent');
    row.scrollIntoView({ block: 'nearest' });
    setTimeout(() => row.classList.remove('recent'), 3500);
  }
  function rowsFor(entries) {
    return entries.flatMap((e) => (e.endpoints.length ? e.endpoints : [null]).map((t) => [e, t]));
  }
  function render() {
    if (!saved) return;
    const q = $('inventorySearch').value.toLowerCase().trim(),
      filter = $('inventoryFilter').value;
    const items = rowsFor(saved.entries);
    const count = items.filter(([, t]) => t).length;
    const rows = items.filter(([e, t]) => {
      const pairs = Object.entries(t?.protocols || {});
      if (filter === 'none' && pairs.length) return false;
      if (filter && filter !== 'none' && !t?.protocols[filter]) return false;
      return [e.account, e.label, e.note, t?.ip, ...pairs.flatMap(([k, c]) => [k, c.username, c.port])]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    $('inventoryStats').textContent = saved.entries.length + ' 个账号，' + count + ' 个出口 IP';
    $('inventoryCount').textContent = items.length;
    const pages = Math.max(1, Math.ceil(rows.length / perPage));
    page = Math.max(1, Math.min(page, pages));
    const start = (page - 1) * perPage,
      visible = rows.slice(start, start + perPage);
    $('inventoryRows').replaceChildren(...visible.map((row) => record(...row)));
    $('inventoryRows').closest('table').hidden = !rows.length;
    const empty = $('empty');
    empty.hidden = !!rows.length;
    if (!rows.length) {
      empty.replaceChildren(
        icon(items.length ? 'search' : 'server'),
        el('h3', '', items.length ? '没有匹配的出口' : '还没有出口 IP'),
        button(
          items.length ? '清除筛选' : '添加第一个出口',
          items.length ? resetFilters : () => openEditor('add'),
          'text-btn',
        ),
      );
    }
    $('rowCount').textContent =
      rows.length > perPage
        ? start + 1 + '–' + (start + visible.length) + ' / ' + rows.length + ' 条'
        : '共 ' + rows.length + ' 条记录';
    if (saved.updated_at)
      $('rowCount').append(el('span', 'updated', '最近保存于 ' + localDate(saved.updated_at)));
    $('pager').hidden = pages === 1;
    $('prev').disabled = page === 1;
    $('next').disabled = page === pages;
    $('pageNo').textContent = page + ' / ' + pages;
  }
  function renderRoutes() {
    $('routeTab').hidden = !routes?.ready;
    if (!routes?.ready) {
      if ($('routeDialog').open) dismiss($('routeDialog'));
      tab(false);
      return;
    }
    const pending = routes.jobs.filter((j) => ['pending', 'applying'].includes(j.state)).length;
    $('waiting').hidden = !pending;
    $('waiting').textContent = pending;
    $('routeRows').replaceChildren(
      ...routes.lines.map((line) => {
        const r = el('tr'),
          job = routes.jobs.find((j) => j.line === line);
        cell(r, '个人线路', line.toUpperCase());
        cell(r, '当前出口', job?.active ? cellText(job.active) : '网关原配置');
        const change = cell(r, '最近任务', job ? cellText(job.candidate) : '—');
        if (job?.reason) change.append(el('small', 'reason', reasons[job.reason] || job.reason));
        cell(r, '状态').append(el('span', 'badge ' + (job?.state || ''), job ? labels[job.state] : '未变更'));
        cell(r, '更新时间', job ? localDate(job.updated) : '—');
        return r;
      }),
    );
    if (pending) timer = setTimeout(refreshRoutes, 5000);
    if ($('routeDialog').open) routeState();
  }
  async function refreshRoutes() {
    clearTimeout(timer);
    const id = ++pollId;
    try {
      const data = await request(routeUrl);
      if (id !== pollId || !saved) return;
      const before = routes?.ready;
      routes = data;
      $('inventoryStatus').hidden = true;
      renderRoutes();
      if (before !== routes.ready) render();
    } catch (error) {
      if (id !== pollId || !saved) return;
      if ([401, 403].includes(error.status)) return loadError(error);
      $('inventoryStatus').hidden = false;
      $('inventoryStatus').textContent = '无法读取网关状态，请刷新后再应用线路。';
      routes = null;
      renderRoutes();
      render();
    }
  }
  async function load() {
    const id = generation;
    $('inventoryReload').disabled = $('inventoryAdd').disabled = $('migrationOpen').disabled = true;
    $('inventoryStats').textContent = '正在读取台账…';
    let data;
    try {
      data = await request();
    } catch (error) {
      if (id !== generation) return;
      $('inventoryStats').textContent = '台账读取失败，请点击刷新重试';
      throw error;
    } finally {
      if (id === generation) $('inventoryReload').disabled = false;
    }
    if (id !== generation) return;
    saved = data;
    $('inventoryAdd').disabled = $('migrationOpen').disabled = false;
    render();
    await refreshRoutes();
  }
  $('inventorySearch').oninput = $('inventoryFilter').onchange = () => {
    page = 1;
    render();
  };
  $('prev').onclick = () => {
    page--;
    render();
  };
  $('next').onclick = () => {
    page++;
    render();
  };
  $('listTab').onclick = () => tab(false);
  $('routeTab').onclick = () => {
    tab(true);
    refreshRoutes();
  };
  $('routeRefresh').onclick = refreshRoutes;
  $('inventoryReload').onclick = (e) => run(e.currentTarget, () => load());

  function field(title, key, type = 'text', value = '', placeholder = '可选') {
    const label = el('label', '', title),
      input = el('input');
    input.name = key;
    input.type = type;
    input.value = value;
    input.autocomplete = type === 'password' ? 'new-password' : 'off';
    input.placeholder = placeholder;
    if (type === 'number') {
      input.min = 1;
      input.max = 65535;
      input.required = true;
    } else input.maxLength = 128;
    label.append(input);
    return label;
  }
  function drawProtocols(endpoint) {
    $('protocolPick').replaceChildren();
    $('protocolFields').replaceChildren();
    for (const key of protocols) {
      const current = endpoint?.protocols[key];
      const label = el('label', 'check-tile'),
        toggle = el('input');
      toggle.type = 'checkbox';
      toggle.value = key;
      toggle.checked = endpoint ? !!current : key === 'socks5';
      label.append(toggle, key.toUpperCase());
      $('protocolPick').append(label);
      const fields = el('fieldset', 'protocol-fields');
      fields.dataset.key = key;
      const port = field('端口', 'port', 'number', current?.port ?? '', '1–65535');
      const username = field('用户名', 'username', 'text', current?.username || '');
      const password = field(
        '密码',
        'password',
        'password',
        '',
        current?.has_password ? '留空保留原密码' : '可选',
      );
      const clear = el('input'),
        clearLabel = el('label', 'clear-pass');
      clear.type = 'checkbox';
      clear.name = 'clear';
      clearLabel.append(clear, '清除已保存密码');
      clearLabel.hidden = !current?.has_password;
      clear.onchange = () => {
        password.lastChild.disabled = clear.checked;
        if (clear.checked) password.lastChild.value = '';
      };
      const wrap = el('div', 'auth-fields');
      wrap.append(port, username, password);
      fields.append(el('legend', '', key.toUpperCase()), wrap, clearLabel);
      $('protocolFields').append(fields);
      toggle.onchange = () => {
        fields.hidden = fields.disabled = !toggle.checked;
        $('ipOnly').hidden = !!$('protocolPick').querySelector(':checked');
      };
      toggle.onchange();
    }
  }
  function setNewOwner(value) {
    editing.newOwner = value;
    $('owner').hidden = value;
    $('newOwner').textContent = value ? '选择已有账号' : '新建账号';
    $('newOwner').hidden = !saved.entries.length;
    $('ownerFields').hidden = !value;
    $('accountId').required = value;
    $('owner').required = !value;
    $('accountId').readOnly = false;
    $('accountPick').querySelector('label').textContent = value ? '新建台账账号' : '所属账号';
  }
  function openEditor(kind, entry, endpoint) {
    if (busy || !saved) return;
    editing = { kind, entry, endpoint, revision: saved.revision, newOwner: false };
    const accountOnly = kind === 'account';
    $('editorTitle').textContent = { edit: '编辑出口', add: '添加出口', account: '编辑台账账号' }[kind];
    $('inventorySave').textContent = accountOnly ? '保存账号' : '保存出口';
    $('removeRecord').textContent = accountOnly ? '删除账号' : '删除出口';
    $('removeRecord').hidden = kind === 'add';
    $('owner').replaceChildren(
      new Option('选择已有账号', ''),
      ...saved.entries.map(
        (e) =>
          new Option(
            e.account.toUpperCase() + (e.label && e.label.toLowerCase() !== e.account ? '  /  ' + e.label : ''),
            e.account,
          ),
      ),
    );
    $('owner').value = entry?.account || '';
    $('owner').disabled = kind !== 'add';
    $('accountPick').hidden = accountOnly;
    setNewOwner(kind === 'add' && !saved.entries.length);
    $('newOwner').hidden = kind !== 'add' || !saved.entries.length;
    $('ownerFields').hidden = !(accountOnly || editing.newOwner);
    $('accountId').required = accountOnly || editing.newOwner;
    $('accountId').value = accountOnly ? entry.account : '';
    $('accountId').readOnly =
      accountOnly && entry.endpoints.some((ep) => Object.values(ep.protocols).some((c) => c.has_password));
    $('accountLabel').value = accountOnly ? entry.label : '';
    $('accountNote').value = accountOnly ? entry.note : '';
    $('endpointFields').hidden = accountOnly;
    $('ip').required = !accountOnly;
    $('ip').value = endpoint?.ip || '';
    if (!accountOnly) drawProtocols(endpoint);
    dirty = false;
    $('editor').showModal();
    $(accountOnly ? 'accountLabel' : editing.newOwner ? 'accountId' : entry ? 'ip' : 'owner').focus();
  }
  $('newOwner').onclick = () => {
    setNewOwner(!editing.newOwner);
    $(editing.newOwner ? 'accountId' : 'owner').focus();
  };
  $('endpointForm').oninput = () => {
    dirty = true;
  };
  $('inventoryAdd').onclick = () => openEditor('add');
  function accountDraft(entries) {
    const account = $('accountId').value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(account)) throw Error('账号需要以字母或数字开头，最多 32 位。');
    const original = editing.kind === 'account' ? editing.entry.account : null;
    if (entries.some((e) => e.account === account && e.account !== original))
      throw Error('账号已存在，请选择已有账号。');
    return { account, label: $('accountLabel').value.trim(), note: $('accountNote').value.trim() };
  }
  function normalizedIp() {
    let ip = $('ip').value.trim().toLowerCase();
    if (!ip) throw Error('请填写出口 IP');
    if (/^[0-9a-f:.]+$/.test(ip) && ip.includes(':')) {
      try {
        ip = new URL('http://[' + ip + ']').hostname.slice(1, -1);
      } catch {
        throw Error('请填写有效的 IPv6 地址');
      }
    }
    return ip;
  }
  $('ip').oninput = () => {
    let ip;
    try {
      ip = normalizedIp();
    } catch {
      /* Still typing */
    }
    for (const group of $('protocolFields').children) {
      if (!editing.endpoint?.protocols[group.dataset.key]?.has_password) continue;
      group.querySelector('[name=password]').placeholder =
        editing.endpoint.ip === ip ? '留空保留原密码' : 'IP 已变，请重新输入';
    }
  };
  function endpointDraft(owner) {
    const ip = normalizedIp();
    const prior = editing.endpoint;
    if (owner.endpoints.some((ep) => ep.ip === ip && ep.ip !== prior?.ip))
      throw Error('该账号已有这个 IP，请编辑对应的记录。');
    const config = {};
    for (const group of $('protocolFields').children) {
      if (group.hidden) continue;
      const key = group.dataset.key;
      const val = (name) => group.querySelector('[name="' + name + '"]');
      const port = val('port').valueAsNumber;
      const password = val('password').value,
        clear = val('clear').checked;
      const username = val('username').value;
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口应为 1–65535 的整数');
      if (prior?.ip !== ip && prior?.protocols[key]?.has_password && !clear && !password) {
        throw Error('IP 已改变。请重新输入 ' + key.toUpperCase() + ' 密码，或选择清除密码。');
      }
      config[key] = { port, username, ...(clear ? { password: null } : password ? { password } : {}) };
    }
    return { ip, protocols: config };
  }
  function editedEntries() {
    const entries = structuredClone(saved.entries);
    const { kind, entry, endpoint, newOwner } = editing;
    if (kind === 'account') {
      Object.assign(
        entries.find((e) => e.account === entry.account),
        accountDraft(entries),
      );
      return entries;
    }
    let owner = entries.find((e) => e.account === $('owner').value);
    if (newOwner) {
      owner = { ...accountDraft(entries), endpoints: [] };
      entries.push(owner);
    }
    if (!owner) throw Error('请选择所属账号或新建账号');
    const draft = endpointDraft(owner);
    if (endpoint) owner.endpoints[owner.endpoints.findIndex((e) => e.ip === endpoint.ip)] = draft;
    else owner.endpoints.push(draft);
    return entries;
  }
  async function commit(entries, success, current, removed = false) {
    const data = await request(url, 'PUT', { version: 2, revision: editing.revision, entries });
    if (!current()) return;
    const account =
      editing.newOwner || editing.kind === 'account'
        ? $('accountId').value.trim().toLowerCase()
        : $('owner').value;
    const ip = removed || editing.kind === 'account' ? null : normalizedIp();
    saved = data;
    dismiss($('editor'));
    // Addresses may be shared across accounts. Reveal the saved row, including on later pages.
    const index = removed
      ? -1
      : rowsFor(saved.entries).findIndex(([owner, ep]) => owner.account === account && (!ip || ep?.ip === ip));
    if (index >= 0) {
      $('inventorySearch').value = '';
      $('inventoryFilter').value = '';
      page = Math.floor(index / perPage) + 1;
    }
    render();
    if (index >= 0) reveal($('inventoryRows').children[index % perPage]);
    message(success);
  }
  $('endpointForm').onsubmit = (event) => {
    event.preventDefault();
    if (busy) return;
    let entries;
    try {
      entries = editedEntries();
    } catch (err) {
      showError(err, $('editor'));
      return;
    }
    if (editing.endpoint) {
      const changed = entries.find((e) => e.account === editing.entry.account).endpoints[
        editing.entry.endpoints.indexOf(editing.endpoint)
      ];
      const removed = protocols.filter((k) => editing.endpoint.protocols[k] && !changed.protocols[k]);
      if (removed.length && !confirm('移除 ' + removed.join('、').toUpperCase() + ' 及其存储的凭据？')) return;
    }
    run($('inventorySave'), (current) =>
      commit(entries, editing.kind === 'account' ? '账号已保存' : '已保存到台账，现有线路保持不变', current),
    );
  };
  $('removeRecord').onclick = () => {
    const { entry, endpoint } = editing;
    const desc = endpoint ? '出口 ' + endpoint.ip : '账号 ' + entry.account.toUpperCase() + ' 及其全部 IP';
    if (!confirm('从台账删除' + desc + '？已生效的线路不会自动切换。')) return;
    const entries = structuredClone(saved.entries),
      index = entries.findIndex((e) => e.account === entry.account);
    if (endpoint) entries[index].endpoints = entries[index].endpoints.filter((e) => e.ip !== endpoint.ip);
    else entries.splice(index, 1);
    run($('removeRecord'), (current) => commit(entries, '已从台账删除', current, true));
  };

  function openRoute(entry, endpoint) {
    if (busy || !routes?.ready) return;
    target = { entry, endpoint, revision: saved.revision };
    $('routeAddress').replaceChildren(
      initials(entry.account),
      el('strong', '', entry.account.toUpperCase()),
      el('code', '', endpoint.ip),
    );
    $('routeLine').replaceChildren(
      new Option('选择个人线路', ''),
      ...routes.lines.map((l) => new Option(l.toUpperCase(), l)),
    );
    if (routes.lines.includes(entry.account)) $('routeLine').value = entry.account;
    const keys = protocols.filter((k) => endpoint.protocols[k]);
    $('routeTarget').replaceChildren(
      ...keys.map((k) => new Option(k.toUpperCase() + ' / ' + endpoint.protocols[k].port, k)),
    );
    const filter = $('inventoryFilter').value;
    if (keys.includes(filter)) $('routeTarget').value = filter;
    routeState();
    $('routeDialog').showModal();
  }
  function routeState() {
    const line = $('routeLine').value,
      key = $('routeTarget').value;
    const job = routes.jobs.find((j) => j.line === line);
    const pending = ['pending', 'applying'].includes(job?.state);
    const config = target.endpoint.protocols[key];
    const missing = !!config.username !== !!config.has_password;
    $('routeTLS').hidden = key !== 'https';
    $('routePublish').disabled = !line || pending || !routes.ready || busy || missing;
    $('routeStatus').textContent = missing
      ? '请先编辑该出口，同时设置用户名和密码，或同时留空。'
      : !line
        ? '请选择需要切换的个人线路。'
        : pending
          ? '该线路正在应用配置，请稍后再试。'
          : '当前出口为' + (job?.active ? ' ' + cellText(job.active) : '网关原配置') + '。';
    $('routeNotice').textContent =
      '使用' +
      (line ? ' ' + line.toUpperCase() + ' ' : '该') +
      '线路的所有人都会切换。网关重载可能导致短暂重连，东京和内网不变。' +
      (key === 'https' ? '' : '该上游协议本身不加密。');
  }
  $('routeLine').onchange = routeState;
  $('routeTarget').onchange = () => {
    $('routeName').value = '';
    routeState();
  };
  $('routeForm').onsubmit = (e) => {
    e.preventDefault();
    if (!target || $('routePublish').disabled || !routes?.ready) return;
    const line = $('routeLine').value,
      protocol = $('routeTarget').value;
    const body = {
      line,
      protocol,
      ip: target.endpoint.ip,
      account: target.entry.account,
      inventory: target.revision,
      revision: routes.jobs.find((j) => j.line === line)?.revision || 0,
      server_name: protocol === 'https' ? $('routeName').value.trim() : '',
    };
    run($('routePublish'), async (current) => {
      await request(routeUrl, 'POST', body);
      if (!current()) return;
      dismiss($('routeDialog'));
      tab(true);
      message('已提交 ' + line.toUpperCase() + '，等待网关检测');
      await refreshRoutes();
      if (current() && routes?.ready) reveal($('routeRows').children[routes.lines.indexOf(line)]);
    });
  };
  $('migrationOpen').onclick = () => $('migration').showModal();

  function download(name, data) {
    const file = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  $('inventoryExport').addEventListener('click', () => {
    if (saved) download('egress-inventory.json', { version: saved.version, entries: saved.entries });
  });

  $('inventoryBackup').addEventListener('click', (event) =>
    run(event.currentTarget, async (current) => {
      if (!saved) return;
      const input = $('inventoryBackupPassphrase');
      const passphrase = input.value;
      if (passphrase.length < 12) throw new Error('备份口令至少 12 个字符');
      try {
        const backup = await request(url, 'POST', { operation: 'backup', passphrase });
        if (!current()) return;
        download('egress-inventory-encrypted.json', backup);
        dismiss($('migration'));
        message('已导出加密备份');
      } finally {
        input.value = '';
      }
    }),
  );

  $('inventoryFile').addEventListener('change', resetPlan);
  $('inventoryMode').addEventListener('change', resetPlan);
  $('inventoryImportPassphrase').addEventListener('input', resetPlan);

  $('inventoryPreview').addEventListener('click', (event) =>
    run(event.currentTarget, async (current) => {
      resetPlan();
      const file = $('inventoryFile').files[0];
      const mode = $('inventoryMode').value;
      const passphrase = $('inventoryImportPassphrase').value;
      if (!file || file.size > limit) throw new Error('请选择不超过 192 KiB 的 JSON 文件');
      let source;
      try {
        source = JSON.parse(await file.text());
      } catch {
        throw new Error('无法读取 JSON 文件');
      }
      const input =
        source?.format === 'egress-inventory-encrypted'
          ? { mode, archive: source, passphrase }
          : { mode, version: source?.version, entries: source?.entries };
      const proposed = await request(url, 'POST', input);
      if (
        !current() ||
        $('inventoryFile').files[0] !== file ||
        $('inventoryMode').value !== mode ||
        $('inventoryImportPassphrase').value !== passphrase
      )
        return;
      plan = { proposed, input };
      $('inventoryPlan').hidden = false;
      $('inventoryPlanSummary').textContent =
        '迁移后 ' + proposed.entries.length + ' 个账号，变更 ' + proposed.changes.length + ' 条。';
      $('inventoryApply').disabled = !proposed.changes.length;
      const names = { added: '新增', updated: '更新', removed: '移除' };
      const addresses = (entry) =>
        entry?.endpoints
          .map((endpoint) => {
            const ports = Object.entries(endpoint.protocols).map(
              ([scheme, config]) => scheme.toUpperCase() + ':' + config.port,
            );
            return [endpoint.ip, ...ports].join(' ');
          })
          .join(', ') || '无';
      for (const change of proposed.changes) {
        const li = document.createElement('li');
        const label = document.createElement('code');
        label.textContent = addresses(change.before) + ' → ' + addresses(change.after);
        li.append(names[change.kind] + ' ' + change.account + '　', label);
        $('inventoryDiff').append(li);
      }
      $('inventoryPlan').scrollIntoView({ block: 'nearest' });
    }),
  );

  $('inventoryApply').addEventListener('click', (event) =>
    run(event.currentTarget, async (current) => {
      if (!plan || !plan.proposed.changes.length) return;
      const data = await request(url, 'PUT', { ...plan.input, revision: plan.proposed.revision });
      if (current()) {
        $('inventoryFile').value = '';
        $('inventoryImportPassphrase').value = '';
        saved = data;
        dismiss($('migration'));
        resetFilters();
        message('导入成功，共 ' + data.entries.length + ' 个账号');
      }
    }),
  );

  window.egressInventory = { load, clear, canLeave };
})();
