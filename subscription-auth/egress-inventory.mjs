const MAX_BYTES = 128 * 1024;
const MAX_REQUEST_BYTES = 192 * 1024;
const ACCOUNT = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PROTOCOLS = ['http', 'https', 'socks5'];
const VERSION = 2;
const BACKUP_FORMAT = 'egress-inventory-encrypted';
const encoder = new TextEncoder();
const context = label => encoder.encode('egress-inventory:' + label + ':v2');

function json(data, status = 200) {
  return Response.json(data, { status });
}

function bad(message) {
  throw new TypeError(message);
}

function ipAddress(value) {
  if (typeof value !== 'string') bad('IP 必须为 IPv4 或 IPv6 地址');
  const ip = value.trim().toLowerCase();
  if (/^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/.test(ip)
    && ip.split('.').every(part => Number(part) <= 255)) return ip;
  if (ip.includes(':') && /^[a-f0-9:.]+$/.test(ip)) {
    try { return new URL('http://[' + ip + ']/').hostname.slice(1, -1); } catch {}
  }
  return bad('IP 格式无效，请填写独立的 IPv4 或 IPv6 地址');
}

function shortText(value, maximum, field) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.trim().length > maximum) bad(field + '长度超限');
  return value.trim();
}

function asObject(value, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(message);
  return value;
}

function normalizeProtocol(value) {
  asObject(value, '代理协议配置无效');
  if (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535) bad('端口须为 1–65535 的整数');
  const username = value.username ?? '';
  if (typeof username !== 'string' || username.length > 128) bad('代理用户名最长 128 个字符');
  const { password } = value;
  if (password !== undefined && password !== null && (typeof password !== 'string' || password.length > 128)) {
    bad('代理密码最长 128 个字符');
  }
  return { port: value.port, username, ...(password === undefined ? {} : { password }) };
}

function normalizeEndpoints(entry, version) {
  if (version === 1) {
    if (!Array.isArray(entry.ips) || entry.ips.length > 32) bad('每个账号最多保存 32 个 IP');
    return [...new Set(entry.ips.map(ipAddress))].map(ip => ({ ip, protocols: {} }));
  }
  if (!Array.isArray(entry.endpoints) || entry.endpoints.length > 32) bad('每个账号最多保存 32 个 IP');
  const seen = new Set();
  return entry.endpoints.map(endpoint => {
    asObject(endpoint, 'IP 记录格式无效');
    const ip = ipAddress(endpoint.ip);
    if (seen.has(ip)) bad('同一账号中 IP 重复：' + ip);
    seen.add(ip);
    const supplied = asObject(endpoint.protocols ?? {}, '代理协议配置无效');
    if (Object.keys(supplied).some(key => !PROTOCOLS.includes(key))) bad('支持 HTTP、HTTPS 和 SOCKS5');
    const protocols = {};
    for (const protocol of PROTOCOLS) {
      if (Object.hasOwn(supplied, protocol)) protocols[protocol] = normalizeProtocol(supplied[protocol]);
    }
    return { ip, protocols };
  });
}

export function normalizeInventory(entries, version = VERSION) {
  if (!Array.isArray(entries) || entries.length > 128) bad('台账最多保存 128 个账号');
  const seen = new Set();
  const normalized = entries.map(entry => {
    asObject(entry, '账号记录格式无效');
    const account = typeof entry.account === 'string' ? entry.account.trim().toLowerCase() : '';
    if (!ACCOUNT.test(account)) bad('账号标识须为 1–32 位字母、数字、下划线或短横线');
    if (seen.has(account)) bad('账号重复：' + account);
    seen.add(account);
    return {
      account,
      label: shortText(entry.label, 64, '名称'),
      endpoints: normalizeEndpoints(entry, version),
      note: shortText(entry.note, 240, '备注'),
    };
  }).sort((a, b) => a.account.localeCompare(b.account, 'en'));
  if (encoder.encode(JSON.stringify(normalized)).length > MAX_BYTES) bad('合并后的台账超出 128 KiB');
  return normalized;
}

async function boundedJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) bad('需要 JSON 请求');
  const reader = request.body?.getReader();
  if (!reader || Number(request.headers.get('Content-Length')) > MAX_REQUEST_BYTES) bad('请求超出 192 KiB');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel();
        bad('请求超出 192 KiB');
      }
      text += decoder.decode(value, { stream: true });
    }
    return asObject(JSON.parse(text + decoder.decode()), 'JSON 文件格式无效');
  } catch (error) {
    if (size > MAX_REQUEST_BYTES) throw error;
    return bad('JSON 文件格式无效');
  }
}

function base64(buffer) {
  const data = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(text);
}

