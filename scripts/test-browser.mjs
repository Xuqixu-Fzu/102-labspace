import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
const mod=process.env.LABSPACE_PLAYWRIGHT;
const { chromium }=await import(mod?pathToFileURL(mod).href:'playwright');
const qa=process.env.LABSPACE_QA_DIR?pathToFileURL(process.env.LABSPACE_QA_DIR.replace(/[\\/]+$/,'')+'/'):new URL('../qa/',import.meta.url);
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

async function verifyProgressiveStartup(browser){
 const names=['index.html','src/labspace.css','assets/lab102-team-brand.png','assets/cad-payloads.js','src/layout-data.js','src/boxes.js','movement-assets/deployment-config.js','assets/honour-photo-atlas.js','src/labspace.js','assets/labspace-pbr-r160.js'];
 const files=new Map();for(const n of names)files.set(n,await readFile(new URL('../'+n,import.meta.url)));
 let cadRequests=0,failCAD=false,failPBR=false;
 const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1'),prefix='/102-labspace/';
  if(req.method!=='GET'||!u.pathname.startsWith(prefix)){res.writeHead(404).end();return;}
  const n=decodeURIComponent(u.pathname.slice(prefix.length))||'index.html',data=files.get(n);
  if(!data){res.writeHead(404).end();return;}
  const type=n.endsWith('.html')?'text/html; charset=utf-8':n.endsWith('.css')?'text/css':n.endsWith('.png')?'image/png':'application/javascript; charset=utf-8';
  if(n==='assets/cad-payloads.js'){
   cadRequests++;
   if(failCAD){failCAD=false;res.writeHead(503,{'Cache-Control':'no-store'}).end();return;}
   res.writeHead(200,{'Content-Type':type,'Content-Length':data.length,'Cache-Control':'no-store'});
   let i=0,timer;
   const next=()=>{if(res.destroyed)return;const end=Math.min(i+1024*1024,data.length);res.write(data.subarray(i,end));i=end;if(i===data.length)res.end();else timer=setTimeout(next,85);};
   timer=setTimeout(next,2400);res.on('close',()=>clearTimeout(timer));return;
  }
  if(n==='assets/labspace-pbr-r160.js'&&failPBR){failPBR=false;res.writeHead(503,{'Cache-Control':'no-store'}).end();return;}
  res.writeHead(200,{'Content-Type':type,'Content-Length':data.length,'Cache-Control':'no-store'}).end(data);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,url=origin+'/102-labspace/';
 const contexts=[],errors=[];let result;
 const open=async mobile=>{
  const c=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1500,height:950},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:mobile?3:1});contexts.push(c);
  await c.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===origin||u.protocol==='blob:'||u.protocol==='data:'?r.continue():r.abort();});
  return c;
 };
 const pageOf=async c=>{const p=await c.newPage();p.on('pageerror',e=>errors.push(String(e)));return p;};
 const now=p=>p.evaluate(()=>Math.round(performance.now()));
 try{
  const c=await open(false),p=await pageOf(c);
  await p.goto(url,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>labspaceStartup.status().firstFrame>0);
  assert.equal(await p.locator('#uiBoot').evaluate(e=>getComputedStyle(e).pointerEvents),'none');
  assert(await p.locator('#walkthroughBtn').isDisabled());
  await p.locator('[data-view="3d"]').click();
  const rect=await p.locator('#scene').boundingBox();await p.mouse.move(rect.x+rect.width*.5,rect.y+rect.height*.55);await p.mouse.wheel(0,-120);
  await p.waitForFunction(()=>labStock.viewState().camera.distance<14.19);
  const interactive=await now(p),early=await p.evaluate(()=>({startup:labspaceStartup.status(),state:labspaceStatus(),camera:labStock.viewState().camera}));
  assert.equal(early.state.objects,15);assert(early.state.steeringMeshes===0&&early.state.suspensionMeshes===0);
  const chip=await p.locator('#uiBoot').boundingBox();assert(chip&&chip.height<75);
  const marker=await p.locator('#cadMarkerSteering').boundingBox();
  if(marker){await p.mouse.click(marker.x+marker.width*.5,marker.y+marker.height*.5);const selected=await p.evaluate(()=>labStock.viewState().selectedId);assert(!['steering-rig','suspension-rig'].includes(selected));}
  await p.locator('#scene').screenshot({path:fileURLToPath(new URL('startup-first-frame.png',qa))});
  await ready(p);await p.waitForFunction(()=>labspaceStartup.status().readyAt>0&&window.__LABSPACE_GET_REALISTIC_MODE__?.());
  const complete=await p.evaluate(()=>({startup:labspaceStartup.status(),camera:labStock.viewState().camera}));assert.deepEqual(complete.camera,early.camera);
  assert(await p.locator('#walkthroughBtn').isEnabled());
  await p.waitForFunction(()=>labspaceStartup.status().cache==='stored');
  const keys=await p.evaluate(async()=>{const c=await caches.open('labspace-public-cad-v1');return(await c.keys()).map(x=>x.url)});
  assert.equal(keys.length,1);assert(keys[0].includes('/assets/cad-payloads.js?v='));
  await p.locator('#threeScene').screenshot({path:fileURLToPath(new URL('startup-original-models.png',qa))});
  await p.close();
  const before=cadRequests,w=await pageOf(c);await w.goto(url,{waitUntil:'domcontentloaded'});await w.waitForFunction(()=>labspaceStartup.status().firstFrame>0);
  await w.locator('[data-view="3d"]').click();const warmInteractive=await now(w);await ready(w);const warm=await w.evaluate(()=>labspaceStartup.status());
  assert.equal(warm.assetSource,'cache-storage');assert.equal(cadRequests,before);
  await w.evaluate(async()=>{const c=await caches.open('labspace-public-cad-v1'),k=(await c.keys())[0];await c.put(k,new Response('corrupt cache bytes'));});await w.close();
  const prior=cadRequests,q=await pageOf(c);await q.goto(url,{waitUntil:'domcontentloaded'});await ready(q);await q.waitForFunction(()=>labspaceStartup.status().cache==='stored');
  assert.equal(cadRequests,prior+1);await c.close();
  const fctx=await open(true),f=await pageOf(fctx);failCAD=true;failPBR=true;
  await f.goto(url,{waitUntil:'domcontentloaded'});
  await f.waitForFunction(()=>labspaceStartup.status().steering==='error'&&labspaceStartup.status().suspension==='error');
  assert(await f.locator('#uiBootRetry').isVisible());assert(await f.locator('#walkthroughBtn').isDisabled());
  await f.locator('[data-view="3d"]').click();assert(await f.locator('[data-view="3d"]').evaluate(e=>e.classList.contains('active')));
  await f.locator('#scene').screenshot({path:fileURLToPath(new URL('startup-error-mobile.png',qa))});
  const failedCount=cadRequests;await f.locator('#uiBootRetry').click();await ready(f);
  assert.equal(cadRequests,failedCount+1);assert(await f.locator('#walkthroughBtn').isEnabled());
  assert.equal(await f.evaluate(()=>window.__LABSPACE_GET_REALISTIC_MODE__?.()),false);
  assert.equal(await f.evaluate(()=>document.documentElement.scrollWidth),390);assert.deepEqual(errors,[]);
  result={cold:{firstFrame:Math.round(early.startup.firstFrame),interactive,complete:Math.round(complete.startup.readyAt)},warm:{firstFrame:Math.round(warm.firstFrame),interactive:warmInteractive,complete:Math.round(warm.readyAt),additionalCADRequests:0},cacheOnlyPublicCAD:true,cacheIntegrityRecovery:true,retry:true,mobileEngineeringFallback:true,errors};
 }finally{
  for(const c of contexts)await c.close().catch(()=>{});
  await new Promise(resolve=>server.close(resolve));
 }
 return result;
}

