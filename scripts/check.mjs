import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const read = p => readFile(new URL(p, root), 'utf8');
const entries = new Set(['src/stock-domain.js','src/qr-code.js','src/stock-labels.js','assets/QR-LICENSE.txt','src/boxes.js','inventory.html','src/stock.js','src/stock.css','src/stock-store.js','scripts/test-stock.mjs','scripts/test-labels.mjs','scripts/test-online-embed.mjs','.gitignore','.nojekyll','README.md','index.html','package.json','package-lock.json',
  'src/index.template.html','src/labspace.css','src/labspace.js','src/layout-data.js','src/pbr-renderer.js',
  'assets/lab102-team-brand.png','assets/honour-photo-atlas.js','assets/cad-payloads.js','assets/labspace-pbr-r160.js','assets/THREE-LICENSE.txt','scripts/build.mjs','scripts/build-pbr.mjs','scripts/check.mjs','scripts/test-browser.mjs','docs/publication.md']);
const movementRuntime=['movement-assets/movement.css','movement-assets/pegboard-ui.css','movement-assets/photo-ui.css','movement-assets/deployment-config.js','movement-assets/photo-ui.js','movement-assets/auth-crypto.js','movement-assets/jsqr.js','movement-assets/locations.js','movement-assets/tool-groups.js','movement-assets/pegboard-ui.js','movement-assets/inspection-ui.js','movement-assets/form.js','movement-assets/dingtalk.js'];
for(const p of ['movement.html','movement-assets/JSQR-LICENSE.txt',...movementRuntime])entries.add(p);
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
const suppliedBrand=await readFile(new URL('assets/lab102-team-brand.png',root));
if(digest(suppliedBrand)!=='95b96081d42cf3beb5ef217350c4db3e7619d3d2e91725f8d7977a9f8731b74e'||suppliedBrand.readUInt32BE(16)!==1213||suppliedBrand.readUInt32BE(20)!==330)
 throw new Error('Header brand must be the user-supplied original 1213 x 330 PNG without resampling.');
const honourScope={window:{}};
runInNewContext(await read('assets/honour-photo-atlas.js'),honourScope);
const photoAtlas=honourScope.window.LABSPACE_HONOUR_ATLAS;
if(!photoAtlas || photoAtlas.width!==1340 || photoAtlas.height!==890 ||
   digest(Buffer.from(photoAtlas.webp,'base64'))!=='65c4810863911ce34911c26efa5bcb15d19aeff3a876fc88971bb602774210d0' ||
   Object.keys(photoAtlas.rects||{}).length!==18)throw new Error('Unreviewed honour display texture atlas');
const honourExpected=['team-wall','honour-title',...Array.from({length:4},(_,i)=>'plaque-'+i),...Array.from({length:12},(_,i)=>'certificate-'+i)];
if(honourExpected.some(k=>!photoAtlas.rects[k]))throw new Error('Missing original display artwork');
for(const [key,box] of Object.entries(photoAtlas.rects)){
 const [x,y,w,h]=box;
 if(x<0||y<0||w<=0||h<=0||x+w>photoAtlas.width||y+h>photoAtlas.height)throw new Error('Invalid display atlas crop: '+key);
}
// Release baseline after the approved display-surface extension; retain all original CAD and unrelated scene geometry.
const original3d = {
 'src/layout-data.js':'a436b181ca84af0c4105f0ebed4fd8c1d077648d0ce452c4842548ff9cb2a46b',
 'src/pbr-renderer.js':'2b5099105a9be0539d00b2e535a2c9250699e708c9a840a65d52a699a2d645e0',
 'assets/cad-payloads.js':'17327b81db611ace6fc033fa155eca722b6cff5946c5fe817a0bb8f05d7ae34a',
 'assets/labspace-pbr-r160.js':'ac62a9021935bcfb3903c4a995804d0a9c2be878f099393f99eb61869f8c2fc0',
 'assets/THREE-LICENSE.txt':'852e0e8699169bf9f6fdc6bda3e682d078dcbc738b5d33e74df594721bff271d'
};
for (const [name,sha] of Object.entries(original3d)) {
 if (digest(await readFile(new URL(name, root)))!==sha) throw new Error('Protected original R14 file differs: '+name);
}
// Preserve the original room and all non-storage objects in semantic layout data.
const layoutScope={window:{}};
runInNewContext(await read('src/layout-data.js'),layoutScope);
const layout=layoutScope.window.LABSPACE_LAYOUT;
const updatedRackIds=new Set(['tool-rack-1','tool-rack-2','tool-rack-3','pump-hose-rack','pump-blue-rack']);
const immutableLayout={room:layout.room,objects:layout.objects.filter(o=>!updatedRackIds.has(o.id))};
if(digest(JSON.stringify(immutableLayout))!=='ba597c65c5c509916861921f1a6f239c95e72ddb514ab355322ac153035820b8')
 throw new Error('Unrelated R14 room or equipment layout changed.');
const rackById=id=>layout.objects.find(o=>o.id===id);
const expectedRacks={
 'tool-rack-2':[.4,5.418552681504338,1.2,.5,2.5,-Math.PI/2],
 'tool-rack-3':[.4,3.05035083205241,2,.5,2.5,-Math.PI/2],
 'pump-hose-rack':[2.84,.267,2,.5,2,0],
 'pump-blue-rack':[1.18,.267,1.2,.5,2,0]
};
for(const [id,expected] of Object.entries(expectedRacks)){
 const o=rackById(id);
 if(!o||JSON.stringify([o.x,o.z,o.w,o.d,o.h,o.yaw])!==JSON.stringify(expected))
   throw new Error('Unexpected rack dimensions or placement: '+id);
}
if(layout.objects.length!==15||rackById('tool-rack-1')||
   layout.rackLayers['pump-hose-rack']?.length!==3||layout.rackLayers['pump-blue-rack']?.length!==5)
 throw new Error('Unexpected storage-rack inventory.');
