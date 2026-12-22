import assert from 'node:assert/strict';
import {parse} from '../cloudflare-pages-sub/node_modules/yaml/browser/index.js';
import {profile,refresh,readRules} from '../gateway/travel.mjs';
import {overlay} from '../gateway/overlay.mjs';
import {categories} from '../gateway/domains.mjs';

const portal='https://example.org';
const source=JSON.stringify({
  mode:'rule',proxies:[{type:'trojan',name:'a'},{type:'hysteria2',name:'b'}],
  dns:{'nameserver-policy': {'+.lan':['system'], 'geosite:cn,private':['obsolete']}},
  'rule-providers':Object.fromEntries(['private','lancidr','reject'].map(k=>['loyalsoldier-'+k,{proxy:'obsolete'}])),
  rules:['DOMAIN-SUFFIX,local,DIRECT','IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
    'DOMAIN-SUFFIX,youtube.com,obsolete','GEOIP,CN,DIRECT','MATCH,obsolete']
});
const tokyo={host:'jp.example.org',trojan:'test-tj',hy2:'test-hy',obfs:'test-obfs'};
for(const [mode,n,normal,ai] of [['travel',4,'JP-DEFAULT','US-AI'],['us',0,'DIRECT','DIRECT'],['us-ai',2,'DIRECT','US-AI']]){
  const text=profile(source,mode,portal,tokyo), d=parse(text);
  assert.equal(d.proxies.length,n);
  assert.equal(text.includes('obsolete'),false);
  assert.equal(text.includes(tokyo.trojan),mode==='travel');
  assert.equal(d.rules[1],'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve');
  assert.equal(d.rules.at(-2),'MATCH,'+normal);
  assert.ok(d.rules.includes('RULE-SET,travel-ai,'+ai));
  assert.ok(d['rule-providers']['travel-base'].payload.includes('+.claude.ai'));
  assert.equal(d['rule-providers']['travel-ai'].interval,86400);
  assert.ok(d['proxy-groups'].every(g=>!g.proxies.includes('DIRECT')));
  assert.equal(d['proxy-groups'][0]?.proxies.join(),n?'b,a':undefined);
}
const tcp=parse(profile(source,'travel',portal,{...tokyo,tcp:80,udp:0}));
assert.equal(tcp.proxies.length,3);
assert.equal(tcp.proxies[2].port,80);
assert.equal(tcp.proxies[2]['skip-cert-verify'],false);
assert.throws(()=>profile(source,'unknown',portal,tokyo));
assert.throws(()=>profile(source,'travel',portal,{}));
assert.throws(()=>profile('{}','us',portal,tokyo));

let record,fail=false;
const db={prepare:()=>({bind:(commit_id,updated,payload)=>({run:()=>{record={commit_id,updated,payload};}}),first:()=>record})};
const sha='a'.repeat(40);
const snapshot=()=>({
  commit:sha,
  sources:Object.fromEntries(categories.map(key=>{
    const list=['+.'+key+'.com',...Array.from({length:6},(_,i)=>i+'.'+key+'.test')];
    if(fail&&key==='openai')list.push('MATCH,DIRECT');
    return [key,list.join('\n')];
  }))
});
assert.equal((await readRules(db)).status,503);
assert.ok((await refresh(db,snapshot())).count>80);
const copy=record;
fail=true;
await assert.rejects(refresh(db,snapshot()));
assert.equal(record,copy);
assert.equal((await readRules(db)).headers.get('X-Rule-Revision'),sha);
// A legacy Pages base may leave the inventory scripts cacheable across upgrades.
const legacyAssets=overlay({fetch:async req=>new Response(new URL(req.url).pathname,{
  headers:{'Cache-Control':'public, max-age=14400','ETag':'"legacy"'}
})});
for(const name of ['inventory.js','inventory.css']){
  for(const query of ['', '?v=abc123']){
    const asset=await legacyAssets.fetch(new Request(portal+'/'+name+query),{});
    assert.match(asset.headers.get('Cache-Control'),/no-store/);
    assert.equal(asset.headers.has('ETag'),false);
    assert.equal(await asset.text(),'/'+name);
  }
}
const api=overlay({fetch:async req=>{
  assert.ok(!new URL(req.url).searchParams.has('mode'));return new Response('',{status:403});
}});
for(const [path,status] of [['/c?isp=tx&mode=us',400],['/c?mode=us&isp=x&isp=y',400],
  ['/c?mode=travel&isp=x',403],['/api/agent/meta',401],['/api/agent/egress',401]]){
  assert.equal((await api.fetch(new Request(portal+path),{})).status,status);
}
console.log('Travel profiles, ACL delegation, Tokyo TCP fallback and last good snapshot passed.');
