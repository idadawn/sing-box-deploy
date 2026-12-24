import assert from 'node:assert/strict';
import {parse} from '../cloudflare-pages-sub/node_modules/yaml/browser/index.js';
import {profile,refresh,readRules,aiSnapshot} from '../gateway/travel.mjs';
import {overlay} from '../gateway/overlay.mjs';
import {subscriptionToken} from '../subscription-auth/auth.mjs';
import {categories} from '../gateway/domains.mjs';

const portal='https://example.org';
const source=JSON.stringify({
  mode:'rule',proxies:[{type:'trojan',name:'a'},{type:'hysteria2',name:'b'}],
  dns:{'nameserver-policy': {'+.lan':['system'], 'geosite:cn,private':['obsolete']}},
  'rule-providers':Object.fromEntries(['private','lancidr','reject','proxy'].map(k=>['loyalsoldier-'+k,{proxy:'obsolete'}])),
  rules:['DOMAIN-SUFFIX,local,DIRECT','IP-CIDR,10.0.0.0/8,DIRECT,no-resolve','DOMAIN,captive.apple.com,DIRECT',
    'IP-CIDR,192.0.2.0/24,REJECT,no-resolve','DOMAIN-SUFFIX,probes.example,DIRECT',
    'DOMAIN-SUFFIX,youtube.com,obsolete','OR,((RULE-SET,travel-base),(RULE-SET,travel-ai)),REJECT',
    'GEOIP,CN,DIRECT','MATCH,obsolete']
});
const tokyo={host:'jp.example.org',trojan:'test-tj',hy2:'test-hy',obfs:'test-obfs'};
let record,fail=false;
const db={prepare:()=>({bind:(commit_id,updated,payload)=>({run:()=>{record={commit_id,updated,payload};}}),first:()=>record})};
const sha='a'.repeat(40);
const snapshot=()=>({
  commit:sha,
  sources:Object.fromEntries(categories.map(key=>{
    const slug=key.replace('!','');
    const list=['+.'+slug+'.com',...Array.from({length:6},(_,i)=>i+'.'+slug+'.test')];
    if(key==='category-ai-!cn')list.push('+.huggingface.co','+.new-assistant.example');
    if(fail&&key==='openai')list.push('MATCH,DIRECT');
    return [key,list.join('\n')];
  }))
});
assert.equal((await readRules(db)).status,503);
assert.ok((await refresh(db,snapshot())).count>80);
const copy=record;
const incomplete=snapshot();
delete incomplete.sources['category-ai-!cn'];
await assert.rejects(refresh(db,incomplete));
const tooBroad=snapshot();
tooBroad.sources.anthropic+='\n+.google.com';
await assert.rejects(refresh(db,tooBroad));
fail=true;
await assert.rejects(refresh(db,snapshot()));
assert.equal(record,copy);
assert.equal((await readRules(db)).headers.get('X-Rule-Revision'),sha);
const known=await aiSnapshot(db);
const text=profile(source,portal,tokyo,known), d=parse(text);
assert.equal(d.proxies.length,4);
assert.equal(text.includes('obsolete'),false);
assert.equal(text.includes(tokyo.trojan),true);
assert.ok(d.rules.includes('IP-CIDR,10.0.0.0/8,DIRECT,no-resolve'));
assert.equal(d.rules.at(-2),'MATCH,🐟 漏网之鱼');
assert.ok(d.rules.includes('RULE-SET,travel-ai,🤖 AI 服务'));
assert.equal(d['find-process-mode'],'always');
const clientRules=d['rule-providers']['ai-process'];
assert.equal(clientRules.type,'inline');
assert.equal(clientRules.behavior,'classical');
function processMatches(path) {
  return clientRules.payload.some(rule=>{
    const [type,pattern]=rule.split(',');
    assert.ok(['PROCESS-NAME-REGEX','PROCESS-PATH-REGEX'].includes(type));
    const expression=new RegExp(pattern.replace(/^\(\?i\)/,''),pattern.startsWith('(?i)')?'i':'');
    return expression.test(type==='PROCESS-NAME-REGEX'?path.split('/').at(-1):path);
  });
}
for(const path of [
  'codex','Codex (Aperitif)','Codex (Aperitif Renderer)','codex-code-mode-host','ChatGPT',
  'claude','claude.exe','Claude Code','Claude Helper (Renderer)','Cursor','Cursor Helper (Plugin)',
  'cursor-agent','Cursor.exe','Gemini','gemini-cli','gemini-node',
  'Claude','Claude Helper','Claude Helper (Renderer)','Claude Helper (GPU)','Claude Helper (Plugin)','claude',
  '/Applications/Claude.app/Contents/MacOS/Claude',
  '/Applications/Claude.app/Contents/Frameworks/Claude Helper (GPU).app/Contents/MacOS/Claude Helper (GPU)',
  '/Applications/Claude.app/Contents/Frameworks/Claude Helper (Plugin).app/Contents/MacOS/Claude Helper (Plugin)',
  '/Applications/Claude.app/Contents/Helpers/chrome-native-host',
  '/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe',
  'language_server','language_server.exe','Antigravity','Antigravity.exe','Antigravity Helper','Antigravity Helper (Renderer)',
  '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
  '/Applications/Antigravity.app/Contents/Resources/bin/language_server',
  '/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper',
  '/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper (Renderer).app/Contents/MacOS/Antigravity Helper (Renderer)',
  '/Applications/Cursor.app/Contents/Frameworks/Extension Host',
  '/home/user/.local/share/claude/versions/2.1.15','/home/user/.local/share/cursor-agent/versions/v3/node'
]) assert.ok(processMatches(path),path);
for(const path of ['node','node.exe','python3','zsh','Chrome','Terminal','agent','curl','CursorUIViewService',
  '/opt/other/Cursor.app.backup/Contents/MacOS/node','/tmp/claude-utils','/tmp/not-codex','codex-other',
  'language_server_old','language_server-helper','my-language_server',
  'AntigravityHelper','Antigravity Helper Old','my-antigravity',
  'Claude Helper Old','claude-helper','claude-extra','not-claude'])
  assert.ok(!processMatches(path),path);