function unbase64(text, maximum) {
  if (typeof text !== 'string' || text.length > 4 * Math.ceil(maximum / 3)) bad('加密文件格式无效');
  const decoded = Uint8Array.from(atob(text), char => char.charCodeAt(0));
  if (decoded.length > maximum || base64(decoded) !== text) bad('加密文件格式无效');
  return decoded;
}

async function storageKey(secret) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: context('storage-salt'), info: context('storage-key') },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function backupKey(passphrase, salt) {
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 128) {
    bad('备份口令须为 12–128 个字符');
  }
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function seal(entries, key, label) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context(label) }, key, encoder.encode(JSON.stringify(entries)),
  );
  return { iv: base64(iv), ciphertext: base64(encrypted) };
}

async function open(blob, key, label) {
  const iv = unbase64(blob.iv, 12);
  if (iv.length !== 12) bad('加密文件格式无效');
  const encrypted = unbase64(blob.ciphertext, MAX_BYTES + 16);
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: context(label) }, key, encrypted);
  return normalizeInventory(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(clear)));
}

async function snapshot(row, secret) {
  if (!row) return { version: VERSION, revision: 0, entries: [], updated_at: null, updated_by: null };
  const stored = JSON.parse(row.entries);
  const entries = Array.isArray(stored)
    ? normalizeInventory(stored, 1)
    : await open(stored, await storageKey(secret), 'storage');
  return { version: VERSION, revision: row.revision, entries, updated_at: row.updated_at, updated_by: row.updated_by };
}

async function getInventory(db, secret) {
  return snapshot(await db.prepare('SELECT revision, entries, updated_at, updated_by FROM egress_inventory WHERE id = 1').first(), secret);
}

async function saveInventory(db, revision, entries, username, secret) {
  const payload = JSON.stringify(await seal(entries, await storageKey(secret), 'storage'));
  const timestamp = Math.floor(Date.now() / 1000);
  const row = revision === 0
    ? await db.prepare('INSERT INTO egress_inventory (id, revision, entries, updated_at, updated_by) VALUES (1, 1, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING revision, updated_at, updated_by')
      .bind(payload, timestamp, username).first()
    : await db.prepare('UPDATE egress_inventory SET revision = revision + 1, entries = ?, updated_at = ?, updated_by = ? WHERE id = 1 AND revision = ? RETURNING revision, updated_at, updated_by')
      .bind(payload, timestamp, username, revision).first();
  return row ? { version: VERSION, ...row, entries } : null;
}

function redact(entry) {
  if (!entry) return null;
  return { ...entry, endpoints: entry.endpoints.map(endpoint => ({
    ip: endpoint.ip,
    protocols: Object.fromEntries(Object.entries(endpoint.protocols).map(([protocol, { port, username, password }]) => [
      protocol, { port, username, has_password: Boolean(password) },
    ])),
  })) };
}

function publicSnapshot(value) {
  return { ...value, entries: value.entries.map(redact) };
}

function combineInventory(current, incoming, mode, legacy) {
  const existing = new Map(current.map(entry => [entry.account, entry]));
  const combined = mode === 'merge' ? new Map(existing) : new Map();
  for (const entry of incoming) {
    const old = existing.get(entry.account);
    const prior = new Map((old?.endpoints || []).map(endpoint => [endpoint.ip, endpoint]));
    const next = mode === 'merge' ? new Map(prior) : new Map();
    for (const endpoint of entry.endpoints) {
      const oldProtocols = prior.get(endpoint.ip)?.protocols || {};
      const protocols = mode === 'merge' || legacy ? { ...oldProtocols } : {};
      for (const [protocol, incomingConfig] of Object.entries(endpoint.protocols)) {
        const { password: entered, ...config } = incomingConfig;
        const password = entered === undefined ? oldProtocols[protocol]?.password : entered;
        protocols[protocol] = password ? { ...config, password } : config;
      }
      next.set(endpoint.ip, { ip: endpoint.ip, protocols });
    }
    const label = mode === 'merge' ? entry.label || old?.label || '' : entry.label;
    const note = mode === 'merge' ? entry.note || old?.note || '' : entry.note;
    combined.set(entry.account, { ...entry, label, note, endpoints: [...next.values()] });
  }
  return normalizeInventory([...combined.values()]);
}

function changesBetween(before, after) {
  const old = new Map(before.map(entry => [entry.account, entry]));
  const next = new Map(after.map(entry => [entry.account, entry]));
  return [...new Set([...old.keys(), ...next.keys()])].sort().flatMap(account => {
    const from = old.get(account);
    const to = next.get(account);
    if (JSON.stringify(from) === JSON.stringify(to)) return [];
    return [{ account, kind: from ? (to ? 'updated' : 'removed') : 'added', before: redact(from), after: redact(to) }];
  });
}

