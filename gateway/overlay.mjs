import {accountAdmin, deletedAccounts, inventoryAdmin, agentRequest, sessionUser, tokenUser, secure, equal} from '../subscription-auth/auth.mjs';
import {activeExits} from '../subscription-auth/egress-inventory.mjs';
import {aiSnapshot, profile, readRules, refresh} from './travel.mjs';

const fail = status => secure(Response.json({error:'线路不可用'}, {status}));
const personal = entry => entry.id !== 'tx' && entry.kind !== 'tx-direct';
const validLine = name => /^[a-z0-9][a-z0-9_-]{0,31}$/.test(name) && name !== 'tx';

// Aliases are presentation only. Authentication, billing and route changes use the original ID.
function lineLabel(env, id) {
  if (!env.SUB_LINE_ALIASES || !id) return null;
  const aliases=JSON.parse(env.SUB_LINE_ALIASES);
  const value=Object.hasOwn(aliases,id) && aliases[id];
  return typeof value==='string' && /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(value) && value!=='TOKYO' ? value : null;
}

async function nodeSubscription(base, request, url, env) {
  if (!base.ok || !env.SUB_LINE_ALIASES) return base;
  const label=lineLabel(env,url.searchParams.get('isp'));
  const headers=new Headers(base.headers);
  if (label) {
    headers.set('Profile-Title',label);
    headers.set('Content-Disposition','attachment; filename="'+label+'"');
  }
  for (const k of ['Content-Length','Content-Encoding','ETag']) headers.delete(k);
  if (request.method==='HEAD') return secure(new Response(null,{headers}));
  const raw=url.searchParams.get('raw')==='1', body=await base.text();
  // Only replace URI fragments. Leave credentials, servers and query strings byte-for-byte intact.
  const list=(raw?body:atob(body)).replace(/#([A-Z0-9_-]+)-(TJ|HY2)$/gm,(fragment,id,protocol)=>{
    const name=lineLabel(env,id.toLowerCase());
    return name ? '#'+name+'-'+protocol : fragment;
  });
  return secure(new Response(raw?list:btoa(list),{headers}));
}

// Older clients may omit the ISP or retain a previous mode in their saved URL.
// Resolve an omitted ISP from the signed-in account, never the first admin-visible line.
function defaultLine(user) {
  const lines = JSON.parse(user.scopes).filter(validLine);
  if (lines.includes(user.username)) return user.username;
  return lines.length === 1 ? lines[0] : null;
}

export function overlay(original) {
  return {
    async fetch(request,env,ctx) {
      const url=new URL(request.url), path=url.pathname;
      try {
        // Older base workers serve inventory files with a four-hour public cache lifetime.
        if (path==='/inventory.js' || path==='/inventory.css') return secure(await original.fetch(request,env,ctx));
        if (path==='/api/admin/egress-routes' || path==='/api/admin/egress-inventory') return inventoryAdmin(request,env);
        if (path==='/api/admin/accounts') return accountAdmin(request,env);
        if (path==='/api/admin/usage' && request.method==='GET') {
          // Older base workers list every row, including deleted accounts.
          const result=await original.fetch(request,env,ctx);
          if (!result.ok) return result;
          const data=await result.json(), deleted=await deletedAccounts(env.SUB_AUTH_DB);
          return secure(Response.json({...data,accounts:data.accounts.filter(a=>!deleted.has(a.username)),
            account_names:data.account_names.filter(name=>!deleted.has(name))}));
        }
        if (path==='/api/agent/egress') return agentRequest(request,env);
        if (path==='/api/agent/meta') {
          if (request.method!=='POST' || url.search || request.headers.has('Cookie') ||
              !env.SUB_EGRESS_KEY || env.SUB_EGRESS_KEY.length<43 ||
              !equal(request.headers.get('Authorization')||'', 'Bearer '+env.SUB_EGRESS_KEY)) return fail(401);
          const size=Number(request.headers.get('Content-Length'));
          if (!Number.isInteger(size) || size<1 || size>1048576) return fail(413);
          return secure(Response.json(await refresh(env.SUB_AUTH_DB,await request.json())));
        }
        if (path==='/rules/travel-ai.txt') return readRules(env.SUB_AUTH_DB);
        if (path==='/tx' || path==='/tx-v2') return fail(410);
        if ((path==='/api/me' || path==='/subscriptions.json') && request.method==='GET') {
          const result=await original.fetch(request,env,ctx);
          if (!result.ok) return result;
          const data=await result.json();
          const entries=Array.isArray(data) ? data : data.entries;
          // The base worker only knows the exit each line had when it was built.
          const exits=await activeExits(env.SUB_AUTH_DB);
          const lines=entries.filter(personal).map(entry=>{
            const label=lineLabel(env,entry.id), host=exits.get(entry.id);
            return {...entry,...(host ? {host} : {}),routing:'smart',...(label ? {line_label:label} : {})};
          });
          return secure(Response.json(Array.isArray(data) ? lines : {...data,entries:lines}));
        }
        if (path==='/v2' && env.SUB_LINE_ALIASES)
          return await nodeSubscription(await original.fetch(request,env,ctx),request,url,env);
        if (path!=='/c') return original.fetch(request,env,ctx);
        const modes=url.searchParams.getAll('mode'), lines=url.searchParams.getAll('isp');
        if (modes.length>1 || modes.some(m=>!['travel','us','us-ai','smart'].includes(m)) ||
            lines.length>1 || lines.some(id=>!validLine(id)) || !['GET','HEAD'].includes(request.method)) return fail(400);
        url.searchParams.delete('mode');
        const token=url.searchParams.get('token')||request.headers.get('Authorization')?.slice(7);
        const identify=()=>token ? tokenUser(token,env.SUB_AUTH_DB,env.SUB_AUTH_KEY) : sessionUser(request,env.SUB_AUTH_DB);
        let user;
        if (!lines.length) {
          user=await identify();
          if (!user) return fail(401);
          const line=defaultLine(user);
          if (!line) return fail(400);
          url.searchParams.set('isp',line);
        }
        // The original gateway still checks the token, per-line ACL, credentials and billing.
        const base = await original.fetch(new Request(url, {method:'GET',headers:request.headers}),env,ctx);
        if (!base.ok) return base;
        user ??= await identify();
        if (!user) return fail(401);
        const nodes=JSON.parse(env.SUB_TOKYO_NODES||'{}');
        if (!Object.hasOwn(nodes,user.username)) return fail(403);
        const id=url.searchParams.get('isp'), label=lineLabel(env,id);
        const snapshot=await aiSnapshot(env.SUB_AUTH_DB);
        if (!snapshot) return fail(503);
        const fallbackUS=(env.SUB_FALLBACK_US_LINES||'').trim().split(/\s*,\s*/).includes(id);
        const output=profile(await base.text(),url.origin,nodes[user.username],snapshot,label,fallbackUS);
        const headers=new Headers(base.headers);
        for (const k of ['Content-Length','Content-Encoding','ETag']) headers.delete(k);
        if (label) headers.set('Profile-Title',label);
        headers.set('Content-Disposition','attachment; filename="'+(label||id).toLowerCase()+'-smart.yaml"');
        headers.set('Profile-Update-Interval','12');
        return secure(new Response(request.method==='HEAD'?null:output,{headers}));
      } catch {
        return fail(503);
      }
    }
  };
}
