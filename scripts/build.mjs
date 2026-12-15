import { readFile, writeFile } from 'node:fs/promises';
const source = new URL('../src/index.template.html', import.meta.url);
const target = new URL('../index.html', import.meta.url);
const body = (await readFile(source, 'utf8')).trimEnd();
const marked = body.replace('<!DOCTYPE html>', '<!DOCTYPE html>\n<!-- Generated from src/index.template.html with npm run build. -->')+'\n';
if (process.argv.includes('--check')) {
  const built = await readFile(target, 'utf8');
  if (built.replaceAll('\r\n','\n') !== marked.replaceAll('\r\n','\n')) throw new Error('Public entry is stale: npm run build');
} else {
  await writeFile(target, marked, 'utf8');
  console.log('Public entry: index.html');
}
