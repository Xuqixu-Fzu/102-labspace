import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const root=new URL('../',import.meta.url);
const qa=new URL('../qa/',import.meta.url);
const mod=process.env.LABSPACE_PLAYWRIGHT;
const { chromium }=await import(mod?pathToFileURL(mod).href:'playwright');
const engine=process.env.LABSPACE_BROWSER?{executablePath:process.env.LABSPACE_BROWSER}:{channel:'msedge'};
const baseOptions={
  ...engine,headless:true,
  args:['--enable-unsafe-swiftshader','--disable-background-networking','--no-first-run','--no-default-browser-check']
};
const local=path=>readFile(new URL(path,root));
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const publishedCommit='276b865212dc7d86c8bf390ee097905d484c5e9c';
const publishedUrl='https://xuqixu-fzu.github.io/102-labspace/';
const publishedSha=Object.freeze({
  'index.html':'d5ad1103dd1c5150c37aa756828c10d2e08d7904bd984d50b1ae6f028b8adc09',
  'src/labspace.css':'0e170759c48bfa86282d088d0a22d5d03312d6cdbb444a56ff39eb60e0d3c17b',
  'assets/cad-payloads.js':'17327b81db611ace6fc033fa155eca722b6cff5946c5fe817a0bb8f05d7ae34a',
  'src/layout-data.js':'d5f595605fd666d562f51665b9816902fecbfbc861a227fcf03a9a46398265de',
  'src/labspace.js':'f7fcc8cbd6c2b0af5de10bec08e4fe4c9fb1f53ec6bd917dca67e8e409400ffb',
  'assets/labspace-pbr-r160.js':'ac01055db135ac29c2d1d74b06bc0660d59de27edf3b1322c93cb765c7588f79'
});
const entries=Object.keys(publishedSha);
const candidateBytes=new Map(await Promise.all(entries.map(async path=>[path,await local(path)])));
const candidateSha=Object.fromEntries(entries.map(path=>[path,sha256(candidateBytes.get(path))]));
const entryHtml=candidateBytes.get('index.html').toString('utf8');
for(const path of entries.slice(1))assert(entryHtml.includes('./'+path+'?v='+candidateSha[path].slice(0,12)),'Candidate index stale: '+path);
const fingerprintPaths=Object.fromEntries(entries.slice(1).map(path=>[path,path+'?v='+publishedSha[path].slice(0,12)]));
const onlineSha=process.env.LABSPACE_VERIFY_LIVE==='1'?Object.fromEntries(await Promise.all(entries.map(async path=>{
  const response=await fetch(new URL(fingerprintPaths[path]??'',publishedUrl),{signal:AbortSignal.timeout(25000)});
  assert.equal(response.status,200,publishedUrl+path);
  const sha=sha256(Buffer.from(await response.arrayBuffer()));
  assert.equal(sha,publishedSha[path],'Public baseline changed before approval: '+path);
  return [path,sha];
}))):null;
assert.equal(candidateSha['src/layout-data.js'],publishedSha['src/layout-data.js'],'The 14 original objects, room and rack data must not be altered.');
assert.equal(candidateSha['assets/cad-payloads.js'],publishedSha['assets/cad-payloads.js'],'The two public CAD payloads must not be changed.');
const sandbox={window:{}};
runInNewContext((await local('src/layout-data.js')).toString('utf8'),sandbox,{timeout:1500});
const original=JSON.parse(JSON.stringify(sandbox.window.LABSPACE_LAYOUT));
const geometryKeys=['id','type','x','z','y','w','d','h','yaw','physicalW','physicalD'];
const exactShape=objects=>objects.map(o=>Object.fromEntries(geometryKeys.filter(k=>Object.hasOwn(o,k)).map(k=>[k,o[k]])));
assert.equal(original.objects.length,14);
assert.deepEqual(original.room,{w:7.58,d:9.6,h:4.2,grid:.5,doorHeight:2.6});

