/* R14 V4.5.6.2 shading bridge. Kept as source; build into one classic offline script. */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

try {
  const canvas = document.getElementById("threeScene");
  const renderer = new THREE.WebGLRenderer({canvas, antialias:true, alpha:false, powerPreference:"high-performance"});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.90;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0xbcc2c1, 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbcc2c1);
  scene.fog = new THREE.Fog(0xbcc2c1, 28, 54);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.42;

  scene.add(new THREE.HemisphereLight(0xdce7ef, 0x55514b, 0.78));
  scene.add(new THREE.AmbientLight(0xffffff, 0.20));
  const keyLight = new THREE.DirectionalLight(0xfff1df, 2.05);
  keyLight.position.set(-6.5, 10.5, 7.0);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  Object.assign(keyLight.shadow.camera, {left:-12,right:12,top:12,bottom:-12,near:0.5,far:32});
  keyLight.shadow.bias = -0.00018;
  keyLight.shadow.normalBias = 0.025;
  keyLight.shadow.radius = 5;
  scene.add(keyLight); scene.add(keyLight.target);
  const fillLight = new THREE.DirectionalLight(0xd5e2ef, 0.42);
  fillLight.position.set(5, 5.5, -6); scene.add(fillLight);
  // Soft overhead fill light: mainly lifts the top faces of cabinets / wall caps / ceiling edges
  // so they no longer read as nearly black under PBR shading, while keeping the overall scene subdued.
  const overheadFill = new THREE.DirectionalLight(0xf6f8fb, 0.52);
  overheadFill.position.set(0, 12, 1.5);
  scene.add(overheadFill);
  const rearRim = new THREE.DirectionalLight(0xe9edf0, 0.12);
  rearRim.position.set(-2.5, 7.5, -8);
  scene.add(rearRim);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.up.set(0, 1, 0);
  const materialCache = new Map(), geometryCache = new WeakMap();
  const meshPool = [], linePool = [], frameMeshes = [], frameLines = [];
  const surfacePool=[],frameSurfaces=[],surfaceMaterials=new WeakMap(),surfaceGeometry=new THREE.PlaneGeometry(1,1);

  function materialFor(hex) {
    const key = String(hex || "#aeb8bd").toLowerCase();
    if (materialCache.has(key)) return materialCache.get(key);
    const color = new THREE.Color(key);
    const raw=key.replace("#","");
    const srgb=raw.length===6?[0,2,4].map(i=>parseInt(raw.slice(i,i+2),16)/255):[color.r,color.g,color.b];
    const max=Math.max(...srgb),min=Math.min(...srgb);
    const saturation=max<=0?0:(max-min)/max,lightness=(max+min)*0.5;
    // The room finish is plaster/concrete, while most grey equipment parts are metal.
    // Use sRGB values for classification so pale painted steel is not mistaken for bare aluminium.
    let roughness=0.62, metalness=0.18, envIntensity=0.38;
    const helmetPlastic=["#2878c7","#2e79c2","#3183ce","#236eaf","#2b78ba","#2e80c5"];
    if(helmetPlastic.includes(key)){
      // Slightly satin injection-moulded ABS/HDPE, not metallic and not toy-like gloss.
      roughness=0.40;metalness=0.0;envIntensity=0.48;
    }
    // Local colors used by the newly machined and molded rack details only.
    else if(["#b8c3c7","#d7e0e1","#5d686c","#c0a568"].includes(key)){
      roughness=key==="#d7e0e1"?.29:.42;metalness=.76;envIntensity=.54;
    }
    else if(key==="#273036"){roughness=.92;metalness=.0;envIntensity=.11;}
    else if(["#126db2","#16478c","#eac315","#1869a9","#2878b9","#858c8d","#798183","#92999a","#798487"].includes(key)){
      roughness=.47;metalness=0;envIntensity=.32;
    }
    else if(["#353e43","#20272c","#e2e7e4","#9daeb6"].includes(key)) {roughness=0.78;metalness=0.02;envIntensity=0.20;}
    else if (["#9ba3a3","#c4c8c3","#737d7e"].includes(key)) {roughness=0.96;metalness=0.01;envIntensity=0.10;}
    else if (lightness>0.70 && saturation<0.22) {roughness=0.88;metalness=0.025;envIntensity=0.12;}
    else if (lightness<0.17 && saturation<0.30) {roughness=0.88;metalness=0.02;envIntensity=0.20;}
    else if (saturation<0.18 && lightness>0.20) {roughness=0.68;metalness=0.14;envIntensity=0.24;}
    else if (saturation>0.28) {roughness=0.64;metalness=0.06;envIntensity=0.24;}
    else {roughness=0.76;metalness=0.05;envIntensity=0.20;}
    const material = helmetPlastic.includes(key)
      ? new THREE.MeshPhysicalMaterial({color,roughness,metalness,envMapIntensity:envIntensity,clearcoat:0.24,clearcoatRoughness:0.42,side:THREE.DoubleSide})
      : new THREE.MeshStandardMaterial({color,roughness,metalness,envMapIntensity:envIntensity,side:THREE.DoubleSide});
    // The pale translucent parts box is the only newly transparent material.
    if(key==="#a6bec2"){material.transparent=true;material.opacity=.42;material.depthWrite=false;}
    if(key==="#ffe1a5"){material.emissive.set("#ffc284");material.emissiveIntensity=.65;}
    materialCache.set(key,material); return material;
  }
  function geometryFor(source) {
    if (geometryCache.has(source)) return geometryCache.get(source);
    if (!source.positions || !source.normals || !source.indices) throw new Error("PBR 网格缺少顶点数据");
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position",new THREE.BufferAttribute(source.positions,3));
    geometry.setAttribute("normal",new THREE.BufferAttribute(source.normals,3));
    geometry.setIndex(new THREE.BufferAttribute(source.indices,1));
    geometry.computeBoundingSphere(); geometryCache.set(source,geometry); return geometry;
  }
  function beginFrame(){frameMeshes.length=0;frameLines.length=0;frameSurfaces.length=0;}
  function addMesh(source,matrix,color){if(source&&matrix)frameMeshes.push({source,matrix,color});}
  function addSurface(art,matrix,alpha=false){if(art&&matrix)frameSurfaces.push({art,matrix,alpha});}
  function surfaceMaterial(art,alpha){
    if(surfaceMaterials.has(art))return surfaceMaterials.get(art);
    const tex=new THREE.CanvasTexture(art);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    const m=alpha?new THREE.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,side:THREE.FrontSide,toneMapped:false}):new THREE.MeshStandardMaterial({map:tex,roughness:.87,metalness:0,envMapIntensity:.10,emissive:"#ffffff",emissiveMap:tex,emissiveIntensity:.16,side:THREE.FrontSide});
    surfaceMaterials.set(art,m);return m;
  }
  function addLines(points,color,width){if(points&&points.length>=6)frameLines.push({points,color,width});}
  function renderFrame(state) {
    const rect=canvas.getBoundingClientRect(),width=Math.max(1,Math.floor(rect.width)),height=Math.max(1,Math.floor(rect.height));
    const ratio=Math.min(window.devicePixelRatio||1,1.6);
    if(canvas.width!==Math.floor(width*ratio)||canvas.height!==Math.floor(height*ratio)){renderer.setPixelRatio(ratio);renderer.setSize(width,height,false);}
    camera.aspect=width/height;camera.fov=state.fov||45;camera.near=state.near||0.1;camera.far=state.far||100;
    camera.position.fromArray(state.position);camera.lookAt(...state.target);camera.updateProjectionMatrix();
    for(const item of meshPool)item.visible=false;
    for(let i=0;i<frameMeshes.length;i++){
      const call=frameMeshes[i];let mesh=meshPool[i];
      if(!mesh){mesh=new THREE.Mesh();mesh.matrixAutoUpdate=false;mesh.castShadow=true;mesh.receiveShadow=true;meshPool.push(mesh);scene.add(mesh);}
      mesh.geometry=geometryFor(call.source);mesh.material=materialFor(call.color);mesh.matrix.fromArray(call.matrix);mesh.matrixWorldNeedsUpdate=true;mesh.visible=true;
    }
    for(const surface of surfacePool)surface.visible=false;
    for(let i=0;i<frameSurfaces.length;i++){
      const call=frameSurfaces[i];let mesh=surfacePool[i];
      if(!mesh){mesh=new THREE.Mesh(surfaceGeometry);mesh.matrixAutoUpdate=false;mesh.castShadow=false;mesh.receiveShadow=true;surfacePool.push(mesh);scene.add(mesh);}
      mesh.material=surfaceMaterial(call.art,call.alpha);mesh.matrix.fromArray(call.matrix);mesh.matrixWorldNeedsUpdate=true;mesh.visible=true;
    }
    for(const line of linePool)line.visible=false;
    for(let i=0;i<frameLines.length;i++){
      const call=frameLines[i];let line=linePool[i];
      if(!line){line=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial());line.frustumCulled=false;linePool.push(line);scene.add(line);}
      line.geometry.dispose();line.geometry=new THREE.BufferGeometry();line.geometry.setAttribute("position",new THREE.BufferAttribute(new Float32Array(call.points),3));
      line.material.color.set(call.color||"#aab5bc");line.material.transparent=true;line.material.opacity=0.78;line.visible=true;
    }
    renderer.render(scene,camera);
  }
  window.__LABSPACE_THREE_BRIDGE__={beginFrame,addMesh,addSurface,addLines,renderFrame,renderer,scene};
  const toggle=document.getElementById("realisticToggle");
  if(toggle){
    toggle.disabled=false;
    toggle.title="切换 PBR 写实渲染与原始工程显示";
  }
  canvas.addEventListener("webglcontextlost",event=>{
    event.preventDefault();
    window.__LABSPACE_USE_ENGINEERING__?.("写实图形上下文中断");
  });
  window.__LABSPACE_SET_REALISTIC_MODE__?.(true,true);
  window.dispatchEvent(new CustomEvent("labspace-three-ready"));
  console.info("LABSPACE R14 PBR renderer ready",THREE.REVISION);
} catch(error) {
  console.warn("LABSPACE PBR unavailable; keeping the engineering renderer:",error);
  window.__LABSPACE_USE_ENGINEERING__?.("写实渲染初始化失败");
}
