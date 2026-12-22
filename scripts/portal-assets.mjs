import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Keep the allowlisted paths in both Pages builds. A changed file must get
// a fresh URL even if the browser still has the previous deployment cached.
export function writePortalAssets(directory) {
  const source = new URL('../subscription-auth/', import.meta.url);
  let html = readFileSync(new URL('portal.html', source), 'utf8');
  for (const name of ['portal.css', 'inventory.css', 'portal.js', 'inventory.js']) {
    const bytes = readFileSync(new URL(name, source));
    const version = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    const reference = '"/' + name + '"';
    if (!html.includes(reference)) throw new Error('Missing portal reference to ' + name);
    html = html.replaceAll(reference, '"/' + name + '?v=' + version + '"');
    writeFileSync(join(directory, name), bytes);
  }
  writeFileSync(join(directory, 'index.html'), html);
}
