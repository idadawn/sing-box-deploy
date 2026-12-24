import { parse, stringify } from '../cloudflare-pages-sub/node_modules/yaml/browser/index.js';
import { ai, aiProcesses, appleMedia, categories, infra, ipChecks, mainlandAI, notarization, usPayment } from './domains.mjs';

// The gateway fetches all lists from a single immutable GitHub revision.
// Validate the entire upload before replacing the last known good D1 row.
export async function refresh(db, {commit, sources}) {
  if (typeof commit!=='string' || !/^[0-9a-f]{40}$/.test(commit)) throw Error('Invalid commit');
  const lists = categories.map(name => {
    const text = sources[name];
    if (typeof text !== 'string' || !text.trim()) throw Error('Missing source');
    const rows = text.trim().split(/\r?\n/);
    if (!rows.length || text.length>128000 || rows.some(row => row.length > 255 ||
      !/^(?:\+\.)?(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(row))) throw Error('Malformed list');
    return rows;
  });
  const payload = [...new Set([...ai, ...lists.flat()])].sort();
  const byName = Object.fromEntries(categories.map((name,i)=>[name,lists[i]]));
  if (!byName.anthropic.includes('+.anthropic.com') || !byName.openai.includes('+.openai.com') ||
      !byName['category-ai-!cn'].includes('+.huggingface.co') ||
      payload.some(x=>['google.com','googleapis.com','youtube.com','googlevideo.com','github.com','cloudflare.com'].includes(x.toLowerCase().replace(/^\+\./,''))) ||
      payload.length < 80 || payload.length > 5000) throw Error('Incomplete rules');
  const updated = Math.floor(Date.now()/1000);
  await db.prepare('INSERT INTO travel_meta(id,commit_id,updated,payload) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET commit_id=excluded.commit_id,updated=excluded.updated,payload=excluded.payload')
    .bind(commit,updated,JSON.stringify(payload)).run();
  return {updated, commit, count:payload.length};
}

export async function aiSnapshot(db) {
  const snapshot = await db.prepare('SELECT payload, commit_id FROM travel_meta WHERE id=1').first();
  if (!snapshot) return null;
  const domains = JSON.parse(snapshot.payload);
  if (!Array.isArray(domains) || domains.length < 80 || domains.length > 5000 ||
      !domains.includes('+.openai.com') || !domains.includes('+.anthropic.com')) return null;
  return {domains, commit:snapshot.commit_id};
}

export async function readRules(db) {
  const snapshot = await aiSnapshot(db);
  if (!snapshot) return new Response('Rules not ready', {status:503});
  return new Response(snapshot.domains.join('\n')+'\n', {headers:{
    'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'public, max-age=300',
    'X-Rule-Revision':snapshot.commit, 'X-Content-Type-Options':'nosniff'
  }});
}

const personal = '🤖 AI 服务', normal = '🚀 节点选择', ipInfo = '🔎 IP 信息';
const autoUS = '♻️ 自动选择 · 美国', autoJP = '♻️ 自动选择 · 东京';
const cleanup = '🍃 应用净化', other = '🐟 漏网之鱼';
const telegram = '📲 Telegram', apple = '🍎 苹果服务', payment = '💳 美国支付';
const tokyoFallbackSuffixes = ['xyz','me','cc','pw','top','site','icu'];
// Any domain label starting with "spacex" (spacex.com, spacexsi.com, their subdomains) uses the account's own US line.
// The Tokyo shared egress is blocked by Cloudflare for this site.
const usDomainPattern = String.raw`(^|\.)spacex`;
// AliDNS and DNSPod by address, so they need no bootstrap lookup.
const mainlandDNS = ['https://223.5.5.5/dns-query#DIRECT','https://1.12.12.12/dns-query#DIRECT'];

// Specific services precede their parent lists (GitHub in Microsoft, YouTube in Google).
// YouTube belongs to foreign media (Tokyo by default), not the US-only Google group. Keep its
// explicit domains and the media lists ahead of meta-google so Google's list cannot capture them.
// Common suffixes also work during a cold start with no downloaded media rules yet.
const googleDomains = ['google.com','googleapis.com','gstatic.com','googleusercontent.com'];
const youtubeDomains = ['youtube.com','youtube-nocookie.com','youtu.be','ytimg.com','googlevideo.com','youtubei.googleapis.com'];
const services = [
  [telegram, ['telegram'], ['telegram.org','telegram.me','t.me','telegram-cdn.org']],
  ['💻 GitHub', ['github'], ['github.com','githubusercontent.com','githubassets.com','ghcr.io']],
  [apple, ['apple'], ['apple.com','icloud.com','apple-dns.net']],
  ['Ⓜ️ 微软服务', ['microsoft'], ['microsoft.com','microsoftonline.com','live.com','office.com','bing.com']],
  ['🌍 国外媒体', ['category-entertainment','category-media'],
    [...youtubeDomains,'netflix.com','nflxvideo.net','disneyplus.com','spotify.com','twitch.tv','tiktok.com','primevideo.com']],
  ['🌐 谷歌服务', ['google'], googleDomains]
];

function auto(name, proxies) {
  return {name, type:'url-test', proxies, hidden:true, tolerance:30,
    url:'https://cp.cloudflare.com/generate_204', interval:300, timeout:5000, 'empty-fallback':'REJECT'};
}

// Prefer the first node and use the next one only while it fails. Dead UDP paths are found by
// the periodic check, not by failed connections, so check often. Ignores small latency differences.
function ordered(name, proxies) {
  return {name, type:'fallback', proxies, hidden:true,
    url:'https://cp.cloudflare.com/generate_204', interval:30, timeout:3000, 'empty-fallback':'REJECT'};
}

function select(name, proxies) {
  return {name, type:'select', proxies, 'empty-fallback':'REJECT'};
}

function groups(la, jp, fallbackUS) {
  const us = la.map(n=>n.name), tokyo = jp.map(n=>n.name);
  const options = [autoJP, autoUS, ...tokyo, ...us];
  const locked = [autoUS, ...us];
  const lockedServices = new Set(['🌐 谷歌服务']);
  return [
    select(normal, options), select(personal, locked),
    ...services.map(([name])=>select(name, lockedServices.has(name)?locked:options)),
    select(payment, locked), select(ipInfo, locked), select(cleanup, ['REJECT',autoJP,autoUS]),
    select(other, fallbackUS ? [autoUS,normal,autoJP] : [normal,autoJP,autoUS]),
    auto(autoUS, us), ordered(autoJP, tokyo)
  ];
}

function metaRule(name, network=false) {
  const path = (network?'geoip/':'geosite/') + name + '.mrs';
  return {type:'http', behavior:network?'ipcidr':'domain', format:'mrs', interval:86400,
    url:'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/'+path,
    path:'./ruleset/travel/'+path, proxy:autoJP};
}

export function profile(text, origin, tokyo, snapshot, label, fallbackUS = false) {
  const cfg = parse(text, {maxAliasCount:50});
  const la = cfg.proxies;
  if (cfg.mode !== 'rule' || la?.length !== 2 || !['hysteria2','trojan'].every(t=>la.some(p=>p.type===t))) {
    throw Error('Select exactly one ISP');
  }
  if (!snapshot?.domains?.length) throw Error('Missing AI snapshot');
  const nodes = la.slice().sort((a,b)=>a.type===b.type?0:a.type==='hysteria2'?-1:1);
  if (label) for (const node of nodes) node.name=label+(node.type==='trojan'?'-TJ':'-HY2');
  if (!tokyo || !tokyo.host || !tokyo.hy2 || !tokyo.trojan || !tokyo.obfs) throw Error('Tokyo unavailable');
  const common={server:tokyo.address || tokyo.host, sni:tokyo.host, udp:true,'skip-cert-verify':false};
  const jp=[];
  if (tokyo.udp !== 0) jp.push({...common,name:'TOKYO-HY2',type:'hysteria2',port:tokyo.udp||443,password:tokyo.hy2,obfs:'salamander','obfs-password':tokyo.obfs,alpn:['h3']});
  jp.push({...common,name:'TOKYO-TJ',type:'trojan',port:tokyo.tcp||443,password:tokyo.trojan,alpn:['http/1.1']});
  cfg.proxies = [...nodes, ...jp];
  cfg['find-process-mode']='always';
  if (Array.isArray(cfg.dns['fake-ip-filter']) && !cfg.dns['fake-ip-filter'].includes(tokyo.host)) cfg.dns['fake-ip-filter'].push(tokyo.host);
  cfg['proxy-groups']=groups(nodes, jp, fallbackUS);
  const original=cfg['rule-providers'], providers={};
  for (const name of ['loyalsoldier-private','loyalsoldier-lancidr','loyalsoldier-reject','loyalsoldier-proxy']) {
    if (!original[name]) throw Error('Missing local rule set');
    providers[name]={...original[name],proxy:autoJP};
  }
  providers['travel-infra']={type:'inline',behavior:'classical',payload:infra.map(n=>'PROCESS-NAME,'+n)};
  providers['ai-process']={type:'inline',behavior:'classical',payload:aiProcesses};
  providers['travel-ai']={type:'http',behavior:'domain',format:'text',interval:86400,
    url:origin+'/rules/travel-ai.txt',path:'./ruleset/travel/ai.txt',proxy:autoJP};
  // Keep the last validated daily snapshot in the profile, even on a new device without a cache.
  providers['travel-base']={type:'inline',behavior:'domain',payload:[...new Set([...ai,...snapshot.domains])]};
  providers['us-payment']={type:'inline',behavior:'classical',payload:usPayment};
  for (const list of ['paypal','stripe']) providers['meta-'+list]=metaRule(list);
  // Mainland sites must not take an overseas exit. Clash Verge sorts DNS policy keys, so
  // the name must stay after travel-ai and travel-base: some AI domains are in both lists.
  providers['travel-cn']=metaRule('cn');
  providers['travel-cn-ip']=metaRule('cn',true);
  const split=[];
  for (const [name,lists,domains] of services) {
    for (const domain of domains) split.push('DOMAIN-SUFFIX,'+domain+','+name);
    for (const list of lists) {
      providers['meta-'+list]=metaRule(list);
      split.push('RULE-SET,meta-'+list+','+name);
    }
  }
  providers['meta-telegram-ip']=metaRule('telegram',true);
  split.push('RULE-SET,meta-telegram-ip,'+telegram+',no-resolve');
  cfg['rule-providers']=providers;
  const priority=cfg.rules.filter(r=> !/^(MATCH|FINAL|GEOIP),/.test(r) && !r.includes('RULE-SET,') && /,(DIRECT|REJECT)(,no-resolve)?$/.test(r));
  const locked=['RULE-SET,travel-base','RULE-SET,travel-ai'];
  const direct=priority.filter(r=>/,DIRECT(,no-resolve)?$/.test(r));
  // Keep explicit intranet routes ahead of process detection, including custom VPN CIDRs.
  const intranet=/^(IP-CIDR6?,|DOMAIN(-SUFFIX)?,([^,]+\.)?(lan|local|localhost),)/i;
  cfg.rules=[
    // Keep these domains on the US line even if a generic reject or direct rule would match.
    'DOMAIN-REGEX,'+usDomainPattern+','+autoUS,
    ...priority.filter(r=>/,REJECT(,no-resolve)?$/.test(r)),
    // Ahead of the AI rules: coding agents run notarytool and call these APIs too.
    ...notarization.map(r=>r+',DIRECT'),
    ...mainlandAI.map(d=>'DOMAIN-SUFFIX,'+d+',DIRECT'),
    ...locked.map(s=>s+','+personal), 'OR,('+locked.map(s=>'('+s+')').join(',')+'),REJECT',
    ...ipChecks.map(host=>'DOMAIN,'+host+','+ipInfo),
    ...direct.filter(r=>intranet.test(r)),
    'RULE-SET,loyalsoldier-private,DIRECT','RULE-SET,loyalsoldier-lancidr,DIRECT,no-resolve',
    'GEOIP,LAN,DIRECT,no-resolve',
    // A matching app must never fall through to a media or default policy, even for unsupported UDP.
    'RULE-SET,ai-process,'+personal, 'RULE-SET,ai-process,REJECT',
    ...direct.filter(r=>!intranet.test(r)),
    'RULE-SET,travel-infra,DIRECT',
    // Ahead of the ad list, which blocks some payment hosts. Like AI, payments never fall through.
    appleMedia+','+apple, ...['us-payment','meta-paypal','meta-stripe'].flatMap(s=>['RULE-SET,'+s+','+payment,'RULE-SET,'+s+',REJECT']),
    'RULE-SET,loyalsoldier-reject,'+cleanup,
    // Before the services: their lists also contain mainland domains (Apple, Microsoft, Google).
    // Upstream lists the whole .ms suffix as mainland; it is mostly Microsoft short links.
    'DOMAIN-SUFFIX,ms,Ⓜ️ 微软服务',
    'RULE-SET,travel-cn,DIRECT','RULE-SET,travel-cn-ip,DIRECT,no-resolve',
    ...split, 'RULE-SET,loyalsoldier-proxy,'+normal,
    // Resolve only what no list knows, so unlisted mainland sites are still found by address.
    'RULE-SET,travel-cn-ip,DIRECT',
    ...(fallbackUS ? tokyoFallbackSuffixes.map(suffix=>'DOMAIN-SUFFIX,'+suffix+','+autoJP) : []),
    'MATCH,'+other,'MATCH,REJECT'];
  const policy=cfg.dns['nameserver-policy'];
  for (const k of Object.keys(policy)) {
    if (k.startsWith('geosite:cn') || k.startsWith('+.paypal')) delete policy[k];
  }
  const resolve = key=> ['https://1.1.1.1/dns-query#'+key,'https://8.8.8.8/dns-query#'+key];
  policy['rule-set:loyalsoldier-private']=['system'];
  policy['geosite:private']=['system'];
  // Policies match in order; these come before the AI rule sets.
  for (const d of mainlandAI) policy['+.'+d]=[...mainlandDNS];
  for (const key of ['travel-base','travel-ai']) policy['rule-set:'+key]=resolve(personal);
  for (const host of ipChecks) policy[host]=resolve(ipInfo);
  // Direct traffic needs mainland answers; the Tokyo resolver returns overseas CDN addresses.
  policy['rule-set:travel-cn']=[...mainlandDNS];
  cfg.dns['direct-nameserver']=[...mainlandDNS];
  cfg.dns['direct-nameserver-follow-policy']=true;
  cfg.dns['proxy-server-nameserver']=['system'];
  cfg.dns.nameserver=resolve(normal);
  cfg.dns.fallback=[];
  cfg.dns['respect-rules']=true;
  return stringify(cfg,{lineWidth:0,aliasDuplicateObjects:false});
}