const checkBrand=async page=>{
 const b=await page.locator('.team-logos img').evaluate(async im=>{
  await im.decode();const box=im.parentElement.getBoundingClientRect(),r=im.getBoundingClientRect();
  return {nativeWidth:im.naturalWidth,nativeHeight:im.naturalHeight,fit:getComputedStyle(im).objectFit,boxWidth:box.width,boxHeight:box.height,
   fullyInside:r.left>=box.left-.5&&r.right<=box.right+.5&&r.top>=box.top-.5&&r.bottom<=box.bottom+.5};
 });
 assert(b.nativeWidth===1213&&b.nativeHeight===330&&b.fit==='contain'&&b.boxWidth>=142&&b.boxHeight>=40&&b.fullyInside,'New original logo must be uncropped at every screen width');
 return b;
};
const horizontalFit=async(page,selector)=>{
 const b=await page.locator(selector).boundingBox();
 assert(b&&b.x>=-1&&b.x+b.width<=page.viewportSize().width+1,selector+' exceeds the viewport');
};
try {
 const page=await context.newPage(),errors=[],external=[],requests=[];
 page.on('pageerror',error=>errors.push(String(error)));
 page.on('request',r=>{requests.push(r.url());if(!r.url().startsWith('file:')&&!r.url().startsWith('blob:null/'))external.push(r.url());});
 const url=new URL('../index.html',import.meta.url).href;
 await page.goto(url);
 await ready(page);
 assert.equal(requests.filter(url=>url.includes('/assets/cad-payloads.js')).length,1);
 assert(await page.locator('[data-view="door"]').evaluate(n=>n.classList.contains('active')));
 const status=await page.evaluate(()=>labspaceStatus());
 assert.equal(status.objects,15);
 assert.equal(status.roomPreset,'r14-original');
 const catalog=await page.evaluate(()=>labspaceUI.read().catalog);
 assert(!catalog.some(o=>o.id==='tool-rack-1'));
 for(const [id,dims,layers] of [['pump-hose-rack',[2,.5,2],3],['pump-blue-rack',[1.2,.5,2],5],
   ['tool-rack-2',[1.2,.5,2.5],6],['tool-rack-3',[2,.5,2.5],6]]){
   const selected=await page.evaluate(id=>{labspaceUI.choose(id,false);return labspaceUI.read().selected},id);
   assert.deepEqual(selected.dimensions,dims);assert.equal(selected.layers.length,layers);
 }
 await page.keyboard.press('Escape');

 assert((await page.locator('#roomSizeChip').textContent()).includes('7.58 m × 9.60 m'));
 assert.equal(await page.locator('.team-logos img').count(),1);
 const brandQA=await checkBrand(page);
 assert.equal(await page.locator('img').count(),1);
 await page.waitForFunction(()=>window.__LABSPACE_GET_REALISTIC_MODE__?.()===true);
 assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'true');
 // Display fixtures render through real entry point without adding any inventory objects.
 await page.evaluate(()=>{
   const bridge=window.__LABSPACE_THREE_BRIDGE__,begin=bridge.beginFrame,surface=bridge.addSurface,render=bridge.renderFrame,add=bridge.addMesh,scope=bridge.setScope;
   let surfaces=[],panes=[],sky=[],trees=[],ground=[],electrical=[],electricalFaces=[],cabinet=[],cabinetFaces=[],architecture=[],where="";
   bridge.beginFrame=function(...args){surfaces=[];panes=[];sky=[];trees=[];ground=[];electrical=[];electricalFaces=[];cabinet=[];cabinetFaces=[];architecture=[];return begin.apply(this,args)};
   bridge.setScope=function(s){where=s;return scope.call(this,s)};
   bridge.addSurface=function(art,m,alpha,kind){const item={pixels:[art.width,art.height],matrix:[...m]};if(kind==="window-backdrop")sky.push(item);else if(kind==="window-tree")trees.push(item);else if(kind==="wall-electrical-face")electricalFaces.push(item);else if(kind==="wall-embedded-cabinet-face")cabinetFaces.push(item);else surfaces.push(item);return surface.call(this,art,m,alpha,kind)};
   bridge.addMesh=function(src,m,color,tag){if(tag==="room-window-glass")panes.push([...m]);else if(tag==="window-landscape-ground")ground.push([...m]);else if(tag==="room-electrical-fixture")electrical.push([...m]);else if(tag==="room-embedded-cabinet")cabinet.push([...m]);else if(where==="room")architecture.push({color,matrix:[...m]});return add.call(this,src,m,color,tag)};
   bridge.renderFrame=function(state){window.__qaFixtureSurfaces=surfaces;window.__qaWalkRendered=state;window.__qaWindow={panes,sky,trees,ground,electrical,electricalFaces,cabinet,cabinetFaces,architecture};return render.call(this,state)};
 });
 await page.locator('[data-view="3d"]').click();
 await page.waitForFunction(()=>window.__qaFixtureSurfaces?.length===21);
 const fixtureSurfaces=await page.evaluate(()=>window.__qaFixtureSurfaces);
 const info=fixtureSurfaces.find(f=>f.pixels[0]===500&&f.pixels[1]===1600);
 assert(info&&Math.abs(Math.hypot(...info.matrix.slice(0,3))-.5)<1e-6&&Math.abs(Math.hypot(...info.matrix.slice(4,7))-1.6)<1e-6);
 assert(Math.abs(info.matrix[12]+3.39)<1e-5&&info.matrix[14]<-1.2185); // outer, door-side R02 end
 assert.equal(fixtureSurfaces.filter(f=>f.pixels[0]===420&&f.pixels[1]===145).length,4);
 assert.equal(fixtureSurfaces.filter(f=>f.pixels[0]===140&&f.pixels[1]===213).length,12);
 assert(fixtureSurfaces.some(f=>f.pixels[0]===900&&f.pixels[1]===438));
 assert.equal(fixtureSurfaces.filter(f=>f.pixels[0]===780&&f.pixels[1]===180).length,1);
 // The original full-resolution geometry remains, while the single shadow pass is cached.
 const lighting=await page.evaluate(()=>window.__LABSPACE_THREE_BRIDGE__.lightingStatus());
 assert.equal(lighting.quality,'desktop');assert.equal(lighting.shadowSize,2048);
 assert.equal(lighting.frameHonour,true);assert(lighting.meshes>2400);assert(lighting.localContacts>0);
 await page.waitForTimeout(500);
 const staticShadow=await page.evaluate(()=>window.__LABSPACE_THREE_BRIDGE__.lightingStatus().shadowPasses);
 await page.waitForTimeout(500);
 assert.equal(await page.evaluate(()=>window.__LABSPACE_THREE_BRIDGE__.lightingStatus().shadowPasses),staticShadow);
 await page.locator('[data-view="door"]').click();
 await page.waitForFunction(before=>window.__LABSPACE_THREE_BRIDGE__.lightingStatus().shadowPasses>before,staticShadow);
 await page.locator('[data-view="3d"]').click();
 await page.waitForFunction(()=>window.__qaFixtureSurfaces?.length===21);

 await page.locator('[data-view="door"]').click();
 await page.waitForFunction(()=>window.__qaFixtureSurfaces?.length===17&&window.__qaWindow?.panes.length===20); // hide the doorway plaques with their cutaway wall.
 const windowQA=await page.evaluate(()=>{
   const q=window.__qaWindow,bridge=window.__LABSPACE_THREE_BRIDGE__;
   const material=bridge.scene.children.filter(m=>m.isMesh&&m.visible&&m.material?.isMeshPhysicalMaterial&&m.material?.transparent&&Math.abs(m.material.opacity-.055)<.001);
   return {count:q.panes.length,area:q.panes.reduce((a,m)=>a+Math.abs(m[5]*m[10]),0),x:q.panes.every(m=>Math.abs(m[12]-3.788)<1e-5),sky:q.sky.length,trees:q.trees.length,ground:q.ground.length,electrical:q.electrical.length,electricalFaces:q.electricalFaces.length,cabinet:q.cabinet.length,cabinetFaces:q.cabinetFaces.length,
     groundedCabinet:q.cabinet.some(m=>m[13]<.1&&Math.abs(m[13]-m[5]/2)<1e-7&&Math.abs(m[14]-1.46)<.001),
     shallowCabinet:q.cabinet.every(m=>m[12]-Math.abs(m[0])/2>=3.57&&m[14]>.624&&m[14]<2.8128),
     cabinetTopClear:q.cabinet.every(m=>m[13]+Math.hypot(m[4],m[5],m[6])/2<=2.04001),
     faceGeometry:q.cabinetFaces.some(f=>f.matrix[12]>3.57&&f.matrix[12]<3.72&&Math.abs(f.matrix[14]-1.46)<.001&&f.matrix[5]>1.7),
     clearTop:q.panes.filter(m=>m[13]>3.0576).length,clearWings:q.panes.filter(m=>m[13]<3.0576&&Math.abs(m[14])>2.8128).length,
     smallOpening:q.panes.filter(m=>m[13]<3.0576&&Math.abs(m[14])<2.8128).length,
     fixtureClearance:q.electrical.every(m=>m[12]-Math.abs(m[0])/2>3.50&&m[14]<-.9&&m[14]>-2.81),
     centreOpaque:q.architecture.some(r=>r.color==="#f6f7f7"&&Math.abs(r.matrix[12]-3.79)<1e-4&&Math.abs(r.matrix[14])<2&&r.matrix[5]>1.8&&r.matrix[10]>2),transparent:material.length===20&&material.every(m=>!m.castShadow&&!m.receiveShadow&&!m.material.depthWrite),
      floor:q.architecture.some(a=>a.color==="#b6d3e6"&&a.matrix[13]<0),walls:q.architecture.some(a=>a.color==="#f6f7f7")};
 });
 assert(windowQA.count===20&&Math.abs(windowQA.area-11.85927608)<1e-4&&windowQA.clearTop===10&&windowQA.clearWings===8&&windowQA.smallOpening===2&&windowQA.electrical>=20&&windowQA.electricalFaces===1&&windowQA.cabinet===15&&windowQA.cabinetTopClear&&windowQA.cabinetFaces===1&&windowQA.groundedCabinet&&windowQA.shallowCabinet&&windowQA.faceGeometry&&windowQA.fixtureClearance&&windowQA.centreOpaque&&windowQA.x&&windowQA.sky===0&&windowQA.trees===0&&windowQA.ground===0&&windowQA.transparent&&windowQA.floor&&windowQA.walls);
 assert.equal((await page.evaluate(()=>labspaceStatus())).objects,15);