for (const domain of ['+.claude.ai','+.new-assistant.example','+.chatgptusercontent.com','+.huggingface.co'])
  assert.ok(d['rule-providers']['travel-base'].payload.includes(domain),'embedded copy '+domain);
for (const domain of ['+.ingest.us.sentry.io','+.ingest.sentry.io','+.api.datadoghq.com','+.http-intake.logs.us5.datadoghq.com','+.browser-intake-datadoghq.com','+.mcp.amplitude.com'])
  assert.ok(d['rule-providers']['travel-base'].payload.includes(domain),'telemetry payload '+domain);
const aiPayload=d['rule-providers']['travel-base'].payload.map(x=>x.toLowerCase());
function aiDomain(host){
  host=host.toLowerCase();
  return aiPayload.some(p=>p.startsWith('+.')?(host===p.slice(2)||host.endsWith('.'+p.slice(2))):p===host);
}
for (const host of ['o207216.ingest.us.sentry.io','o999999.ingest.us.sentry.io','foo.bar.ingest.us.sentry.io','o207216.ingest.sentry.io','new-host.ingest.sentry.io','api.datadoghq.com','http-intake.logs.us5.datadoghq.com','browser-intake-datadoghq.com','mcp.amplitude.com']) assert.ok(aiDomain(host),'AI telemetry US '+host);
for (const host of ['notingest.us.sentry.io','fakeingest.us.sentry.io','api.datadoghq.com.example','mcp.amplitude.com.example','not-anthropic.com'])
  assert.ok(!aiDomain(host),'telemetry boundary '+host);
