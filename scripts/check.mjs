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
// UI-only rounds must not replace models, scene positioning, camera or render materials.
const original3d = {
 'src/labspace.js':'f7fcc8cbd6c2b0af5de10bec08e4fe4c9fb1f53ec6bd917dca67e8e409400ffb',
 'src/layout-data.js':'d5f595605fd666d562f51665b9816902fecbfbc861a227fcf03a9a46398265de',
 'src/pbr-renderer.js':'cf91b23daebeb08ca301d91d01a98e677ddf671476d0383a6f1374abd9a5b9b3',
 'assets/cad-payloads.js':'17327b81db611ace6fc033fa155eca722b6cff5946c5fe817a0bb8f05d7ae34a',
 'assets/labspace-pbr-r160.js':'ac01055db135ac29c2d1d74b06bc0660d59de27edf3b1322c93cb765c7588f79',
 'assets/THREE-LICENSE.txt':'852e0e8699169bf9f6fdc6bda3e682d078dcbc738b5d33e74df594721bff271d'
};
for (const [name,sha] of Object.entries(original3d)) {
 if (digest(await readFile(new URL(name, root)))!==sha) throw new Error('Protected original R14 file differs: '+name);
}
const blocked=/(?:data:image\/|(?:https?|file):\/\/|[A-Z]:\\|(?:ASIA|AKIA)[A-Z0-9]{16}|课题组|门禁|总装配体--商家版|最新转悬台架)/i;
for (const p of ['index.html','src/labspace.css','src/labspace.js','src/layout-data.js','src/pbr-renderer.js']) {
 if (blocked.test(await read(p))) throw new Error('Unscreened reference in public file: '+p);
}
const html=await read('index.html');
const expectedRuntime=['src/labspace.css','assets/cad-payloads.js','src/layout-data.js','src/labspace.js','assets/labspace-pbr-r160.js'];
const seenRuntime=[];
for (const m of html.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
 if (!m[1].startsWith('./')) throw new Error('Site asset must be relative: '+m[1]);
 const url = new URL(m[1], root), key = url.searchParams.get('v');
 if (!key || key!==digest(await readFile(url)).slice(0,12)) throw new Error('Missing/stale runtime digest: '+m[1]);
 seenRuntime.push(m[1].split('?')[0].slice(2));
}
if (JSON.stringify(seenRuntime)!==JSON.stringify(expectedRuntime) ||
    !/<script defer src="\.\/assets\/cad-payloads\.js\?v=[a-f0-9]{12}"><\/script>/.test(html))
 throw new Error('Original CAD must load on entry before the original renderer, without a click.');
const git=spawnSync('git',['ls-files','-c','-o','-z','--exclude-standard'],{cwd:fileURLToPath(root),encoding:'utf8'});
if (git.status===0) {
 const listed=new Set(git.stdout.split('\0').filter(Boolean));
 for (const p of listed) if (!entries.has(p)) throw new Error('Unexpected Git path: '+p);
 for (const p of entries) if (!listed.has(p)) throw new Error('Missing Git path: '+p);
}
console.log('Release checks passed: '+entries.size+' public files, all runtime digests, protected original R14 rendering, and automatic loading of both CAD models.');