await mkdir(qa,{recursive:true});
const scratch=fileURLToPath(new URL('browser-scratch/',qa));
await mkdir(scratch,{recursive:true});
// Keep the disposable headless browser profile beneath the ignored F-drive QA folder.
process.env.TEMP=scratch;
process.env.TMP=scratch;
const browser=await chromium.launch(baseOptions);
let server;
let fallback;
const report={publishedCommit,publishedSha,candidateSha,onlineSha};
function watch(page,externalTest){
  const errors=[],external=[],requests=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('request',r=>{requests.push(r.url());if(externalTest(r.url()))external.push(r.url());});
  return {errors,external,requests};
}
const ready=page=>page.waitForFunction(()=>(window.labspaceStatus?.().rendered??0)>0,null,{timeout:45000});
const status=page=>page.evaluate(()=>labspaceStatus());
const workspace=async (page,wanted)=>assert.equal(await page.locator('body').getAttribute('data-workspace-mode'),wanted);
const meshesReady=page=>page.waitForFunction(()=>{
  const s=window.labspaceStatus?.();
  return s && s.steeringMeshes===544 && s.suspensionMeshes===88;
},null,{timeout:55000});
async function exportLayout(page){
  const pending=page.waitForEvent('download');
  await page.locator('#exportBtn').click();
  const stream=await (await pending).createReadStream();
  const chunks=[];for await(const chunk of stream)chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function reveal(page,selector){
  const details=page.locator(selector);
  if(!await details.evaluate(node=>node.open))await details.locator('summary').click();
}
async function displayFits(page){
  const bounds=await page.locator('.viewport-display-menu').evaluate(node=>{
    const r=node.getBoundingClientRect(),v=node.closest('.viewport').getBoundingClientRect();
    return {menuLeft:r.left,menuRight:r.right,viewportLeft:v.left,viewportRight:v.right};
  });
  assert(bounds.menuLeft>=bounds.viewportLeft-1&&bounds.menuRight<=bounds.viewportRight+1,
    'Display menu clipped by the scene viewport: '+JSON.stringify(bounds));
}
async function shot(page,name){await page.screenshot({path:fileURLToPath(new URL(name,qa)),fullPage:true});}
const fileUrl=new URL('index.html',root).href;
try {
  // Actual offline entry. A fresh browser context is isolated from the user's saved layout.
  const context=await browser.newContext({viewport:{width:1400,height:920},acceptDownloads:true});
  await context.setOffline(true);
  const page=await context.newPage();
  const offline=watch(page,url=>!url.startsWith('file:'));
  await page.goto(fileUrl);
  await ready(page);
  await workspace(page,'view');
  assert.equal((await status(page)).objects,14);
  assert.equal((await status(page)).roomPreset,'r14-original');
  assert((await page.locator('#roomSizeChip').textContent()).includes('7.58 m × 9.60 m'));
  assert.equal(await page.locator('img').count(),0);
  assert.equal(await page.locator('#roomW').isVisible(),false);
  assert.equal(await page.locator('button[data-add="shelf"]').isVisible(),false);
  assert(await page.locator("button[data-view='3d']").evaluate(node=>node.classList.contains('active')||node.getAttribute('aria-pressed')==='true'));
  await meshesReady(page);
  await page.waitForFunction(()=>window.__LABSPACE_GET_REALISTIC_MODE__?.()===true);
  assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'true');
  const names=await page.locator('#objectList .object-name').allTextContents();
  assert(names.includes('转向试验台架')&&names.includes('悬架试验台架'));
  await shot(page,'review-landing-desktop.png');
  const rack=page.locator('#objectList .object-row').filter({hasText:'防护用品'});
  await reveal(page,'.object-directory');
  await rack.click();
  const measured=(await status(page)).clearances;
  assert(measured&&Object.values(measured).filter(Number.isFinite).length===4);
  const rackObject=original.objects.find(o=>o.id==='tool-rack-1');
  const c=Math.abs(Math.cos(rackObject.yaw)),s=Math.abs(Math.sin(rackObject.yaw));
  const halfX=(rackObject.w*c+rackObject.d*s)/2,halfY=(rackObject.w*s+rackObject.d*c)/2;
  const expectedClearance={
    doorway:rackObject.x-halfX,rear:original.room.w-rackObject.x-halfX,
    right:rackObject.z-halfY,left:original.room.d-rackObject.z-halfY
  };
  for(const [name,want] of Object.entries(expectedClearance))
    assert(Math.abs(measured[name]-want)<1e-9,'Wrong clearance direction for '+name);
  const measure=page.locator('#objectMeasureBtn');
  assert.equal(await measure.isVisible(),true);
  if(await measure.getAttribute('aria-pressed')!==null){
    const initially=await measure.getAttribute('aria-pressed');
    await measure.click();
    assert.notEqual(await measure.getAttribute('aria-pressed'),initially);
    await measure.click();
    assert.equal(await measure.getAttribute('aria-pressed'),initially);
  }
  const distance=(await status(page)).cameraDistance;
  assert(Number.isFinite(distance)&&distance>0);
  await page.locator('#zoomInBtn').click();
  await page.waitForFunction(value=>window.labspaceStatus?.().cameraDistance<value,distance);
  await page.locator('#zoomOutBtn').click();
  await page.locator('#viewHomeBtn').click();
  assert(Number.isFinite((await status(page)).cameraDistance));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const idle=(await status(page)).rendered;
  await page.waitForTimeout(320);
  assert.equal((await status(page)).rendered,idle,'A stationary layout is still continuously rendering');
  await shot(page,'review-view-desktop.png');
  await page.locator('#modeToggle').click();
  await workspace(page,'edit');
  await rack.click();
  const purposes=()=>page.locator('#inspector [data-layer-field="purpose"]').evaluateAll(e=>e.map(x=>x.value));
  const rackPurposes=await purposes();
  await reveal(page,'.viewport-display');
  await displayFits(page);
  assert.equal(rackPurposes.length,5);
  assert.match(rackPurposes[3],/安全帽/);
  await page.locator('#realisticToggle').click();
  assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'false');
  assert.deepEqual(await purposes(),rackPurposes);
  await page.locator('#realisticToggle').click();
  assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'true');
  const gl=await page.locator('#scene').evaluate(c=>({w:c.width,h:c.height,error:c.getContext('webgl').getError()}));
  assert(gl.w>300&&gl.h>300&&gl.error===0);
  const originalExport=await exportLayout(page);
  assert.deepEqual(originalExport.room,original.room);
  assert.match(originalExport.coordinateDescription,/Plan X increases from the doorway wall towards the rear wall, plan Y from the right wall towards the left wall/);
  assert.deepEqual(exactShape(originalExport.objects),exactShape(original.objects),'Runtime/export altered the original R14 geometry');
  await page.locator('#objectList .object-row').first().click();
  assert((await status(page)).selected);
  await page.locator('button[data-add="shelf"]').click();
  assert.equal((await status(page)).objects,15);
  await page.locator('#undoBtn').click();
  assert.equal((await status(page)).objects,14);
  await page.locator('#redoBtn').click();
  assert.equal((await status(page)).objects,15);
  await page.locator('#roomW').fill('8.25');
  await page.locator('#applyRoom').click();
  assert((await page.locator('#roomSizeChip').textContent()).includes('8.25'));
  await page.locator('#saveBtn').click();
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('labspace-public-layout-v1')));
  assert.equal(saved.room.w,8.25);assert.equal(saved.objects.length,15);
  const exported=await exportLayout(page);
  assert.equal(exported.version,'public-v2');assert.equal(exported.room.w,8.25);
  exported.room.w=8.5;
  exported.objects=exported.objects.filter(o=>o.id!=='operator-chair');
  exported.objects.find(o=>o.id==='computer-desk').visible=false;
  await page.locator('#fileInput').setInputFiles({name:'layout-roundtrip.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exported))});
  await page.waitForFunction(()=>document.querySelector('#roomSizeChip').textContent.includes('8.50'));
  const roundTrip=await exportLayout(page);
  assert.equal(roundTrip.objects.length,14);
  assert(!roundTrip.objects.some(o=>o.id==='operator-chair'),'JSON import silently restored a deleted object');
  assert.equal(roundTrip.objects.find(o=>o.id==='computer-desk').visible,false,'JSON import lost visibility state');
  await shot(page,'review-edit-desktop.png');
  await page.locator('#walkthroughBtn').click();
  await page.locator('#walkStartBtn').click();
  await page.waitForFunction(()=>labspaceStatus().walk);
  await page.keyboard.press('Escape');
  // Native pointer lock owns clicks until unlocked. DevTools does not always route Escape to Chrome UI in headless mode.
  if(await page.evaluate(()=>Boolean(document.pointerLockElement)))await page.evaluate(()=>document.exitPointerLock());
  await page.waitForFunction(()=>!document.pointerLockElement);
  await page.locator('#walkExitBtn').click();
  assert.equal((await status(page)).walk,false);
  assert.deepEqual(offline.external,[]);
  assert.deepEqual(offline.errors,[]);
  report.offline={originalObjects:original.objects.length,steeringMeshes:544,suspensionMeshes:88,gl,addUndoRedo:true,fileRoundTrip:true,walk:true,idleRedraws:0,measured,...offline};
  await context.close();

  // Fresh mobile page, not an edited/zoomed desktop page resized down.
  const mobile=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await mobile.setOffline(true);
  const narrow=await mobile.newPage();
  const mobileWatch=watch(narrow,url=>!url.startsWith('file:'));
  await narrow.goto(fileUrl);
  await ready(narrow);
  await workspace(narrow,'view');
  const size=await narrow.evaluate(()=>({inner:innerWidth,outer:document.documentElement.scrollWidth}));
  assert(size.inner===390&&size.outer<=size.inner);
  await shot(narrow,'review-view-mobile.png');
  await reveal(narrow,'.viewport-display');
  await displayFits(narrow);
  await narrow.locator('.viewport-display summary').click();
  await reveal(narrow,'.object-directory');
  await narrow.locator('#objectList .object-row').filter({hasText:'防护用品'}).click();
  const mobileToggle=narrow.locator('#mobileDetailsToggle');
  if(await mobileToggle.getAttribute('aria-expanded')!=='true')await mobileToggle.click();
  assert.equal(await narrow.locator('#browseInspector').isVisible(),true);
  await shot(narrow,'review-detail-mobile.png');
  await narrow.locator('#mobileDetailsClose').click();
  assert.notEqual(await mobileToggle.getAttribute('aria-expanded'),'true');
  assert.deepEqual(mobileWatch.external,[]);assert.deepEqual(mobileWatch.errors,[]);
  report.mobile={size,detailOpensAndCloses:true,...mobileWatch};
  await mobile.close();

  // Simulated Pages path: no new service, no publishing; localhost serves only the six public files.
  server=createServer((request,response)=>{
    const path=new URL(request.url,'http://127.0.0.1').pathname;
    const match=path==='/102-labspace/'?'index.html':path.replace(/^\/102-labspace\//,'');
    if(!entries.includes(match)){response.writeHead(404);response.end();return;}
    const contentType=match.endsWith('.html')?'text/html':match.endsWith('.css')?'text/css':'text/javascript';
    response.writeHead(200,{'Content-Type':contentType+'; charset=utf-8','Cache-Control':'no-store'});
    response.end(candidateBytes.get(match));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const loopback='http://127.0.0.1:'+server.address().port;
  const web=await browser.newContext({viewport:{width:1400,height:920}});
  const webPage=await web.newPage();
  const webWatch=watch(webPage,url=>!url.startsWith(loopback+'/'));
  await webPage.goto(loopback+'/102-labspace/');
  await ready(webPage);
  await workspace(webPage,'view');
  assert.equal(webWatch.requests.some(url=>url.includes('/assets/cad-payloads.js')),false,'Hosted page eagerly downloaded CAD');
  await reveal(webPage,'.viewport-display');
  await webPage.locator('#cadLoadBtn').click();
  await meshesReady(webPage);
  assert.equal(webWatch.requests.filter(url=>url.includes('/assets/cad-payloads.js')).length,1);
  assert.deepEqual(webWatch.external,[]);assert.deepEqual(webWatch.errors,[]);
  report.hostedPreview={servedFrom:loopback+'/102-labspace/',initialCadRequests:0,afterExplicitLoad:1,...webWatch};
  await web.close();

  fallback=await chromium.launch({...baseOptions,args:[...baseOptions.args,'--disable-webgl']});
  const fb=await fallback.newContext({viewport:{width:800,height:700}});
  await fb.setOffline(true);
  const fbPage=await fb.newPage();const fbWatch=watch(fbPage,url=>!url.startsWith('file:'));
  await fbPage.goto(fileUrl);
  await ready(fbPage);
  await workspace(fbPage,'view');
  assert.equal((await status(fbPage)).renderer,'plan');
  assert.equal((await status(fbPage)).objects,14);
  await reveal(fbPage,'.object-directory');
  await fbPage.locator('#objectList .object-row').filter({hasText:'防护用品'}).click();
  assert((await status(fbPage)).selected);
  await shot(fbPage,'review-plan-fallback.png');
  assert.deepEqual(fbWatch.external,[]);assert.deepEqual(fbWatch.errors,[]);
  report.noWebGL={renderer:(await status(fbPage)).renderer,selected:true,...fbWatch};
  await fb.close();
  const endingSha=Object.fromEntries(await Promise.all(entries.map(async path=>[path,sha256(await local(path))])));
  assert.deepEqual(endingSha,candidateSha,'Candidate changed during review; freeze and rerun.');
  for(const scenario of [report.offline,report.mobile,report.hostedPreview,report.noWebGL]){
    for(const request of scenario.requests){
      const url=new URL(request);
      const path=entries.slice(1).find(path=>url.pathname.endsWith('/'+path));
      if(path)assert.equal(url.searchParams.get('v'),candidateSha[path].slice(0,12),'Browser requested a different revision: '+path);
    }
  }
  await writeFile(new URL('browser-check.json',qa),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
} finally {
  if(fallback)await fallback.close();
  await browser.close();
  if(server)await new Promise(resolve=>server.close(resolve));
}
