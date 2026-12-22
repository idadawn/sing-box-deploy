// Extend a trusted, previously verified Pages advanced-mode artifact. Do not
// copy a source checkout or a credentials file into the static directory.
import {build} from '../cloudflare-pages-sub/node_modules/esbuild/lib/main.js';
import {readFileSync,writeFileSync,existsSync,cpSync,mkdirSync,copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
if(process.argv.length!==4) throw Error('Usage: node scripts/build-gateway.mjs BASE_SITE NEW_SITE');
const base=resolve(process.argv[2]), site=resolve(process.argv[3]);
process.umask(0o077);
if(existsSync(site) || !existsSync(join(base,'_worker.js'))) throw Error('Expected an existing protected portal and a new output directory');
const routes=JSON.parse(readFileSync(join(base,'_routes.json'),'utf8'));
if(!routes.include.includes('/*') || routes.exclude.length) throw Error('All requests must pass through the authentication worker');
mkdirSync(site,{recursive:true,mode:0o700});
for(const f of ['portal.html','portal.js','portal.css','inventory.js','inventory.css']){
  copyFileSync(join(root,'subscription-auth',f),join(site,f==='portal.html'?'index.html':f));
}
cpSync(join(base,'rules'),join(site,'rules'),{recursive:true,dereference:false});
writeFileSync(join(site,'_routes.json'),JSON.stringify(routes));
await build({
  bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:join(site,'_worker.js'),
  logLevel:'silent',sourcemap:false,
  stdin:{contents:'import original from '+JSON.stringify(join(base,'_worker.js'))+
    '; import {overlay} from "./gateway/overlay.mjs"; export default overlay(original);',resolveDir:root},
}).catch(()=>{throw Error('Private gateway bundle failed. No sources printed.');});