// Verify both added footprints remain inside the floor plan and clear neighboring equipment.
const bounds=o=>{
 const hx=(Math.abs(Math.cos(o.yaw||0))*o.w+Math.abs(Math.sin(o.yaw||0))*o.d)/2;
 const hz=(Math.abs(Math.sin(o.yaw||0))*o.w+Math.abs(Math.cos(o.yaw||0))*o.d)/2;
 return [o.x-hx,o.x+hx,o.z-hz,o.z+hz];
};
for(const id of ['pump-hose-rack','pump-blue-rack']){
 const a=bounds(rackById(id));
 if(a[0]<0||a[1]>layout.room.w||a[2]<0||a[3]>layout.room.d)throw new Error('Rack outside room: '+id);
 for(const other of layout.objects.filter(o=>o.id!==id)){
  const b=bounds(other);
  if(Math.min(a[1],b[1])-Math.max(a[0],b[0])>1e-7&&Math.min(a[3],b[3])-Math.max(a[2],b[2])>1e-7)
   throw new Error('New rack overlaps equipment: '+id+' / '+other.id);
 }
}
const core=await read('src/labspace.js');
// Exercise the actual controller in isolated collision fixtures; do not modify the furnished scene.
const walkSection=(a,b)=>core.slice(core.indexOf(a),core.indexOf(b,core.indexOf(a)+a.length));
const walkHarness=walkSection("const WALK_BODY_HEIGHT","let walkReturnCamera=")+
 "\n"+walkSection("function pumpWallCabinetPlan(","function embeddedCabinetDoorArt(")+
 "\n"+walkSection("function walkPointBlocked(","function updateWalkLockUI()")+
 "\n"+walkSection("function walkCameraPose(){","function updateCamera(){");