async function incomingEntries(body) {
  if (body.archive) {
    const archive = asObject(body.archive, '加密文件格式无效');
    if (archive.version !== VERSION || archive.format !== BACKUP_FORMAT) bad('不支持这个加密台账文件版本');
    const salt = unbase64(archive.salt, 16);
    if (salt.length !== 16) bad('加密文件格式无效');
    const key = await backupKey(body.passphrase, salt);
    try { return { entries: await open(archive, key, 'backup'), legacy: false }; }
    catch { return bad('备份口令不正确，或文件已损坏'); }
  }
  if (![1, VERSION].includes(body.version)) bad('不支持这个台账文件版本');
  return { entries: normalizeInventory(body.entries, body.version), legacy: body.version === 1 };
}

export async function egressInventory(request, db, username, secret) {
  if (request.method === 'GET' || request.method === 'HEAD') {
    const value = publicSnapshot(await getInventory(db, secret));
    return request.method === 'HEAD' ? new Response(null, { headers: { 'Content-Type': 'application/json' } }) : json(value);
  }
  if (!['POST', 'PUT'].includes(request.method)) return json({ error: '操作不支持' }, 405);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return json({ error: '请求来源不正确' }, 403);
  let body, incoming;
  try {
    body = await boundedJson(request);
    if (request.method === 'POST' && body.operation === 'backup') {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await backupKey(body.passphrase, salt);
      const { entries } = await getInventory(db, secret);
      return json({
        version: VERSION, format: BACKUP_FORMAT, salt: base64(salt), ...(await seal(entries, key, 'backup')),
      });
    }
    if (request.method === 'POST' && !['merge', 'replace'].includes(body.mode)) bad('迁移模式无效');
    if (request.method === 'PUT' && (!Number.isSafeInteger(body.revision) || body.revision < 0)) bad('台账版本无效，请重新读取');
    if (body.mode !== undefined && !['merge', 'replace'].includes(body.mode)) bad('迁移模式无效');
    incoming = await incomingEntries(body);
  } catch (error) {
    return json({ error: error instanceof TypeError ? error.message : '无法读取台账文件' }, 400);
  }
  const current = await getInventory(db, secret);
  if (request.method === 'PUT' && body.revision !== current.revision) return json({ error: '台账已被更新。请重新读取后再保存。' }, 409);
  let next;
  try {
    next = combineInventory(current.entries, incoming.entries, body.mode || 'replace', incoming.legacy);
  } catch (error) {
    return json({ error: error.message }, 400);
  }
  if (request.method === 'POST') {
    return json({
      version: VERSION, revision: current.revision, entries: next.map(redact),
      changes: changesBetween(current.entries, next),
    });
  }
  const saved = await saveInventory(db, body.revision, next, username, secret);
  return saved ? json(publicSnapshot(saved)) : json({ error: '台账已被更新。请重新读取后再保存。' }, 409);
}

// Publish a specific revision of one saved endpoint. Importing an inventory,
// or changing the draft while a job is running, never alters the live route.
const fail = (error, status = 400) => json({ error }, status);
const stamp = () => Math.floor(Date.now() / 1000);
const states = ['invalid', 'preflight', 'config', 'reload', 'rollback', 'stale'];

async function target(row, secret) {
  const [entry] = await open(JSON.parse(row.snapshot), await storageKey(secret), 'route:' + row.line);
  const endpoint = entry.endpoints[0];
  const [protocol, config] = Object.entries(endpoint.protocols)[0];
  return { ip: endpoint.ip, protocol, ...config, server_name: entry.note };
}
function summary({ip, protocol, port, server_name}) { return {ip, protocol, port, server_name}; }

