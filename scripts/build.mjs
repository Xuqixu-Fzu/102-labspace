import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);
const source = new URL('src/index.template.html', root);
const target = new URL('index.html', root);
const runtime = ['src/labspace.css','assets/lab102-team-brand.png','assets/cad-payloads.js','src/layout-data.js','src/boxes.js','movement-assets/deployment-config.js','assets/honour-photo-atlas.js','src/labspace.js','assets/labspace-pbr-r160.js'];
let body = (await readFile(source, 'utf8')).trimEnd();
const cadDigest=createHash('sha256').update(await readFile(new URL('assets/cad-payloads.js',root))).digest('hex');
if(body.split('data-sha256="CAD_PAYLOAD_SHA256"').length!==2)throw Error('Missing CAD cache integrity digest');
body=body.replace('data-sha256="CAD_PAYLOAD_SHA256"','data-sha256="'+cadDigest+'"');
for (const path of runtime) {
  const marker = '"./'+path+'"';
  if (body.split(marker).length!==2) throw new Error('Missing or duplicated runtime reference: '+path);
  const key = createHash('sha256').update(await readFile(new URL(path,root))).digest('hex').slice(0,12);
  body = body.replace(marker, '"./'+path+'?v='+key+'"');
}
const marked = body.replace('<!DOCTYPE html>', '<!DOCTYPE html>\n<!-- Generated from src/index.template.html with npm run build. -->')+'\n';
if (process.argv.includes('--check')) {
  const built = await readFile(target, 'utf8');
  if (built.replaceAll('\r\n','\n') !== marked.replaceAll('\r\n','\n')) throw new Error('Public entry is stale: npm run build');
} else {
  await writeFile(target, marked, 'utf8');
  console.log('Public entry: index.html');
}