const walkUnit=runInNewContext(walkHarness+"\nwalkMode=true;walkCamera={x:0,z:0,yaw:0,pitch:0,footY:0};requestWalkJump();\nlet apex=0;for(let i=0;i<240;i++){updateWalkJump(1/120);apex=Math.max(apex,walkCamera.footY);}\nconst landed=walkCamera.footY===0;requestWalkJump();const held=walkVerticalSpeed===0;\nwalkJumpHeld=false;requestWalkJump();updateWalkJump(.1);const beforeSecond=walkVerticalSpeed;walkJumpHeld=false;requestWalkJump();\nconst doubleRejected=walkVerticalSpeed===beforeSecond;\nresetWalkJump();walkJumpHeld=false;room.h=1.82;requestWalkJump();\nlet top=0;for(let i=0;i<240;i++){updateWalkJump(1/120);top=Math.max(top,walkCamera.footY);}\nroom.h=4.2;objects=[{x:0,z:0,yaw:0,w:1,d:1,h:2,boxes:[{minX:-.3,maxX:.3,minZ:-.3,maxZ:.3,minY:1.80,maxY:2.0}]}];\nwalkJumpHeld=false;requestWalkJump();let overhead=0;\nfor(let i=0;i<240;i++){updateWalkJump(1/120);overhead=Math.max(overhead,walkCamera.footY);}\nobjects=[{x:.60,z:0,yaw:0,w:.2,d:.5,h:.5,boxes:[{minX:-.10,maxX:.1,minZ:-.25,maxZ:.25,minY:0,maxY:.5}]}];\nwalkCamera.x=0;walkCamera.z=0;walkCamera.footY=.2;moveWalkCamera(1,0);const obstacle=walkCamera.x<=.29001;\nobjects=[];resetWalkJump();walkCamera.x=0;moveWalkCamera(9,0);const wall=walkCamera.x<=7.58/2-.28;\nwalkCamera.yaw=0;walkCamera.pitch=0;updateWalkLook(100,0);const right=Math.abs(walkCamera.yaw-.22)<1e-8;\nupdateWalkLook(-100,0);const left=Math.abs(walkCamera.yaw)<1e-8;let total=0;\nfor(let i=0;i<70;i++){const a=walkCamera.yaw;updateWalkLook(100,0);total+=Math.atan2(Math.sin(walkCamera.yaw-a),Math.cos(walkCamera.yaw-a));}\nupdateWalkLook(0,-9999);\nwalkCamera.x=0;walkCamera.z=0;resetWalkJump();walkJumpHeld=false;walkCamera.bodyHeight=WALK_BODY_HEIGHT;\nwalkCrouchKeys.add('ControlLeft');walkCrouchKeys.add('ControlRight');updateWalkCrouch(.04);const smoothly=Math.abs(walkBodyHeight()-1.60)<1e-9;for(let i=0;i<20;i++)updateWalkCrouch(.02);\nconst lowEye=walkEyeHeight(),lowBody=walkBodyHeight();walkCrouchKeys.delete('ControlLeft');updateWalkCrouch(.1);const eitherHeld=walkBodyHeight()===WALK_CROUCH_HEIGHT;requestWalkJump();const crouchJumpRejected=walkVerticalSpeed===0;walkJumpHeld=false;\nobjects=[{x:.7,z:0,yaw:0,w:.4,d:1,h:1.6,boxes:[{minX:-.2,maxX:.2,minZ:-.5,maxZ:.5,minY:1.3,maxY:1.6}]}];moveWalkCamera(.7,0);const under=walkCamera.x>.69;walkCrouchKeys.clear();for(let i=0;i<20;i++)updateWalkCrouch(.02);const lowCeiling=walkCrouchBlocked&&walkBodyHeight()===WALK_CROUCH_HEIGHT;\nrequestWalkJump();const blockedJump=walkVerticalSpeed===0;walkJumpHeld=false;moveWalkCamera(-.7,0);for(let i=0;i<20;i++)updateWalkCrouch(.02);const stood=walkBodyHeight()===WALK_BODY_HEIGHT&&!walkCrouchBlocked;\nobjects=[];requestWalkJump();updateWalkJump(.1);walkCrouchKeys.add('KeyC');updateWalkCrouch(.2);const airUnchanged=walkBodyHeight()===WALK_BODY_HEIGHT;walkCrouchKeys.clear();resetWalkJump();walkJumpHeld=false;\nconst crouch={smoothly,lowEye,lowBody,eitherHeld,crouchJumpRejected,under,lowCeiling,blockedJump,stood,airUnchanged};\nobjects=[{id:'test-table',x:.9,z:0,yaw:0,w:1,d:1,h:.8,boxes:[{minX:-.5,maxX:.5,minZ:-.5,maxZ:.5,minY:0,maxY:.8,walkAbove:true,walkSurface:{id:'table'}}]}];\nwalkCamera.x=0;walkCamera.z=0;resetWalkJump();walkJumpHeld=false;requestWalkJump();for(let i=0;i<100;i++){updateWalkJump(.01);if(i<65)moveWalkCamera(.018,0);}\nconst platformLand=Math.abs(walkCamera.footY-.8)<.0001&&walkIsGrounded()&&walkCamera.support==='table';\nwalkJumpHeld=false;requestWalkJump();let secondApex=walkCamera.footY;for(let i=0;i<120;i++){updateWalkJump(.01);secondApex=Math.max(secondApex,walkCamera.footY);}const repeatTop=secondApex>1.81&&Math.abs(walkCamera.footY-.8)<1e-6;\nwalkCrouchKeys.add('KeyC');for(let i=0;i<20;i++)updateWalkCrouch(.02);const topCrouch=walkBodyHeight()===WALK_CROUCH_HEIGHT&&Math.abs(walkCamera.footY-.8)<1e-6;walkCrouchKeys.clear();for(let i=0;i<20;i++)updateWalkCrouch(.02);\nmoveWalkCamera(1.5,0);const dropStarted=!walkIsGrounded();for(let i=0;i<120;i++)updateWalkJump(.01);const dropped=walkIsGrounded()&&walkCamera.footY===0;\nconst highBlock={x:.8,z:0,yaw:0,w:.5,d:1,h:1.6,boxes:[{minX:-.25,maxX:.25,minZ:-.5,maxZ:.5,minY:0,maxY:1.6}]};objects=[highBlock];walkCamera.x=0;walkCamera.z=0;walkJumpHeld=false;requestWalkJump();for(let i=0;i<100;i++){updateWalkJump(.01);moveWalkCamera(.018,0);}const tallRejected=walkCamera.x<.35&&walkCamera.footY===0;\nobjects=[];const cameraWall=walkCameraLimit([-3.2,1.4,0],[-1,0,0],2.65);resetWalkJump();const cabinet=pumpWallCabinetPlan(room.w,room.d,room.h);const cabinetBlocked=walkPointBlocked(cabinet.minX-.05,cabinet.center,1.70,0)&&!walkPointBlocked(cabinet.minX-.23,cabinet.center,1.70,0);const cabinetCamera=walkCameraLimit([2.9,1.35,cabinet.center],[1,0,0],2);const cabinetCameraBlocked=cabinetCamera>.49&&cabinetCamera<.55;const platforms={platformLand,repeatTop,topCrouch,dropStarted,dropped,tallRejected,cameraWall,cabinetBlocked,cabinetCameraBlocked};\nclearWalkLook();queueWalkLook(1428,0);queueWalkLook(NaN,10);const warpRejected=walkLookX===0&&walkLookY===0;queueWalkLook(350,0);const sampleBound=walkLookX===120;for(let i=0;i<20;i++)queueWalkLook(100,0);const frameBound=walkLookX===150;clearWalkLook();\n({apex,top,overhead,landed,held,doubleRejected,obstacle,wall,right,left,total,crouch,platforms,warpRejected,sampleBound,frameBound,wrapped:Math.abs(walkCamera.yaw)<=Math.PI,pitch:walkCamera.pitch,eye:getThreeCameraState().position[1]})",{room:{w:7.58,d:9.6,h:4.2},objects:[],isObjectEffectivelyVisible:()=>true,
 activeZoneFocus:null,getWalkObjectCollision:o=>({normalized:false,boxes:o.boxes}),roomToWorld:(x,z)=>[x,z],Math,Number,walkKeys:new Set(),walkLastFrame:0,walkLastPointer:null,walkDragLook:false,$:()=>({classList:{remove(){}}}),canvas:{hasPointerCapture:()=>false}});
