import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
const mod=process.env.LABSPACE_PLAYWRIGHT;
const { chromium }=await import(mod?pathToFileURL(mod).href:'playwright');
const qa=new URL('../qa/',import.meta.url);
await mkdir(qa,{recursive:true});
await mkdir(new URL('./downloads/',qa),{recursive:true});
const engine=process.env.LABSPACE_BROWSER?{executablePath:process.env.LABSPACE_BROWSER}:{channel:'msedge'};
const context=await chromium.launchPersistentContext(fileURLToPath(new URL('./browser-profile/',qa)),{
 ...engine,headless:true,viewport:{width:1400,height:920},acceptDownloads:true,
 downloadsPath:fileURLToPath(new URL('./downloads/',qa)),
 args:['--enable-unsafe-swiftshader','--disable-background-networking','--no-first-run','--no-default-browser-check']
});
try {
 await context.setOffline(true);
 const page=context.pages()[0],errors=[],external=[];
 page.on('pageerror',error=>errors.push(String(error)));
 page.on('request',r=>{if(!r.url().startsWith('file:'))external.push(r.url());});
 const url=new URL('../index.html',import.meta.url).href;
 await page.goto(url);
 await page.evaluate(()=>localStorage.removeItem('labspace-public-layout-v1'));
 await page.reload();
 const ready=()=>page.waitForFunction(()=>window.labspaceStatus?.().steeringMeshes>=544&&window.labspaceStatus().suspensionMeshes>=88,null,{timeout:45000});
 await ready();
 const status=await page.evaluate(()=>labspaceStatus());
 assert.equal(status.objects,14);
 assert.equal(status.roomPreset,'public-example');
 assert((await page.locator('#roomSizeChip').textContent()).includes('8.00 m × 10.00 m'));
 assert.equal(await page.locator('img').count(),0);
 const gl=await page.locator('#scene').evaluate(c=>({w:c.width,h:c.height,error:c.getContext('webgl').getError()}));
 assert(gl.w>300&&gl.h>300&&gl.error===0);
 await page.screenshot({path:fileURLToPath(new URL('./editor-desktop.png',qa)),fullPage:true});
 const names=await page.locator('#objectList .object-name').allTextContents();
 assert(names.includes('转向试验台架')&&names.includes('悬架试验台架'));
 await page.locator('#objectList .object-row').first().click();
 assert(await page.evaluate(()=>labspaceStatus().selected));
 await page.locator('button[data-add="shelf"]').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),15);
 await page.locator('#undoBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),14);
 await page.locator('#redoBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),15);
 await page.locator('#roomW').fill('8.25');
 await page.locator('#applyRoom').click();
 assert((await page.locator('#roomSizeChip').textContent()).includes('8.25'));
 await page.locator('#saveBtn').click();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('labspace-public-layout-v1')));
 assert.equal(saved.room.w,8.25);assert.equal(saved.objects.length,15);
 const pending=page.waitForEvent('download');
 await page.locator('#exportBtn').click();
 const download=await pending;
 const stream=await download.createReadStream();
 let chunks=[];for await(const c of stream)chunks.push(c);
 const exported=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 assert.equal(exported.version,'public-v1');assert.equal(exported.room.w,8.25);
 exported.room.w=8.5;
 await page.locator('#fileInput').setInputFiles({name:'layout-roundtrip.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exported))});
 await page.waitForFunction(()=>document.querySelector('#roomSizeChip').textContent.includes('8.50'));
 await page.locator('#walkthroughBtn').click();
 await page.locator('#walkStartBtn').click();
 await page.waitForFunction(()=>labspaceStatus().walk);
 await page.locator('#walkExitBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().walk),false);
 await page.setViewportSize({width:390,height:844});
 const narrow=await page.evaluate(()=>({inner:innerWidth,outer:document.documentElement.scrollWidth}));
 assert(narrow.inner===390&&narrow.outer<=narrow.inner);
 await page.screenshot({path:fileURLToPath(new URL('./editor-mobile.png',qa)),fullPage:true});
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 const report={status,gl,narrow,external,errors,addUndoRedo:true,fileRoundTrip:true,walk:true};
 await writeFile(new URL('browser-check.json',qa),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
} finally {
 await context.close();
}
