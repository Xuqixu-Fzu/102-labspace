import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
const mod=process.env.LABSPACE_PLAYWRIGHT;
const { chromium }=await import(mod?pathToFileURL(mod).href:'playwright');
const qa=new URL('../qa/',import.meta.url);
await mkdir(qa,{recursive:true});
const scratch=new URL('./ui-test-scratch/',qa);
await mkdir(scratch,{recursive:true});
process.env.TMP=process.env.TEMP=fileURLToPath(scratch);
const engine=process.env.LABSPACE_BROWSER?{executablePath:process.env.LABSPACE_BROWSER}:{channel:'msedge'};
const browser=await chromium.launch({
 ...engine,headless:true,
 args:['--enable-unsafe-swiftshader','--disable-background-networking','--no-first-run','--no-default-browser-check']
});
const context=await browser.newContext({viewport:{width:1400,height:920},acceptDownloads:true,offline:true});
const openPanel=async (page,id)=>{
 const body=page.locator(id);
 if(!await body.evaluate(n=>n.open))await body.locator('summary').click();
};
const ready=async page=>{
 await page.waitForFunction(()=>window.labspaceStatus?.().steeringMeshes===544&&window.labspaceStatus().suspensionMeshes===88,
   null,{timeout:45000});
 await page.locator('#uiBoot').waitFor({state:'hidden',timeout:12000});
};
const horizontalFit=async(page,selector)=>{
 const b=await page.locator(selector).boundingBox();
 assert(b&&b.x>=-1&&b.x+b.width<=page.viewportSize().width+1,selector+' exceeds the viewport');
};
try {
 const page=await context.newPage(),errors=[],external=[],requests=[];
 page.on('pageerror',error=>errors.push(String(error)));
 page.on('request',r=>{requests.push(r.url());if(!r.url().startsWith('file:'))external.push(r.url());});
 const url=new URL('../index.html',import.meta.url).href;
 await page.goto(url);
 await ready(page);
 assert.equal(requests.filter(url=>url.includes('/assets/cad-payloads.js')).length,1);
 assert(await page.locator('[data-view="door"]').evaluate(n=>n.classList.contains('active')));
 const status=await page.evaluate(()=>labspaceStatus());
 assert.equal(status.objects,14);
 assert.equal(status.roomPreset,'r14-original');
 assert((await page.locator('#roomSizeChip').textContent()).includes('7.58 m × 9.60 m'));
 assert.equal(await page.locator('img').count(),0);
 await page.waitForFunction(()=>window.__LABSPACE_GET_REALISTIC_MODE__?.()===true);
 assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'true');
 const labelState=async()=>page.locator('#inspector [data-layer-field="purpose"]').evaluateAll(e=>e.map(x=>x.value));
 await page.locator('#objectList .object-row').filter({hasText:'防护用品'}).click();
 const purposes=await labelState();
 assert.equal(purposes.length,5);
 assert.match(purposes[3],/安全帽/);
 await openPanel(page,'#uiDisplayMenu');
 await horizontalFit(page,'#uiDisplayMenu .ui-menu-panel');
 await page.locator('#realisticToggle').click();
 assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'false');
 assert.deepEqual(await labelState(),purposes);
 await page.locator('#realisticToggle').click();
 assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'true');
 const gl=await page.locator('#scene').evaluate(c=>({w:c.width,h:c.height,error:c.getContext('webgl').getError()}));
 assert(gl.w>300&&gl.h>300&&gl.error===0);
 await page.keyboard.press('Escape');
 await page.screenshot({path:fileURLToPath(new URL('./ui-editor-desktop.png',qa)),fullPage:true});
 const names=await page.locator('#objectList .object-name').allTextContents();
 assert(names.includes('转向试验台架')&&names.includes('悬架试验台架'));
 await page.locator('#objectList .object-row').first().click();
 assert(await page.evaluate(()=>labspaceStatus().selected));
 await openPanel(page,'#uiEquipmentLibrary');
 await page.locator('button[data-add="shelf"]').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),15);
 await openPanel(page,'#uiDisplayMenu');
 await page.locator('#undoBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),14);
 await page.locator('#redoBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),15);
 await page.keyboard.press('Escape');
 await openPanel(page,'#uiRoomSettings');
 await page.locator('#roomW').fill('8.25');
 await page.locator('#applyRoom').click();
 assert((await page.locator('#roomSizeChip').textContent()).includes('8.25'));
 await openPanel(page,'#uiFileMenu');
 await horizontalFit(page,'#uiFileMenu .ui-menu-panel');
 await page.locator('#saveBtn').click();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('labspace-public-layout-v1')));
 assert.equal(saved.room.w,8.25);assert.equal(saved.objects.length,15);
 await openPanel(page,'#uiFileMenu');
 const pending=page.waitForEvent('download');
 await page.locator('#exportBtn').click();
 const download=await pending;
 const stream=await download.createReadStream();
 let chunks=[];for await(const c of stream)chunks.push(c);
 const exported=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 assert.equal(exported.version,'public-v2');assert.equal(exported.room.w,8.25);
 exported.room.w=8.5;
 await page.locator('#fileInput').setInputFiles({name:'layout-roundtrip.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exported))});
 await page.waitForFunction(()=>document.querySelector('#roomSizeChip').textContent.includes('8.50'));
 await page.locator('#walkthroughBtn').click();
 await page.locator('#walkStartBtn').click();
 await page.waitForFunction(()=>labspaceStatus().walk);
 const locked=await page.evaluate(()=>Boolean(document.pointerLockElement));
 if(locked){
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.pointerLockElement);
 }
 await page.locator('#walkExitBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().walk),false);
 const narrow={};
 for(const width of [390,320]){
  const phone=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,offline:true});
  const p=await phone.newPage();
  p.on('pageerror',error=>errors.push(String(error)));
  p.on('request',r=>{if(!r.url().startsWith('file:'))external.push(r.url());});
  await p.goto(url);
  await ready(p);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await openPanel(p,'#uiFileMenu');await horizontalFit(p,'#uiFileMenu .ui-menu-panel');
  await p.keyboard.press('Escape');
  await openPanel(p,'#uiDisplayMenu');await horizontalFit(p,'#uiDisplayMenu .ui-menu-panel');
  await p.keyboard.press('Escape');
  await openPanel(p,'#uiObjectDirectory');
  await p.locator('#objectList .object-row').filter({hasText:'防护用品'}).click();
  await p.locator('#uiShowDetails').click();
  await horizontalFit(p,'#uiInspector');
  assert.equal(await p.locator('#uiShowDetails').getAttribute('aria-expanded'),'true');
  await p.locator('#uiHideDetails').click();
  assert.equal(await p.locator('#uiInspector').isVisible(),false);
  narrow[width]={menusInsideViewport:true,details:true,objects:14};
  await phone.close();
 }
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 const report={status,gl,narrow,external,errors,automaticCAD:true,addUndoRedo:true,fileRoundTrip:true,walk:true};
 await writeFile(new URL('ui-shell-browser-check.json',qa),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
} finally {
 await browser.close();
}