if(!(walkUnit.apex>1.02&&walkUnit.apex<1.04&&walkUnit.top>.09&&walkUnit.top<=.1051&&walkUnit.overhead>.09&&walkUnit.overhead<=.1001&&walkUnit.landed&&walkUnit.held&&walkUnit.doubleRejected&&walkUnit.obstacle&&walkUnit.wall&&walkUnit.right&&walkUnit.left&&walkUnit.total>Math.PI*4&&walkUnit.crouch.smoothly&&Math.abs(walkUnit.crouch.lowEye-1.06)<1e-8&&walkUnit.crouch.lowBody===1.2&&walkUnit.crouch.eitherHeld&&walkUnit.crouch.crouchJumpRejected&&walkUnit.crouch.under&&walkUnit.crouch.lowCeiling&&walkUnit.crouch.blockedJump&&walkUnit.crouch.stood&&walkUnit.crouch.airUnchanged&&walkUnit.platforms.platformLand&&walkUnit.platforms.repeatTop&&walkUnit.platforms.topCrouch&&walkUnit.platforms.dropStarted&&walkUnit.platforms.dropped&&walkUnit.platforms.tallRejected&&walkUnit.platforms.cameraWall>.34&&walkUnit.platforms.cameraWall<.36&&walkUnit.platforms.cabinetBlocked&&walkUnit.platforms.cabinetCameraBlocked&&walkUnit.warpRejected&&walkUnit.sampleBound&&walkUnit.frameBound&&walkUnit.wrapped&&walkUnit.pitch===1.2&&walkUnit.eye===1.56))throw Error("Walkthrough physics regression: "+JSON.stringify(walkUnit));
console.log("Walkthrough geometry/jump checks passed: "+JSON.stringify(walkUnit));

