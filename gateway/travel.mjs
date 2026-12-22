import { parse, stringify } from '../cloudflare-pages-sub/node_modules/yaml/browser/index.js';
import { ai, categories, infra } from './domains.mjs';

// The gateway fetches all eight lists from a single immutable GitHub revision.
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
  if (!lists[0].includes('+.anthropic.com') || !lists[1].includes('+.openai.com') ||
      payload.some(x=>['+.google.com','+.googleapis.com','+.youtube.com','+.googlevideo.com','+.github.com','+.cloudflare.com'].includes(x)) ||
      payload.length < 80 || payload.length > 5000) throw Error('Incomplete rules');
  const updated = Math.floor(Date.now()/1000);
  await db.prepare('INSERT INTO travel_meta(id,commit_id,updated,payload) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET commit_id=excluded.commit_id,updated=excluded.updated,payload=excluded.payload')
    .bind(commit,updated,JSON.stringify(payload)).run();
  return {updated, commit, count:payload.length};
}

export async function readRules(db) {
  const snapshot = await db.prepare('SELECT payload, commit_id FROM travel_meta WHERE id=1').first();
  if (!snapshot) return new Response('Rules not ready', {status:503});
  return new Response(JSON.parse(snapshot.payload).join('\n')+'\n', {headers:{
    'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'public, max-age=300',
    'X-Rule-Revision':snapshot.commit_id, 'X-Content-Type-Options':'nosniff'
  }});
}

export function profile(text, mode, origin, tokyo) {
  if (!['travel','us','us-ai'].includes(mode)) throw Error('Mode');
  const cfg = parse(text, {maxAliasCount:50});
  const la = cfg.proxies;
  if (cfg.mode !== 'rule' || la?.length !== 2 || !['hysteria2','trojan'].every(t=>la.some(p=>p.type===t))) {
    throw Error('Select exactly one ISP');
  }
  const home = mode === 'us', abroad = mode === 'travel';
  const personal = home ? 'DIRECT' : 'US-AI', normal = abroad ? 'JP-DEFAULT' : 'DIRECT';
  const group = (name, nodes) => ({name, type:'fallback', proxies:nodes,
    url:'https://cp.cloudflare.com/generate_204', interval:300, timeout:5000, 'empty-fallback':'REJECT'});
  const nodes = la.slice().sort((a,b)=>a.type===b.type?0:a.type==='hysteria2'?-1:1);
  const groups = home ? [] : [group(personal,nodes.map(n=>n.name))];
  cfg.proxies = home ? [] : nodes;
  if (abroad) {
    if (!tokyo || !tokyo.host || !tokyo.hy2 || !tokyo.trojan || !tokyo.obfs) throw Error('Tokyo unavailable');
    const common={server:tokyo.address || tokyo.host, sni:tokyo.host, udp:true,'skip-cert-verify':false};
    const jp=[];
    if (tokyo.udp !== 0) jp.push({...common,name:'TOKYO-HY2',type:'hysteria2',port:tokyo.udp||443,password:tokyo.hy2,obfs:'salamander','obfs-password':tokyo.obfs,alpn:['h3']});
    jp.push({...common,name:'TOKYO-TJ',type:'trojan',port:tokyo.tcp||443,password:tokyo.trojan,alpn:['http/1.1']});
    cfg.proxies.push(...jp);
    groups.push(group(normal,jp.map(n=>n.name)));
    if (Array.isArray(cfg.dns['fake-ip-filter']) && !cfg.dns['fake-ip-filter'].includes(tokyo.host)) cfg.dns['fake-ip-filter'].push(tokyo.host);
  }
  cfg['proxy-groups']=groups;
  const original=cfg['rule-providers'], providers={};
  for (const name of ['loyalsoldier-private','loyalsoldier-lancidr','loyalsoldier-reject']) {
    if (!original[name]) throw Error('Missing local rule set');
    providers[name]={...original[name],proxy:normal};
  }
  providers['travel-infra']={type:'inline',behavior:'classical',payload:infra.map(n=>'PROCESS-NAME,'+n)};
  providers['travel-ai']={type:'http',behavior:'domain',format:'text',interval:86400,
    url:origin+'/rules/travel-ai.txt',path:'./ruleset/travel/ai.txt',proxy:normal};
  providers['travel-base']={type:'inline',behavior:'domain',payload:ai};
  cfg['rule-providers']=providers;
  const priority=cfg.rules.filter(r=> !/^(MATCH|FINAL|GEOIP|RULE-SET),/.test(r) && /,(DIRECT|REJECT)(,no-resolve)?$/.test(r));
  const services=['RULE-SET,travel-base','RULE-SET,travel-ai'];
  cfg.rules=[...priority,'RULE-SET,loyalsoldier-private,DIRECT','RULE-SET,loyalsoldier-lancidr,DIRECT,no-resolve',
    ...services.map(s=>s+','+personal), 'OR,('+services.map(s=>'('+s+')').join(',')+'),REJECT',
    'RULE-SET,travel-infra,DIRECT','RULE-SET,loyalsoldier-reject,REJECT','GEOIP,LAN,DIRECT',
    'MATCH,'+normal,'MATCH,REJECT'];
  const policy=cfg.dns['nameserver-policy'];
  for (const k of Object.keys(policy)) {
    if (k.startsWith('geosite:cn') || k.startsWith('+.paypal')) delete policy[k];
  }
  const resolve = key=> key==='DIRECT'? ['system'] : ['https://1.1.1.1/dns-query#'+key,'https://8.8.8.8/dns-query#'+key];
  policy['rule-set:loyalsoldier-private']=['system'];
  policy['geosite:private']=['system'];
  for (const key of ['travel-base','travel-ai']) policy['rule-set:'+key]=resolve(personal);
  cfg.dns['proxy-server-nameserver']=['system'];
  cfg.dns.nameserver=resolve(normal);
  cfg.dns.fallback=[];
  cfg.dns['respect-rules']=true;
  return stringify(cfg,{lineWidth:0,aliasDuplicateObjects:false});
}
