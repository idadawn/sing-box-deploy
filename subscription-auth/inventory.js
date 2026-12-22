(() => {
  const url = '/api/admin/egress-inventory';
  const limit = 192 * 1024;
  const schemes = [['http', 'HTTP'], ['https', 'HTTPS'], ['socks5', 'SOCKS5']];
  const element = id => document.getElementById(id);
  const list = element('inventoryRows');
  let saved = null;
  let plan = null;
  let dirty = false;
  let busy = false;
  let generation = 0;

  let routes = null, refreshTimer, targets = [];
  const routePath = '/api/admin/egress-routes';
  const describe = t => t.protocol.toUpperCase() + ' · ' + (t.ip.includes(':') ? '['+t.ip+']' : t.ip) + ':' + t.port;
  function routeState() {
    const target = targets[Number(element('routeTarget').value)];
    const line = element('routeLine').value;
    const job = routes?.jobs.find(j => j.line === line);
    const pending = ['pending','applying'].includes(job?.state);
    element('routeTLS').hidden = target?.protocol !== 'https';
    element('routePublish').disabled = !target || !line || dirty || pending;
    const notice = element('routeStatus');
    notice.dataset.state = job?.state || 'base';
    const texts = {pending:'等待网关',applying:'检测中',applied:'已生效',failed:'应用失败'};
    const reasons = {invalid:'地址或凭据格式不正确',preflight:'出口无法通过 HTTPS 连通性检测',config:'配置检查未通过',reload:'网关已回退',rollback:'回退异常，请检查网关',stale:'配置已变化，请重新提交'};
    const active = job?.active ? describe(job.active) : '服务器原有配置';
    notice.textContent = dirty ? '台账有未保存的修改，请先保存。' : !job ? '当前使用服务器原有配置。'
      : [texts[job.state], '版本 '+job.revision, '当前使用 '+active,
        job.state !== 'applied' ? '目标 '+describe(job.candidate) : '',
        reasons[job.reason],new Date(job.updated*1000).toLocaleString('zh-CN')].filter(Boolean).join('  ·  ');
  }
  async function refreshRoutes(reset=false) {
    const revision = generation;
    clearTimeout(refreshTimer);
    const response = await fetch(routePath,{credentials:'same-origin',cache:'no-store'});
    if (revision !== generation || !saved) return;
    if (!response.ok) throw new Error('无法读取网关状态');
    const data=await response.json();
    if (revision !== generation || !saved) return;
    routes=data;
    element('routeCenter').hidden=!routes.ready;
    if (!routes.ready) return;
    if (reset) {
      targets = saved.entries.flatMap(e=>e.endpoints.flatMap(t=>Object.entries(t.protocols).map(([protocol,c])=>({
        account:e.account, ip:t.ip, protocol, port:c.port
      }))));
      element('routeLine').replaceChildren(...routes.lines.map(id=>new Option(id.toUpperCase(),id)));
      element('routeTarget').replaceChildren(new Option('选择台账中的 IP 和协议','-1'),
        ...targets.map((t,i)=>new Option(t.account+' · '+describe(t),String(i))));
      element('routeName').value='';
    }
    routeState();
    if (routes.jobs.some(j=>['pending','applying'].includes(j.state))) {
      refreshTimer=setTimeout(()=>refreshRoutes().catch(()=>status('状态读取失败，请手动刷新',true)),5000);
    }
  }
  element('routeLine').addEventListener('change',routeState);
  element('routeTarget').addEventListener('change',()=>{element('routeName').value='';routeState();});
  element('routeRefresh').addEventListener('click',()=>refreshRoutes().catch(()=>status('无法读取状态',true)));
  element('routePublish').addEventListener('click',event=>action(event.currentTarget,async current=>{
    const line=element('routeLine').value;
    const t=targets[Number(element('routeTarget').value)];
    if (!t || !line || dirty || !saved) return;
    if (!window.confirm('将 '+line.toUpperCase()+' 线路切换至 '+describe(t)+'？使用该线路的所有账号都会切换，网关重载可能使其他线路短暂重连。')) return;
    const response=await fetch(routePath,{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({
        line, inventory:saved.revision,revision:routes.jobs.find(j=>j.line===line)?.revision||0,
        account:t.account,ip:t.ip,protocol:t.protocol,server_name:t.protocol==='https'?element('routeName').value.trim():''
      })});
    if (!current()) return;
    if (!response.ok) throw new Error((await response.json()).error||'无法创建任务');
    await refreshRoutes();
  }).finally(()=>{if(saved) routeState();}));

  function status(text, error = false) {
    const notice = element('inventoryStatus');
    notice.textContent = text;
    notice.classList.toggle('error', error);
  }

  function clearPlan() {
    plan = null;
    element('inventoryPlan').hidden = true;
    element('inventoryDiff').replaceChildren();
  }

  function edit() {
    dirty = true;
    if (routes?.ready) routeState();
    clearPlan();
    status('有未保存的修改');
  }

  function field(title, name, value, { type = 'text', maxLength, full = false } = {}) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = type;
    input.name = name;
    input.value = value;
    if (maxLength) input.maxLength = maxLength;
    if (name === 'ip' || name === 'account') {
      input.spellcheck = false;
      input.autocapitalize = 'none';
    }
    if (type === 'password') input.autocomplete = 'new-password';
    if (type === 'number') {
      input.min = '1';
      input.max = '65535';
      input.step = '1';
    }
    if (full) label.className = 'inventory-span';
    label.append(title, input);
    return { label, input };
  }

  function button(text, onClick) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = text;
    control.addEventListener('click', onClick);
    return control;
  }

  function protocolEditor(key, title, existing) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    const toggleLabel = document.createElement('label');
    const toggle = document.createElement('input');
    const content = document.createElement('div');
    const port = field(title + ' 端口', 'port', existing?.port ?? '', { type: 'number' });
    const username = field('用户名', 'username', existing?.username || '', { maxLength: 128 });
    const password = field('密码', 'password', '', { type: 'password', maxLength: 128 });
    const clearLabel = document.createElement('label');
    const clear = document.createElement('input');
    group.dataset.protocol = key;
    group.className = 'inventory-protocol';
    content.className = 'inventory-protocol-fields';
    toggle.type = clear.type = 'checkbox';
    toggle.name = 'configured';
    clear.name = 'clear-password';
    toggle.checked = Boolean(existing);
    clearLabel.className = 'inventory-clear-password';
    clearLabel.hidden = !existing?.has_password;
    password.input.placeholder = existing?.has_password ? '已保存，留空保留' : '可留空';
    clearLabel.append(clear, '清除已保存密码');
    function sync() {
      content.hidden = !toggle.checked;
      password.input.disabled = clear.checked;
    }
    toggleLabel.append(toggle, title);
    legend.append(toggleLabel);
    content.append(port.label, username.label, password.label, clearLabel);
    group.append(legend, content);
    toggle.addEventListener('change', sync);
    clear.addEventListener('change', sync);
    sync();
    return group;
  }

  function endpointEditor(endpoint) {
    const box = document.createElement('div');
    const toolbar = document.createElement('div');
    const address = field('出口 IP', 'ip', endpoint.ip, { maxLength: 45 });
    const settings = document.createElement('details');
    const summary = document.createElement('summary');
    const protocols = document.createElement('div');
    const hint = document.createElement('p');
    const remove = button('移除 IP', () => { box.remove(); edit(); });
    box.className = 'inventory-endpoint';
    toolbar.className = 'inventory-endpoint-toolbar';
    protocols.className = 'inventory-protocol-list';
    hint.className = 'hint';
    hint.hidden = true;
    hint.textContent = '地址已修改。请为新地址填写需要的密码。';
    address.input.placeholder = 'IPv4 或 IPv6';
    const configured = schemes.filter(([key]) => endpoint.protocols[key]).map(([key, title]) => title + ' :' + endpoint.protocols[key].port);
    summary.textContent = configured.length ? configured.join(' · ') : '设置 HTTP、HTTPS、SOCKS5';
    settings.open = !endpoint.ip;
    address.input.addEventListener('input', () => {
      const changed = endpoint.ip && address.input.value.trim() !== endpoint.ip;
      const oldPassword = Object.values(endpoint.protocols).some(x => x.has_password);
      hint.hidden = !(changed && oldPassword);
      for (const group of protocols.children) {
        const set = endpoint.protocols[group.dataset.protocol]?.has_password;
        group.querySelector('input[name="password"]').placeholder = !changed && set ? '已保存，留空保留' : '可留空';
      }
    });
    for (const [key, title] of schemes) protocols.append(protocolEditor(key, title, endpoint.protocols[key]));
    toolbar.append(address.label, remove);
    settings.append(summary, hint, protocols);
    box.append(toolbar, settings);
    return box;
  }

  function row(entry) {
    const card = document.createElement('article');
    const fields = document.createElement('div');
    const endpoints = document.createElement('div');
    const actions = document.createElement('div');
    card.className = 'inventory-entry';
    fields.className = 'inventory-entry-fields';
    endpoints.className = 'inventory-endpoints';
    fields.append(
      field('账号标识', 'account', entry.account, { maxLength: 32 }).label,
      field('显示名称', 'label', entry.label, { maxLength: 64 }).label,
      field('备注', 'note', entry.note, { full: true, maxLength: 240 }).label,
    );
    endpoints.append(...entry.endpoints.map(endpointEditor));
    const add = button('添加 IP', () => {
      if (endpoints.childElementCount >= 32) { status('每个账号最多保存 32 个 IP', true); return; }
      const added = endpointEditor({ ip: '', protocols: {} });
      endpoints.append(added);
      edit();
      added.querySelector('input[name="ip"]').focus();
    });
    actions.className = 'inventory-actions';
    actions.append(add, button('移除账号', () => { card.remove(); edit(); }));
    card.addEventListener('input', edit);
    card.append(fields, endpoints, actions);
    return card;
  }

  function render(data) {
    saved = data;
    refreshRoutes(true).catch(()=>status('已读取台账，网关状态暂不可用',true));
    dirty = false;
    clearPlan();
    list.replaceChildren(...data.entries.map(row));
    if (!list.childElementCount) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = '还没有账号记录，可以添加账号或导入配置。';
      list.append(empty);
    }
    const date = data.updated_at ? new Date(data.updated_at * 1000).toLocaleString('zh-CN') : '';
    status(data.entries.length + ' 个账号' + (date ? ' · 保存于 ' + date : ''));
  }

  function draft() {
    return Array.from(list.querySelectorAll('.inventory-entry'), card => {
      const value = name => card.querySelector('[name="' + name + '"]').value.trim();
      const endpoints = Array.from(card.querySelectorAll('.inventory-endpoint'), box => {
        const ip = box.querySelector('input[name="ip"]').value.trim();
        if (!ip) throw new Error('请填写出口 IP，或移除空白 IP');
        const protocols = {};
        for (const group of box.querySelectorAll('.inventory-protocol')) {
          if (!group.querySelector('input[name="configured"]').checked) continue;
          const portField = group.querySelector('input[name="port"]');
          const port = portField.valueAsNumber;
          const scheme = schemes.find(([key]) => key === group.dataset.protocol)[1];
          if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(ip + ' 的 ' + scheme + ' 端口须为 1–65535 的整数');
          const username = group.querySelector('input[name="username"]').value;
          const password = group.querySelector('input[name="password"]').value;
          const clear = group.querySelector('input[name="clear-password"]').checked;
          protocols[group.dataset.protocol] = { port, username, ...(clear ? { password: null } : password ? { password } : {}) };
        }
        return { ip, protocols };
      });
      return { account: value('account'), label: value('label'), note: value('note'), endpoints };
    });
  }

  async function api(method = 'GET', data) {
    const response = await fetch(url, {
      method, credentials: 'same-origin', cache: 'no-store',
      ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
    });
    const payload = await response.json();
    if (!response.ok) {
      const error = new Error(payload.error || '台账请求失败');
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  async function action(control, task) {
    if (busy) return;
    busy = true;
    control.disabled = true;
    const fields = Array.from(list.querySelectorAll('input:not(:disabled), button:not(:disabled)'));
    for (const input of fields) input.disabled = true;
    const current = generation;
    try {
      await task(() => current === generation);
    } catch (error) {
      if (current === generation) {
        if ([401, 403].includes(error.status)) clear();
        status(error.message, true);
      }
    } finally {
      busy = false;
      control.disabled = false;
      for (const input of fields) input.disabled = false;
    }
  }

  async function load() {
    if (saved) return;
    const current = generation;
    status('正在读取台账');
    const data = await api();
    if (current === generation && !saved) render(data);
  }

  function clear() {
    generation++;
    clearTimeout(refreshTimer);
    targets=[]; routes=null; element('routeCenter').hidden=true;
    element('routeTarget').replaceChildren(); element('routeName').value=''; element('routeStatus').textContent='';
    saved = null;
    dirty = false;
    clearPlan();
    list.replaceChildren();
    for (const id of ['inventoryFile', 'inventoryBackupPassphrase', 'inventoryImportPassphrase']) element(id).value = '';
    status('');
  }

  function download(name, data) {
    const file = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  element('inventoryAdd').addEventListener('click', () => {
    if (busy || !saved) return;
    if (list.childElementCount >= 128) { status('台账最多保存 128 个账号', true); return; }
    list.querySelector('.hint')?.remove();
    const card = row({ account: '', label: '', endpoints: [], note: '' });
    list.append(card);
    edit();
    card.querySelector('input').focus();
  });

  element('inventorySave').addEventListener('click', event => action(event.currentTarget, async current => {
    if (!saved || !dirty) return;
    const data = await api('PUT', { version: 2, revision: saved.revision, entries: draft() });
    if (current()) render(data);
  }));

  element('inventoryReload').addEventListener('click', event => action(event.currentTarget, async current => {
    if (dirty && !window.confirm('放弃未保存的修改，重新读取台账？')) return;
    const data = await api();
    if (current()) render(data);
  }));

  element('inventoryExport').addEventListener('click', () => {
    if (saved) download('egress-inventory.json', { version: saved.version, entries: saved.entries });
  });

  element('inventoryBackup').addEventListener('click', event => action(event.currentTarget, async current => {
    if (!saved) return;
    const input = element('inventoryBackupPassphrase');
    const passphrase = input.value;
    if (passphrase.length < 12) throw new Error('备份口令至少 12 个字符');
    try {
      const backup = await api('POST', { operation: 'backup', passphrase });
      if (!current()) return;
      download('egress-inventory-encrypted.json', backup);
      status('含密码的加密备份已导出');
    } finally {
      input.value = '';
    }
  }));

  element('inventoryFile').addEventListener('change', clearPlan);
  element('inventoryMode').addEventListener('change', clearPlan);
  element('inventoryImportPassphrase').addEventListener('input', clearPlan);

  element('inventoryPreview').addEventListener('click', event => action(event.currentTarget, async current => {
    if (dirty) throw new Error('请先保存正在编辑的台账，再预览迁移');
    clearPlan();
    const file = element('inventoryFile').files[0];
    const mode = element('inventoryMode').value;
    const passphrase = element('inventoryImportPassphrase').value;
    if (!file || file.size > limit) throw new Error('请选择不超过 192 KiB 的 JSON 文件');
    let source;
    try { source = JSON.parse(await file.text()); } catch { throw new Error('无法读取 JSON 文件'); }
    const input = source?.format === 'egress-inventory-encrypted'
      ? { mode, archive: source, passphrase }
      : { mode, version: source?.version, entries: source?.entries };
    const proposed = await api('POST', input);
    if (!current() || element('inventoryFile').files[0] !== file || element('inventoryMode').value !== mode
      || element('inventoryImportPassphrase').value !== passphrase) return;
    plan = { proposed, input };
    element('inventoryPlan').hidden = false;
    element('inventoryPlanSummary').textContent = '迁移后 ' + proposed.entries.length + ' 个账号，变更 ' + proposed.changes.length + ' 条。';
    element('inventoryApply').disabled = !proposed.changes.length;
    const names = { added: '新增', updated: '更新', removed: '移除' };
    const addresses = entry => entry?.endpoints.map(endpoint => {
      const ports = Object.entries(endpoint.protocols).map(([scheme, config]) => scheme.toUpperCase() + ':' + config.port);
      return [endpoint.ip, ...ports].join(' ');
    }).join(', ') || '无';
    for (const change of proposed.changes) {
      const li = document.createElement('li');
      const label = document.createElement('code');
      label.textContent = addresses(change.before) + ' → ' + addresses(change.after);
      li.append(names[change.kind] + ' ' + change.account + '：', label);
      element('inventoryDiff').append(li);
    }
    status('迁移预览已生成');
  }));

  element('inventoryApply').addEventListener('click', event => action(event.currentTarget, async current => {
    if (!plan || !plan.proposed.changes.length || dirty) return;
    const data = await api('PUT', { ...plan.input, revision: plan.proposed.revision });
    if (current()) {
      element('inventoryFile').value = '';
      element('inventoryImportPassphrase').value = '';
      render(data);
      status('迁移已保存，共 ' + data.entries.length + ' 个账号');
    }
  }));

  window.egressInventory = { load, clear };
})();
