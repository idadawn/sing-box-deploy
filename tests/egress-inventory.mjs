import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { activeExits, egressInventory } from '../subscription-auth/egress-inventory.mjs';

const schema = readFileSync(new URL('../subscription-auth/schema.sql', import.meta.url), 'utf8');
const origin = 'https://sub.example';
const secret = 'standalone-test-key-not-used-in-production-1234567890';
const alternate = 'alternate-test-key-not-used-in-production-1234567890';
const backupPassphrase = 'test backup passphrase, never shared';
const examplePassword = 'socks5 example secret';
const legacy = [{ account: 'dawn', label: 'Dawn', ips: ['192.0.2.4', '2001:0db8::8'], note: '' }];

function database(seed) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  if (seed) sqlite.prepare("INSERT INTO egress_inventory VALUES (1, 1, ?, 1, 'seed')").run(JSON.stringify(seed));
  return sqlite;
}

const db = database(legacy);
const destination = database();
async function request(target, key, method, payload, suppliedOrigin = origin) {
  const binding = { prepare(sql) {
    const stmt = target.prepare(sql);
    return { first: () => stmt.get() ?? null, bind: (...values) => ({ first: () => stmt.get(...values) ?? null }) };
  } };
  const response = await egressInventory(new Request(origin + '/api/admin/egress-inventory', {
    method,
    ...(payload ? { headers: { Origin: suppliedOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  }), binding, 'dawn', key);
  return { status: response.status, data: await response.json() };
}

const {data: initial} = await request(db, secret, 'GET');
assert.equal(initial.version, 2);
assert.equal(initial.revision, 1);
assert.deepEqual(initial.entries[0].endpoints.map(entry => entry.ip), ['192.0.2.4', '2001:db8::8']);
const configured = structuredClone(initial);
configured.entries[0].endpoints[0].protocols = {
  http: { port: 3128, username: 'demo-http' },
  https: { port: 8443, username: 'demo-https', password: 'https example secret' },
  socks5: { port: 1080, username: 'demo-socks5', password: examplePassword },
};
assert.equal((await request(db, secret, 'PUT', configured, 'https://elsewhere.example')).status, 403);
const invalid = structuredClone(configured);
invalid.entries[0].endpoints[0].protocols.socks5.port = 65536;
assert.equal((await request(db, secret, 'PUT', invalid)).status, 400);

const {status: savedStatus, data: saved} = await request(db, secret, 'PUT', configured);
assert.equal(savedStatus, 200);
assert.equal(saved.revision, 2);
assert.deepEqual(saved.entries[0].endpoints[0].protocols.socks5, { port: 1080, username: 'demo-socks5', has_password: true });
assert(!JSON.stringify(saved).includes(examplePassword));
const stored = db.prepare('SELECT entries FROM egress_inventory').get().entries;
assert(!stored.includes(examplePassword));
assert(typeof JSON.parse(stored).ciphertext === 'string');
assert.equal((await request(db, secret, 'PUT', configured)).status, 409);

const oldImport = {version: 1, entries: legacy, mode: 'replace'};
const {data: oldPreview} = await request(db, secret, 'POST', oldImport);
assert.deepEqual(oldPreview.changes, []);

const change = structuredClone(saved);
change.entries[0].endpoints[0].protocols.socks5.port = 1081;
const {data: changed} = await request(db, secret, 'PUT', change);
assert.deepEqual(changed.entries[0].endpoints[0].protocols.socks5, { port: 1081, username: 'demo-socks5', has_password: true });
const {status: exportStatus, data: archive} = await request(db, secret, 'POST', {operation: 'backup', passphrase: backupPassphrase});
assert.equal(exportStatus, 200);
assert(!JSON.stringify(archive).includes(examplePassword));

const importRequest = {archive, mode: 'merge', passphrase: backupPassphrase};
assert.equal((await request(destination, alternate, 'POST', {...importRequest, passphrase: 'wrong test password'})).status, 400);
const {data: preview} = await request(destination, alternate, 'POST', importRequest);
assert.equal(preview.changes[0].kind, 'added');
assert(!JSON.stringify(preview).includes(examplePassword));
assert.deepEqual((await request(destination, alternate, 'GET')).data.entries, []);
const {data: migrated} = await request(destination, alternate, 'PUT', {...importRequest, revision: preview.revision});
assert.deepEqual(migrated.entries, changed.entries);

const clear = structuredClone(migrated);
clear.entries[0].endpoints[0].protocols.socks5.password = null;
const {data: cleared} = await request(destination, alternate, 'PUT', clear);
assert.equal(cleared.entries[0].endpoints[0].protocols.socks5.has_password, false);
assert.equal(cleared.entries[0].endpoints[0].protocols.https.has_password, true);
// Failed and pending jobs keep the last exit the gateway confirmed.
const job = db.prepare('INSERT INTO egress_jobs VALUES (?, 1, \'{}\', ?, \'dawn\', 1, \'\', ?)');
job.run('new', 'pending', null);
job.run('kept', 'failed', JSON.stringify({ ip: '192.0.2.7', protocol: 'socks5', port: 1080 }));
const exits = await activeExits({ prepare: sql => ({ all: async () => ({ results: db.prepare(sql).all() }) }) });
assert.deepEqual([...exits], [['kept', '192.0.2.7']]);
console.log('Inventory v1 compatibility, three protocols, masked responses, encrypted storage and password-preserving migration passed.');