// First-person real mouse, pointer lock, jump and re-entry on the unchanged room.
 const pose=()=>page.evaluate(()=>labStock.viewState().walkCamera);
 const shift=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
 const same=(a,b)=>Math.abs(a-b)<.001;
 await page.locator('#walkthroughBtn').click();
 await page.locator('#walkStartBtn').click();
 await page.waitForFunction(()=>labspaceStatus().walk&&window.__LABSPACE_THREE_BRIDGE__.lightingStatus().frameWalk&&window.__qaWalkRendered?.fov===75);
 await page.waitForFunction(()=>!document.querySelector("#walkResumeBtn").disabled);
 const start=await pose();
 assert.equal(start.footY,0);
 assert(await page.evaluate(()=>window.__qaWindow.panes.length===20&&window.__qaWindow.architecture.some(r=>r.color==="#ffffff"&&r.matrix[13]>=4.2)));
 assert.equal(await page.evaluate(()=>window.__qaWalkRendered.position[1]),1.56);
 await page.waitForFunction(()=>window.__qaWindow.trees.length===5&&window.__qaWindow.sky.length===1&&window.__qaWindow.ground.length===1);
 const landscapeQA=await page.evaluate(()=>({first:window.__qaWindow.trees.length,depths:new Set(window.__qaWindow.trees.map(t=>t.matrix[12])).size,allOutdoor:window.__qaWindow.trees.every(t=>t.matrix[12]>3.79)}));
 assert(landscapeQA.first===5&&landscapeQA.depths===5&&landscapeQA.allOutdoor);
 assert.match(await page.locator('.walk-hud-title').innerText(),/1\.56 m/);
 const lockedWalk=await page.evaluate(()=>document.pointerLockElement?.id==="scene");
 const cx=Math.floor(page.viewportSize().width*.5),cy=Math.floor(page.viewportSize().height*.5);
 if(lockedWalk){
  await page.mouse.move(cx,cy);await page.waitForTimeout(100);
  let a=await pose();await page.mouse.move(cx+90,cy,{steps:5});
  await page.waitForTimeout(100);let b=await pose();assert(shift(a.yaw,b.yaw)>.10,"locked right");
  await page.mouse.move(cx,cy,{steps:5});await page.waitForTimeout(100);let c=await pose();
  assert(shift(b.yaw,c.yaw)<-.10&&Math.abs(shift(a.yaw,c.yaw))<.035,"locked left returns");
  // A forged single large relative event must never turn the viewpoint. Physical
  // multi-turn mouse tests are run separately in a foreground desktop browser.
  let preWarp=await pose();
  await page.evaluate(()=>document.dispatchEvent(new MouseEvent("mousemove",{movementX:1428,movementY:0,bubbles:true})));
  await page.waitForTimeout(150);assert(Math.abs(shift(preWarp.yaw,(await pose()).yaw))<.001,"untrusted warp ignored");
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.pointerLockElement);
 }
 // Unlock pauses movement; free pointer motion and keyboard do not alter pose.
 const paused=await pose();await page.locator('#walkLockPrompt').waitFor({state:'visible'});
 await page.mouse.move(cx+400,cy-180);await page.mouse.move(cx-400,cy+180);await page.keyboard.down("w");await page.waitForTimeout(250);await page.keyboard.up("w");
 assert.deepEqual(await pose(),paused,"unlocked view paused");
 // Drag mode is explicit. A normal move without a pressed button cannot rotate.
 await page.locator('#walkDragBtn').click();
 await page.mouse.move(cx,cy);await page.mouse.down();let beforeDrag=await pose();
 await page.mouse.move(cx+100,cy,{steps:6});await page.waitForTimeout(120);await page.mouse.up();
 let afterDrag=await pose();assert(shift(beforeDrag.yaw,afterDrag.yaw)>.10,"explicit drag right");
 await page.mouse.move(cx,cy);await page.mouse.down();beforeDrag=await pose();
 await page.mouse.move(cx-100,cy,{steps:6});await page.waitForTimeout(120);await page.mouse.up();
 afterDrag=await pose();assert(shift(beforeDrag.yaw,afterDrag.yaw)<-.10,"explicit drag left");
 await page.mouse.move(cx+400,cy+180);await page.waitForTimeout(120);assert.deepEqual(await pose(),afterDrag,"drag release freezes view");
 await page.locator('#walkCaptureBtn').click();await page.waitForTimeout(350);
 const relocked=await page.evaluate(()=>document.pointerLockElement?.id==="scene");
 if(lockedWalk)assert(relocked,"mouse lock can be reacquired");
 if(!relocked)await page.locator('#walkDragBtn').click();
 await page.evaluate(()=>document.getElementById("scene").focus({preventScroll:true}));
 // Stand/crouch uses the same rendered camera and collision body, with browser
 // Ctrl shortcuts retained. A plain C hold is available for normal WASD crouch-walking.
 await page.keyboard.down("ControlLeft");
 await page.waitForFunction(()=>Math.abs(labStock.viewState().walkCamera.bodyHeight-1.2)<1e-6);
 await page.waitForFunction(()=>Math.abs(window.__qaWalkRendered.position[1]-1.06)<1e-6);
 assert.match(await page.locator('#walkEyeState').textContent(),/下蹲视点 1\.06 m/);
 await page.keyboard.down("ControlRight");await page.keyboard.up("ControlLeft");
 await page.waitForTimeout(300);assert.equal((await pose()).bodyHeight,1.2);
 await page.keyboard.up("ControlRight");
 await page.waitForFunction(()=>labStock.viewState().walkCamera.bodyHeight===1.70);
 await page.waitForFunction(()=>Math.abs(window.__qaWalkRendered.position[1]-1.56)<1e-6);
 await page.keyboard.down("c");await page.waitForFunction(()=>labStock.viewState().walkCamera.bodyHeight===1.2);
 await page.keyboard.press("Space");await page.waitForTimeout(150);assert.equal((await pose()).footY,0);
 await page.keyboard.up("c");await page.waitForFunction(()=>labStock.viewState().walkCamera.bodyHeight===1.70);
 // Ctrl+F5 remains an unhandled browser chord; do not actually reload the regression page.
 const defaultNotPrevented=await page.evaluate(()=>{const e=new KeyboardEvent("keydown",{key:"F5",code:"F5",ctrlKey:true,bubbles:true,cancelable:true});document.querySelector("#scene").dispatchEvent(e);return !e.defaultPrevented;});
 assert(defaultNotPrevented);
 // In-place space jump continues independently of keys and lands once even while held.
 await page.evaluate(()=>{window.__walkJumpTrace=[];const b=window.__LABSPACE_THREE_BRIDGE__,r=b.renderFrame;b.renderFrame=function(s){if(labspaceStatus().walk)window.__walkJumpTrace.push(labStock.viewState().walkCamera.footY);return r.call(this,s)};});
 await page.keyboard.down("Space");
 await page.waitForFunction(()=>labStock.viewState().walkCamera.footY>.025,null,{timeout:45000});
 await page.waitForFunction(()=>window.__qaWalkRendered.position[1]>1.585,null,{timeout:45000});
 await page.keyboard.down("Space"); // repeated keydown must not start a second jump
 await page.waitForFunction(()=>labStock.viewState().walkCamera.footY===0,null,{timeout:45000});
 await page.waitForTimeout(300);assert.equal((await pose()).footY,0);
 const trace=await page.evaluate(()=>window.__walkJumpTrace.slice());
 const apex=Math.max(...trace);assert(apex>.99&&apex<1.04,"bounded virtual jump apex");
 await page.keyboard.up("Space");await page.keyboard.press("Space");
 await page.waitForFunction(()=>labStock.viewState().walkCamera.footY>.02,null,{timeout:45000});
 await page.waitForFunction(()=>labStock.viewState().walkCamera.footY===0,null,{timeout:45000});

 // A focused input does not have its Space key consumed by the walkthrough.
 await page.evaluate(()=>{const n=document.createElement("input");n.id="qaWalkInput";n.style.position="fixed";document.body.append(n);n.focus();});
 await page.keyboard.press("Space");
 assert.equal(await page.locator('#qaWalkInput').inputValue()," ");
 await page.keyboard.down("ControlLeft");await page.waitForTimeout(250);assert.equal((await pose()).bodyHeight,1.70);await page.keyboard.up("ControlLeft");
 assert.equal((await pose()).footY,0);await page.evaluate(()=>document.getElementById("qaWalkInput").remove());
 if(await page.evaluate(()=>Boolean(document.pointerLockElement))){await page.keyboard.press("Escape");await page.waitForFunction(()=>!document.pointerLockElement);}
 await page.locator('#walkExitBtn').click();assert.equal(await page.evaluate(()=>labspaceStatus().walk),false);
 await page.locator('#walkthroughBtn').click();await page.locator('#walkStartBtn').click();await page.waitForFunction(()=>labspaceStatus().walk&&window.__qaWalkRendered?.fov===75);
 await page.waitForFunction(()=>!document.querySelector("#walkResumeBtn").disabled);if(!await page.evaluate(()=>Boolean(document.pointerLockElement)))await page.locator("#walkDragBtn").click();
 const reentered=await pose();assert.equal(reentered.footY,0);assert(same(reentered.yaw,0));assert.equal(await page.evaluate(()=>window.__qaWalkRendered.position[1]),1.56);
 await page.evaluate(()=>document.getElementById("scene").focus({preventScroll:true}));await page.keyboard.down("s");await page.waitForTimeout(450);await page.keyboard.up("s");
 const wallPose=await pose();assert(wallPose.x>=-3.511&&wallPose.x<reentered.x-.08,"real wall collision");
 if(await page.evaluate(()=>Boolean(document.pointerLockElement))){await page.keyboard.press("Escape");await page.waitForFunction(()=>!document.pointerLockElement);}
 await page.locator('#walkExitBtn').click();
 // Rejected capture does not silently re-enable desktop controls; user can retry.
 await page.evaluate(()=>{const c=document.querySelector("#scene");window.qaNativeLock=c.requestPointerLock;c.requestPointerLock=()=>Promise.reject(new DOMException("QA denied","NotAllowedError"));});
 await page.locator('#walkthroughBtn').click();await page.locator('#walkStartBtn').click();
 await page.waitForFunction(()=>document.querySelector("#walkMouseState").textContent.includes("暂停"));
 assert(await page.locator('#walkLockPrompt').isVisible());assert.equal(await page.evaluate(()=>document.pointerLockElement),null);
 const denied=await pose();await page.mouse.move(cx+260,cy-100);await page.mouse.move(cx-260,cy+100);await page.keyboard.press("Space");await page.waitForTimeout(250);assert.deepEqual(await pose(),denied,"denied capture freezes movement and jump");
 await page.evaluate(()=>{document.querySelector("#scene").requestPointerLock=window.qaNativeLock;});
 await page.locator('#walkResumeBtn').click();await page.waitForTimeout(350);
 if(lockedWalk)assert.equal(await page.evaluate(()=>document.pointerLockElement?.id),"scene");
 if(await page.evaluate(()=>Boolean(document.pointerLockElement))){await page.keyboard.press("Escape");await page.waitForFunction(()=>!document.pointerLockElement);}
 await page.locator('#walkExitBtn').click();
 const walkthroughQA={locked:lockedWalk,relocked,drag:true,deniedPauses:true,freeMotionIgnored:true,eye:1.56,crouchEye:1.06,crouchBody:1.2,dualControl:true,crouchJumpRejected:true,browserCtrlF5Preserved:true,apex,landing:true,wall:true};


 // Follow the real aisle from the original walkthrough entrance. No test-only pose
 // setter: the public keyboard controls alone must reach and land on both original surfaces.
 await page.locator('#walkthroughBtn').click();await page.locator('#walkStartBtn').click();
 await page.waitForFunction(()=>labspaceStatus().walk&&!document.querySelector('#walkResumeBtn').disabled);
 if(!await page.evaluate(()=>!!document.pointerLockElement))await page.locator('#walkDragBtn').click();
 const moveAxis=async(key,axis,goal,sign)=>{
   await page.keyboard.down(key);try{
     await page.waitForFunction(({axis,goal,sign})=>sign*(labStock.viewState().walkCamera[axis]-goal)>=0,{axis,goal,sign},{timeout:18000});
   }finally{await page.keyboard.up(key);}
 };
 const jumpTo=async goal=>{
   await page.keyboard.down("w");try{
     await page.keyboard.press("Space");
     await page.waitForFunction(goal=>labStock.viewState().walkCamera.x>=goal,goal,{timeout:12000});
   }finally{await page.keyboard.up("w");}
 };
 const landAt=async(height,support)=>{
   await page.waitForFunction(({height,support})=>{const a=labStock.viewState().walkCamera;return a.grounded&&a.support===support&&Math.abs(a.footY-height)<.003;},{height,support},{timeout:12000});
   return pose();
 };
 await moveAxis("w","x",-2.50,1);await moveAxis("d","z",2.47,1);
 await jumpTo(-1.30);
 const blueTop=await landAt(.55,"pump-platform-black-deck");
 await page.keyboard.press("v");await page.waitForFunction(()=>labStock.viewState().walkCamera.view==="third"&&window.__qaWalkRendered?.avatar===true&&window.__qaWindow.trees.length===0&&window.__qaWindow.sky.length===0&&window.__qaWindow.ground.length===0); landscapeQA.third=true;
 const blueThird=await pose();assert.equal(blueThird.footY,blueTop.footY);assert.equal(blueThird.x,blueTop.x);assert.equal(blueThird.z,blueTop.z);
 await page.keyboard.down("c");await page.waitForFunction(()=>labStock.viewState().walkCamera.bodyHeight===1.20);assert.equal((await pose()).footY,blueTop.footY);
 await page.keyboard.up("c");await page.waitForFunction(()=>labStock.viewState().walkCamera.bodyHeight===1.70);
 await page.keyboard.press("Space");await page.waitForFunction(()=>labStock.viewState().walkCamera.footY>1.4);await landAt(.55,"pump-platform-black-deck");
 if(await page.evaluate(()=>!!document.pointerLockElement)){
   await page.keyboard.press("Escape");await page.waitForFunction(()=>!document.pointerLockElement);
   assert.equal((await pose()).footY,blueTop.footY);
   await page.locator('#walkResumeBtn').click();await page.waitForFunction(()=>!!document.pointerLockElement);
 }
 await page.keyboard.press("v");await page.waitForFunction(()=>labStock.viewState().walkCamera.view==="first"&&window.__qaWindow.trees.length===5); landscapeQA.returnFirst=true;
 await moveAxis("s","x",-2.58,-1);await landAt(0,"floor");
 await moveAxis("a","z",-1.64,-1);await moveAxis("w","x",-.10,1);await jumpTo(.50);
 const deskTop=await landAt(.80,"computer-desk");
 await page.keyboard.press("v");await page.waitForFunction(()=>labStock.viewState().walkCamera.view==="third"&&window.__qaWalkRendered?.avatar===true);
 assert.equal((await pose()).footY,deskTop.footY);
 await page.keyboard.press("v");await page.waitForFunction(()=>labStock.viewState().walkCamera.view==="first"&&window.__qaWindow.trees.length===5); landscapeQA.returnFirst=true;
 await moveAxis("s","x",-.10,-1);await landAt(0,"floor");
 if(await page.evaluate(()=>!!document.pointerLockElement)){await page.keyboard.press("Escape");await page.waitForFunction(()=>!document.pointerLockElement);}
 await page.locator('#walkExitBtn').click();
 walkthroughQA.platforms={blue:blueTop.footY,desk:deskTop.footY,repeat:true,crouch:true,drop:true,third:true};

 // Test the real wheel input through the shared orbit camera used by both renderers.
 await page.evaluate(()=>{
   const bridge=window.__LABSPACE_THREE_BRIDGE__,render=bridge.renderFrame;
   bridge.renderFrame=function(state){
     window.__qaZoomCamera={position:[...state.position],target:[...state.target],near:state.near,far:state.far,fov:state.fov,
       distance:Math.hypot(...state.position.map((v,i)=>v-state.target[i]))};
     return render.call(this,state);
   };
 });
 const zoomWait=async d=>page.waitForFunction(d=>Math.abs(window.__qaZoomCamera?.distance-d)<1e-7,d);
 const wheel=async delta=>{
   const box=await page.locator('#scene').boundingBox();
   assert(box);await page.mouse.move(box.x+box.width*.55,box.y+box.height*.45);
   await page.mouse.wheel(0,delta);
 };
 await page.locator('[data-view="door"]').click();await zoomWait(13.2);
 await wheel(-120);await zoomWait(13.2*Math.exp(-.12));
 await wheel(-5000);await zoomWait(.8);
 await wheel(-5000);await zoomWait(.8);
 await wheel(5000);await zoomWait(35);
 await wheel(5000);await zoomWait(35);
 for(const [view,distance] of [['3d',14.2],['top',14.8],['front',14.8],['door',13.2]]){
   await page.locator('[data-view="'+view+'"]').click();await zoomWait(distance);
 }
 const labelState=async()=>page.locator('#inspector [data-layer-field="purpose"]').evaluateAll(e=>e.map(x=>x.value));
 assert.equal(await page.locator('body').getAttribute('data-lab-ui-mode'),'browse');
 const lookup=page.locator('#uiObjectSearch');
 await lookup.fill('安全帽');
 const matches=page.locator('#uiSearchResults button');
 assert.equal(await matches.count(),1);
 await page.locator('[data-search-object="pump-blue-rack"][data-search-layer="4"]').click();
 const layer=page.locator('#uiBrowsePanel [data-ui-layer="4"]');
 assert.match(await layer.innerText(),/蓝色安全帽5顶/);
 assert.equal(await layer.getAttribute('data-active'),'true');
 assert.equal(await page.locator('#inspector').isVisible(),false);
 const wall=await page.evaluate(()=>window.labspaceUI.read().selected.clearances);
 assert(Math.abs(wall.doorway-.58)<1e-8&&Math.abs(wall.right-.017)<1e-8);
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
 await page.locator('#objectList .object-row').filter({hasText:'蓝色置物架'}).click(); await page.locator('#objectList .object-row').filter({hasText:'蓝色置物架'}).click();

 await openPanel(page,'#uiDisplayMenu');
 await horizontalFit(page,'#uiDisplayMenu .ui-menu-panel');
 await page.locator('#realisticToggle').click();
 assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'false');
 assert.deepEqual(await labelState(),purposes);
 await page.keyboard.press('Escape');
 await wheel(-5000);
 await openPanel(page,'#uiDisplayMenu');
 await page.locator('#realisticToggle').click();
 assert.equal(await page.locator('#realisticToggle').getAttribute('aria-pressed'),'true');
 await zoomWait(.8);
 await page.keyboard.press('Escape');
 await page.locator('[data-view="door"]').click();await zoomWait(13.2);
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
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),16);
 await openPanel(page,'#uiDisplayMenu');
 await page.locator('#undoBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),15);
 await page.locator('#redoBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().objects),16);
 await page.keyboard.press('Escape');
 await openPanel(page,'#uiRoomSettings');
 await page.locator('#roomW').fill('8.25');
 await page.locator('#applyRoom').click();
 assert((await page.locator('#roomSizeChip').textContent()).includes('8.25'));
 await openPanel(page,'#uiFileMenu');
 await horizontalFit(page,'#uiFileMenu .ui-menu-panel');
 await page.locator('#saveBtn').click();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('labspace-public-layout-v1')));
 assert.equal(saved.room.w,8.25);assert.equal(saved.objects.length,16);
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
 // First-person movement keeps its original FOV/near range and ignores wheel zoom.
 await page.locator('[data-view="door"]').click();await zoomWait(13.2);
 await wheel(-5000);await zoomWait(.8);
 await page.locator('#walkthroughBtn').click();
 await page.locator('#walkStartBtn').click();
 await page.waitForFunction(()=>labspaceStatus().walk);
 await page.waitForFunction(()=>window.__LABSPACE_THREE_BRIDGE__.lightingStatus().frameWalk===true);
 await page.waitForFunction(()=>window.__qaZoomCamera?.fov===75);
 const firstPersonBefore=await page.evaluate(()=>window.__qaZoomCamera);
 await page.mouse.wheel(0,-5000);await page.waitForTimeout(180);
 const firstPersonAfter=await page.evaluate(()=>window.__qaZoomCamera);
 assert.deepEqual(firstPersonAfter,firstPersonBefore);assert.equal(firstPersonAfter.near,.045);
 const locked=await page.evaluate(()=>Boolean(document.pointerLockElement));
 if(locked){
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.pointerLockElement);
 }
 await page.locator('#walkExitBtn').click();
 assert.equal(await page.evaluate(()=>labspaceStatus().walk),false);
 await zoomWait(.8);await page.locator('[data-view="door"]').click();await zoomWait(13.2);
 // Migrate a browser-saved prior rack layout without dropping a custom edit or object.
 const migration=await browser.newContext({viewport:{width:1000,height:800},offline:true});
 const migrated=await migration.newPage();
 migrated.on('pageerror',error=>errors.push(String(error)));
 await migrated.goto(url);await ready(migrated);
 await migrated.evaluate(()=>{
   const data=structuredClone(window.LABSPACE_LAYOUT);
   data.objects=data.objects.filter(o=>!['pump-hose-rack','pump-blue-rack'].includes(o.id));
   data.objects.push({id:'tool-rack-1',type:'shelf',name:'Old rack',x:.575,z:6.337,w:.5,d:1,h:2,yaw:-Math.PI/2});
   data.objects.push({id:'custom-keep',type:'cabinet',name:'Custom object',x:3,z:5,w:.5,d:.5,h:1,yaw:0});
   data.objects.find(o=>o.id==='tool-rack-3').x=.45;
   localStorage.setItem('labspace-public-layout-v1',JSON.stringify({version:'public-v2',coordinateSystem:'lower-left-floor-corner',room:data.room,objects:data.objects}));
 });
 await migrated.reload();await ready(migrated);
 const migratedCatalog=await migrated.evaluate(()=>labspaceUI.read().catalog);
 assert(migratedCatalog.some(o=>o.id==='custom-keep'));
 assert(migratedCatalog.some(o=>o.id==='pump-hose-rack'));
 assert(migratedCatalog.some(o=>o.id==='pump-blue-rack'));
 assert(!migratedCatalog.some(o=>o.id==='tool-rack-1'));
 await migrated.evaluate(()=>labspaceUI.choose('tool-rack-3',false));
 assert(Math.abs((await migrated.evaluate(()=>labspaceUI.read().selected.clearances.doorway))-.20)<1e-8);
 await migration.close();
 const narrow={};
 for(const [width,height] of [[390,844],[320,844],[844,390]]){
  const phone=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,offline:true});
  const p=await phone.newPage();
  p.on('pageerror',error=>errors.push(String(error)));
  p.on('request',r=>{if(!r.url().startsWith('file:')&&!r.url().startsWith('blob:null/'))external.push(r.url());});
  await p.goto(url);
  await ready(p);
  await p.waitForFunction(()=>window.__LABSPACE_THREE_BRIDGE__?.lightingStatus()?.shadowPasses>0);
  const lighting=await p.evaluate(()=>window.__LABSPACE_THREE_BRIDGE__.lightingStatus());
  assert([1024,1536].includes(lighting.shadowSize));
  assert(lighting.pixelRatio<=1.45);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await openPanel(p,'#uiFileMenu');await horizontalFit(p,'#uiFileMenu .ui-menu-panel');
  await p.keyboard.press('Escape');
  await openPanel(p,'#uiDisplayMenu');await horizontalFit(p,'#uiDisplayMenu .ui-menu-panel');
  await p.keyboard.press('Escape');
  await p.locator('#uiObjectSearch').fill('深蓝色周转箱');
  const target=p.locator('[data-search-object="tool-rack-3"][data-search-layer="2"]');
  assert.equal(await target.count(),1);
  await target.click();
  await horizontalFit(p,'#uiInspector');
  const narrowLogo=await checkBrand(p);
  assert.equal(await p.locator('#uiShowDetails').getAttribute('aria-expanded'),'true');
  assert.equal(await p.locator('#uiInspector').getAttribute('role'),'dialog');
  assert(await p.locator('.workspace .sidebar.left').evaluate(el=>el.inert));
  assert.match(await p.locator('#uiBrowsePanel [data-ui-layer="2"]').innerText(),/深蓝色周转箱/);
  await p.locator('#uiHideDetails').click();
  assert.equal(await p.locator('#uiInspector').isVisible(),false);
  assert.equal(await p.evaluate(()=>document.activeElement.id),'uiObjectSearch');
  narrow[width]={menusInsideViewport:true,details:true,objects:15,logo:narrowLogo};
  await phone.close();
 }
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 const progressiveStartup=await verifyProgressiveStartup(browser);
 const report={status,gl,narrow,brandQA,external,errors,walkthroughQA,windowQA,landscapeQA,progressiveStartup,automaticCAD:true,addUndoRedo:true,fileRoundTrip:true,walk:true,storageMigration:true,wheelZoom:{nearDistance:.8,farDistance:35,reset:true,walkUnchanged:true}};
 await writeFile(new URL('ui-lookup-browser-check.json',qa),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
} finally {
 await browser.close();
}
