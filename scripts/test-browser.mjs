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
 assert.equal(await page.locator('body').getAttribute('data-lab-ui-mode'),'browse');
 const lookup=page.locator('#uiObjectSearch');
 await lookup.fill('安全帽');
 const matches=page.locator('#uiSearchResults button');
 assert.equal(await matches.count(),2);
 await page.locator('[data-search-object="tool-rack-1"][data-search-layer="4"]').click();
 const layer=page.locator('#uiBrowsePanel [data-ui-layer="4"]');
 assert.match(await layer.innerText(),/日常安全帽4个/);
 assert.equal(await layer.getAttribute('data-active'),'true');
 assert.equal(await page.locator('#inspector').isVisible(),false);
 const wall=await page.evaluate(()=>window.labspaceUI.read().selected.clearances);
 assert(Math.abs(wall.doorway-0.0754810764)<1e-8&&Math.abs(wall.left-3.0128556417)<1e-8);
 await page.locator('#uiMeasureQuick').click();
 assert.equal(await page.locator('#uiMeasureQuick').getAttribute('aria-pressed'),'true');
 await page.locator('#uiMeasureQuick').click();
 assert.equal(await page.locator('#uiMeasureQuick').getAttribute('aria-pressed'),'false');
 await lookup.fill('');
 await page.locator('#uiEditMode').click();
 assert.equal(await page.locator('body').getAttribute('data-lab-ui-mode'),'edit');
 const purposes=await labelState();
 assert.equal(purposes.length,5);
 assert.match(purposes[3],/安全帽/);
 for(const [name,w,d] of [['转向试验台架','2.00','3.29'],['悬架试验台架','1.32','2.06']]){
  const target=page.locator('#objectList .object-row').filter({hasText:name});
  await target.click();
  for(const [prop,label,value] of [['w','标称宽度',w],['d','标称长度',d]]){
   const field=page.locator('#inspector [data-prop="'+prop+'"]');
   assert.equal(await field.inputValue(),value);
   assert.equal(await field.evaluate(input=>input.closest('.field').querySelector('label').textContent),label);
  }
 }
 await page.locator('#objectList .object-row').filter({hasText:'防护用品'}).click(); await page.locator('#objectList .object-row').filter({hasText:'防护用品'}).click();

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
 for(const [width,height] of [[390,844],[320,844],[844,390]]){
  const phone=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,offline:true});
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
  await p.locator('#uiObjectSearch').fill('压力传感器');
  const target=p.locator('[data-search-object="tool-rack-3"][data-search-layer="2"]');
  assert.equal(await target.count(),1);
  await target.click();
  await horizontalFit(p,'#uiInspector');
  assert.equal(await p.locator('#uiShowDetails').getAttribute('aria-expanded'),'true');
  assert.equal(await p.locator('#uiInspector').getAttribute('role'),'dialog');
  assert(await p.locator('.workspace .sidebar.left').evaluate(el=>el.inert));
  assert.match(await p.locator('#uiBrowsePanel [data-ui-layer="2"]').innerText(),/压力传感器/);
  await p.locator('#uiHideDetails').click();
  assert.equal(await p.locator('#uiInspector').isVisible(),false);
  assert.equal(await p.evaluate(()=>document.activeElement.id),'uiObjectSearch');
  narrow[width]={menusInsideViewport:true,details:true,objects:14};
  await phone.close();
 }
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 const report={status,gl,narrow,external,errors,automaticCAD:true,addUndoRedo:true,fileRoundTrip:true,walk:true};
 await writeFile(new URL('ui-lookup-browser-check.json',qa),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
} finally {
 await browser.close();
}
