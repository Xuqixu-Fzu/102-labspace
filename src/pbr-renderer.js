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

  // Optional appearance cues for documented surface classes only. The scene supplies
  // the existing color, and an absent/unrecognized cue retains R14's color-based finish.
  // A cue identifies a visual surface class, not its alloy, grade or measured finish.
  const surfaceProfiles = Object.freeze({
    "painted-steel": { roughness:0.63, metalness:0.03, envMapIntensity:0.26 },
    "machined-steel": { roughness:0.43, metalness:0.58, envMapIntensity:0.54 },
    "valve-metal": { roughness:0.51, metalness:0.45, envMapIntensity:0.48 },
    "rubber": { roughness:0.94, metalness:0, envMapIntensity:0.13 },
    "plastic": { roughness:0.49, metalness:0, envMapIntensity:0.36 },
  });

  function materialFor(hex, materialKey) {
    const hexKey = String(hex || "#aeb8bd").toLowerCase();
    const source = typeof materialKey === "string" ? materialKey.toLowerCase().trim() : "";
    const profile = Object.prototype.hasOwnProperty.call(surfaceProfiles,source) ? surfaceProfiles[source] : null;
    const key = profile ? source + ":" + hexKey : hexKey;
    if (materialCache.has(key)) return materialCache.get(key);
    const color = new THREE.Color(hexKey);
    if (profile) {
      const material = new THREE.MeshStandardMaterial({color,...profile,side:THREE.DoubleSide});
      materialCache.set(key,material);
      return material;
    }
    const raw=hexKey.replace("#","");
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
  function beginFrame(){frameMeshes.length=0;frameLines.length=0;}
  function addMesh(source,matrix,color,materialKey){if(source&&matrix)frameMeshes.push({source,matrix,color,materialKey});}
  function addLines(points,color,width){if(points&&points.length>=6)frameLines.push({points,color,width});}

  function updateLineGeometry(line, points) {
    // LineSegments consumes complete vertex pairs; excess buffer capacity is not drawn.
    const used = points.length - points.length % 6;
    let position = line.geometry.getAttribute("position");
    let changed = line.geometry.drawRange.count !== used / 3;
    if (!position || position.array.length < used) {
      // WebGL cannot resize an existing attribute's GPU buffer. Dispose only upon growth.
      const oldGeometry = line.geometry;
      const oldCapacity = position ? position.array.length : 0;
      const capacity = Math.max(used,12,oldCapacity * 2);
      line.geometry = new THREE.BufferGeometry();
      position = new THREE.BufferAttribute(new Float32Array(capacity),3).setUsage(THREE.DynamicDrawUsage);
      line.geometry.setAttribute("position",position);
      line.geometry.boundingSphere = new THREE.Sphere();
      oldGeometry.dispose();
      changed = true;
    }
    const data = position.array;
    for (let i = 0; i < used; i++) {
      const value = Math.fround(points[i]);
      if (data[i] !== value) {
        data[i] = value;
        changed = true;
      }
    }
    if (!changed) return;
    position.clearUpdateRanges();
    position.addUpdateRange(0,used);
    position.needsUpdate = true;
    line.geometry.setDrawRange(0,used/3);

    // Three still uses the sphere center for transparent depth sorting. Use only the
    // active vertices so an unused or previously filled tail cannot affect that order.
    let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
    for(let i=0;i<used;i+=3) {
      const x=data[i],y=data[i+1],z=data[i+2];
      minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z);
      maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);maxZ=Math.max(maxZ,z);
    }
    const sphere = line.geometry.boundingSphere;
    sphere.center.set((minX+maxX)*.5,(minY+maxY)*.5,(minZ+maxZ)*.5);
    sphere.radius = Math.hypot(maxX-minX,maxY-minY,maxZ-minZ)*.5;
  }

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
      mesh.geometry=geometryFor(call.source);mesh.material=materialFor(call.color,call.materialKey);mesh.matrix.fromArray(call.matrix);mesh.matrixWorldNeedsUpdate=true;mesh.visible=true;
    }
    for(const line of linePool)line.visible=false;
    for(let i=0;i<frameLines.length;i++){
      const call=frameLines[i];let line=linePool[i];
      if(!line) {
        line=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({transparent:true,opacity:0.78}));
        line.frustumCulled=false;
        linePool.push(line);scene.add(line);
      }
      updateLineGeometry(line,call.points);
      line.material.color.set(call.color||"#aab5bc");line.visible=true;
    }
    renderer.render(scene,camera);
  }
  window.__LABSPACE_THREE_BRIDGE__={beginFrame,addMesh,addLines,renderFrame,renderer,scene};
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