assert.equal(d['rule-providers']['travel-ai'].interval,86400);
const gs=Object.fromEntries(d['proxy-groups'].map(g=>[g.name,g]));
const jp='♻️ 自动选择 · 东京', us='♻️ 自动选择 · 美国';
// The US group carries AI, payments and all Google services. Changes to the Tokyo group must leave it exactly as it is.
const probe='https://cp.cloudflare.com/generate_204';
assert.deepEqual(gs[us],{name:us,type:'url-test',proxies:['b','a'],hidden:true,tolerance:30,url:probe,interval:300,timeout:5000,'empty-fallback':'REJECT'});
assert.deepEqual(gs[jp],{name:jp,type:'fallback',proxies:['TOKYO-HY2','TOKYO-TJ'],hidden:true,url:probe,interval:30,timeout:3000,'empty-fallback':'REJECT'});
for (const name of ['🚀 节点选择','🌍 国外媒体','📲 Telegram','💻 GitHub','🍎 苹果服务','Ⓜ️ 微软服务']){
  assert.equal(gs[name].type,'select');
  assert.deepEqual(gs[name].proxies.slice(0,2),[jp,us]);
}
assert.equal(gs['🐟 漏网之鱼'].proxies[0],'🚀 节点选择');
const leaves=name=>gs[name]?gs[name].proxies.flatMap(leaves):[name];
for (const name of ['🤖 AI 服务','🔎 IP 信息','💳 美国支付','🌐 谷歌服务']){
  assert.equal(gs[name].type,'select',name);
  assert.equal(gs[name].proxies[0],us,name);
  assert.deepEqual(gs[name].proxies,[us,'b','a'],name);
  assert.deepEqual([...new Set(leaves(name))],['b','a'],name);
  assert.ok(!gs[name].proxies.includes(jp),name);
}
// First matching domain rule, as the client evaluates them.
function route(host) {
  // Expand only the inline payment list; the downloaded sets are not available here.
  const rules=d.rules.flatMap(r=>r==='RULE-SET,us-payment,💳 美国支付'?d['rule-providers']['us-payment'].payload.map(p=>p+',💳 美国支付'):[r]);
  for (const r of rules) {
    const [type,value,target]=r.split(',');
    if (type==='DOMAIN'&&host===value || type==='DOMAIN-SUFFIX'&&(host===value||host.endsWith('.'+value)) ||
        type==='DOMAIN-REGEX'&&new RegExp(value).test(host)) return target;
  }
}
// Google's own service domains stay in the US-only Google group.
for (const host of ['google.com','www.google.com','mail.google.com','accounts.google.com','www.googleapis.com','daily-cloudcode-pa.googleapis.com',
  'fonts.gstatic.com','www.googleusercontent.com']){
  assert.equal(route(host),'🌐 谷歌服务',host);
  assert.deepEqual([...new Set(leaves(route(host)))],['b','a'],host);
}
// YouTube belongs to foreign media and uses its Japanese default, never the Google US group.
for (const host of ['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','youtu.be','i.ytimg.com',
  'rr1.googlevideo.com','youtubei.googleapis.com']){
  assert.equal(route(host),'🌍 国外媒体',host);
  assert.equal(gs[route(host)].proxies[0],jp,host);
  assert.notEqual(route(host),'🌐 谷歌服务',host);
}
for (const host of ['netflix.com','www.netflix.com','open.spotify.com','www.tiktok.com','www.twitch.tv','www.primevideo.com'])
  assert.equal(route(host),'🌍 国外媒体',host);
assert.equal(route('www.microsoft.com'),'Ⓜ️ 微软服务');
assert.equal(route('github.com'),'💻 GitHub');
assert.equal(route('example.com'),undefined);
for (const host of ['www.apple.com','secure6.store.apple.com','buy.itunes.apple.com','p25-buy.itunes.apple.com','auth.itunes.apple.com',
  'apps.apple.com','amp-api.apps.apple.com','account.apple.com','idmsa.apple.com','reportaproblem.apple.com','www.paypal.com',
  'checkout.stripe.com','m.stripe.network','payments.google.com','www.amazon.com','verify.authorize.net','centinelapi.cardinalcommerce.com'])
  assert.equal(route(host),'💳 美国支付',host);
// Every domain label starting with spacex (spacex.com, spacexsi.com and any subdomain) stays on the account's US line.
for (const host of ['spacex.com','www.spacex.com','api.spacex.com','shop.spacex.com','spacexsi.com','www.spacexsi.com','legal.spacexsi.com','cdn.api.spacexsi.com','spacexnews.example','a.spacexnews.example']) {
  assert.equal(route(host),us,host);
  assert.deepEqual([...new Set(leaves(route(host)))],['b','a'],host);
}
for (const host of ['notspacex.com','myspacexsi.com','xspacex.com','foo-spacex.com','space-x.com','space.com','example.com','foo.notspacexsi.com']) assert.notEqual(route(host),us,host);
assert.equal(d.rules[0],'DOMAIN-REGEX,(^|\\.)spacex,'+us);
assert.ok(d.rules.indexOf('DOMAIN-REGEX,(^|\\.)spacex,'+us)<d.rules.indexOf('RULE-SET,loyalsoldier-reject,'+'🍃 应用净化'));
for (const host of ['iosapps.itunes.apple.com','aod-ssl.itunes.apple.com','hls-svod.itunes.apple.com','swcdn.apple.com','developer.apple.com'])
  assert.equal(route(host),'🍎 苹果服务',host);
