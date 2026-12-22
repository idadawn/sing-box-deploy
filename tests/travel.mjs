import assert from 'node:assert/strict';
import {parse} from '../cloudflare-pages-sub/node_modules/yaml/browser/index.js';
import {profile,refresh,readRules} from '../gateway/travel.mjs';
import {overlay} from '../gateway/overlay.mjs';
import {subscriptionToken} from '../subscription-auth/auth.mjs';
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
const text=profile(source,portal,tokyo), d=parse(text);
assert.equal(d.proxies.length,4);
assert.equal(text.includes('obsolete'),false);
assert.equal(text.includes(tokyo.trojan),true);
assert.equal(d.rules[1],'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve');
assert.equal(d.rules.at(-2),'MATCH,JP-DEFAULT');
assert.ok(d.rules.includes('RULE-SET,travel-ai,US-AI'));
assert.ok(d['rule-providers']['travel-base'].payload.includes('+.claude.ai'));
assert.equal(d['rule-providers']['travel-ai'].interval,86400);
assert.ok(d['proxy-groups'].every(g=>!g.proxies.includes('DIRECT')));
assert.equal(d['proxy-groups'][0].proxies.join(),'b,a');
assert.equal(d['proxy-groups'][1].proxies.join(),'TOKYO-HY2,TOKYO-TJ');
const tcp=parse(profile(source,portal,{...tokyo,tcp:80,udp:0}));
assert.equal(tcp.proxies.length,3);
assert.equal(tcp.proxies[2].port,80);
assert.equal(tcp.proxies[2]['skip-cert-verify'],false);
assert.throws(()=>profile(source,portal,{}));
assert.throws(()=>profile('{}',portal,tokyo));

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
// The overlay is used with a base worker that still includes the retired public endpoint.
const user={username:'alice',scopes:'["bob","alice","tx"]',password_hash:'configured',token_version:'x'.repeat(43)};
const env={
  SUB_AUTH_KEY:'test'.repeat(12),SUB_TOKYO_NODES:JSON.stringify({alice:tokyo}),
  SUB_AUTH_DB:{prepare(){return {bind(){return {first:async()=>user}}}}}
};
const token=await subscriptionToken(user,env.SUB_AUTH_KEY);
const entries=[{id:'alice',clash:'/c?isp=alice'},{id:'tx',kind:'tx-direct',clash:'/tx'},{id:'bob',clash:'/c?isp=bob'}];
const smart=overlay({fetch:async req=>{
  const u=new URL(req.url);
  if(u.pathname==='/api/me') return Response.json({username:'alice',entries});
  if(u.pathname==='/subscriptions.json') return Response.json(entries);
  if(u.pathname!=='/c')return new Response('wrong endpoint',{status:404});
  if(u.searchParams.has('mode') || req.method!=='GET')return new Response('bad request',{status:400});
  if(!['alice','bob'].includes(u.searchParams.get('isp')))return new Response('not allowed',{status:403});
  return new Response(source,{headers:{'Subscription-Userinfo':'total=1000','Content-Length':'10'}});
}});
const request=(path,method='GET',e=env)=>smart.fetch(new Request(portal+path,{method}),e);
for(const path of ['/api/me','/subscriptions.json']){
  const result=await (await request(path)).json();
  assert.deepEqual(result.entries instanceof Array?result.entries:result,[
    {...entries[0],routing:'smart'},{...entries[2],routing:'smart'}
  ]);
}
for(const path of ['/tx','/tx-v2'])assert.equal((await request(path)).status,410);
for(const suffix of ['', '&mode=travel','&mode=us','&mode=us-ai','&mode=smart']){
  const result=await request('/c?isp=bob&token='+token+suffix);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('Content-Disposition'),'attachment; filename="bob-smart.yaml"');
  assert.equal(result.headers.get('Subscription-Userinfo'),'total=1000');
  assert.equal(result.headers.has('Content-Length'),false);
  assert.match(result.headers.get('Cache-Control'),/no-store/);
  assert.equal(await result.text(),text,'Every saved personal link must return the same split routing');
}
const own=await request('/c?token='+token);
assert.equal(own.headers.get('Content-Disposition'),'attachment; filename="alice-smart.yaml"');
assert.equal(await own.text(),text);
const head=await request('/c?isp=alice&token='+token,'HEAD');
assert.equal(head.status,200);
assert.equal(await head.text(),'');
assert.equal((await request('/c?isp=alice&mode=us&mode=travel')).status,400);
assert.equal((await request('/c?isp=alice&mode=bad')).status,400);
assert.equal((await request('/c?isp=alice&token='+token,'GET',{...env,SUB_TOKYO_NODES:'{}'})).status,403);
assert.equal((await request('/c?isp=alice')).status,401);
assert.equal((await request('/c?isp=eve&token='+token)).status,403);
console.log('Smart routing, legacy links, ACL delegation, Tokyo TCP fallback and last good snapshot passed.');
