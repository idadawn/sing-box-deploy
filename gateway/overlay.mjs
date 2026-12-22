import {inventoryAdmin, agentRequest, sessionUser, tokenUser, secure, equal} from '../subscription-auth/auth.mjs';
import {profile, readRules, refresh} from './travel.mjs';

const fail = status => secure(Response.json({error:'线路不可用'}, {status}));
export function overlay(original) {
  return {
    async fetch(request,env,ctx) {
      const url=new URL(request.url), path=url.pathname;
      try {
        // Older base workers serve inventory files with a four-hour public cache lifetime.
        if (path==='/inventory.js' || path==='/inventory.css') return secure(await original.fetch(request,env,ctx));
        if (path==='/api/admin/egress-routes' || path==='/api/admin/egress-inventory') return inventoryAdmin(request,env);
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
        if (path==='/api/me' && request.method==='GET') {
          const result=await original.fetch(request,env,ctx);
          if (!result.ok) return result;
          const data=await result.json();
          const nodes=JSON.parse(env.SUB_TOKYO_NODES||'{}');
          if (Object.hasOwn(nodes,data.username)) {
            for (const e of data.entries) if (e.id!=='tx' && e.kind!=='tx-direct' && e.clash) e.travel=true;
          }
          return secure(Response.json(data));
        }
        if (path!=='/c' || !url.searchParams.has('mode')) return original.fetch(request,env,ctx);
        if (url.searchParams.getAll('mode').length!==1 || url.searchParams.getAll('isp').length!==1 ||
          !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(url.searchParams.get('isp')) || url.searchParams.get('isp')==='tx') return fail(400);
        const mode=url.searchParams.get('mode');
        if (!['travel','us','us-ai'].includes(mode) || !['GET','HEAD'].includes(request.method)) return fail(400);
        url.searchParams.delete('mode');
        // Always delegate the original scope, token, account and billing checks.
        const base = await original.fetch(new Request(url, {method:'GET',headers:request.headers}),env,ctx);
        if (!base.ok) return base;
        const token=url.searchParams.get('token')||request.headers.get('Authorization')?.slice(7);
        const user=token ? await tokenUser(token,env.SUB_AUTH_DB,env.SUB_AUTH_KEY) : await sessionUser(request,env.SUB_AUTH_DB);
        if (!user) return fail(401);
        const nodes=JSON.parse(env.SUB_TOKYO_NODES||'{}');
        if (!Object.hasOwn(nodes,user.username)) return fail(403);
        const output=profile(await base.text(),mode,url.origin,nodes[user.username]);
        const headers=new Headers(base.headers);
        for (const k of ['Content-Length','Content-Encoding','ETag']) headers.delete(k);
        headers.set('Content-Disposition','attachment; filename="'+url.searchParams.get('isp')+'-'+mode+'.yaml"');
        headers.set('Profile-Update-Interval','12');
        return secure(new Response(request.method==='HEAD'?null:output,{headers}));
      } catch {
        return fail(503);
      }
    }
  };
}
