/* LABSPACE indoor-lighting bridge, built to one classic offline Three r160 script. */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

try {
  const canvas = document.getElementById("threeScene");
  const renderer = new THREE.WebGLRenderer({canvas, antialias:true, alpha:false, powerPreference:"high-performance"});
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0xc3c9ca, 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xc3c9ca);
  scene.fog = new THREE.Fog(0xc3c9ca, 28, 54);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  // Broad overhead fixtures exist only in the precomputed reflection environment, not as extra scene geometry or light passes.
  const panelGeometry=new THREE.BoxGeometry(.66,.065,11.5);
  const panelMaterial=new THREE.MeshBasicMaterial({color:new THREE.Color(13,13.1,13.3),toneMapped:false});
  for(const x of [-4.6,4.6]){const panel=new THREE.Mesh(panelGeometry,panelMaterial);panel.position.set(x,19.8,0);roomEnvironment.add(panel);}
  scene.environment = pmrem.fromScene(roomEnvironment, 0.04).texture;
  roomEnvironment.dispose();
  pmrem.dispose();

  // Neutral, predominantly overhead studio approximation of the room's ceiling lighting.
  // The cutaway enclosure is a receiver rather than a sun-blocking exterior caster.
  scene.add(new THREE.HemisphereLight(0xeaf3fa, 0xa7a59b, 0.68));
  scene.add(new THREE.AmbientLight(0xffffff, 0.13));
  const keyLight = new THREE.DirectionalLight(0xfff8ed, 1.76);
  keyLight.castShadow = true;
  keyLight.shadow.bias = -0.00008;
  keyLight.shadow.normalBias = 0.006;
  keyLight.shadow.radius = 2.5;
  keyLight.shadow.autoUpdate = false;
  scene.add(keyLight, keyLight.target);
  const fillLeft = new THREE.DirectionalLight(0xeaf1f8, 0.60);
  fillLeft.position.set(5, 4.1, 3.2); scene.add(fillLeft);
  const fillBack = new THREE.DirectionalLight(0xf8f8f3, 0.50);
  fillBack.position.set(-4, 4.7, -4.7); scene.add(fillBack);
  const washLights = [.65,1.91].flatMap(y=>[-.43,.43].map(x=>{
    const light = new THREE.SpotLight(0xffce9a, 0.12, 1.35, 1.18, .92, 2);
    light.castShadow = false; light.visible = false;
    light.userData.shelfHeight = y;light.userData.offset = x;
    scene.add(light, light.target);
    return light;
  }));

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.up.set(0, 1, 0);
  const materialCache = new Map(), geometryCache = new WeakMap();
  const meshPool = [], linePool = [], frameMeshes = [], frameLines = [];
  const surfacePool=[],frameSurfaces=[],surfaceMaterials=new WeakMap(),surfaceGeometry=new THREE.PlaneGeometry(1,1);
  let frameScope="object",frameRoom=[7.58,4.2,9.6],frameWalk=false,frameHonour=false;
  let previousRoom="",previousQuality="",shadowPasses=0,previousMeshCount=0;
  let quality={name:"desktop",shadow:2048,ratio:1,contact:1024};

  // A single atlas of soft, floor-level contact shadows is updated with the actual caster geometry.
  // No new selectable/collision/stock object or change to the original mesh asset.
  const contactCanvas=document.createElement("canvas");
  const contactTexture=new THREE.CanvasTexture(contactCanvas);
  contactTexture.colorSpace=THREE.SRGBColorSpace;
  contactTexture.generateMipmaps=false;
  contactTexture.minFilter=THREE.LinearFilter;
  contactTexture.magFilter=THREE.LinearFilter;
  const contactMesh=new THREE.Mesh(new THREE.PlaneGeometry(1,1),
    new THREE.MeshBasicMaterial({map:contactTexture,transparent:true,depthWrite:false,depthTest:true,toneMapped:false,opacity:.82}));
  contactMesh.rotation.x=-Math.PI/2;
  contactMesh.position.y=.004;
  contactMesh.castShadow=false;
  contactMesh.receiveShadow=false;
  contactMesh.renderOrder=1;
  contactMesh.visible=false;
  scene.add(contactMesh);
  // One batched contact layer for the original horizontal shelf boards and display-frame feet.
  // It is rebuilt only with the same geometry-invalidated shadow cache; no extra lighting pass.
  const localContactCanvas=document.createElement("canvas");localContactCanvas.width=64;localContactCanvas.height=64;
  const localCtx=localContactCanvas.getContext("2d"),localGrad=localCtx.createRadialGradient(32,32,0,32,32,32);
  localGrad.addColorStop(0,"rgba(29,34,36,.36)");localGrad.addColorStop(.55,"rgba(29,34,36,.28)");localGrad.addColorStop(.80,"rgba(29,34,36,.12)");localGrad.addColorStop(1,"rgba(29,34,36,0)");
  localCtx.fillStyle=localGrad;localCtx.fillRect(0,0,64,64);
  const localContactTexture=new THREE.CanvasTexture(localContactCanvas);localContactTexture.colorSpace=THREE.SRGBColorSpace;
  const localContactMesh=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({map:localContactTexture,transparent:true,depthWrite:false,toneMapped:false,opacity:.82}));
  localContactMesh.castShadow=false;localContactMesh.receiveShadow=false;localContactMesh.renderOrder=2;localContactMesh.visible=false;scene.add(localContactMesh);
  let localContacts=0;
  const box=new THREE.Box3();

  function chooseQuality(width) {
    const coarse=window.matchMedia?.("(pointer: coarse)").matches||false;
    const mobile=coarse||width<640;
    const low=mobile&&Number(navigator.deviceMemory||8)<=4;
    return mobile?{name:low?"compact":"mobile",shadow:low?1024:1536,ratio:Math.min(window.devicePixelRatio||1,low?1.20:1.45),contact:512}
      :{name:"desktop",shadow:2048,ratio:Math.min(window.devicePixelRatio||1,1.6),contact:1024};
  }
  function configureShadow(room,q) {
    const [w,h,d]=room;
    const target=new THREE.Vector3(0,h*.32,0);
    keyLight.target.position.copy(target);
    keyLight.position.copy(target).add(new THREE.Vector3(-1.45,Math.max(w,d)*1.10,2.15));
    const c=keyLight.shadow.camera;
    c.position.copy(keyLight.position);c.lookAt(target);c.updateMatrixWorld(true);
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minDepth=Infinity,maxDepth=-Infinity;
    for(const x of [-w/2-.18,w/2+.18])for(const y of [-.25,h+.25])for(const z of [-d/2-.18,d/2+.18]){
      const p=new THREE.Vector3(x,y,z).applyMatrix4(c.matrixWorldInverse);
      minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);minY=Math.min(minY,p.y);maxY=Math.max(maxY,p.y);
      minDepth=Math.min(minDepth,-p.z);maxDepth=Math.max(maxDepth,-p.z);
    }
    Object.assign(c,{left:minX-.40,right:maxX+.40,bottom:minY-.40,top:maxY+.40,near:Math.max(.1,minDepth-.65),far:maxDepth+.65});
    c.updateProjectionMatrix();
    keyLight.shadow.radius=q.name==="desktop"?2.5:1.7;
    if(keyLight.shadow.mapSize.x!==q.shadow){
      keyLight.shadow.map?.dispose();keyLight.shadow.map=null;keyLight.shadow.mapSize.set(q.shadow,q.shadow);
    }
    // One shadow source only. Nonshadowed fills keep the rear faces readable.
    const X=-w/2+.070,Z=-d/2+.070,mx=X+.855;
    for(const l of washLights){
      const y=l.userData.shelfHeight;
      const x=mx+l.userData.offset;
      l.position.set(x,y-.05,Z+.235);
      l.target.position.set(x,y-.42,Z+.010);
    }
    contactMesh.scale.set(w,d,1);
    if(contactCanvas.width!==q.contact){contactCanvas.width=q.contact;contactCanvas.height=q.contact;}
  }

  function materialFor(hex,tag,scope) {
    const key=String(hex||"#aeb8bd").toLowerCase();
    const cacheKey=scope+"|"+tag+"|"+key;
    if(materialCache.has(cacheKey))return materialCache.get(cacheKey);
    const color=new THREE.Color(key);
    if(tag==="room-window-glass"){
      const material=new THREE.MeshPhysicalMaterial({color,roughness:.08,metalness:0,envMapIntensity:.30,
        clearcoat:.25,clearcoatRoughness:.12,transparent:true,opacity:.055,depthWrite:false,side:THREE.FrontSide});
      materialCache.set(cacheKey,material);return material;
    }
    if(tag==="window-landscape-ground"){
      const material=new THREE.MeshBasicMaterial({color,toneMapped:false,side:THREE.FrontSide});
      materialCache.set(cacheKey,material);return material;
    }
    const raw=key.replace("#","");
    const srgb=raw.length===6?[0,2,4].map(i=>parseInt(raw.slice(i,i+2),16)/255):[color.r,color.g,color.b];
    const max=Math.max(...srgb),min=Math.min(...srgb),saturation=max<=0?0:(max-min)/max,lightness=(max+min)*.5;
    const helmetPlastic=["#2878c7","#2e79c2","#3183ce","#236eaf","#2b78ba","#2e80c5"];
    const metalColors=["#b8c3c7","#d7e0e1","#5d686c","#c0a568"];
    let roughness=.67,metalness=.08,envIntensity=.30;
    if(scope==="room"||scope==="column"){roughness=.92;metalness=0;envIntensity=.10;}
    else if(scope==="honour"){
      if(["#765238","#9c7954"].includes(key)){roughness=.66;metalness=0;envIntensity=.22;}
      else if(key==="#c6a45b"){roughness=.47;metalness=.62;envIntensity=.48;}
      else{roughness=.76;metalness=.02;envIntensity=.16;}
    }
    else if(tag==="rubber"||key==="#273036"||key==="#20272c"){roughness=.91;metalness=0;envIntensity=.10;}
    else if(tag==="plastic"||helmetPlastic.includes(key)){roughness=.43;metalness=0;envIntensity=.40;}
    else if(tag==="bare-metal"||metalColors.includes(key)){roughness=key==="#d7e0e1"?.25:.40;metalness=.76;envIntensity=.82;}
    // These palettes are already mapped from original CAD component names (rods, fasteners, housings).
    else if(scope==="rig"||scope==="suspension"){
      if(key==="#bdc6c9"||key==="#9da6a5"){roughness=key==="#bdc6c9"?.27:.42;metalness=.78;envIntensity=.79;}
      else if(["#7e929b","#849196","#6e8997","#78858a","#718087","#8b9797"].includes(key)){roughness=.50;metalness=.43;envIntensity=.48;}
      else{roughness=.64;metalness=.05;envIntensity=.28;}
    }
    else if(scope==="shelf"){roughness=.57;metalness=.04;envIntensity=.36;}
    else if(lightness>.70&&saturation<.22){roughness=.75;metalness=.025;envIntensity=.21;}
    else if(lightness<.17&&saturation<.30){roughness=.79;metalness=.02;envIntensity=.17;}
    else if(saturation<.18&&lightness>.20){roughness=.62;metalness=.13;envIntensity=.35;}
    else if(saturation>.28){roughness=.55;metalness=.035;envIntensity=.32;}
    const material=helmetPlastic.includes(key)
      ?new THREE.MeshPhysicalMaterial({color,roughness,metalness,envMapIntensity:envIntensity,clearcoat:.18,clearcoatRoughness:.45,side:THREE.DoubleSide})
      :new THREE.MeshStandardMaterial({color,roughness,metalness,envMapIntensity:envIntensity,side:THREE.DoubleSide});
    if(key==="#a6bec2"){material.transparent=true;material.opacity=.42;material.depthWrite=false;}
    // Approximate secondary diffuse bounce onto the enclosed ceiling, without introducing a second shadow light.
    if(tag==="ceiling"){material.emissive.copy(color);material.emissiveIntensity=key==="#ffffff"?.47:.29;}
    else if(scope==="room"&&key==="#f6f7f7"){material.emissive.copy(color);material.emissiveIntensity=.225;}
    if(key==="#ffe1a5"){material.emissive.set("#ffc284");material.emissiveIntensity=.65;}
    materialCache.set(cacheKey,material);return material;
  }
  function geometryFor(source) {
    if(geometryCache.has(source))return geometryCache.get(source);
    if(!source.positions||!source.normals||!source.indices)throw new Error("PBR 网格缺少顶点数据");
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute("position",new THREE.BufferAttribute(source.positions,3));
    geometry.setAttribute("normal",new THREE.BufferAttribute(source.normals,3));
    geometry.setIndex(new THREE.BufferAttribute(source.indices,1));
    geometry.computeBoundingSphere();geometry.computeBoundingBox();geometryCache.set(source,geometry);return geometry;
  }
  function beginFrame(state={}){
    frameMeshes.length=0;frameLines.length=0;frameSurfaces.length=0;frameScope="object";frameHonour=false;
    if(Array.isArray(state.room))frameRoom=state.room;
    frameWalk=!!state.walk;
  }
  function setScope(scope){frameScope=scope||"object";}
  function addMesh(source,matrix,color,tag=""){
    if(source&&matrix){
      if(frameScope==="room"&&frameWalk&&matrix[13]>=frameRoom[1])tag="ceiling";
      frameMeshes.push({source,matrix,color,tag,scope:frameScope});if(frameScope==="honour")frameHonour=true;
    }
  }
  function addSurface(art,matrix,alpha=false,kind=""){if(art&&matrix)frameSurfaces.push({art,matrix,alpha,kind});}
  function surfaceMaterial(art,alpha,kind=""){
    if(surfaceMaterials.has(art))return surfaceMaterials.get(art);
    const tex=new THREE.CanvasTexture(art);tex.colorSpace=THREE.SRGBColorSpace;
    tex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    const material=kind==="window-backdrop"
      ?new THREE.MeshBasicMaterial({map:tex,toneMapped:false,side:THREE.FrontSide})
      :alpha
      ?new THREE.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,opacity:art.width===256&&art.height===128?.62:1,side:THREE.FrontSide,toneMapped:false})
      :new THREE.MeshStandardMaterial({map:tex,roughness:.92,metalness:0,envMapIntensity:.08,emissive:"#ffffff",emissiveMap:tex,emissiveIntensity:.20,side:THREE.FrontSide});
    surfaceMaterials.set(art,material);return material;
  }
  function addLines(points,color,width){if(points&&points.length>=6)frameLines.push({points,color,width});}

  function updateContactShadows() {
    const [w,,d]=frameRoom,ctx=contactCanvas.getContext("2d"),n=contactCanvas.width;
    ctx.clearRect(0,0,n,n);
    for(let i=0;i<frameMeshes.length;i++){
      const obj=meshPool[i],scope=frameMeshes[i].scope;
      if(!obj.castShadow||scope==="room"||scope==="honour"||scope==="wall-fixture")continue;
      box.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrix);
      if(box.min.y>.035||box.max.y<-.02)continue;
      let sx=box.max.x-box.min.x,sz=box.max.z-box.min.z;
      if(!Number.isFinite(sx)||!Number.isFinite(sz)||sx<.012||sz<.012)continue;
      const cx=(box.min.x+box.max.x)*.5,cz=(box.min.z+box.max.z)*.5;
      if(Math.abs(cx)>w/2+.05||Math.abs(cz)>d/2+.05)continue;
      const rx=Math.min(sx*.50+.08,1.3),rz=Math.min(sz*.50+.08,1.3);
      ctx.save();ctx.translate((cx/w+.5)*n,(cz/d+.5)*n);
      ctx.scale(rx*n/w,rz*n/d);
      const g=ctx.createRadialGradient(0,0,0,0,0,1);
      g.addColorStop(0,"rgba(30,36,38,.29)");g.addColorStop(.48,"rgba(30,36,38,.22)");
      g.addColorStop(.80,"rgba(30,36,38,.08)");g.addColorStop(1,"rgba(30,36,38,0)");
      ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore();
    }
    contactTexture.needsUpdate=true;contactMesh.visible=true;
  }
  function updateLocalContacts(){
    const supports=[],contents=new Map();
    for(let i=0;i<frameMeshes.length;i++){
      const call=frameMeshes[i],obj=meshPool[i];
      if(call.scope!=="shelf"&&call.scope!=="honour")continue;
      const m=call.matrix;
      // This render-only decal assumes a horizontal board aligned with the room axes. Skip custom angled shelves safely.
      if(Math.abs(m[1])>1e-6||Math.abs(m[9])>1e-6||(Math.abs(m[0])>1e-6&&Math.abs(m[2])>1e-6))continue;
      box.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrix);
      const a={x0:box.min.x,x1:box.max.x,y0:box.min.y,y1:box.max.y,z0:box.min.z,z1:box.max.z};
      const w=a.x1-a.x0,d=a.z1-a.z0,h=a.y1-a.y0;
      if(call.tag==="plastic"||(call.scope==="honour"&&call.color==="#25282b")){
        const k=Array.from(m).join(",");const old=contents.get(k);
        if(old){old.x0=Math.min(old.x0,a.x0);old.x1=Math.max(old.x1,a.x1);old.y0=Math.min(old.y0,a.y0);old.z0=Math.min(old.z0,a.z0);old.z1=Math.max(old.z1,a.z1);}
        else contents.set(k,a);
      }else if(a.y0>.02&&h<=.055&&w>=.16&&d>=.14){supports.push(a);}
    }
    const p=[],uv=[],index=[];localContacts=0;
    for(const a of contents.values()){
      const cx=(a.x0+a.x1)*.5,cz=(a.z0+a.z1)*.5;
      let best=null,dist=Infinity;
      for(const b of supports){const dy=a.y0-b.y1;if(dy<-.012||dy>.045||cx<b.x0||cx>b.x1||cz<b.z0||cz>b.z1)continue;if(Math.abs(dy)<dist){best=b;dist=Math.abs(dy);}}
      if(!best)continue;
      const margin=.038, x0=a.x0-margin,x1=a.x1+margin,z0=a.z0-margin,z1=a.z1+margin;
      const left=Math.max(x0,best.x0),right=Math.min(x1,best.x1),back=Math.max(z0,best.z0),front=Math.min(z1,best.z1),y=best.y1+.0016;
      if(right-left<.02||front-back<.02)continue;
      const base=p.length/3;
      for(const [x,z] of [[left,back],[right,back],[right,front],[left,front]]){p.push(x,y,z);uv.push((x-x0)/(x1-x0),1-(z-z0)/(z1-z0));}
      index.push(base,base+2,base+1,base,base+3,base+2);localContacts++;
    }
    localContactMesh.geometry.dispose();const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(p,3));g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));g.setIndex(index);
    if(p.length)g.computeBoundingSphere();localContactMesh.geometry=g;localContactMesh.visible=localContacts>0;
  }
  function matrixChanged(a,b){for(let j=0;j<16;j++)if(a[j]!==b[j])return true;return false;}
  function renderFrame(state){
    const rect=canvas.getBoundingClientRect(),width=Math.max(1,Math.floor(rect.width)),height=Math.max(1,Math.floor(rect.height));
    quality=chooseQuality(width);
    if(renderer.getPixelRatio()!==quality.ratio||canvas.width!==Math.floor(width*quality.ratio)||canvas.height!==Math.floor(height*quality.ratio)){
      renderer.setPixelRatio(quality.ratio);renderer.setSize(width,height,false);
    }
    camera.aspect=width/height;camera.fov=state.fov||45;camera.near=state.near||.1;camera.far=state.far||100;
    camera.position.fromArray(state.position);camera.lookAt(...state.target);camera.updateProjectionMatrix();
    const roomKey=frameRoom.join(","),qualityKey=quality.name;
    let shadowDirty=previousRoom!==roomKey||previousQuality!==qualityKey;
    if(shadowDirty){configureShadow(frameRoom,quality);previousRoom=roomKey;previousQuality=qualityKey;}
    for(const light of washLights)light.visible=frameHonour;
    for(let i=0;i<frameMeshes.length;i++){
      const call=frameMeshes[i];let mesh=meshPool[i];
      if(!mesh){mesh=new THREE.Mesh();mesh.matrixAutoUpdate=false;mesh.visible=false;meshPool.push(mesh);scene.add(mesh);}
      const geometry=geometryFor(call.source),material=materialFor(call.color,call.tag,call.scope);
      const caster=call.scope!=="room"&&!material.transparent&&call.color!=="#ffe1a5";
      const changed=mesh.geometry!==geometry||matrixChanged(mesh.matrix.elements,call.matrix);
      if((mesh.castShadow||caster)&&(!mesh.visible||changed||mesh.castShadow!==caster||mesh.material!==material))shadowDirty=true;
      mesh.geometry=geometry;mesh.material=material;mesh.castShadow=caster;mesh.receiveShadow=call.tag!=="room-window-glass"&&call.tag!=="window-landscape-ground";
      if(changed){mesh.matrix.fromArray(call.matrix);mesh.matrixWorldNeedsUpdate=true;}
      mesh.visible=true;
    }
    for(let i=frameMeshes.length;i<previousMeshCount;i++){
      if(meshPool[i].visible&&meshPool[i].castShadow)shadowDirty=true;
      meshPool[i].visible=false;
    }
    previousMeshCount=frameMeshes.length;
    if(shadowDirty){renderer.shadowMap.needsUpdate=true;keyLight.shadow.needsUpdate=true;updateContactShadows();updateLocalContacts();shadowPasses++;}
    for(const surface of surfacePool)surface.visible=false;
    for(let i=0;i<frameSurfaces.length;i++){
      const call=frameSurfaces[i];let mesh=surfacePool[i];
      if(!mesh){mesh=new THREE.Mesh(surfaceGeometry);mesh.matrixAutoUpdate=false;mesh.castShadow=false;mesh.receiveShadow=true;surfacePool.push(mesh);scene.add(mesh);}
      mesh.material=surfaceMaterial(call.art,call.alpha,call.kind);mesh.receiveShadow=call.kind!=="window-backdrop"&&call.kind!=="window-tree";mesh.matrix.fromArray(call.matrix);mesh.matrixWorldNeedsUpdate=true;mesh.visible=true;
    }
    for(const line of linePool)line.visible=false;
    for(let i=0;i<frameLines.length;i++){
      const call=frameLines[i];let line=linePool[i];
      if(!line){line=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial());line.frustumCulled=false;linePool.push(line);scene.add(line);}
      const old=line.geometry.getAttribute("position");
      if(!old||old.array.length!==call.points.length){
        line.geometry.dispose();line.geometry=new THREE.BufferGeometry();line.geometry.setAttribute("position",new THREE.BufferAttribute(new Float32Array(call.points),3));
      }else{
        let changed=false;for(let j=0;j<call.points.length;j++)if(old.array[j]!==Math.fround(call.points[j])){changed=true;break;}
        if(changed){old.array.set(call.points);old.needsUpdate=true;}
      }
      line.material.color.set(call.color||"#aab5bc");line.material.transparent=true;line.material.opacity=.78;line.visible=true;
    }
    renderer.render(scene,camera);
  }
  window.__LABSPACE_THREE_BRIDGE__={beginFrame,setScope,addMesh,addSurface,addLines,renderFrame,renderer,scene,
    lightingStatus:()=>({quality:quality.name,shadowSize:quality.shadow,pixelRatio:quality.ratio,shadowPasses,frameWalk,frameHonour,meshes:frameMeshes.length,localContacts})};
  const toggle=document.getElementById("realisticToggle");
  if(toggle){toggle.disabled=false;toggle.title="切换 PBR 写实渲染与原始工程显示";}
  canvas.addEventListener("webglcontextlost",event=>{
    event.preventDefault();window.__LABSPACE_USE_ENGINEERING__?.("写实图形上下文中断");
  });
  window.__LABSPACE_SET_REALISTIC_MODE__?.(true,true);
  window.dispatchEvent(new CustomEvent("labspace-three-ready"));
  console.info("LABSPACE indoor PBR renderer ready",THREE.REVISION);
} catch(error) {
  console.warn("LABSPACE PBR unavailable; keeping the engineering renderer:",error);
  window.__LABSPACE_USE_ENGINEERING__?.("写实渲染初始化失败");
}
