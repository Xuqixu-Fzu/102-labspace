import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const read = p => readFile(new URL(p, root), 'utf8');
const entries = new Set(['.gitignore','.nojekyll','README.md','index.html','package.json','package-lock.json',
  'src/index.template.html','src/labspace.css','src/labspace.js','src/layout-data.js','src/pbr-renderer.js',
  'assets/cad-payloads.js','assets/labspace-pbr-r160.js','assets/THREE-LICENSE.txt','scripts/build.mjs','scripts/build-pbr.mjs','scripts/check.mjs','scripts/test-browser.mjs','docs/publication.md']);
for (const p of entries) await access(new URL(p, root));
const asset=await read('assets/cad-payloads.js');
for (const [name,sha] of Object.entries({
 steering:'77277900d24c05abcc7a952b2e1090217399cb932c393098b1f489ca45768275',
 suspension:'626bfd2c3052f53dc812829d53b0aa817b86960649438840d3c33b12bf7b3309'})) {
 const b64=asset.match(new RegExp('"'+name+'":"([A-Za-z0-9+/=]+)"'))?.[1];
 if (!b64 || createHash('sha256').update(Buffer.from(b64,'base64')).digest('hex')!==sha)
   throw new Error('Unreviewed CAD payload: '+name);
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const licenseSha='852e0e8699169bf9f6fdc6bda3e682d078dcbc738b5d33e74df594721bff271d';
if (digest(await readFile(new URL('assets/THREE-LICENSE.txt', root)))!==licenseSha)
 throw new Error('Unexpected Three.js license text');
const blocked=/(?:data:image\/|(?:https?|file):\/\/|[A-Z]:\\|(?:ASIA|AKIA)[A-Z0-9]{16}|课题组|门禁|总装配体--商家版|最新转悬台架)/i;
for (const p of ['index.html','src/labspace.css','src/labspace.js','src/layout-data.js','src/pbr-renderer.js']) {
 if (blocked.test(await read(p))) throw new Error('Unscreened reference in public file: '+p);
}
const expectedRuntime=new Map([
 ['src/labspace.css','href'],
 ['src/layout-data.js','src'],
 ['src/labspace.js','src'],
 ['assets/labspace-pbr-r160.js','src'],
 ['assets/cad-payloads.js','data-src']
]);
const seenRuntime=new Set();
for (const [, attribute, ref] of (await read('index.html')).matchAll(/(?:^|\s)(data-src|src|href)="([^"]+)"/g)) {
 const match=ref.match(/^\.\/([a-zA-Z0-9./-]+)\?v=([a-f0-9]{12})$/);
 if (!match) throw new Error('Runtime asset must be relative with a 12-character digest: '+ref);
 const [, path, key] = match;
 if (expectedRuntime.get(path)!==attribute || seenRuntime.has(path)) throw new Error('Unexpected runtime path or attribute: '+attribute+'='+ref);
 seenRuntime.add(path);
 if (key!==digest(await readFile(new URL(path,root))).slice(0,12)) throw new Error('Missing/stale runtime digest: '+ref);
}
for (const path of expectedRuntime.keys()) if (!seenRuntime.has(path)) throw new Error('Missing runtime asset: '+path);
const git=spawnSync('git',['ls-files','-c','-o','-z','--exclude-standard'],{cwd:fileURLToPath(root),encoding:'utf8'});
if (git.status===0) {
 const listed=new Set(git.stdout.split('\0').filter(Boolean));
 for (const p of listed) if (!entries.has(p)) throw new Error('Unexpected Git path: '+p);
 for (const p of entries) if (!listed.has(p)) throw new Error('Missing Git path: '+p);
}
console.log('Release checks passed: '+entries.size+' public files, all runtime digests, Three r160 license, and 2 unchanged CAD fingerprints.');
