import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const home = new URL('../', import.meta.url);
const at = name => new URL(name, home);
const parts = [
  ['assets/labspace-pbr-r160.js', (await build({
    absWorkingDir: fileURLToPath(home),
    entryPoints:['src/pbr-renderer.js'],
    bundle:true, write:false, minify:true,
    platform:'browser', format:'iife', target:'es2020', legalComments:'none',
    banner:{js:'/* LABSPACE R14 PBR · Three.js r160 (MIT); see THREE-LICENSE.txt. Generated: npm run build:pbr. */'}
  })).outputFiles[0].contents],
  ['assets/THREE-LICENSE.txt', await readFile(at('node_modules/three/LICENSE'))]
];
for (const [dest, bytes] of parts) {
  if (process.argv.includes('--check')) {
    if (!(await readFile(at(dest))).equals(Buffer.from(bytes))) throw new Error('PBR bundle or license is stale: '+dest);
  } else await writeFile(at(dest),bytes);
}
console.log('Three r160 classic bundle + MIT notice verified.');