// Verify the original protected code separately from the two approved visual-only fixtures.
const decorPattern=/\n\/\* LABSPACE_DECOR_START \*\/[\s\S]*?\/\* LABSPACE_DECOR_END \*\/\n/g;
if([...core.matchAll(decorPattern)].length!==1 || !core.includes('function drawRackInfoFixture(o)') || !core.includes('function drawHonourCorner()'))throw new Error('Missing display-only fixtures');
// Normalize only the approved PBR-only metadata and scope calls; the exact original geometry/pick/camera hashes below remain unchanged.
const lightingMetadata=[
 ['function drawMesh(mesh,model,color,roundBox=true,materialTag=""){','function drawMesh(mesh,model,color,roundBox=true){'],
 ['addMesh(mesh===cube&&roundBox?roundedCube:mesh,model,color,materialTag);','addMesh(mesh===cube&&roundBox?roundedCube:mesh,model,color);'],
 ['drawMesh(m.shell,matrix,color,false,"plastic");','drawMesh(m.shell,matrix,color,false);'],
 ['drawMesh(m.rim,matrix,transparent?"#a6bec2":shelfTint(color,1.09),false,"plastic");','drawMesh(m.rim,matrix,transparent?"#a6bec2":shelfTint(color,1.09),false);'],
 ['drawMesh(m.ribs,matrix,transparent?"#a6bec2":shelfTint(color,.91),false,"plastic");','drawMesh(m.ribs,matrix,transparent?"#a6bec2":shelfTint(color,.91),false);'],
 ['drawMesh(m.lid,matrix,shelfTint(color,1.11),false,"plastic");','drawMesh(m.lid,matrix,shelfTint(color,1.11),false);'],
 ['drawMesh(mesh,modelMatrix(...pt,r,h,r,o.yaw+yaw,rx,rz),color,false,color==="#273036"?"rubber":"bare-metal");','drawMesh(mesh,modelMatrix(...pt,r,h,r,o.yaw+yaw,rx,rz),color,false);'],
 ['drawMesh(h.mesh,model,h.color,false,"rubber");','drawMesh(h.mesh,model,h.color,false);'],
 ['    const shading=realisticRendering?window.__LABSPACE_THREE_BRIDGE__:null;\n    shading?.setScope?.("room");drawRoom();if(!walkMode)drawGrid();shading?.setScope?.("wall-fixture");drawStorageWallFixtures();shading?.setScope?.("honour");drawHonourCorner();','    drawRoom();if(!walkMode)drawGrid();drawStorageWallFixtures();drawHonourCorner();'],
 ['      shading?.setScope?.(o.type);\n',''],
 ['bridge.beginFrame({room:[room.w,room.h,room.d],walk:walkMode});','bridge.beginFrame();']
];
let approvedLightingCore=core;
for(const [newCode,oldCode] of lightingMetadata){
 if(approvedLightingCore.split(newCode).length!==2)throw Error('Expected approved lighting-only metadata: '+newCode);
 approvedLightingCore=approvedLightingCore.replace(newCode,oldCode);
}
const startupMetadata=[
 ['        if(o.type==="rig")invalidateCAD("steering");else if(o.type==="suspension")invalidateCAD("suspension");','        if(o.type==="rig")drawSteeringRigFallback(o);'],
 ['try{if(cadObjectReady(o))drawFrontMarker(o);if(selectedIds.includes(o.id))','try{drawFrontMarker(o);if(selectedIds.includes(o.id))'],
 ['  if(!firstSceneFrame)firstSceneFrame=performance.now();markCADRendered();updateCADMarkers();\n',''],
 ['for(const o of objects){if(!isObjectEffectivelyVisible(o)||!cadObjectReady(o))continue;const t=rayObject(ray,o);','for(const o of objects){if(!isObjectEffectivelyVisible(o))continue;const t=rayObject(ray,o);']
];
for(const [newCode,oldCode] of startupMetadata){
 if(approvedLightingCore.split(newCode).length!==2)throw Error('Expected approved startup-only change: '+newCode);
 approvedLightingCore=approvedLightingCore.replace(newCode,oldCode);
}
// The following are approved movement-only additions. Keep the exact geometry checks.
const locomotionMetadata=[
 ['    if(p.groupId==="platform"&&p.id.startsWith("pump-platform-grid-"))continue; // Decorative tread lines, not separate obstacles.\n',''],
 [`    if(walkColliderIsUseful(box,p.name||"")){
      if(p.groupId==="platform"){
        box.walkAbove=box.maxY<=WALK_MAX_STAND_TOP;
        if(p.shape==="box"&&Math.abs(p.rx||0)<1e-8&&Math.abs(p.rz||0)<1e-8&&
           /^(pump-platform-(blue-base|brown-spacer|black-deck)|pump-detail-11[1-4])$/.test(p.id)){
          const m=mul(groupMatrix,partMatrix);
          box.walkSurface={x:m[12],z:m[14],ux:m[0],uz:m[2],vx:m[8],vz:m[10],id:p.id};
        }
      }
      result.push(box);
    }`,'    if(walkColliderIsUseful(box,p.name||""))result.push(box);'],
 ['  }else if((o.type==="computerDesk"||o.type==="table"||o.id==="right-lower-box")&&o.h<=WALK_MAX_STAND_TOP){\n    result=buildWalkTableCollision(o);\n',''],
 ['    if(walkMode&&walkCamera.view==="third"){shading?.setScope?.("avatar");drawWalkAvatar();}\n',''],
 ['  if(walkMode){updateWalkMovement(now);if(walkInputActive()||!walkThirdPose)updateWalkThirdCamera(now);else walkFollowTime=now;}','  if(walkMode)updateWalkMovement(now);']
];
for(const [added,original] of locomotionMetadata){
 if(approvedLightingCore.split(added).length!==2)throw Error('Unexpected approved movement metadata: '+added);
 approvedLightingCore=approvedLightingCore.replace(added,original);
}
// The new render-only avatar is isolated immediately before the protected render loop.
approvedLightingCore=approvedLightingCore.replace(/function drawWalkAvatar\(\)\{[\s\S]*?\n\}\n(?=function drawSceneFrame\()/,'');
// Approved architectural materials and +X window wall: pin their exact code and separately
// verify the true net pane area. Normalize only this new architectural envelope to retain
// all existing unrelated renderer/geometry guards.
const envelopeStart=approvedLightingCore.indexOf("/* LABSPACE_WINDOW_START */"),envelopeEnd=approvedLightingCore.indexOf("function drawLines(",envelopeStart);
const newEnvelope=approvedLightingCore.slice(envelopeStart,envelopeEnd);
if(envelopeStart<0||digest(newEnvelope)!=="b8147682b5f8430e9005b59a9307e5b54adf58f39d0da35d9e4624f7a73097cc")throw Error("Approved window wall differs.");
const planStart=newEnvelope.indexOf("function pumpWindowPlan("),planEnd=newEnvelope.indexOf("function pumpWindowVisible(",planStart);
const windowPlan=runInNewContext(newEnvelope.slice(planStart,planEnd)+"\npumpWindowPlan("+layout.room.d+","+layout.room.h+")");
// A complete, non-overlapping architectural partition, retaining the independent small opening.
const windowPieces=[...windowPlan.walls,...windowPlan.frames,...windowPlan.panes],eps=1e-8;
const area=rects=>rects.reduce((a,p)=>a+p.w*p.h,0);
const counts=Object.fromEntries(["header","left-wing","right-wing","small"].map(g=>[g,windowPlan.panes.filter(p=>p.group===g).length]));
if(windowPlan.panes.length!==20||JSON.stringify(counts)!==JSON.stringify({header:10,"left-wing":4,"right-wing":4,small:2})||
   Math.abs(windowPlan.wallArea-40.32)>eps||Math.abs(windowPlan.glassArea-11.85927608)>eps||
   Math.abs(area(windowPieces)-windowPlan.wallArea)>eps||windowPlan.solidArea<windowPlan.wallArea*.60||
   windowPieces.some(p=>p.w<=0||p.h<=0||Math.abs(p.z)+p.w/2>layout.room.d/2+eps||p.y-p.h/2< -eps||p.y+p.h/2>layout.room.h+eps)||
   windowPieces.some((p,i)=>windowPieces.slice(i+1).some(q=>Math.min(p.z+p.w/2,q.z+q.w/2)-Math.max(p.z-p.w/2,q.z-q.w/2)>eps&&Math.min(p.y+p.h/2,q.y+q.h/2)-Math.max(p.y-p.h/2,q.y-q.h/2)>eps))||
   windowPlan.panes.some(p=>p.group!=="small"&&p.y+p.h/2<windowPlan.headerLow-eps&&Math.abs(p.z)-p.w/2<windowPlan.centralHalf-eps))
 throw Error("Invalid photo-led inverted-U wall geometry");
console.log("Inverted-U rear wall: clear glass "+windowPlan.glassArea.toFixed(3)+"/"+windowPlan.wallArea.toFixed(3)+" m2 (photo-estimated), "+windowPlan.panes.length+" panes, non-overlapping opaque wall partition.");
const cabinetPlanStart=newEnvelope.indexOf("function pumpWallCabinetPlan("),cabinetPlanEnd=newEnvelope.indexOf("function embeddedCabinetDoorArt(",cabinetPlanStart);
const cabinetPlan=runInNewContext(newEnvelope.slice(cabinetPlanStart,cabinetPlanEnd)+"\npumpWallCabinetPlan("+layout.room.w+","+layout.room.d+","+layout.room.h+")");
if(cabinetPlan.minZ<=windowPlan.smallZ+windowPlan.smallW/2||cabinetPlan.maxZ>=windowPlan.centralHalf||
   cabinetPlan.minX<=3.50||cabinetPlan.maxX>=layout.room.w/2+.07||cabinetPlan.minY!==0||
   cabinetPlan.maxY>=windowPlan.headerLow||cabinetPlan.width<.7||cabinetPlan.width>.9)throw Error("Invalid embedded control cabinet alignment");
// Render-only landscape is strictly gated by the actual walkthrough view. Exercise the
// production function with render-call spies; geometry and collision checks above remain exact.
const landscapeSource=newEnvelope.slice(newEnvelope.indexOf("function drawFirstPersonOutdoors("),newEnvelope.indexOf("function windowGlassSheen("));
const landscapeQA=runInNewContext(landscapeSource+"\nfunction drawDecorSurface(art,x,y,z,w,h,yaw,alpha,kind){calls.push({kind,x,z});}function drawMesh(mesh,m,color,flag,kind){calls.push({kind,x:m[0]});}const cases=[];for(const [walk,view] of [[false,'first'],[true,'third'],[true,'first'],[true,'third'],[false,'first']]){walkMode=walk;walkCamera.view=view;calls=[];drawFirstPersonOutdoors();cases.push(calls.slice());}cases",{
  room:{w:layout.room.w,d:layout.room.d},walkMode:false,walkCamera:{view:"first"},calls:[],cube:{},Math,
  outdoorDaylightArt:()=>"sky",outdoorTreeArt:i=>i,modelMatrix:(...m)=>m
});
if(landscapeQA.map(c=>c.length).join(",")!=="0,0,7,0,0"||
  landscapeQA[2].filter(c=>c.kind==="window-tree"&&c.x>layout.room.w/2).length!==5)throw Error("Landscape escaped first-person mode");
const priorRoomDrawing=`function drawRoom(){
  drawRoomBox(0,-.12,0,room.w,.24,room.d,"#9ba3a3");
  const wallH=room.h;
  const wallColor="#c4c8c3";

  if(walkMode){
    // Room enclosure remains 7.58 × 9.60 × 4.20 m; only the measured storage-wall bay is 4.59 × 2.66 m.
    drawRoomBox(0,wallH/2,-room.d/2,room.w,wallH,.14,wallColor);
    drawRoomBox(0,.105,-room.d/2+.078,room.w-.04,.21,.025,"#737d7e");
    drawRoomBox(0,wallH/2,room.d/2,room.w,wallH,.14,wallColor);
    drawRoomBox(room.w/2,wallH/2,0,.14,wallH,room.d,wallColor);
    const doorHeight=Math.min(Math.max(.1,Number(room.doorHeight)||2.6),wallH);
    drawLeftWallWithStorageBay(wallH,doorHeight,wallColor);
    drawRoomBox(0,wallH+.07,0,room.w,.14,room.d,wallColor);
    return;
  }

  // Rear wall kept plain. The left storage-wall bay uses the measured 459 × 266 cm elevation.
  drawRoomBox(0,wallH/2,-room.d/2,room.w,wallH,.14,wallColor);
  drawRoomBox(0,.105,-room.d/2+.078,room.w-.04,.21,.025,"#737d7e");

  const doorHeight=Math.min(Math.max(.1,Number(room.doorHeight)||2.6),wallH);
  const doorSideView=Math.sin(camera.yaw)<-.20;
  if(!doorSideView){
    drawLeftWallWithStorageBay(wallH,doorHeight,wallColor);
  }else{
    const wallX=-room.w/2,doors=originalLeftDoors();
    doors.forEach(door=>drawRoomBox(wallX+.04,.025,door.c,.10,.035,door.w,"#c7a56b"));
  }

  const edge=[
    -room.w/2,.012,-room.d/2, room.w/2,.012,-room.d/2,
    room.w/2,.012,-room.d/2, room.w/2,.012,room.d/2,
    room.w/2,.012,room.d/2, -room.w/2,.012,room.d/2,
    -room.w/2,.012,room.d/2, -room.w/2,.012,-room.d/2
  ];
  drawLines(edge,"#82939c",1.5);
}
`;
approvedLightingCore=approvedLightingCore.replace(newEnvelope,priorRoomDrawing)
 .replace('  const finish=color===ROOM_WALL_WHITE||color===ROOM_CEILING_WHITE||color===ROOM_FLOOR_BLUE;\n  drawMesh(cube,modelMatrix(x,y,z,w,h,d,yaw,rx,rz),color,false,finish?"room-finish":"");','  drawMesh(cube,modelMatrix(x,y,z,w,h,d,yaw,rx,rz),color,false);')
 .replace('drawLines(pts,realisticRendering?"#a1b6c4":"#a9becb",1);','drawLines(pts,realisticRendering?"#7f8b8d":"#b5c1c8",1);')
 .replace('    shading?.setScope?.("room");drawPumpWindowGlazing();\n','');
// Approved HUD-only inventory hint update, independent of rendering geometry.
if(approvedLightingCore.split('  updateWalkStockHint(now);\n').length!==2)throw Error('Unexpected HUD hint hook');
approvedLightingCore=approvedLightingCore.replace('  updateWalkStockHint(now);\n','');
const protectedCore=approvedLightingCore.replace(decorPattern,'')
 .replace('drawStorageWallFixtures();drawHonourCorner();','drawStorageWallFixtures();')
 .replace('try{renderObject(o);if(o.id==="tool-rack-2")drawRackInfoFixture(o)}catch(e){','try{renderObject(o)}catch(e){');
// Pin the original CAD, room, furniture, frames/decks and camera, separately from documented shelf display geometry.
const regions=[
 ["// ---------- Embedded SolidWorks","function gltfThreeGeometryData(","b98648b99993703d5434dae1a306b68b12750fd440ca56a4180fa1d65404623a",false],
 ["function transformedBoxBounds(","function walkPointBlocked(","d5ea9ab6a70f7e42ccd524249b5e49e427200092ad19969c9ae4e4da53e2ac89",false],
 ["  const modelSize=isSuspension?SUSPENSION_CAD_SIZE:CAD_SIZE;","      if(firstError!==gl.NO_ERROR){","18d13baf368c456bf40b78a35d7d89301389a77a8221b8cf8dbf3e4c3048f260",false],
 ["function createDefaultPumpModel(o){","// Storage display only:","7dd78307d775e652eb6d3920ee1ea40f2d127c333cff773d802a842b5af940fc",false],
 ["// New pump-side storage geometry.","function renderObject(o){","c8527fd60e4487cd148e087937b8178815293e0e6c4b6754b06277275e48342f",false],
 ["function renderObject(o){","    if(o.id===\"tool-rack-3\"){","25f018a1d129cb4b90fde203a91269b9b1c68bb90f44f629314847b23f7a2d06",false],
 ["    if(o.id===\"tool-rack-3\"){","    }else if(o.id===\"tool-rack-2\"){","711ba2e59c349c37c12959ea00636b541ab4cd59455c1ef9ea7145c0ad803b4b",false],
 ["    }else if(o.id===\"tool-rack-2\"){","      const binDepth=","fd8959289be4613d2814c86a0ced5c596216818d3fad7a134fabe91ab32ff9e2",false],
 ["      const binDepth=","    }else{\n      // Generic shelf fallback","fe3c9de74a12139a46ffef7ff8c1aa06dd8924007d8bd950975d4f8736231b56",false],
 ["    }else{\n      // Generic shelf fallback","function drawRackScreenAnnotations(","690a00a0c2d56e978cf73a7a006256e0f296cd28387438b87a0485d6fc6f88e8",false],
 ["function drawRackScreenAnnotations(","function drawDimensionOverlay(){","eb9849ed0da498642e96e02107c9fc079c015af4034f6062a9c077e69ea7af4c",false],
 ["function rayObject(","function updateSelectionUI()","2ab59aa765b53301297b2b7e58f5de2028592f97cb2c5cf493945f273e851924",false],
 ["function focusObject(o)","function renderZoneFocusUI()","aa89d349f55840c3e7babf1b5c8a413d9dd4032149daa60375b1f6084777a3a2",false],
 ["document.querySelectorAll(\"[data-view]\").forEach(b=>b.addEventListener","document.querySelectorAll(\"[data-zone-focus]\").forEach","0123cc9954efe77b19da46b84d3d0bbc00681445c05cf0f12a4ea9c533e2bf48",false],
 ["function resize(){","function rayObject(","04d0c4ce74b39dbf72549e5206d0d30650e81282753d160bfd4185c3153ab39f",true],
 ["function makeStorageHelmetMeshes(){","// New pump-side storage geometry.","b1fd4c56489785d4d9f73ce3d5e6a03be05707ca80c4f33ec9475894c810e416",false]
];
for(const [start,end,sha,overlay] of regions) {
 const a=protectedCore.indexOf(start),b=protectedCore.indexOf(end,a+start.length);
 let code=protectedCore.slice(a,b);
 if(overlay)code=code.replace('&&labLayoutEditing())drawRackLayerGuides(o)',')drawRackLayerGuides(o)');
 if(a<0||b<=a||digest(code)!==sha)throw new Error('Protected R14 rendering or camera region differs: '+start);
}
if(!core.includes('let viewMode = "door";') ||
   !core.includes('let camera = {yaw:-Math.PI/2,pitch:.40,distance:13.2,target:[0,1.0,0]};') ||
   (!core.includes('refreshCADStatus();render();')||!core.includes('requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(startLazyAssets,0)))')))
 throw new Error('Original front view and automatic CAD startup must be preserved.');
const blocked=/(?:data:image\/|(?:https?|file):\/\/|[A-Z]:\\|(?:ASIA|AKIA)[A-Z0-9]{16}|课题组|门禁|总装配体--商家版|最新转悬台架)/i;
for (const p of ['index.html','src/labspace.css','src/labspace.js','src/layout-data.js','src/pbr-renderer.js']) {
 let source=await read(p);
 if(p==='src/labspace.js'){
   const allowed=["const sharedStockOrigin=window.LAB102_DEPLOYMENT.inventoryOrigin;","const publicStockEmbed=location.origin==='https://xuqixu-fzu.github.io';"];
   for(const part of allowed){if(source.split(part).length!==2)throw Error('Online stock origin changed');source=source.replace(part,'');}
 }
 if (blocked.test(source)) throw new Error('Unscreened reference in public file: '+p);
}
const inventory=await read('inventory.html');
const inventoryRuntime=['src/stock.css','src/layout-data.js','src/boxes.js','src/stock-domain.js','src/stock-store.js','src/qr-code.js','src/stock-labels.js','src/stock.js'];
const inventorySeen=[];
for(const m of inventory.matchAll(/\s(?:src|href)="([^"]+)"/g)){
 const u=new URL(m[1],root),name=m[1].split('?')[0].slice(2);
 if(!m[1].startsWith('./')||u.searchParams.get('v')!==digest(await readFile(u)).slice(0,12))throw Error('Stale inventory runtime: '+m[1]);
 inventorySeen.push(name);
}
if(JSON.stringify(inventorySeen)!==JSON.stringify(inventoryRuntime))throw Error('Inventory assets differ');
const movementHtml=await read('movement.html'),movementSeen=[];
for(const m of movementHtml.matchAll(/\s(?:src|href)="([^"]+)"/g)){
 if(m[1]==='https://xuqixu-fzu.github.io/102-labspace/')continue;
 const u=new URL(m[1],root),name=m[1].split('?')[0].slice(2);
 if(!m[1].startsWith('./movement-assets/')||u.searchParams.get('v')!==digest(await readFile(u)).slice(0,12))throw Error('Stale registration runtime: '+m[1]);
 movementSeen.push(name);
}
if(JSON.stringify(movementSeen)!==JSON.stringify(movementRuntime))throw Error('Registration runtime mismatch');
// The 2D destination view must preserve every real 3D inventory address and
// the actual projected box footprint, including the stacked R01-L04 boxes.
runInNewContext(await read('src/boxes.js'),layoutScope);
const frontScope={window:{}};runInNewContext(await read('movement-assets/locations.js'),frontScope);
const actual=layoutScope.window.inventoryMap,fronts=frontScope.window.LAB102_FRONTS;
const frontIds=fronts.flatMap(r=>[...r.layers,...r.boxes].map(x=>x.id));
const expectedIds=[...actual.layers,...actual.slots].map(x=>x.id);
if(fronts.length!==4||frontIds.length!==66||new Set(frontIds).size!==66||expectedIds.some(id=>!frontIds.includes(id)))throw Error('Front-view destination map differs from the 3D model');
for(const r of fronts){
 const object=actual.layers.find(l=>l.id.startsWith(r.id+'-')).object;
 const rack=layout.objects.find(x=>x.id===object);
 if(r.w!==Math.round(rack.w*1000)||r.h!==Math.round(rack.h*1000))throw Error('Front-view rack dimensions differ: '+r.id);
 for(const b of r.boxes){const slot=actual.slots.find(x=>x.id===b.id);if(!slot||b.layer!==slot.layer||b.x!==Math.round((rack.w/2-slot.x-slot.w/2)*1000)||b.y!==Math.round((rack.h-slot.y-slot.h)*1000)||b.w!==Math.round(slot.w*1000)||b.h!==Math.round(slot.h*1000))throw Error('Front-view crate footprint differs: '+b.id);}
}