for (const host of ['appstoreconnect.apple.com','api.apple-cloudkit.com','notary-submissions-prod.s3-accelerate.amazonaws.com',
  'notary-submissions-prod.s3.us-west-2.amazonaws.com','captive.apple.com'])
  assert.equal(route(host),'DIRECT',host);
for (const set of ['us-payment','meta-paypal','meta-stripe']) {
  const i=d.rules.indexOf('RULE-SET,'+set+',💳 美国支付');
  assert.ok(i>0&&d.rules[i+1]==='RULE-SET,'+set+',REJECT'&&i<d.rules.findIndex(r=>r.startsWith('RULE-SET,loyalsoldier-reject')),set);
}
assert.ok(d.rules.indexOf('PROCESS-NAME,notarytool,DIRECT')<d.rules.indexOf('RULE-SET,ai-process,🤖 AI 服务'));
assert.ok(Object.values(gs).every(g=>g['empty-fallback']==='REJECT'&&!g.proxies.includes('DIRECT')));
assert.ok(d.dns['nameserver-policy']['rule-set:travel-ai'].every(s=>s.endsWith('#🤖 AI 服务')));
for(const host of ['api.ip.sb','ipapi.co','api.ipapi.is','ipwho.is','ip.api.skk.moe','get.geojs.io']){
  assert.ok(d.rules.includes('DOMAIN,'+host+',🔎 IP 信息'));
  assert.ok(d.dns['nameserver-policy'][host].every(s=>s.endsWith('#🔎 IP 信息')));
}
const order=(...keys)=>{
  const indexes=keys.map(key=>d.rules.findIndex(r=>r.startsWith(key)));
  assert.ok(indexes.every((v,i)=>v>=0&&(!i||v>indexes[i-1])),String(indexes));
};
order('IP-CIDR,192.0.2.0/24,REJECT,no-resolve','DOMAIN-SUFFIX,deepseek.com,DIRECT','DOMAIN-SUFFIX,dashscope.aliyuncs.com,DIRECT','RULE-SET,travel-base','RULE-SET,travel-ai','OR,','DOMAIN-SUFFIX,local,','IP-CIDR,10.0.0.0/8,DIRECT',
  'RULE-SET,loyalsoldier-private,DIRECT','RULE-SET,loyalsoldier-lancidr,DIRECT','GEOIP,LAN,DIRECT',
  'RULE-SET,ai-process,🤖 AI 服务','RULE-SET,ai-process,REJECT','DOMAIN,captive.apple.com,DIRECT','DOMAIN-SUFFIX,probes.example,DIRECT','RULE-SET,travel-infra',
  'RULE-SET,loyalsoldier-reject','DOMAIN-SUFFIX,ms,','RULE-SET,travel-cn,','RULE-SET,travel-cn-ip,DIRECT,no-resolve','RULE-SET,meta-github','RULE-SET,meta-microsoft',
  'DOMAIN-SUFFIX,youtube.com,🌍 国外媒体','RULE-SET,meta-category-media','DOMAIN-SUFFIX,google.com,🌐 谷歌服务','RULE-SET,meta-google',
  'RULE-SET,loyalsoldier-proxy','MATCH,');
assert.equal(d['rule-providers']['meta-telegram-ip'].behavior,'ipcidr');
assert.equal(d['rule-providers']['travel-cn'].behavior,'domain');
assert.equal(d['rule-providers']['travel-cn-ip'].behavior,'ipcidr');
assert.ok(d['rule-providers']['travel-cn'].url.endsWith('/geosite/cn.mrs'));
assert.ok(d['rule-providers']['travel-cn-ip'].url.endsWith('/geoip/cn.mrs'));
assert.ok(d.rules.includes('RULE-SET,travel-cn,DIRECT'));
// Unlisted domains are resolved and checked against mainland addresses last.
assert.deepEqual(d.rules.slice(-4),['RULE-SET,loyalsoldier-proxy,🚀 节点选择','RULE-SET,travel-cn-ip,DIRECT',
  'MATCH,🐟 漏网之鱼','MATCH,REJECT']);