export async function publishRoute(request, env, username, body) {
  const { SUB_AUTH_DB: db, SUB_AUTH_KEY: secret } = env;
  const lines = (env.SUB_EGRESS_LINES || '').split(',').map(v => v.trim()).filter(v => ACCOUNT.test(v) && v !== 'tx');
  const ready = Boolean(lines.length && env.SUB_EGRESS_KEY?.length >= 43);
  if (request.method === 'GET') {
    if (!ready) return json({ready, lines: [], jobs: []});
    const {results} = await db.prepare('SELECT * FROM egress_jobs ORDER BY line').all();
    const jobs = await Promise.all(results.filter(r => lines.includes(r.line)).map(async row => ({
      line: row.line, revision: row.revision, state: row.state, updated: row.updated, reason: row.reason,
      candidate: summary(await target(row, secret)), active: row.active ? JSON.parse(row.active) : null,
    })));
    return json({ready, lines, jobs});
  }
  if (request.method !== 'POST') return fail('操作不支持', 405);
  if (!ready) return fail('网关同步未启用', 503);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return fail('请求来源不符', 403);
  if (!body || !lines.includes(body.line) || !PROTOCOLS.includes(body.protocol) ||
      !Number.isSafeInteger(body.revision) || body.revision < 0) return fail('请指定允许的个人线路和版本');
  const { line, protocol, revision, ip } = body;
  const inventory = await getInventory(db, secret);
  if (body.inventory !== inventory.revision) return fail('台账已变更，请重新读取', 409);
  const entry = inventory.entries.find(v => v.account === body.account);
  const source = entry?.endpoints.find(e => e.ip === ip)?.protocols?.[protocol];
  if (!source) return fail('请先在台账中保存该地址和协议');
  if (Boolean(source.username) !== Boolean(source.password) ||
      [source.username, source.password].some(v => v && /[\x00-\x1f\x7f]/.test(v))) return fail('请同时设置用户名和密码或同时留空');
  const name = body.server_name || '';
  if (name && (protocol !== 'https' || typeof name !== 'string' || name.length > 240 ||
      !/^(?:[a-z0-9][a-z0-9-]{0,61}[a-z0-9]?\.)+[a-z]{2,63}$/i.test(name))) return fail('请检查 HTTPS 证书域名');
  const copy = [{account: line, note: name, endpoints: [{ip, protocols:{[protocol]:source}}]}];
  const snapshot = JSON.stringify(await seal(copy, await storageKey(secret), 'route:' + line));
  // A stale admin screen cannot replace another admin's job, including a leased job.
  const now = stamp();
  const next = revision === 0
    ? await db.prepare("INSERT INTO egress_jobs(line, revision, snapshot, state, saved_by, updated) SELECT ?,1,?,'pending',?,? WHERE (SELECT revision FROM egress_inventory WHERE id=1)=? ON CONFLICT(line) DO NOTHING RETURNING revision")
      .bind(line, snapshot, username, now, inventory.revision).first()
    : await db.prepare("UPDATE egress_jobs SET revision=revision+1, snapshot=?, state='pending', saved_by=?, updated=?, reason='' WHERE line=? AND revision=? AND state NOT IN ('pending','applying') AND (SELECT revision FROM egress_inventory WHERE id=1)=? RETURNING revision")
      .bind(snapshot, username, now, line, revision, inventory.revision).first();
  return next ? json({state:'pending',revision:next.revision},202) : fail('版本已变更或正在应用，请刷新状态',409);
}

// The exit the gateway last confirmed for each line. A pending or failed job keeps the previous one.
export async function activeExits(db) {
  const { results } = await db.prepare('SELECT line, active FROM egress_jobs WHERE active IS NOT NULL').all();
  return new Map(results.map(row => [row.line, JSON.parse(row.active).ip]));
}

export async function gatewayJob(env, body) {
  const db=env.SUB_AUTH_DB, now=stamp();
  if (body?.action === 'claim') {
    const row = await db.prepare("UPDATE egress_jobs SET state='applying',updated=? WHERE line=(SELECT line FROM egress_jobs WHERE state='pending' OR (state='applying' AND updated < ?) ORDER BY updated,line LIMIT 1) RETURNING *")
      .bind(now, now - 180).first();
    if (!row) return json({job:null});
    if (!(env.SUB_EGRESS_LINES || '').split(',').map(v=>v.trim()).includes(row.line)) return fail('线路不可用',409);
    return json({job:{line:row.line, revision:row.revision, lease:now, target:await target(row,env.SUB_AUTH_KEY)}});
  }
  if (body?.action !== 'ack' || !ACCOUNT.test(body.line) || !Number.isSafeInteger(body.revision) ||
      !Number.isSafeInteger(body.lease) || !['applied','failed'].includes(body.state)) return fail('状态无效');
  const reason = body.state === 'failed' ? (states.includes(body.reason) ? body.reason : 'invalid') : '';
  const row = await db.prepare("SELECT * FROM egress_jobs WHERE line=? AND revision=? AND state='applying' AND updated=?")
    .bind(body.line,body.revision,body.lease).first();
  if (!row) return fail('任务已过期',409);
  const active = reason ? row.active : JSON.stringify(summary(await target(row,env.SUB_AUTH_KEY)));
  const changed = await db.prepare("UPDATE egress_jobs SET state=?,reason=?,updated=?,active=? WHERE line=? AND revision=? AND state='applying' AND updated=? RETURNING revision")
    .bind(body.state,reason,now,active,body.line,body.revision,body.lease).first();
  return changed ? json({ok:true}) : fail('任务已过期',409);
}