const deployScope={window:{}};runInNewContext(await read('movement-assets/deployment-config.js'),deployScope);
const deployConfig=deployScope.window.LAB102_DEPLOYMENT,deployUrl=new URL(deployConfig.inventoryOrigin);
if(deployUrl.protocol!=='https:'||deployUrl.origin!==deployConfig.inventoryOrigin||deployConfig.publicEntry!=='https://xuqixu-fzu.github.io/102-labspace/'||Object.keys(deployConfig).length!==2||!movementHtml.includes("img-src 'self' data: blob: "+deployConfig.inventoryOrigin))throw Error('Invalid portable inventory deployment origin');
const movementForm=await read('movement-assets/form.js'),movementDing=await read('movement-assets/dingtalk.js');
if(!movementForm.includes("credentials:'omit'")||!movementDing.includes('/api/dingtalk/session')||!movementDing.includes('tag.integrity='))throw Error('Registration authorization boundary changed');
if(/(?:localStorage|sessionStorage)\.setItem|(?:client_secret|ClientSecret)\s*[:=]/.test(movementForm+'\n'+movementDing))throw Error('Private registration credential exposure');
const html=await read('index.html');
const expectedRuntime=['src/labspace.css','assets/lab102-team-brand.png','src/layout-data.js','src/boxes.js','movement-assets/deployment-config.js','assets/honour-photo-atlas.js','src/labspace.js'];
const seenRuntime=[];
for (const m of html.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
 if (!m[1].startsWith('./')) throw new Error('Site asset must be relative: '+m[1]);
 const url = new URL(m[1], root), key = url.searchParams.get('v');
 if (!key || key!==digest(await readFile(url)).slice(0,12)) throw new Error('Missing/stale runtime digest: '+m[1]);
 seenRuntime.push(m[1].split('?')[0].slice(2));
}
if(JSON.stringify(seenRuntime)!==JSON.stringify(expectedRuntime))throw Error('Original static scene runtime mismatch');
const cadMeta=html.match(/<meta name="labspace-cad-source" content="([^"]+)" data-sha256="([a-f0-9]{64})">/);
const pbrMeta=html.match(/<meta name="labspace-pbr-source" content="([^"]+)">/);
if(!cadMeta||!pbrMeta)throw Error('Missing non-blocking original CAD/PBR resource');
for(const [m,name] of [[cadMeta,'assets/cad-payloads.js'],[pbrMeta,'assets/labspace-pbr-r160.js']]){
 const u=new URL(m[1],root),sha=digest(await readFile(new URL(name,root)));
 if(m[1]!=='./'+name+'?v='+sha.slice(0,12)||u.searchParams.get('v')!==sha.slice(0,12)||(m===cadMeta&&m[2]!==sha))throw Error('Incorrect versioned deferred asset '+name);
}
const git=spawnSync('git',['ls-files','-c','-o','-z','--exclude-standard'],{cwd:fileURLToPath(root),encoding:'utf8'});
if (git.status===0) {
 const listed=new Set(git.stdout.split('\0').filter(Boolean));
 for (const p of listed) if (!entries.has(p)) throw new Error('Unexpected Git path: '+p);
 for (const p of entries) if (!listed.has(p)) throw new Error('Missing Git path: '+p);
}
console.log('Release checks passed: '+entries.size+' public files, all runtime digests, unchanged unrelated R14 geometry, approved storage footprints, and automatic loading of both CAD models.');