// Mainland DNS serves direct traffic only. AI policies must win even if a client sorts the keys.
const mainland=['https://223.5.5.5/dns-query#DIRECT','https://1.12.12.12/dns-query#DIRECT'];
assert.deepEqual(d.dns['direct-nameserver'],mainland);
assert.equal(d.dns['direct-nameserver-follow-policy'],true);
assert.deepEqual(d.dns['nameserver-policy']['rule-set:travel-cn'],mainland);
assert.ok(d.dns.nameserver.every(s=>s.endsWith('#🚀 节点选择')));
for(const keys of [Object.keys(d.dns['nameserver-policy']),Object.keys(d.dns['nameserver-policy']).sort()])
  for(const ai of ['rule-set:travel-ai','rule-set:travel-base'])
    assert.ok(keys.indexOf(ai)>=0&&keys.indexOf(ai)<keys.indexOf('rule-set:travel-cn')&&
      ['+.deepseek.com','+.dashscope.aliyuncs.com'].every(k=>keys.includes(k)&&keys.indexOf(k)<keys.indexOf(ai)));
assert.deepEqual(d.dns['nameserver-policy']['+.deepseek.com'],mainland);
for(const [name,r] of Object.entries(d['rule-providers'])) {
  if(name.startsWith('meta-')||name.startsWith('travel-cn')){
    assert.ok(r.url.startsWith('https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/'));
    assert.equal(r.format,'mrs');
    assert.equal(r.interval,86400);
  }
}
const tcp=parse(profile(source,portal,{...tokyo,tcp:80,udp:0},known));
assert.equal(tcp.proxies.length,3);
assert.equal(tcp.proxies[2].port,80);
assert.equal(tcp.proxies[2]['skip-cert-verify'],false);
assert.equal(JSON.stringify(tcp).includes('TOKYO-HY2'),false);
assert.throws(()=>profile(source,portal,tokyo,null));
assert.throws(()=>profile(source,portal,{},known));
assert.throws(()=>profile('{}',portal,tokyo,known));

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
  SUB_AUTH_DB:{prepare(sql){
    if(sql.includes('travel_meta'))return {first:async()=>record};
    if(sql.includes('egress_jobs'))return {all:async()=>({results:jobs})};
    return {bind(){return {first:async()=>user}}}}}
};
let jobs=[];
const token=await subscriptionToken(user,env.SUB_AUTH_KEY);
const entries=[{id:'alice',host:'192.0.2.1',clash:'/c?isp=alice'},{id:'tx',kind:'tx-direct',clash:'/tx'},{id:'bob',host:'192.0.2.2',clash:'/c?isp=bob'}];
const smart=overlay({fetch:async req=>{
  const u=new URL(req.url);
  if(u.pathname==='/api/me') return Response.json({username:'alice',entries});
  if(u.pathname==='/subscriptions.json') return Response.json(entries);
  if(u.pathname==='/v2'){
    if(u.searchParams.get('isp')!=='bob')return new Response('',{status:403});
    const uris='trojan://BOB-TJ@example.org:443#BOB-TJ\nhysteria2://key@example.org:443#BOB-HY2';
    return new Response(u.searchParams.get('raw')==='1'?uris:btoa(uris));
  }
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
// Applied exits replace the address baked into the base worker. Lines the user cannot see stay hidden.
jobs=[{line:'bob',active:JSON.stringify({ip:'192.0.2.8',protocol:'socks5',port:1080})},{line:'eve',active:JSON.stringify({ip:'192.0.2.9'})}];
for(const path of ['/api/me','/subscriptions.json']){
  const result=await (await request(path)).json();
  assert.deepEqual((Array.isArray(result)?result:result.entries).map(e=>[e.id,e.host]),[['alice','192.0.2.1'],['bob','192.0.2.8']]);
}
jobs=[];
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
const usFallbackEnv={...env,SUB_FALLBACK_US_LINES:'other, alice'};
const tokyoFallbackRules=['xyz','me','cc','pw','top','site','icu'].map(suffix=>'DOMAIN-SUFFIX,'+suffix+','+jp);
for (const query of ['', 'isp=alice&mode=travel&']) {
  const response=await request('/c?'+query+'token='+token,'GET',usFallbackEnv);
  assert.equal(response.status,200);
  const config=parse(await response.text());
  const groups=config['proxy-groups'];
  const fallback=groups.find(group=>group.name==='🐟 漏网之鱼');
  assert.deepEqual(fallback.proxies,[us,'🚀 节点选择',jp]);
  assert.deepEqual(groups.filter(group=>group!==fallback),d['proxy-groups'].filter(group=>group.name!==fallback.name));
  assert.deepEqual(config.rules,[...d.rules.slice(0,-2),...tokyoFallbackRules,...d.rules.slice(-2)]);
}
assert.equal(await (await request('/c?isp=bob&token='+token,'GET',usFallbackEnv)).text(),text);
const head=await request('/c?isp=alice&token='+token,'HEAD');
assert.equal(head.status,200);
assert.equal(await head.text(),'');
assert.equal((await request('/c?isp=alice&mode=us&mode=travel')).status,400);
assert.equal((await request('/c?isp=alice&mode=bad')).status,400);
assert.equal((await request('/c?isp=alice&token='+token,'GET',{...env,SUB_TOKYO_NODES:'{}'})).status,403);
assert.equal((await request('/c?isp=alice')).status,401);
assert.equal((await request('/c?isp=eve&token='+token)).status,403);
const renamed={...env,SUB_LINE_ALIASES:JSON.stringify({bob:'NORTH'})};
const oldLink='/c?isp=bob&token='+token;
const named=await request(oldLink,'GET',renamed);
assert.equal(named.headers.get('Profile-Title'),'NORTH');
assert.equal(named.headers.get('Content-Disposition'),'attachment; filename="north-smart.yaml"');
const namedCfg=parse(await named.text());
assert.deepEqual(namedCfg.proxies.slice(0,2).map(p=>p.name),['NORTH-HY2','NORTH-TJ']);
assert.equal(namedCfg['proxy-groups'].find(g=>g.name===us).proxies.join(),'NORTH-HY2,NORTH-TJ');
assert.equal((await request('/c?isp=north&token='+token,'GET',renamed)).status,403);
const me=await (await request('/api/me','GET',renamed)).json();
assert.equal(me.username,'alice');
assert.equal(me.entries[1].line_label,'NORTH');
assert.equal(me.entries[1].clash,'/c?isp=bob');
for (const raw of [true,false]){
  const res=await request('/v2?isp=bob'+(raw?'&raw=1':''),'GET',renamed);
  const data=await res.text();
  assert.equal(raw?data:atob(data),'trojan://BOB-TJ@example.org:443#NORTH-TJ\nhysteria2://key@example.org:443#NORTH-HY2');
}
assert.equal((await request('/v2?isp=north','GET',renamed)).status,403);
// The base worker lists deleted accounts and does not know the account API.
const deletedDb={prepare:sql=>({all:async()=>{assert.ok(sql.includes('enabled = 0'));return {results:[{username:'gone'}]};}})};
let baseStatus=200;
const usage=overlay({fetch:async()=>baseStatus===200?Response.json({shared:1,accounts:[{username:'alice'},{username:'gone'}],
  account_names:['alice','gone']}):Response.json({error:'no'},{status:baseStatus})});
const usageRequest=()=>usage.fetch(new Request(portal+'/api/admin/usage'),{SUB_AUTH_DB:deletedDb});
assert.deepEqual(await (await usageRequest()).json(),{shared:1,accounts:[{username:'alice'}],account_names:['alice']});
baseStatus=403;
assert.equal((await usageRequest()).status,403);
for(const method of ['GET','POST'])
  assert.equal((await usage.fetch(new Request(portal+'/api/admin/accounts',{method}),{...env,SUB_ADMIN_USERS:'alice'})).status,401);
record=null;
assert.equal((await request(oldLink)).status,503);
console.log('Smart routing, legacy links, ACL delegation, Tokyo TCP fallback and last good snapshot passed.');
