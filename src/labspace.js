/* LABSPACE runtime derived from the R14 V4.5.6.2 editor; public data and CAD payloads are separate. */
(() => {
"use strict";
// The complete original CAD is loaded after the first usable room frame.
const SUSPENSION_CAD_SIZE=[2.1297629706082524,3.0003776379789153,1.321377637978925];
const SUSPENSION_CAD_CENTER=[0,0,0];
const SUSPENSION_CAD_REVISION = "R14-STEP-7CYL-88PARTS-20261112";


const $ = s => document.querySelector(s);
const canvas = $("#scene");
const measureOverlay = $("#measureOverlay");
const measureCtx = measureOverlay.getContext("2d");
let overlayDpr = 1;
const gl = canvas.getContext("webgl", {antialias:true, alpha:false});
if (!gl) {
  document.body.innerHTML = '<div style="padding:40px;color:white">当前浏览器不支持 WebGL，请使用较新版本的 Chrome、Edge 或 Firefox。</div>';
  return;
}

const initialRoom = window.LABSPACE_LAYOUT.room;
const initialObjects = window.LABSPACE_LAYOUT.objects;
const RACK_LAYER_DEFAULTS = window.LABSPACE_LAYOUT.rackLayers;
const RACK_LAYER_DEFAULT_VERSION = 2;
const oldPublicRackPurposes = {"tool-rack-3":"通用收纳","tool-rack-2":"工具收纳"};
const previousRackLayers={
  "tool-rack-3":[
    ["第1层（底层）","开放式：大油缸、大阀等大型液压元件"],
    ["第2层","油缸、阀块、液压阀、压力传感器及测压接头"],
    ["第3层","分类收纳箱×4（420×550×330 mm）"],
    ["第4层","分类收纳箱、电子元件、密封圈/O形圈、示波器、直流电源"],
    ["第5层（预留）","预留箱×4（385×530×230 mm）"],
    ["第6层（顶部）","预留箱×3（335×450×210 mm）及吊绳"]],
  "tool-rack-2":[
    ["第1层（底层）","常用螺栓、其他规格螺栓、直接/转接头、三通/变径接头"],
    ["第2层","螺母、弯头接头、垫片/销钉/钉子、快速接头"],
    ["第3层","常用O形圈、其他密封圈/组合垫片、预留盒×2"],
    ["第4层（洞洞板）","120×80 cm洞洞板：扳手、螺丝刀、钳子、锤子、电钻"],
    ["第5层","分类收纳箱×3（300×500×280 mm）"],
    ["第6层（顶部）","低频使用箱×2及预留箱×1（300×500×230 mm）"]]
};

const ZONE_DEFINITIONS = [
  {id:"pump",name:"泵站区",description:"泵站、控制台及油管物料收纳"},
  {id:"test",name:"转悬试验区",description:"转向、悬架台架及操作设备"},
  {id:"storage",name:"置物区",description:"通用物料架、工具架及固定柱"}
];
const DEFAULT_ZONE_BY_ID = {"pump-station":"pump","obj-1793671232771-462":"pump","steering-rig":"test","suspension-rig":"test","computer-desk":"test","operator-chair":"test","right-upper-box":"test","right-lower-box":"test","obj-1793600542683-951":"test","pump-hose-rack":"pump","pump-blue-rack":"pump","tool-rack-2":"storage","tool-rack-3":"storage","left-wall-fixed-column":"storage"};
function normalizeObjectModelVariant(o){
  if(!o)return o;
  const normalized={...o,clearanceVisible:o.clearanceVisible!==false};
  if(!normalized.zoneId)normalized.zoneId=DEFAULT_ZONE_BY_ID[normalized.id]||"none";
  if(normalized.id==="left-wall-fixed-column"&&normalized.zoneAssignmentVersion!==1&&normalized.zoneId==="none"){
    normalized.zoneId="storage";
    normalized.zoneAssignmentVersion=1;
  }
  if(normalized.type==="shelf" && RACK_LAYER_DEFAULTS[normalized.id])ensureRackLayerFunctions(normalized);
  if(normalized.type!=="electricCabinet")return normalized;
  if(normalized.modelVariant)return normalized;
  const name=String(normalized.name||"");
  const isLegacyControlBench =
    normalized.id==="obj-1793671232771-462" ||
    /^新建电气柜（副本）/.test(name);
  normalized.modelVariant=isLegacyControlBench?"control-bench":"standard-cabinet";
  return normalized;
}
let room = {...initialRoom};
// Stored object coordinates are measured from the floor-plan lower-left corner O.
// Internal WebGL world remains centred; convert only at the rendering/input boundary.
function roomToWorld(x,z){ return [x-room.w/2, room.d/2-z]; }
function worldToRoom(x,z){ return [x+room.w/2, room.d/2-z]; }
let objects = structuredClone(initialObjects).map(o=>normalizeObjectModelVariant({...o,visible:o.visible!==false}));
let selectedId = null;
let selectedIds = []; // All currently highlighted objects; selectedId is the latest/primary target.
let activeZoneFocus = null; // Temporary view filter; never written into layout JSON.
let zoneFocusRestoreState = null;
function isObjectEffectivelyVisible(o){
  return !!o && o.visible!==false && (!activeZoneFocus || o.zoneId===activeZoneFocus);
}
let pumpEditState = null; // {pumpId, groupId}; the pump editor exposes only two groups: platform and merged pump-motor.
let showGrid = true;
let showRoomClearanceHighlights = true;
let showObjectDimensions = true;
let showRackLayerMarkers = true;
// Transient UI state; never serialized with the room or its objects.
let uiMeasuredObjectId=null;
const labLayoutEditing=()=>document.body.dataset.labUiMode==="edit";
const notifyLabUI=()=>document.dispatchEvent(new Event("labspace:ui"));
let viewMode = "door";
let camera = {yaw:-Math.PI/2,pitch:.40,distance:13.2,target:[0,1.0,0]};

// First-person walkthrough state is isolated from the editor orbit camera.
const WALK_BODY_HEIGHT=1.70;
const WALK_EYE_HEIGHT=1.56;
const WALK_CROUCH_HEIGHT=1.20;
const WALK_CROUCH_SPEED=.60;
const WALK_POSTURE_RATE=2.5;
const WALK_JUMP_SPEED=4.5; // Virtual movement: 1.03 m ideal apex, sufficient for the 0.80 m table.
const WALK_MAX_STAND_TOP=1.10;
const WALK_THIRD_DISTANCE=2.65;
const WALK_GRAVITY=9.81;
const WALK_LOOK_SENSITIVITY=.0022;
const WALK_COLLISION_RADIUS=.21;
const WALK_MOVE_SPEED=2.25;
let walkMode=false;
let walkCamera={x:0,z:0,yaw:0,pitch:-.035,footY:0,bodyHeight:WALK_BODY_HEIGHT,grounded:true,view:"first"};
let walkVerticalSpeed=0;
let walkJumpHeld=false;
const walkCrouchKeys=new Set();
let walkCrouchBlocked=false;
let walkThirdPose=null,walkFollowDistance=WALK_THIRD_DISTANCE,walkFollowTime=0,walkFollowDirection=null;
let walkStride=0,walkMoving=false;
// Only a confirmed native lock (or explicit drag mode) may control a walkthrough.
let walkInputMode="paused",walkLockReason="",walkLockRequest=0,walkLockTimer=0;
let walkLockGuardUntil=0,walkDiscardFirst=false,walkLookX=0,walkLookY=0;
let walkReturnCamera=null;
let walkKeys=new Set();
const walkTouchKeys=new Map();
let walkLastFrame=0;
let walkDragLook=false;
let walkLastPointer=null;
let walkCollisionCache=new WeakMap();
let dragState = null;
let toastTimer = null;

const HISTORY_LIMIT = 100;
let undoStack = [], redoStack = [], historyReplay = false;
function captureHistoryState(){
  return JSON.stringify({room,objects,selectedId,selectedIds,pumpEditState});
}
function updateHistoryControls(){
  const undoButton=$("#undoBtn"),redoButton=$("#redoBtn");
  if(undoButton)undoButton.disabled=undoStack.length===0;
  if(redoButton)redoButton.disabled=redoStack.length===0;
}
function pushUndoState(){
  if(historyReplay)return;
  const state=captureHistoryState();
  if(undoStack.length&&undoStack[undoStack.length-1].state===state)return;
  undoStack.push({state});
  if(undoStack.length>HISTORY_LIMIT)undoStack.shift();
  redoStack=[];
  updateHistoryControls();
}
function restoreHistoryState(state,message){
  const data=JSON.parse(state);
  historyReplay=true;
  room={...initialRoom,...(data.room||{})};
  objects=Array.isArray(data.objects)?structuredClone(data.objects).map(o=>normalizeObjectModelVariant({...o,visible:o.visible!==false})):structuredClone(initialObjects).map(o=>normalizeObjectModelVariant({...o,visible:true}));
  selectedIds=Array.isArray(data.selectedIds)
    ? [...new Set(data.selectedIds)].filter(id=>objects.some(o=>o.id===id&&isObjectEffectivelyVisible(o)))
    : (data.selectedId&&objects.some(o=>o.id===data.selectedId&&isObjectEffectivelyVisible(o))?[data.selectedId]:[]);
  selectedId=data.selectedId&&selectedIds.includes(data.selectedId)?data.selectedId:(selectedIds[selectedIds.length-1]||null);
  pumpEditState=data.pumpEditState&&objects.some(o=>o.id===data.pumpEditState.pumpId&&isObjectEffectivelyVisible(o))?data.pumpEditState:null;
  $("#roomW").value=room.w;$("#roomD").value=room.d;$("#roomH").value=room.h;$("#gridStep").value=room.grid;
  $("#roomSizeChip").textContent=room.w.toFixed(2)+" m × "+room.d.toFixed(2)+" m";
  updateSelectionUI();
  historyReplay=false;
  updateHistoryControls();
  showToast(message);
}
function undoLayout(){
  if(!undoStack.length)return;
  const current=captureHistoryState(),previous=undoStack.pop();
  redoStack.push({state:current});
  restoreHistoryState(previous.state,"已撤销上一步操作");
}
function redoLayout(){
  if(!redoStack.length)return;
  const current=captureHistoryState(),next=redoStack.pop();
  undoStack.push({state:current});
  if(undoStack.length>HISTORY_LIMIT)undoStack.shift();
  restoreHistoryState(next.state,"已重做");
}

const typeNames = {rig:"转向试验台架",rig2:"固定试验台架",suspension:"悬架试验台架",crane:"顶部固定设施",pump:"液压泵站",shelf:"储物架",cabinet:"工具柜",column:"固定柱",electricCabinet:"电气柜",electricCabinetBlue:"蓝色双门电气柜",instrumentPanel:"仪表控制台",doorStorage:"靠门组合柜",computerDesk:"电脑桌",table:"工作桌",chair:"座椅",console:"控制台",cart:"工具车",crate:"周转箱",machine:"设备箱"};
const typeIcons = {rig:"⚙",rig2:"⚙",suspension:"⚙",crane:"⌁",pump:"▰",shelf:"▤",cabinet:"▥",column:"▮",electricCabinet:"▥",electricCabinetBlue:"▥",instrumentPanel:"▰",doorStorage:"▤",computerDesk:"▱",table:"▱",chair:"▣",console:"▰",cart:"▦",crate:"□",machine:"◫"};

function hexColor(hex){
  const h=hex.replace("#","");
  return [parseInt(h.slice(0,2),16)/255,parseInt(h.slice(2,4),16)/255,parseInt(h.slice(4,6),16)/255,1];
}
function shader(type,src){
  const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function program(vs,fs){
  const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,vs));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}
const meshProgram=program(
`attribute vec3 aPosition; attribute vec3 aNormal; uniform mat4 uMVP; uniform mat4 uModel; varying vec3 vNormal; void main(){gl_Position=uMVP*vec4(aPosition,1.0);vNormal=mat3(uModel)*aNormal;}`,
`precision mediump float; uniform vec4 uColor; uniform float uRoomFinish; varying vec3 vNormal; void main(){vec3 n=normalize(vNormal);float l=max(dot(n,normalize(vec3(-.35,.85,.42))),0.0);float shade=mix(.68+.32*l,.87+.13*l,uRoomFinish);gl_FragColor=vec4(uColor.rgb*shade,uColor.a);}`
);
const lineProgram=program(
`attribute vec3 aPosition; uniform mat4 uMVP; void main(){gl_Position=uMVP*vec4(aPosition,1.0);}`,
`precision mediump float; uniform vec4 uColor; void main(){gl_FragColor=uColor;}`
);

function makeCube(){
  const p=[],n=[],idx=[];
  const faces=[
    {normal:[0,0,1],v:[[-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]]},
    {normal:[0,0,-1],v:[[.5,-.5,-.5],[-.5,-.5,-.5],[-.5,.5,-.5],[.5,.5,-.5]]},
    {normal:[1,0,0],v:[[.5,-.5,.5],[.5,-.5,-.5],[.5,.5,-.5],[.5,.5,.5]]},
    {normal:[-1,0,0],v:[[-.5,-.5,-.5],[-.5,-.5,.5],[-.5,.5,.5],[-.5,.5,-.5]]},
    {normal:[0,1,0],v:[[-.5,.5,.5],[.5,.5,.5],[.5,.5,-.5],[-.5,.5,-.5]]},
    {normal:[0,-1,0],v:[[-.5,-.5,-.5],[.5,-.5,-.5],[.5,-.5,.5],[-.5,-.5,.5]]}
  ];
  faces.forEach(f=>{const b=p.length/3;f.v.forEach(v=>{p.push(...v);n.push(...f.normal)});idx.push(b,b+1,b+2,b,b+2,b+3)});
  return createMesh(p,n,idx);
}
function makeCylinder(seg=48){
  const p=[],n=[],idx=[];
  for(let i=0;i<=seg;i++){
    const a=i/seg*Math.PI*2,x=Math.cos(a),z=Math.sin(a);
    p.push(x,-.5,z,x,.5,z);n.push(x,0,z,x,0,z);
  }
  for(let i=0;i<seg;i++){let b=i*2;idx.push(b,b+1,b+3,b,b+3,b+2)}
  const base=p.length/3;
  for(let i=0;i<seg;i++){
    let a=i/seg*Math.PI*2,b=(i+1)/seg*Math.PI*2;
    p.push(0,-.5,0,Math.cos(a),-.5,Math.sin(a),Math.cos(b),-.5,Math.sin(b));
    n.push(0,-1,0,0,-1,0,0,-1,0);
    let k=base+i*3;idx.push(k,k+1,k+2);
  }
  const top=p.length/3;
  for(let i=0;i<seg;i++){
    let a=i/seg*Math.PI*2,b=(i+1)/seg*Math.PI*2;
    p.push(0,.5,0,Math.cos(b),.5,Math.sin(b),Math.cos(a),.5,Math.sin(a));
    n.push(0,1,0,0,1,0,0,1,0);
    let k=top+i*3;idx.push(k,k+1,k+2);
  }
  return createMesh(p,n,idx);
}
function createMesh(pos,norm,indices){
  const m={};
  m.positions=new Float32Array(pos);m.normals=new Float32Array(norm);m.indices=new Uint16Array(indices);
  m.pb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,m.pb);gl.bufferData(gl.ARRAY_BUFFER,m.positions,gl.STATIC_DRAW);
  m.nb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,m.nb);gl.bufferData(gl.ARRAY_BUFFER,m.normals,gl.STATIC_DRAW);
  m.ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,m.ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,m.indices,gl.STATIC_DRAW);
  m.count=indices.length;return m;
}
function makeSphere(lat=20,lon=32){
  const p=[],n=[],idx=[];
  for(let i=0;i<=lat;i++){
    const phi=Math.PI*i/lat, y=Math.cos(phi), r=Math.sin(phi);
    for(let j=0;j<=lon;j++){
      const theta=2*Math.PI*j/lon, x=r*Math.cos(theta), z=r*Math.sin(theta);
      p.push(x*.5,y*.5,z*.5);n.push(x,y,z);
    }
  }
  for(let i=0;i<lat;i++)for(let j=0;j<lon;j++){
    const a=i*(lon+1)+j,b=a+lon+1;
    idx.push(a,b,a+1,a+1,b,b+1);
  }
  return createMesh(p,n,idx);
}
// Injection-moulded safety helmet shell: a low, wide dome with a rolled lower edge.
// Unit dimensions are scaled by modelMatrix; local front is -Z.
function makeSafetyHelmetShell(radialSegments=64){
  const profile=[
    [-.31,.445],[-.265,.492],[-.205,.500],[-.125,.485],[-.035,.448],
    [.070,.390],[.170,.305],[.265,.210],[.345,.125],[.410,.055],[.455,.012]
  ];
  const p=[],n=[],idx=[];
  for(let i=0;i<profile.length;i++){
    const [y,r]=profile[i];
    const prev=profile[Math.max(0,i-1)],next=profile[Math.min(profile.length-1,i+1)];
    const dy=next[0]-prev[0],dr=next[1]-prev[1];
    for(let j=0;j<radialSegments;j++){
      const a=j/radialSegments*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
      const normal=normalize([dy*c,-dr,dy*s]);
      p.push(r*c,y,r*s);n.push(...normal);
    }
  }
  for(let i=0;i<profile.length-1;i++)for(let j=0;j<radialSegments;j++){
    const a=i*radialSegments+j,b=i*radialSegments+(j+1)%radialSegments;
    const c=(i+1)*radialSegments+(j+1)%radialSegments,d=(i+1)*radialSegments+j;
    // Outward-facing winding (the material is double-sided, but normals remain outward).
    idx.push(a,d,b,b,d,c);
  }
  // Small rounded crown closure.
  const apex=p.length/3;p.push(0,.465,0);n.push(0,1,0);
  const last=(profile.length-1)*radialSegments;
  for(let j=0;j<radialSegments;j++)idx.push(last+j,apex,last+(j+1)%radialSegments);
  return createMesh(p,n,idx);
}

// Thin annular brim with an extended front visor; unlike a flat disc it has a real opening
// around the shell and a visible moulded edge. The front visor projects toward -Z.
function makeSafetyHelmetBrim(segments=72){
  const p=[],n=[],idx=[];
  const addQuad=(verts,normals)=>{
    const base=p.length/3;
    verts.forEach((v,i)=>{p.push(v[0],v[1],v[2]);n.push(normals[i][0],normals[i][1],normals[i][2]);});
    idx.push(base,base+1,base+2,base,base+2,base+3);
  };
  const point=(theta,outer,y)=>{
    const c=Math.cos(theta),s=Math.sin(theta),front=Math.pow(Math.max(0,-s),5);
    if(outer)return [.50*c,y,.49*s-.17*front];
    return [.405*c,y,.405*s-.012*front];
  };
  for(let j=0;j<segments;j++){
    const a=j/segments*Math.PI*2,b=(j+1)/segments*Math.PI*2,mid=(a+b)*.5;
    const ot=point(a,true,.5),ot2=point(b,true,.5),it=point(a,false,.5),it2=point(b,false,.5);
    const ob=point(a,true,-.5),ob2=point(b,true,-.5),ib=point(a,false,-.5),ib2=point(b,false,-.5);
    const radial=normalize([Math.cos(mid),0,Math.sin(mid)]),inward=radial.map(v=>-v);
    // Duplicate vertices per face so top / bottom normals are not overwritten by side normals.
    addQuad([ot,it,it2,ot2],[[0,1,0],[0,1,0],[0,1,0],[0,1,0]]);
    addQuad([ob,ob2,ib2,ib],[[0,-1,0],[0,-1,0],[0,-1,0],[0,-1,0]]);
    addQuad([ot,ot2,ob2,ob],[radial,radial,radial,radial]);
    addQuad([it,ib,ib2,it2],[inward,inward,inward,inward]);
  }
  return createMesh(p,n,idx);
}
function makeRopeCoil(majorSegments=48,tubeSegments=12){
  const p=[],n=[],idx=[];
  const majorR=.34,tubeR=.16;
  for(let i=0;i<=majorSegments;i++){
    const u=i/majorSegments*Math.PI*2,cu=Math.cos(u),su=Math.sin(u);
    for(let j=0;j<=tubeSegments;j++){
      const v=j/tubeSegments*Math.PI*2,cv=Math.cos(v),sv=Math.sin(v);
      const rr=majorR+tubeR*cv;
      p.push(rr*cu,tubeR*sv,rr*su);
      n.push(cv*cu,sv,cv*su);
    }
  }
  for(let i=0;i<majorSegments;i++)for(let j=0;j<tubeSegments;j++){
    const a=i*(tubeSegments+1)+j,b=a+1,c=a+(tubeSegments+1)+1,d=a+(tubeSegments+1);
    idx.push(a,b,c,a,c,d);
  }
  return createMesh(p,n,idx);
}
function makeRoundedCube(bevel=.012){
  const p=[],n=[],idx=[];
  const g=[-.5,-.5+bevel*.5,-.5+bevel,0,.5-bevel,.5-bevel*.5,.5];
  const faces=[
    {axis:2,sign:1,u:0,v:1},{axis:2,sign:-1,u:0,v:1},
    {axis:0,sign:1,u:1,v:2},{axis:0,sign:-1,u:1,v:2},
    {axis:1,sign:1,u:0,v:2},{axis:1,sign:-1,u:0,v:2}
  ];
  for(const f of faces){
    const base=p.length/3;
    for(let j=0;j<g.length;j++)for(let i=0;i<g.length;i++){
      const q=[0,0,0];q[f.axis]=f.sign*.5;q[f.u]=g[i];q[f.v]=g[j];
      const inner=q.map(v=>Math.max(-.5+bevel,Math.min(.5-bevel,v)));
      const delta=q.map((v,k)=>v-inner[k]);
      const normal=normalize(delta);
      p.push(inner[0]+normal[0]*bevel,inner[1]+normal[1]*bevel,inner[2]+normal[2]*bevel);
      n.push(normal[0],normal[1],normal[2]);
    }
    for(let j=0;j<g.length-1;j++)for(let i=0;i<g.length-1;i++){
      const a=base+j*g.length+i,b=a+1,c=a+g.length+1,d=a+g.length;
      // Keep triangle winding aligned with each face's outward normal.
      // The previous rounded-cube generator reversed the top (+Y) face (and three negative faces).
      // With DoubleSide materials Three.js flipped those normals inward, making cabinet tops render black.
      const reverseWinding = (f.axis===1 ? f.sign===1 : f.sign===-1);
      if(reverseWinding) idx.push(a,c,b,a,d,c);
      else idx.push(a,b,c,a,c,d);
    }
  }
  return createMesh(p,n,idx);
}
const cube=makeCube(), roundedCube=makeRoundedCube(), cylinder=makeCylinder(), sphere=makeSphere(), helmetShell=makeSafetyHelmetShell(), helmetBrim=makeSafetyHelmetBrim(), ropeCoil=makeRopeCoil();
const tubeMeshCache=new Map();
function makeTubeMesh(controlPoints,radius,radialSegments=14,stepsPerSpan=10){
  const pts=controlPoints.map(p=>Array.isArray(p)?p:[p.x,p.y,p.z]);
  const samples=[];
  const catmull=(p0,p1,p2,p3,t)=>{
    const t2=t*t,t3=t2*t;
    return 0.5*((2*p1)+(-p0+p2)*t+(2*p0-5*p1+4*p2-p3)*t2+(-p0+3*p1-3*p2+p3)*t3);
  };
  for(let i=0;i<pts.length-1;i++){
    const p0=pts[Math.max(0,i-1)],p1=pts[i],p2=pts[i+1],p3=pts[Math.min(pts.length-1,i+2)];
    for(let j=0;j<stepsPerSpan;j++){
      const t=j/stepsPerSpan;
      samples.push([0,1,2].map(k=>catmull(p0[k],p1[k],p2[k],p3[k],t)));
    }
  }
  samples.push(pts[pts.length-1].slice());
  const pos=[],norm=[],idx=[];
  for(let i=0;i<samples.length;i++){
    const prev=samples[Math.max(0,i-1)],next=samples[Math.min(samples.length-1,i+1)];
    const tangent=normalize([next[0]-prev[0],next[1]-prev[1],next[2]-prev[2]]);
    const ref=Math.abs(tangent[1])<.88?[0,1,0]:[1,0,0];
    const n1=normalize(cross(tangent,ref));
    const n2=normalize(cross(tangent,n1));
    for(let j=0;j<radialSegments;j++){
      const a=j/radialSegments*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
      const nx=n1[0]*c+n2[0]*s,ny=n1[1]*c+n2[1]*s,nz=n1[2]*c+n2[2]*s;
      pos.push(samples[i][0]+radius*nx,samples[i][1]+radius*ny,samples[i][2]+radius*nz);
      norm.push(nx,ny,nz);
    }
  }
  for(let i=0;i<samples.length-1;i++)for(let j=0;j<radialSegments;j++){
    const a=i*radialSegments+j,b=i*radialSegments+(j+1)%radialSegments;
    const c=(i+1)*radialSegments+(j+1)%radialSegments,d=(i+1)*radialSegments+j;
    idx.push(a,b,c,a,c,d);
  }
  // End caps keep the hose/pipe ends visually solid beneath the fittings.
  const startCenter=pos.length/3;pos.push(...samples[0]);norm.push(...normalize([samples[0][0]-samples[1][0],samples[0][1]-samples[1][1],samples[0][2]-samples[1][2]]));
  const endCenter=pos.length/3;pos.push(...samples[samples.length-1]);norm.push(...normalize([samples[samples.length-1][0]-samples[samples.length-2][0],samples[samples.length-1][1]-samples[samples.length-2][1],samples[samples.length-1][2]-samples[samples.length-2][2]]));
  for(let j=0;j<radialSegments;j++){
    const a=j,b=(j+1)%radialSegments;
    idx.push(startCenter,b,a);
    const e=(samples.length-1)*radialSegments;
    idx.push(endCenter,e+a,e+b);
  }
  return createMesh(pos,norm,idx);
}
function getTubeMesh(part){
  const key=JSON.stringify([part.path,part.radius]);
  if(!tubeMeshCache.has(key))tubeMeshCache.set(key,makeTubeMesh(part.path,Math.max(.004,Number(part.radius)||.025)));
  return tubeMeshCache.get(key);
}

function identity(){return new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);}
function mul(a,b){
  const o=new Float32Array(16);
  for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];
  return o;
}
function trans(x,y,z){const m=identity();m[12]=x;m[13]=y;m[14]=z;return m;}
function scale(x,y,z){const m=identity();m[0]=x;m[5]=y;m[10]=z;return m;}
function rotY(a){const c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1]);}
function rotX(a){const c=Math.cos(a),s=Math.sin(a);return new Float32Array([1,0,0,0,0,c,s,0,0,-s,c,0,0,0,0,1]);}
function rotZ(a){const c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,s,0,0,-s,c,0,0,0,0,1,0,0,0,0,1]);}
function perspective(fovy,aspect,near,far){
  const f=1/Math.tan(fovy/2),nf=1/(near-far),o=new Float32Array(16);
  o[0]=f/aspect;o[5]=f;o[10]=(far+near)*nf;o[11]=-1;o[14]=2*far*near*nf;return o;
}
function normalize(v){const l=Math.hypot(v[0],v[1],v[2])||1;return [v[0]/l,v[1]/l,v[2]/l];}
function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
function lookAt(eye,center,up){
  const z=normalize([eye[0]-center[0],eye[1]-center[1],eye[2]-center[2]]);
  const x=normalize(cross(up,z)),y=cross(z,x),o=identity();
  o[0]=x[0];o[1]=y[0];o[2]=z[0];
  o[4]=x[1];o[5]=y[1];o[6]=z[1];
  o[8]=x[2];o[9]=y[2];o[10]=z[2];
  o[12]=-dot(x,eye);o[13]=-dot(y,eye);o[14]=-dot(z,eye);return o;
}
function invert(a){
  const out=new Float32Array(16);
  const a00=a[0],a01=a[1],a02=a[2],a03=a[3],a10=a[4],a11=a[5],a12=a[6],a13=a[7],a20=a[8],a21=a[9],a22=a[10],a23=a[11],a30=a[12],a31=a[13],a32=a[14],a33=a[15];
  const b00=a00*a11-a01*a10,b01=a00*a12-a02*a10,b02=a00*a13-a03*a10,b03=a01*a12-a02*a11,b04=a01*a13-a03*a11,b05=a02*a13-a03*a12;
  const b06=a20*a31-a21*a30,b07=a20*a32-a22*a30,b08=a20*a33-a23*a30,b09=a21*a32-a22*a31,b10=a21*a33-a23*a31,b11=a22*a33-a23*a32;
  let det=b00*b11-b01*b10+b02*b09+b03*b08-b04*b07+b05*b06;if(!det)return identity();det=1/det;
  out[0]=(a11*b11-a12*b10+a13*b09)*det;out[1]=(a02*b10-a01*b11-a03*b09)*det;out[2]=(a31*b05-a32*b04+a33*b03)*det;out[3]=(a22*b04-a21*b05-a23*b03)*det;
  out[4]=(a12*b08-a10*b11-a13*b07)*det;out[5]=(a00*b11-a02*b08+a03*b07)*det;out[6]=(a32*b02-a30*b05-a33*b01)*det;out[7]=(a20*b05-a22*b02+a23*b01)*det;
  out[8]=(a10*b10-a11*b08+a13*b06)*det;out[9]=(a01*b08-a00*b10-a03*b06)*det;out[10]=(a30*b04-a31*b02+a33*b00)*det;out[11]=(a21*b02-a20*b04-a23*b00)*det;
  out[12]=(a11*b07-a10*b09-a12*b06)*det;out[13]=(a00*b09-a01*b07+a02*b06)*det;out[14]=(a31*b01-a30*b03-a32*b00)*det;out[15]=(a20*b03-a21*b01+a22*b00)*det;return out;
}
function transform4(m,v){
  const x=v[0],y=v[1],z=v[2],w=v[3];
  return [m[0]*x+m[4]*y+m[8]*z+m[12]*w,m[1]*x+m[5]*y+m[9]*z+m[13]*w,m[2]*x+m[6]*y+m[10]*z+m[14]*w,m[3]*x+m[7]*y+m[11]*z+m[15]*w];
}
let vp=identity(),invVP=identity(),aspect=1;
let realisticRendering=false;
function setRealisticMode(enabled, fromRenderer=false){
  if(enabled && !window.__LABSPACE_THREE_BRIDGE__){
    if(!fromRenderer)showToast("写实渲染模块尚未加载，当前保留工程显示");
    return false;
  }
  realisticRendering=!!enabled;
  canvas.classList.toggle("realistic-hidden",realisticRendering);
  const threeCanvas=$("#threeScene");
  if(threeCanvas)threeCanvas.style.display=realisticRendering?"block":"none";
  const button=$("#realisticToggle");
  if(button){
    button.classList.toggle("active",realisticRendering);
    button.setAttribute("aria-pressed",String(realisticRendering));
    button.textContent="写实渲染 "+(realisticRendering?"ON":"OFF");
  }
  return true;
}
window.__LABSPACE_SET_REALISTIC_MODE__=setRealisticMode;
window.__LABSPACE_GET_REALISTIC_MODE__=()=>realisticRendering;
window.__LABSPACE_USE_ENGINEERING__=reason=>{
  window.__LABSPACE_THREE_BRIDGE__=null;
  setRealisticMode(false,true);
  const button=$("#realisticToggle");
  if(button){
    button.disabled=true;
    button.textContent="写实渲染不可用";
    button.title=reason+"，已保留工程显示";
  }
};
function walkCameraPose(){
  if(walkCamera.view==="third"&&walkThirdPose)return walkThirdPose;
  const cp=Math.cos(walkCamera.pitch),sp=Math.sin(walkCamera.pitch);
  const direction=[Math.cos(walkCamera.yaw)*cp,sp,Math.sin(walkCamera.yaw)*cp];
  const position=[walkCamera.x,walkEyeHeight()+(walkCamera.footY||0),walkCamera.z];
  return {position,target:position.map((v,i)=>v+direction[i]),fov:75,near:.045,far:120};
}
function getThreeCameraState(){
  if(walkMode)return walkCameraPose();
  const cp=Math.cos(camera.pitch),sp=Math.sin(camera.pitch),sy=Math.sin(camera.yaw),cy=Math.cos(camera.yaw);
  return {position:[camera.target[0]+camera.distance*cp*sy,camera.target[1]+camera.distance*sp,camera.target[2]+camera.distance*cp*cy],target:[...camera.target],fov:45,near:.1,far:100};
}
function updateCamera(){
  // First-person camera: world Y is vertical; yaw rotates on the X/Z floor plane.
  if(walkMode){
    const pose=walkCameraPose(),eyeOld=pose.position,targetOld=pose.target;
    const basis=rotX(Math.PI/2);
    const toNew=p=>{const q=transform4(basis,[p[0],p[1],p[2],1]);return [q[0],q[1],q[2]];};
    const eye=toNew(eyeOld),target=toNew(targetOld);
    const view=lookAt(eye,target,[0,0,1]);
    const proj=perspective(pose.fov*Math.PI/180,aspect,pose.near,pose.far);
    vp=mul(proj,mul(view,basis));invVP=invert(vp);
    return;
  }

  const cp=Math.cos(camera.pitch),sp=Math.sin(camera.pitch),sy=Math.sin(camera.yaw),cy=Math.cos(camera.yaw);
  const eyeOld=[camera.target[0]+camera.distance*cp*sy,camera.target[1]+camera.distance*sp,camera.target[2]+camera.distance*cp*cy];
  // Rotate the complete old scene basis +90° about X: (x, y-up, z-depth) -> (x, y-depth, z-up).
  const basis=rotX(Math.PI/2);
  const toNew=p=>{const q=transform4(basis,[p[0],p[1],p[2],1]);return [q[0],q[1],q[2]];};
  const eye=toNew(eyeOld),target=toNew(camera.target);
  const view=lookAt(eye,target,[0,0,1]);
  const proj=perspective(Math.PI/4,aspect,.1,100);
  // Keep all existing model geometry and picking math intact; remap the world at the view boundary.
  vp=mul(proj,mul(view,basis));invVP=invert(vp);
}
function modelMatrix(x,y,z,w,h,d,yaw=0,rx=0,rz=0){
  return mul(trans(x,y,z),mul(rotY(yaw),mul(rotZ(rz),mul(rotX(rx),scale(w,h,d)))));
}
function drawMesh(mesh,model,color,roundBox=true,materialTag=""){
  if(realisticRendering&&window.__LABSPACE_THREE_BRIDGE__){
    window.__LABSPACE_THREE_BRIDGE__.addMesh(mesh===cube&&roundBox?roundedCube:mesh,model,color,materialTag);return;
  }
  const p=gl.getAttribLocation(meshProgram,"aPosition"),n=gl.getAttribLocation(meshProgram,"aNormal");
  gl.useProgram(meshProgram);
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.pb);gl.enableVertexAttribArray(p);gl.vertexAttribPointer(p,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.nb);gl.enableVertexAttribArray(n);gl.vertexAttribPointer(n,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.ib);
  gl.uniformMatrix4fv(gl.getUniformLocation(meshProgram,"uModel"),false,model);
  gl.uniformMatrix4fv(gl.getUniformLocation(meshProgram,"uMVP"),false,mul(vp,model));
  const windowGlass=materialTag==="room-window-glass",roomFinish=materialTag==="room-finish",rgba=hexColor(color);
  if(roomFinish)gl.uniform1f(gl.getUniformLocation(meshProgram,"uRoomFinish"),1);
  if(windowGlass){
    rgba[3]=.055;gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);
  }
  gl.uniform4fv(gl.getUniformLocation(meshProgram,"uColor"),rgba);
  gl.drawElements(gl.TRIANGLES,mesh.count,gl.UNSIGNED_SHORT,0);
  if(windowGlass){gl.depthMask(true);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);}
  if(roomFinish)gl.uniform1f(gl.getUniformLocation(meshProgram,"uRoomFinish"),0);
}
function drawBox(x,y,z,w,h,d,color,yaw=0,rx=0,rz=0,roundBox=true){
  drawMesh(cube,modelMatrix(x,y,z,w,h,d,yaw,rx,rz),color,roundBox);
}
function drawCylinder(x,y,z,r,h,color,yaw=0,rx=0,rz=0){
  drawMesh(cylinder,modelMatrix(x,y,z,r,h,r,yaw,rx,rz),color);
}
function localPos(o,dx,dy,dz){
  const c=Math.cos(o.yaw||0),s=Math.sin(o.yaw||0);
  const [wx,wz]=roomToWorld(o.x,o.z);
  return [wx+dx*c+dz*s,dy,wz-dx*s+dz*c];
}
function part(o,dx,dy,dz,w,h,d,color,rx=0,rz=0,meshType="box",yawOffset=0){
  const p=localPos(o,dx,dy,dz),partYaw=(o.yaw||0)+yawOffset;
  if(meshType==="cylinder")drawCylinder(p[0],p[1],p[2],w,h,color,partYaw,rx,rz);
  else if(meshType==="sphere")drawMesh(sphere,modelMatrix(p[0],p[1],p[2],w,h,d,partYaw,rx,rz),color);
  else if(meshType==="helmetShell")drawMesh(helmetShell,modelMatrix(p[0],p[1],p[2],w,h,d,partYaw,rx,rz),color,false);
  else if(meshType==="helmetBrim")drawMesh(helmetBrim,modelMatrix(p[0],p[1],p[2],w,h,d,partYaw,rx,rz),color,false);
  else if(meshType==="ropeCoil")drawMesh(ropeCoil,modelMatrix(p[0],p[1],p[2],w,h,d,partYaw,rx,rz),color,false);
  else drawBox(p[0],p[1],p[2],w,h,d,color,partYaw,rx,rz);
}
// Return the nearest XY footprint boundary to each positive room axis.
// X-axis: world Z = room.d/2 (the origin's X-axis line).
// Y-axis: world X = -room.w/2 (the origin's Y-axis line).
// Calculate distances from the rotated footprint to the four physical room boundaries.
// Physical direction convention for this layout (clockwise around the floor plan):
//   doorway = world -X / room X=0; rear = world +X / room X=room.w;
//   right wall = world +Z / room Y=0; left wall = world -Z / room Y=room.d.
// The legacy label mapping was rotated by 90 degrees; geometry is unchanged.
function getRoomClearances(o){
  const corners=[
    localPos(o,-o.w/2,0,-o.d/2),
    localPos(o, o.w/2,0,-o.d/2),
    localPos(o, o.w/2,0, o.d/2),
    localPos(o,-o.w/2,0, o.d/2)
  ];
  const xs=corners.map(p=>p[0]),zs=corners.map(p=>p[2]);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
  const extremeAnchor=(axis,value)=>{
    const eps=1e-7;
    const pts=corners.filter(p=>Math.abs(p[axis]-value)<eps);
    const chosen=pts.length?pts:[corners.reduce((best,p)=>
      Math.abs(p[axis]-value)<Math.abs(best[axis]-value)?p:best,corners[0])];
    return [chosen.reduce((sum,p)=>sum+p[0],0)/chosen.length,0,
            chosen.reduce((sum,p)=>sum+p[2],0)/chosen.length];
  };
  const xMinAnchor=extremeAnchor(0,minX),xMaxAnchor=extremeAnchor(0,maxX);
  const zMinAnchor=extremeAnchor(2,minZ),zMaxAnchor=extremeAnchor(2,maxZ);
  const roomMinX=-room.w/2,roomMaxX=room.w/2;
  const roomMinZ=-room.d/2,roomMaxZ=room.d/2;
  const xMin={distance:minX-roomMinX,a:[roomMinX,.075,xMinAnchor[2]],b:[minX,.075,xMinAnchor[2]]};
  const xMax={distance:roomMaxX-maxX,a:[maxX,.075,xMaxAnchor[2]],b:[roomMaxX,.075,xMaxAnchor[2]]};
  const zMin={distance:minZ-roomMinZ,a:[zMinAnchor[0],.075,roomMinZ],b:[zMinAnchor[0],.075,minZ]};
  const zMax={distance:roomMaxZ-maxZ,a:[zMaxAnchor[0],.075,maxZ],b:[zMaxAnchor[0],.075,roomMaxZ]};
  // Both entry doors are on world X-min. Floor-plan Y grows towards world Z-min.
  return {doorway:xMin,rear:xMax,right:zMax,left:zMin};
}

// ---------- Embedded SolidWorks STEP -> GLB assembly ----------
const CAD_SIZE=[3.29,2.84173573,2.0];          // local X, Y, Z in metres
const CAD_CENTER=[1.5656508,0.0,-0.0540];    // centred in plan, bottom on floor
let cadModel=null;
let suspensionCadModel=null;
let suspensionCadRenderChecked=false;
function quatMatrix(q){
  const x=q[0],y=q[1],z=q[2],w=q[3];
  const x2=x+x,y2=y+y,z2=z+z;
  const xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2;
  const wx=w*x2,wy=w*y2,wz=w*z2;
  return new Float32Array([
    1-(yy+zz), xy+wz, xz-wy, 0,
    xy-wz, 1-(xx+zz), yz+wx, 0,
    xz+wy, yz-wx, 1-(xx+yy), 0,
    0,0,0,1
  ]);
}
function gltfNodeMatrix(node){
  if(node.matrix)return new Float32Array(node.matrix);
  const t=node.translation||[0,0,0],q=node.rotation||[0,0,0,1],s=node.scale||[1,1,1];
  return mul(trans(t[0],t[1],t[2]),mul(quatMatrix(q),scale(s[0],s[1],s[2])));
}
function cadColorForName(name){
  const n=String(name||"");
  if(n.includes("重型车轮")&&!n.includes("轮毂"))return "#20272c";
  if(n.includes("轮毂"))return "#78858a";
  if(/螺栓|螺母|垫圈|螺钉|吊环/.test(n))return "#9da6a5";
  if(/阀|蓄能器|缸|活塞杆|拉杆|球铰|传感器|联轴器|法兰|接头/.test(n))return "#718087";
  if(/底座|横架|支柱|支承盘|钢材板|承载水泥板|连接架|钢板材|均载钢板|夹持/.test(n))return "#d7d1c3";
  return "#b7bbb7";
}


function suspensionCadColorForName(name){
  const n=String(name||"");
  if(/固定缸体|A1缸体/.test(n))return "#4c6979";
  if(/活动杆组|活塞杆/.test(n))return "#bdc6c9";
  if(/活塞头|活塞/.test(n))return "#7e929b";
  if(/担板|油缸座|油缸支撑座|测试垫块|底座/.test(n))return "#d2ccbe";
  if(/T块|轴承座|_X2_/.test(n))return "#849196";
  if(/锁紧螺母|螺栓|螺母|垫圈|螺钉|吊环|T型块/.test(n))return "#9da6a5";
  if(/导杆|50x750|线性轴承|LMF|轴承/.test(n))return "#6e8997";
  if(/油槽|油盒/.test(n))return "#8b9797";
  if(/大底板|两侧立柱|立柱|横梁|导杆支撑|底角|底角座/.test(n))return "#d7d1c3";
  return "#b7bbb7";
}

let cadRenderChecked=false;
function drawSteeringRigFallback(o){
  // Temporary recognizable schematic shown only until the real SolidWorks mesh is ready.
  const base="#e4dfd2",metal="#7d898d",dark="#222a2f",orange="#e77927";
  part(o,0,.11,0,o.w-.10,.18,o.d-.10,base);
  // Loading gantry
  for(const z of [-.43,.43]){
    part(o,-1.12,1.32,z,.13,2.25,.13,base);
    part(o,-1.12,.30,z,.28,.18,.32,"#c8c4b9");
    for(let k=0;k<7;k++)part(o,-1.12,.62+k*.25,z+.075,.035,.035,.025,dark);
  }
  part(o,-1.12,2.48,0,.15,.18,1.02,base);
  part(o,-1.12,2.12,0,.19,.58,.19,dark,0,0,"cylinder");
  part(o,-1.12,1.77,0,.09,.42,.09,metal,0,0,"cylinder");
  part(o,-1.12,1.52,0,.82,.18,.22,orange);
  for(const z of [-.30,.30]){
    part(o,-.82,1.03,z,.11,.55,.11,metal,0,0,"cylinder");
    part(o,-.82,.73,z,.08,.30,.08,dark,0,0,"cylinder");
  }
  // Two parallel wheel faces with a visible central axle/bridge.
  const wheelX=[-.05,.98], wheelY=1.22, wheelZ=.06;
  for(const x of wheelX){
    part(o,x,wheelY,wheelZ,.47,.29,.47,"#20272c",Math.PI/2,0,"cylinder");
    part(o,x,wheelY,wheelZ+.17,.29,.075,.29,"#3b454a",Math.PI/2,0,"cylinder");
    part(o,x,wheelY,wheelZ+.22,.20,.07,.20,metal,Math.PI/2,0,"cylinder");
    part(o,x,wheelY,wheelZ+.265,.11,.06,.11,"#303b40",Math.PI/2,0,"cylinder");
    for(let k=0;k<8;k++){
      const a=k*Math.PI/4;
      part(o,x+Math.cos(a)*.15,wheelY+Math.sin(a)*.15,wheelZ+.30,.018,.035,.018,"#d4d8d2");
    }
  }
  part(o,.465,1.22,-.20,1.30,.17,.18,base);
  part(o,.465,1.10,-.10,1.20,.08,.12,dark);
  // Instrument panel and cabinet
  part(o,.47,.78,.63,1.05,.76,.12,"#d6d5cc");
  for(let r=0;r<3;r++)for(let c=0;c<4;c++){
    part(o,.10+c*.23,.98-r*.20,.705,.075,.075,.045,"#27343a",Math.PI/2,0,"cylinder");
    part(o,.10+c*.23,.98-r*.20,.73,.050,.050,.025,"#d8ded8",Math.PI/2,0,"cylinder");
  }
  part(o,.50,.30,.55,1.10,.46,.55,"#b8bfba");
}

function gltfPositionBounds(gltf,binData,accessorIndex,cache){
  if(cache.has(accessorIndex))return cache.get(accessorIndex);
  const accessor=gltf.accessors[accessorIndex];
  if(!accessor||accessor.type!=="VEC3"||accessor.componentType!==5126)
    throw new Error("碰撞数据无法读取 POSITION 顶点");
  let min,max;
  if(Array.isArray(accessor.min)&&Array.isArray(accessor.max)){
    min=accessor.min.slice(0,3).map(Number);
    max=accessor.max.slice(0,3).map(Number);
  }else{
    const view=gltf.bufferViews[accessor.bufferView];
    const stride=view.byteStride||12;
    const start=(view.byteOffset||0)+(accessor.byteOffset||0);
    const dv=new DataView(binData.buffer,binData.byteOffset,binData.byteLength);
    min=[Infinity,Infinity,Infinity];max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<accessor.count;i++){
      for(let k=0;k<3;k++){
        const v=dv.getFloat32(start+i*stride+k*4,true);
        if(v<min[k])min[k]=v;
        if(v>max[k])max[k]=v;
      }
    }
  }
  const result={min,max};
  cache.set(accessorIndex,result);
  return result;
}
function gltfThreeGeometryData(gltf,binData,positionIndex,normalIndex,indexIndex,cache){
  const key=[positionIndex,normalIndex,indexIndex].join(":");
  if(cache.has(key))return cache.get(key);
  const readVec3=index=>{
    const a=gltf.accessors[index],v=gltf.bufferViews[a.bufferView];
    if(!a||a.type!=="VEC3"||a.componentType!==5126)throw new Error("Three.js CAD 顶点格式不受支持");
    const stride=v.byteStride||12,start=(v.byteOffset||0)+(a.byteOffset||0);
    const absolute=binData.byteOffset+start;
    if(nativeLittleEndian&&stride===12&&absolute%4===0&&start+a.count*12<=binData.byteLength)return new Float32Array(binData.buffer,absolute,a.count*3);
    const dv=new DataView(binData.buffer,binData.byteOffset,binData.byteLength),out=new Float32Array(a.count*3);
    for(let i=0;i<a.count;i++)for(let k=0;k<3;k++)out[i*3+k]=dv.getFloat32(start+i*stride+k*4,true);
    return out;
  };
  const readIndices=index=>{
    const a=gltf.accessors[index],v=gltf.bufferViews[a.bufferView],bytes=a.componentType===5125?4:(a.componentType===5123?2:0);
    if(!bytes)throw new Error("Three.js CAD 索引格式不受支持");
    const stride=v.byteStride||bytes,start=(v.byteOffset||0)+(a.byteOffset||0);
    const absolute=binData.byteOffset+start;
    if(nativeLittleEndian&&stride===bytes&&absolute%bytes===0&&start+a.count*bytes<=binData.byteLength)return bytes===4?new Uint32Array(binData.buffer,absolute,a.count):new Uint16Array(binData.buffer,absolute,a.count);
    const dv=new DataView(binData.buffer,binData.byteOffset,binData.byteLength),out=bytes===4?new Uint32Array(a.count):new Uint16Array(a.count);
    for(let i=0;i<a.count;i++)out[i]=bytes===4?dv.getUint32(start+i*stride,true):dv.getUint16(start+i*stride,true);
    return out;
  };
  const data={positions:readVec3(positionIndex),normals:readVec3(normalIndex),indices:readIndices(indexIndex)};
  cache.set(key,data);return data;
}
function transformedBoxBounds(matrix,min,max){
  const out={minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity,minZ:Infinity,maxZ:-Infinity};
  for(const x of [min[0],max[0]])for(const y of [min[1],max[1]])for(const z of [min[2],max[2]]){
    const q=transform4(matrix,[x,y,z,1]);
    out.minX=Math.min(out.minX,q[0]);out.maxX=Math.max(out.maxX,q[0]);
    out.minY=Math.min(out.minY,q[1]);out.maxY=Math.max(out.maxY,q[1]);
    out.minZ=Math.min(out.minZ,q[2]);out.maxZ=Math.max(out.maxZ,q[2]);
  }
  return out;
}
function walkColliderIsUseful(b,name=""){
  if(/螺栓|螺母|垫圈|螺钉|螺纹|washer|bolt|nut|screw|stud/i.test(name))return false;
  const dx=b.maxX-b.minX,dy=b.maxY-b.minY,dz=b.maxZ-b.minZ;
  if(dy<.006)return false;
  if(Math.max(dx,dz)<.035&&dy<.16)return false;
  return true;
}
function buildCADCollisionParts(drawables,modelSize,modelCenter){
  const result=[];
  for(const item of drawables){
    if(!item.bounds)continue;
    const b=transformedBoxBounds(item.world,item.bounds.min,item.bounds.max);
    const normalized={
      minX:(b.minX-modelCenter[0])/modelSize[0],
      maxX:(b.maxX-modelCenter[0])/modelSize[0],
      minY:(b.minY-modelCenter[1])/modelSize[1],
      maxY:(b.maxY-modelCenter[1])/modelSize[1],
      minZ:(b.minZ-modelCenter[2])/modelSize[2],
      maxZ:(b.maxZ-modelCenter[2])/modelSize[2]
    };
    if(walkColliderIsUseful(normalized,item.name))result.push(normalized);
  }
  return result;
}
function buildPumpCollisionParts(o){
  const model=ensurePumpModel(o);
  const groupMap=new Map(model.groups.map(g=>[g.id,g]));
  const result=[];
  for(const p of model.parts){
    const g=groupMap.get(p.groupId);if(!g)continue;
    if(p.groupId==="platform"&&p.id.startsWith("pump-platform-grid-"))continue; // Decorative tread lines, not separate obstacles.
    const groupParts=model.parts.filter(x=>x.groupId===g.id);
    const b=g.geometryBaseBounds||g.bounds||pumpGroupBounds(groupParts);
    const cx=(b.minX+b.maxX)/2,cy=(b.minY+b.maxY)/2,cz=(b.minZ+b.maxZ)/2;
    const t=g.transform||{dx:0,dy:0,dz:0,ry:0};
    const angle=(Number(t.ry)||0)*Math.PI/180;
    const groupMatrix=mul(
      trans(cx+(Number(t.dx)||0),cy+(Number(t.dy)||0),cz+(Number(t.dz)||0)),
      mul(rotY(angle),trans(-cx,-cy,-cz))
    );
    if(p.shape==="tube"&&Array.isArray(p.path)&&p.path.length>=2){
      const r=Math.max(.012,Number(p.radius)||.025);
      const points=p.path.map(q=>{
        const v=Array.isArray(q)?q:[q.x,q.y,q.z];
        return transform4(groupMatrix,[v[0],v[1],v[2],1]);
      });
      for(let i=0;i<points.length-1;i++){
        const a=points[i],c=points[i+1];
        const box={minX:Math.min(a[0],c[0])-r,maxX:Math.max(a[0],c[0])+r,
          minY:Math.min(a[1],c[1])-r,maxY:Math.max(a[1],c[1])+r,
          minZ:Math.min(a[2],c[2])-r,maxZ:Math.max(a[2],c[2])+r};
        if(walkColliderIsUseful(box,p.name||""))result.push(box);
      }
      continue;
    }
    const partMatrix=mul(
      trans(p.x,p.y,p.z),
      mul(rotY(Number(p.yaw)||0),mul(rotZ(p.rz||0),mul(rotX(p.rx||0),scale(p.w,p.h,p.d))))
    );
    const box=transformedBoxBounds(mul(groupMatrix,partMatrix),[-.5,-.5,-.5],[.5,.5,.5]);
    if(walkColliderIsUseful(box,p.name||"")){
      if(p.groupId==="platform"){
        box.walkAbove=box.maxY<=WALK_MAX_STAND_TOP;
        if(p.shape==="box"&&Math.abs(p.rx||0)<1e-8&&Math.abs(p.rz||0)<1e-8&&
           /^(pump-platform-(blue-base|brown-spacer|black-deck)|pump-detail-11[1-4])$/.test(p.id)){
          const m=mul(groupMatrix,partMatrix);
          box.walkSurface={x:m[12],z:m[14],ux:m[0],uz:m[2],vx:m[8],vz:m[10],id:p.id};
        }
      }
      result.push(box);
    }
  }
  return result;
}
function getWalkObjectCollision(o){
  if(walkCollisionCache.has(o))return walkCollisionCache.get(o);
  let result=null;
  if(o.id==="steering-rig"&&cadModel&&cadModel.collisionParts&&cadModel.collisionParts.length){
    result={boxes:cadModel.collisionParts,normalized:true};
  }else if(o.id==="suspension-rig"&&suspensionCadModel&&suspensionCadModel.collisionParts&&suspensionCadModel.collisionParts.length){
    result={boxes:suspensionCadModel.collisionParts,normalized:true};
  }else if(o.type==="pump"){
    result={boxes:buildPumpCollisionParts(o),normalized:false};
  }else if((o.type==="computerDesk"||o.type==="table"||o.id==="right-lower-box")&&o.h<=WALK_MAX_STAND_TOP){
    result=buildWalkTableCollision(o);
  }else{
    result={boxes:[{minX:-o.w/2,maxX:o.w/2,minY:0,maxY:o.h,minZ:-o.d/2,maxZ:o.d/2}],normalized:false};
  }
  // Do not cache a CAD fallback: its real component collision data may finish loading during this session.
  if(!((o.id==="steering-rig"&&!cadModel)||(o.id==="suspension-rig"&&!suspensionCadModel)))
    walkCollisionCache.set(o,result);
  return result;
}
function walkPointBlocked(x,z,bodyTop=walkBodyHeight()+(walkCamera.footY||0),feet=walkCamera.footY||0){
  const radius=WALK_COLLISION_RADIUS;
  if(bodyTop>room.h-.015||feet<-.001)return true;
  const wallInset=.07+radius;
  if(x<-room.w/2+wallInset||x>room.w/2-wallInset||
     z<-room.d/2+wallInset||z>room.d/2-wallInset)return true;
  const cabinet=pumpWallCabinetPlan(room.w,room.d,room.h);
  if(feet<cabinet.maxY&&bodyTop>cabinet.minY&&walkBoxOverlap(cabinet,x,z,1,1,radius))return true;
  for(const o of objects){
    if(!isObjectEffectivelyVisible(o))continue;
    const collision=getWalkObjectCollision(o);
    if(!collision||!collision.boxes.length)continue;
    const [cx,cz]=roomToWorld(o.x,o.z);
    const dx=x-cx,dz=z-cz,c=Math.cos(o.yaw||0),s=Math.sin(o.yaw||0);
    const lx=dx*c-dz*s,lz=dx*s+dz*c;
    const sx=collision.normalized?o.w:1,sz=collision.normalized?o.d:1,sy=collision.normalized?o.h:1;
    for(const box of collision.boxes){
      const yMin=box.minY*sy,yMax=box.maxY*sy;
      // Only explicit low walkable construction may be crossed above its actual top.
      // Other equipment retains the existing conservative ground-to-head blocking.
      if((box.walkAbove?yMax<=feet+.001:yMax<.10)||yMin>bodyTop)continue;
      if(walkBoxOverlap(box,lx,lz,sx,sz,radius))return true;
    }
  }
  return false;
}
function walkBoxOverlap(box,x,z,sx,sz,radius=WALK_COLLISION_RADIUS){
  const surf=box.walkSurface;
  if(surf&&surf.ux!==undefined){
    const u=Math.hypot(surf.ux,surf.uz),v=Math.hypot(surf.vx,surf.vz);
    if(u>1e-6&&v>1e-6){
      const dx=x-surf.x,dz=z-surf.z;
      const a=(dx*surf.ux+dz*surf.uz)/u,b=(dx*surf.vx+dz*surf.vz)/v;
      return Math.hypot(Math.max(0,Math.abs(a)-u/2),Math.max(0,Math.abs(b)-v/2))<radius;
    }
  }
  const qx=x-Math.max(box.minX*sx,Math.min(box.maxX*sx,x));
  const qz=z-Math.max(box.minZ*sz,Math.min(box.maxZ*sz,z));
  return qx*qx+qz*qz<radius*radius;
}
function walkSupportAt(x,z,high,low=0){
  let best=low<=.001&&high>=-.001&&!walkPointBlocked(x,z,walkBodyHeight(),0)?{height:0,id:"floor"}:null;
  for(const o of objects){
    if(!isObjectEffectivelyVisible(o))continue;
    const col=getWalkObjectCollision(o);if(!col)continue;
    const [cx,cz]=roomToWorld(o.x,o.z),c=Math.cos(o.yaw||0),s=Math.sin(o.yaw||0);
    const dx=x-cx,dz=z-cz,lx=dx*c-dz*s,lz=dx*s+dz*c;
    const sx=col.normalized?o.w:1,sz=col.normalized?o.d:1,sy=col.normalized?o.h:1;
    for(const b of col.boxes){
      const y=b.maxY*sy;
      if(!b.walkSurface||y<low-.001||y>high+.001||y>WALK_MAX_STAND_TOP||y<=.001||y<=(best?.height??-1))continue;
      if(!walkBoxOverlap(b,lx,lz,sx,sz,WALK_COLLISION_RADIUS))continue;
      if(!walkPointBlocked(x,z,y+walkBodyHeight(),y))best={height:y,id:b.walkSurface.id};
    }
  }
  return best;
}
function walkIsGrounded(){return walkCamera.grounded!==false&&walkVerticalSpeed===0;}
function setWalkGround(support){
  walkCamera.footY=support.height;walkCamera.support=support.id;walkCamera.grounded=true;walkVerticalSpeed=0;
}
function leaveWalkGround(){walkCamera.grounded=false;walkCamera.support=null;}
function buildWalkTableCollision(o){
  const box=(x,y,z,w,h,d)=>({minX:x-w/2,maxX:x+w/2,minY:y-h/2,maxY:y+h/2,minZ:z-d/2,maxZ:z+d/2});
  const base=box(0,o.h/2,0,o.w,o.h,o.d);
  base.walkAbove=true;base.walkSurface={id:o.id};
  const boxes=[base];
  if(o.type==="computerDesk"){
    // The visible monitor, support, keyboard and mouse are independent solid obstacles on the worktop.
    boxes.push(box(-.05,o.h+.25,-o.d*.20,.62,.40,.055),box(-.05,o.h+.055,-o.d*.18,.065,.30,.065),
      box(-.05,o.h+.025,-o.d*.18,.29,.035,.18),box(-.02,o.h+.022,o.d*.20,.46,.045,.16),
      box(.34,o.h+.025,o.d*.20,.072,.038,.105));
  }else if(o.type==="table"&&o.name.includes("操作"))boxes.push(box(0,o.h+.035,0,o.w*.55,.035,o.d*.65));
  return {boxes,normalized:false};
}
function walkBodyHeight(){
  return Math.max(WALK_CROUCH_HEIGHT,Math.min(WALK_BODY_HEIGHT,walkCamera.bodyHeight??WALK_BODY_HEIGHT));
}
function walkEyeHeight(){return WALK_EYE_HEIGHT-(WALK_BODY_HEIGHT-walkBodyHeight());}
function walkIsCrouching(){return walkBodyHeight()<WALK_BODY_HEIGHT-.0001;}
function updateWalkCrouch(dt){
  // Keep a single physical posture throughout the jump, including its landing.
  if(!walkIsGrounded())return;
  const height=walkBodyHeight(),held=walkCrouchKeys.size>0;
  walkCrouchBlocked=!held&&height<WALK_BODY_HEIGHT-.0001&&walkPointBlocked(walkCamera.x,walkCamera.z,(walkCamera.footY||0)+WALK_BODY_HEIGHT);
  const target=held||walkCrouchBlocked?WALK_CROUCH_HEIGHT:WALK_BODY_HEIGHT;
  const step=Math.min(Math.abs(target-height),WALK_POSTURE_RATE*dt);
  walkCamera.bodyHeight=Math.abs(target-height)<=step+1e-8?target:height+Math.sign(target-height)*step;
}
function updateWalkPostureUI(){
  if(!walkMode)return;
  const label=$("#walkEyeState"),height=walkEyeHeight().toFixed(2);
  const posture=walkIsCrouching()?"下蹲":"站立";
  const elevation=walkCamera.footY||0;
  const text="人体高度 1.70 m · "+posture+"视点 "+height+" m"+(elevation>.02?" · 脚底 +"+elevation.toFixed(2)+" m":"")+(walkCrouchBlocked?" · 上方空间不足":"");
  if(label.textContent!==text)label.textContent=text;
  const name=$("#walkPerspectiveName"),title=walkCamera.view==="third"?"第三人称漫游":"第一人称漫游";
  if(name.textContent!==title)name.textContent=title;
}
function walkTryMove(nx,nz){
  const feet=walkCamera.footY||0;
  if(!walkPointBlocked(nx,nz)){
    // Do not drift above an unlandable solid even in midair. Every new airborne
    // horizontal position must have a collision-free floor or a legal top below the feet.
    if(!walkIsGrounded()&&feet>.001&&walkPointBlocked(nx,nz,walkBodyHeight(),0)&&!walkSupportAt(nx,nz,feet+.001,0))return false;
    walkCamera.x=nx;walkCamera.z=nz;
    if(walkIsGrounded()&&feet>.001&&!walkSupportAt(nx,nz,feet+.001,feet-.002))leaveWalkGround();
    return true;
  }
  // On an elevated surface only, step across its small real rim (e.g. 9.25 cm
  // platform edge), never auto-climb a table or equipment from the floor.
  if(walkIsGrounded()&&feet>.10){
    const step=walkSupportAt(nx,nz,feet+.12,feet+.003);
    if(step){walkCamera.x=nx;walkCamera.z=nz;setWalkGround(step);return true;}
  }
  return false;
}
function moveWalkCamera(dx,dz){
  const distance=Math.hypot(dx,dz),oldX=walkCamera.x,oldZ=walkCamera.z;
  const steps=Math.max(1,Math.ceil(distance/.06)),sx=dx/steps,sz=dz/steps;
  for(let i=0;i<steps;i++){
    if(walkTryMove(walkCamera.x+sx,walkCamera.z+sz))continue;
    if(sx)walkTryMove(walkCamera.x+sx,walkCamera.z);
    if(sz)walkTryMove(walkCamera.x,walkCamera.z+sz);
  }
  const moved=Math.hypot(walkCamera.x-oldX,walkCamera.z-oldZ);
  walkMoving=moved>1e-5;walkStride=(walkStride+moved*8)%(Math.PI*2);
}
function resetWalkJump(){setWalkGround({height:0,id:"floor"});}
function requestWalkJump(){
  if(walkJumpHeld)return;
  walkJumpHeld=true;
  if(!walkIsGrounded()||walkCrouchKeys.size||walkIsCrouching())return;
  const feet=walkCamera.footY||0;
  if(walkPointBlocked(walkCamera.x,walkCamera.z,feet+WALK_BODY_HEIGHT+.02,feet+.02))return;
  leaveWalkGround();walkVerticalSpeed=WALK_JUMP_SPEED;
}
function updateWalkJump(dt){
  if(walkIsGrounded()){
    const feet=walkCamera.footY||0;
    if(feet<=.001||walkSupportAt(walkCamera.x,walkCamera.z,feet+.001,feet-.002))return;
    leaveWalkGround();
  }
  // Integrate independently of horizontal input and resolve a swept descent against true surface tops.
  for(let remaining=dt;remaining>1e-6;){
    const step=Math.min(remaining,.0125);remaining-=step;
    const feet=walkCamera.footY||0,height=walkBodyHeight();
    let next=feet+walkVerticalSpeed*step-.5*WALK_GRAVITY*step*step;
    walkVerticalSpeed-=WALK_GRAVITY*step;
    if(next<=feet){
      const surface=walkSupportAt(walkCamera.x,walkCamera.z,feet,Math.max(0,next));
      if(surface&&surface.height>=next-.001){setWalkGround(surface);return;}
      if(next<=0&&!walkPointBlocked(walkCamera.x,walkCamera.z,height,0)){resetWalkJump();return;}
      // Conservative guard for a changed/occluded support: never penetrate a solid
      // on descent, even when there is no authorized standing surface at this point.
      if(walkPointBlocked(walkCamera.x,walkCamera.z,height+Math.max(0,next),Math.max(0,next))){
        walkVerticalSpeed=0;return;
      }
    }
    if(next>feet&&walkPointBlocked(walkCamera.x,walkCamera.z,height+next,next)){
      let lo=feet,hi=next;
      for(let k=0;k<8;k++){
        const mid=(lo+hi)/2;
        if(walkPointBlocked(walkCamera.x,walkCamera.z,height+mid,mid))hi=mid;else lo=mid;
      }
      next=lo;walkVerticalSpeed=0;
    }
    walkCamera.footY=next;
  }
}
function updateWalkMovement(now){
  if(!walkMode)return;
  walkMoving=false;
  const dt=walkLastFrame?Math.min(.05,Math.max(0,(now-walkLastFrame)/1000)):0;
  walkLastFrame=now;
  if(!dt)return;
  flushWalkLook();
  if(!walkInputActive())return;
  updateWalkJump(dt);
  updateWalkCrouch(dt);updateWalkPostureUI();
  const held=k=>walkKeys.has(k)||[...walkTouchKeys.values()].includes(k);
  const forward=(held("w")||held("arrowup")?1:0)-(held("s")||held("arrowdown")?1:0);
  const right=(held("d")||held("arrowright")?1:0)-(held("a")||held("arrowleft")?1:0);
  if(!forward&&!right)return;
  const len=Math.hypot(forward,right)||1;
  const f=forward/len,r=right/len,yaw=walkCamera.yaw;
  const factor=walkIsCrouching()?WALK_CROUCH_SPEED:walkKeys.has("shift")?1.55:1;
  const dx=(f*Math.cos(yaw)-r*Math.sin(yaw))*WALK_MOVE_SPEED*factor*dt;
  const dz=(f*Math.sin(yaw)+r*Math.cos(yaw))*WALK_MOVE_SPEED*factor*dt;
  moveWalkCamera(dx,dz);
}
function walkCameraBoxLimit(ro,rd,lo,hi,limit){
  let near=0,far=limit;
  for(let i=0;i<3&&near<=far;i++){
    if(Math.abs(rd[i])<1e-8){if(ro[i]<lo[i]||ro[i]>hi[i])near=Infinity;}
    else{const a=(lo[i]-ro[i])/rd[i],z=(hi[i]-ro[i])/rd[i];near=Math.max(near,Math.min(a,z));far=Math.min(far,Math.max(a,z));}
  }
  return near<=far&&far>=0?Math.min(limit,Math.max(0,near-.025)):limit;
}
function walkCameraLimit(anchor,dir,distance){
  const pad=.12,wallPad=.24; // Include the physical inner wall thickness and small wall fixtures.
  let limit=distance;
  const bounds=[[-room.w/2+wallPad,room.w/2-wallPad],[pad,room.h-pad],[-room.d/2+wallPad,room.d/2-wallPad]];
  for(let i=0;i<3;i++){
    if(dir[i]>1e-8)limit=Math.min(limit,(bounds[i][1]-anchor[i])/dir[i]);
    else if(dir[i]<-1e-8)limit=Math.min(limit,(bounds[i][0]-anchor[i])/dir[i]);
  }
  if(limit<=0)return 0;
  const cabinet=pumpWallCabinetPlan(room.w,room.d,room.h);
  limit=walkCameraBoxLimit(anchor,dir,[cabinet.minX-pad,cabinet.minY-pad,cabinet.minZ-pad],[cabinet.maxX+pad,cabinet.maxY+pad,cabinet.maxZ+pad],limit);
  // The honour display has wall-mounted shelves and frames, not inventory/collider
  // objects. Reserve only their actual shallow corner envelope for the camera.
  if(!activeZoneFocus||activeZoneFocus==="test"){
    const X=-room.w/2+.070,Z=-room.d/2+.070,mx=X+.855,W=1.56,pz=Z+.72;
    limit=walkCameraBoxLimit(anchor,dir,[mx-W/2-pad,.60-pad,Z-pad],[mx+W/2+pad,2.70+pad,Z+.185+pad],limit);
    limit=walkCameraBoxLimit(anchor,dir,[X-pad,.70-pad,pz-.585-pad],[X+.031+pad,2.33+pad,pz+.585+pad],limit);
  }
  for(const o of objects){
    if(!isObjectEffectivelyVisible(o))continue;
    const col=getWalkObjectCollision(o);if(!col?.boxes?.length)continue;
    const [cx,cz]=roomToWorld(o.x,o.z),c=Math.cos(o.yaw||0),s=Math.sin(o.yaw||0);
    const ax=anchor[0]-cx,az=anchor[2]-cz;
    const ro=[ax*c-az*s,anchor[1],ax*s+az*c],rd=[dir[0]*c-dir[2]*s,dir[1],dir[0]*s+dir[2]*c];
    const sx=col.normalized?o.w:1,sy=col.normalized?o.h:1,sz=col.normalized?o.d:1;
    for(const b of col.boxes){
      const lo=[b.minX*sx-pad,b.minY*sy-pad,b.minZ*sz-pad],hi=[b.maxX*sx+pad,b.maxY*sy+pad,b.maxZ*sz+pad];
      limit=walkCameraBoxLimit(ro,rd,lo,hi,limit);
    }
  }
  return Math.max(0,limit);
}
function updateWalkThirdCamera(now,instant=false){
  if(walkCamera.view!=="third"){walkThirdPose=null;walkFollowTime=0;walkFollowDirection=null;return;}
  const feet=walkCamera.footY||0,body=walkBodyHeight();
  const cp=Math.cos(walkCamera.pitch),sp=Math.sin(walkCamera.pitch),cy=Math.cos(walkCamera.yaw),sy=Math.sin(walkCamera.yaw);
  const anchor=[walkCamera.x,feet+body*.75,walkCamera.z];
  const raw=[-cy*cp,.18-sp,-sy*cp],len=Math.hypot(...raw),ideal=raw.map(v=>v/len);
  let desired=ideal,roomBehind=walkCameraLimit(anchor,ideal,WALK_THIRD_DISTANCE);
  // Near a wall (including the doorway spawn), choose a safe side/upper shoulder
  // instead of making third-person indistinguishable from first-person.
  if(roomBehind<1.15){
    for(const a of [1.05,-1.05,1.45,-1.45]){
      const y=walkCamera.yaw+a,v=[-Math.cos(y)*cp,.28-sp,-Math.sin(y)*cp],n=Math.hypot(...v),d=v.map(k=>k/n);
      const safe=walkCameraLimit(anchor,d,WALK_THIRD_DISTANCE);
      if(safe>roomBehind+.20){desired=d;roomBehind=safe;}
    }
    if(roomBehind<1.10){
      const v=[-cy*.25,.96,-sy*.25],n=Math.hypot(...v),d=v.map(k=>k/n);
      if(walkCameraLimit(anchor,d,WALK_THIRD_DISTANCE)>roomBehind+.20)desired=d;
    }
  }
  const dt=walkFollowTime?Math.max(0,Math.min(.05,(now-walkFollowTime)/1000)):0;walkFollowTime=now;
  const blend=instant||!walkFollowDirection?1:Math.min(1,dt*9);
  const mixed=walkFollowDirection?desired.map((v,i)=>v*blend+walkFollowDirection[i]*(1-blend)):desired;
  const m=Math.hypot(...mixed),dir=m>1e-5?mixed.map(v=>v/m):desired;walkFollowDirection=dir;
  const safe=walkCameraLimit(anchor,dir,WALK_THIRD_DISTANCE);
  walkFollowDistance=instant?safe:Math.min(safe,walkFollowDistance+dt*6);
  if(walkFollowDistance<.70){
    const eye=[walkCamera.x,feet+walkEyeHeight(),walkCamera.z];
    walkThirdPose={position:eye,target:[eye[0]+cy*cp,eye[1]+sp,eye[2]+sy*cp],fov:75,near:.045,far:120,avatar:false};
  }else{
    const position=anchor.map((v,i)=>v+dir[i]*walkFollowDistance);
    walkThirdPose={position,target:anchor,fov:67,near:.06,far:120,avatar:true};
  }
}
function toggleWalkPerspective(){
  if(!walkInputActive())return;
  walkCamera.view=walkCamera.view==="third"?"first":"third";
  updateWalkThirdCamera(performance.now(),true);updateWalkPostureUI();
}
function updateWalkLook(dx,dy){
  if(!Number.isFinite(dx)||!Number.isFinite(dy))return;
  // Positive horizontal motion follows the screen-right vector (-sin(yaw), cos(yaw)).
  const yaw=walkCamera.yaw+dx*WALK_LOOK_SENSITIVITY;
  walkCamera.yaw=Math.atan2(Math.sin(yaw),Math.cos(yaw));
  walkCamera.pitch=Math.max(-1.20,Math.min(1.20,walkCamera.pitch-dy*WALK_LOOK_SENSITIVITY));
}
function clearWalkLook(){walkLookX=0;walkLookY=0;walkDiscardFirst=false;walkLockGuardUntil=0;}
function queueWalkLook(dx,dy){
  if(!Number.isFinite(dx)||!Number.isFinite(dy))return;
  // An OS cursor warp can report an entire screen as one delta. Reject it at any time
  // and bound the total change per rendered frame without carrying stale motion forward.
  const magnitude=Math.hypot(dx,dy);
  if(magnitude>480)return;
  const gain=Math.min(1,120/Math.max(1,magnitude));
  walkLookX+=dx*gain;walkLookY+=dy*gain;
  const queued=Math.hypot(walkLookX,walkLookY);
  if(queued>150){walkLookX*=150/queued;walkLookY*=150/queued;}
}
function flushWalkLook(){
  const dx=walkLookX,dy=walkLookY;walkLookX=0;walkLookY=0;
  if(walkInputActive()&&(dx||dy))updateWalkLook(dx,dy);
}
function clearWalkDrag(){
  const id=walkLastPointer?.id;
  walkDragLook=false;walkLastPointer=null;
  $(".app").classList.remove("walk-dragging");
  if(id!==undefined&&canvas.hasPointerCapture?.(id))try{canvas.releasePointerCapture(id);}catch{}
}
function clearWalkInput(ground=false){
  walkKeys.clear();if(typeof walkTouchKeys!=="undefined")walkTouchKeys.clear();walkCrouchKeys.clear();walkJumpHeld=false;clearWalkDrag();clearWalkLook();
  if(ground){walkLastFrame=0;walkMoving=false;} // Pause preserves foot/support and the airborne state.
}
function walkPlainTarget(e){return !e.isComposing&&!e.metaKey&&!e.altKey&&!e.target?.closest?.("input,textarea,select,button,[contenteditable]");}
function walkCrouchKey(e){
  if(e.code==="ControlLeft"||e.code==="ControlRight")return e.code;
  if(e.key==="Control")return "Control";
  if((e.code==="KeyC"||e.key.toLowerCase()==="c")&&!e.ctrlKey)return "KeyC";
  return null;
}
function handleWalkCrouchKey(e){
  if(!walkInputActive()||!walkPlainTarget(e))return false;
  const key=walkCrouchKey(e);if(!key)return false;
  walkCrouchKeys.add(key);
  // Ctrl by itself must not cancel native browser Ctrl shortcuts (including Ctrl+F5).
  // C is a separate hold-to-crouch key, e.g. when combining with WASD.
  if(key==="KeyC")e.preventDefault();
  return true;
}
function walkInputActive(){
  return walkMode&&((walkInputMode==="locked"&&document.pointerLockElement===canvas)||walkInputMode==="drag");
}
function clearWalkLockTimer(){if(walkLockTimer){clearTimeout(walkLockTimer);walkLockTimer=0;}}
function updateWalkLockUI(){
  if(!walkMode)return;
  const locked=walkInputMode==="locked"&&document.pointerLockElement===canvas;
  const dragging=walkInputMode==="drag",pending=walkInputMode==="pending";
  $(".app").classList.toggle("walk-pointer-locked",locked);
  $(".app").classList.toggle("walk-drag-enabled",dragging);
  $("#walkLockPrompt").hidden=locked||dragging;
  $("#walkResumeBtn").disabled=pending;
  $("#walkResumeBtn").textContent=pending?"正在锁定…":"点击锁定鼠标";
  $("#walkDragBtn").disabled=pending;
  $("#walkCaptureBtn").hidden=!dragging;
  $("#walkMouseState").textContent=locked?"鼠标已锁定":dragging?"兼容拖动模式":pending?"等待浏览器锁定":"鼠标未锁定 · 漫游暂停";
  $("#walkLockReason").textContent=walkLockReason||"点击下方按钮恢复漫游，鼠标将隐藏并显示固定中心准星。";
  $("#walkMouseHelp").textContent=locked?"Space 可跳上低平台和桌面。Ctrl 配方向键蹲走，C 配 WASD。V 切换第一/第三人称。ESC 暂停。":dragging?"按住左键或触摸拖动；Ctrl / C 下蹲，V 切换视角。":"点击锁定鼠标后使用 WASD 行走，空格跳跃。";
}
function pauseWalkInput(reason,release=true){
  ++walkLockRequest;clearWalkLockTimer();clearWalkInput(true);
  walkInputMode="paused";walkLockReason=reason||"已暂停。点击重新锁定鼠标后继续。";
  if(release&&document.pointerLockElement===canvas)document.exitPointerLock();
  updateWalkLockUI();
}
function acceptWalkLock(){
  clearWalkLockTimer();clearWalkInput(true);walkInputMode="locked";walkLockReason="";
  walkDiscardFirst=true;walkLockGuardUntil=performance.now()+180;
  canvas.focus({preventScroll:true});updateWalkLockUI();
}
function failWalkLock(ticket,reason){
  if(!walkMode||ticket!==walkLockRequest||walkInputMode!=="pending")return;
  if(document.pointerLockElement===canvas){acceptWalkLock();return;}
  pauseWalkInput(reason||"浏览器未允许锁定鼠标。请再次点击锁定，或明确选择兼容拖动。",false);
}
function requestWalkPointerLock(e){
  if(!walkMode||walkInputMode==="pending"||document.hidden)return;
  if(document.pointerLockElement===canvas){acceptWalkLock();return;}
  if(e&&e.isTrusted===false)return;
  if(!canvas.requestPointerLock){pauseWalkInput("此浏览器不支持鼠标锁定。推荐在独立 Chrome / Edge 中打开，或选择兼容拖动。");return;}
  clearWalkInput(true);walkInputMode="pending";
  walkLockReason="等待浏览器确认鼠标锁定。如浏览器弹出权限提示，请允许。";
  const ticket=++walkLockRequest;
  updateWalkLockUI();canvas.focus({preventScroll:true});
  // Keep the request synchronous within the genuine click activation.
  try{
    const result=canvas.requestPointerLock();
    if(result&&typeof result.catch==="function")result.catch(()=>failWalkLock(ticket));
    walkLockTimer=setTimeout(()=>failWalkLock(ticket,"未获得鼠标锁定。请再次点击锁定，或选择兼容拖动。"),4000);
  }catch{failWalkLock(ticket);}
}
function enableWalkDrag(){
  if(!walkMode)return;
  ++walkLockRequest;clearWalkLockTimer();clearWalkInput(true);
  if(document.pointerLockElement===canvas)document.exitPointerLock();
  walkInputMode="drag";walkLockReason="";canvas.focus({preventScroll:true});updateWalkLockUI();
}
function startWalkthrough(e){
  if(!cadModelsReady()){showToast("精细台架碰撞模型尚未就绪，稍后可进入漫游");return;}
  const selected=document.querySelector('input[name="walkDoor"]:checked');
  const doorIndex=selected?Number(selected.value):0;
  const doorCenters=originalLeftDoors().map(door=>door.c);
  const doorZ=doorCenters[Math.max(0,Math.min(1,doorIndex))];
  walkReturnCamera={...camera,target:[...camera.target]};
  walkCollisionCache=new WeakMap();
  walkCamera={x:-room.w/2+.58,z:doorZ,yaw:0,pitch:-.035,footY:0,bodyHeight:WALK_BODY_HEIGHT,grounded:true,view:"first"};walkCrouchBlocked=false;
  resetWalkJump();walkThirdPose=null;walkFollowDistance=WALK_THIRD_DISTANCE;walkFollowTime=0;walkFollowDirection=null;walkStride=0;walkMoving=false;
  clearWalkInput(true);clearWalkLockTimer();walkInputMode="paused";walkLockReason="";
  if(pumpEditState)exitPumpEditMode();
  walkMode=true;
  $(".app").classList.add("walk-mode");
  $("#walkIntro").hidden=true;
  $("#walkHud").hidden=false;
  updateWalkPostureUI();updateWalkLockUI();
  // Coarse touch devices have no persistent mouse cursor to capture.
  if(e?.pointerType==="touch"||(matchMedia("(pointer: coarse)").matches&&!matchMedia("(any-pointer: fine)").matches))enableWalkDrag();
  else requestWalkPointerLock(e);
}
function exitWalkthrough(){
  if(!walkMode)return;
  walkMode=false;++walkLockRequest;clearWalkLockTimer();clearWalkInput(true);walkInputMode="paused";walkThirdPose=null;walkFollowTime=0;resetWalkJump();
  if(document.pointerLockElement===canvas)document.exitPointerLock();
  $(".app").classList.remove("walk-mode","walk-pointer-locked","walk-dragging","walk-drag-enabled");
  $("#walkHud").hidden=true;$("#walkIntro").hidden=true;
  if(walkReturnCamera)camera={...walkReturnCamera,target:[...walkReturnCamera.target]};
  walkReturnCamera=null;
  dragState=null;
}


const cadStates={steering:"pending",suspension:"pending"};
const cadAssetCache="labspace-public-cad-v1";
let cadAssetPromise=null,cadAssetSource="pending",cadCacheState="not-started";
let firstSceneFrame=0,cadReadyAt=0,lazyStarted=false;
const cadNames={steering:"转向台架",suspension:"悬架台架"};
function cadModelsReady(){return cadStates.steering==="ready"&&cadStates.suspension==="ready";}
function cadObjectReady(o){return o.type==="rig"?cadStates.steering==="ready":o.type==="suspension"?cadStates.suspension==="ready":true;}
function cadStateLabel(state){return ({pending:"等待",loading:"加载中",loaded:"准备显示",ready:"已就绪",error:"加载失败"})[state]||"等待";}
function refreshCADStatus(){
  const ready=cadModelsReady(),boot=$("#uiBoot"),message=$("#uiBootMessage"),retry=$("#uiBootRetry"),walk=$("#walkthroughBtn");
  if(ready&&!cadReadyAt)cadReadyAt=performance.now();
  if(boot)boot.hidden=ready;
  if(message)message.textContent="转向 "+cadStateLabel(cadStates.steering)+" · 悬架 "+cadStateLabel(cadStates.suspension);
  if(retry)retry.hidden=!Object.values(cadStates).includes("error");
  const readyChip=$("#uiModelsReady");if(readyChip)readyChip.hidden=!ready;
  if(walk){walk.disabled=!ready;walk.title=ready?"第一人称漫游":"精细台架碰撞模型就绪后开放漫游";}
}
function setCADState(kind,state){if(cadStates[kind]===state)return;cadStates[kind]=state;if(state!=="ready")cadReadyAt=0;refreshCADStatus();}
function updateCADMarkers(){
  for(const [kind,id] of [["steering","cadMarkerSteering"],["suspension","cadMarkerSuspension"]]){
    const marker=$("#"+id);if(!marker)continue;
    const state=cadStates[kind];
    if(state==="ready"){marker.hidden=true;continue;}
    const type=kind==="steering"?"rig":"suspension";
    const o=objects.find(x=>x.type===type&&isObjectEffectivelyVisible(x));
    if(!o||walkMode){marker.hidden=true;continue;}
    const pt=projectOverlayPoint(localPos(o,0,o.h*.80,0));
    const rect=canvas.getBoundingClientRect();
    if(!pt||pt.x<28||pt.y<65||pt.x>rect.width-28||pt.y>rect.height-45){marker.hidden=true;continue;}
    marker.hidden=false;marker.textContent=cadNames[kind]+" · "+cadStateLabel(state);
    marker.style.left=Math.round(pt.x)+"px";marker.style.top=Math.round(pt.y)+"px";
  }
}
function markCADRendered(){
  if(cadStates.steering==="loaded"&&cadModel?.drawables?.length===544)setCADState("steering","ready");
  if(cadStates.suspension==="loaded"&&suspensionCadModel?.drawables?.length===88)setCADState("suspension","ready");
}
const yieldScene=()=>new Promise(resolve=>setTimeout(resolve,0));
const nativeLittleEndian=new Uint8Array(new Uint16Array([1]).buffer)[0]===1;
async function decodeCADGzip(encoded){
  if(typeof encoded!=="string"||!encoded.length)throw new Error("原始模型资源缺失");
  if(typeof DecompressionStream!=="function")throw new Error("当前浏览器不支持模型解压，请更新 Chrome 或 Edge");
  const padding=encoded.endsWith("==")?2:encoded.endsWith("=")?1:0;
  const compressed=new Uint8Array(encoded.length/4*3-padding);
  const chunk=512*1024;let pos=0;
  for(let i=0;i<encoded.length;i+=chunk){
    const part=atob(encoded.slice(i,i+chunk));
    for(let j=0;j<part.length;j++)compressed[pos++]=part.charCodeAt(j);
    if((i/chunk)%2===1)await yieldScene();
  }
  return new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
function loadClassicAsset(src,timeout=120000){
  return new Promise((resolve,reject)=>{
    const tag=document.createElement("script");tag.async=true;let settled=false;
    const finish=(err)=>{if(settled)return;settled=true;clearTimeout(timer);tag.remove();err?reject(err):resolve();};
    const timer=setTimeout(()=>finish(new Error("静态模型资源加载超时")),timeout);
    tag.onload=()=>finish();tag.onerror=()=>finish(new Error("静态资源加载失败"));
    tag.src=src;document.head.appendChild(tag);
  });
}
// Persistent cache for exactly one content-addressed public CAD file. No page, API, account or photo response is stored.
async function loadCADPayload(){
  if(window.LABSPACE_CAD?.steering&&window.LABSPACE_CAD?.suspension)return window.LABSPACE_CAD;
  if(cadAssetPromise)return cadAssetPromise;
  cadAssetPromise=(async()=>{
    const meta=document.querySelector('meta[name="labspace-cad-source"]');
    if(!meta)throw new Error("原模型资源配置缺失");
    const url=new URL(meta.content,location.href);
    const sameOrigin=url.origin===location.origin&&url.pathname.endsWith("/assets/cad-payloads.js");
    if(location.protocol==="file:"||!sameOrigin||!window.isSecureContext||!globalThis.crypto?.subtle){
      cadAssetSource=location.protocol==="file:"?"file-script":"direct-script";
      await loadClassicAsset(url.href);
    }else{
      const expected=meta.dataset.sha256;
      if(!/^[a-f0-9]{64}$/.test(expected)||url.searchParams.get("v")!==expected.slice(0,12))throw new Error("原模型版本校验配置异常");
      const matches=async bytes=>{
        const digest=await crypto.subtle.digest("SHA-256",bytes);
        return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("")===expected;
      };
      let cache=null,bytes=null;
      try{if(window.caches)cache=await caches.open(cadAssetCache);}catch{}
      if(cache){
        try{
          const previous=await cache.match(url.href);
          if(previous){const data=await previous.arrayBuffer();if(await matches(data)){bytes=data;cadAssetSource="cache-storage";cadCacheState="hit";}else await cache.delete(url.href);}
        }catch{}
      }
      if(!bytes){
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),120000);
        try{
          let response=await fetch(url.href,{cache:"force-cache",credentials:"omit",signal:controller.signal});
          if(!response.ok)throw new Error("原模型下载失败（"+response.status+"）");
          bytes=await response.arrayBuffer();
          if(!await matches(bytes)){
            response=await fetch(url.href,{cache:"reload",credentials:"omit",signal:controller.signal});
            if(!response.ok)throw new Error("原模型版本下载失败（"+response.status+"）");
            bytes=await response.arrayBuffer();
            if(!await matches(bytes))throw new Error("原模型资源版本不匹配，请刷新后重试");
          }
          cadAssetSource="network-or-http-cache";
        }finally{clearTimeout(timer);}
        if(cache){
          cadCacheState="saving";
          cache.put(url.href,new Response(bytes,{headers:{"Content-Type":"application/javascript"}})).then(async()=>{
            cadCacheState="stored";
            for(const key of await cache.keys()){
              const u=new URL(key.url);if(u.origin===url.origin&&u.pathname===url.pathname&&u.href!==url.href)await cache.delete(key);
            }
          }).catch(()=>{cadCacheState="unavailable";});
        }else cadCacheState="unavailable";
      }
      const blob=URL.createObjectURL(new Blob([bytes],{type:"application/javascript"}));
      try{await loadClassicAsset(blob);}
      finally{URL.revokeObjectURL(blob);}
    }
    if(!window.LABSPACE_CAD?.steering||!window.LABSPACE_CAD?.suspension)throw new Error("精细模型数据不完整");
    return window.LABSPACE_CAD;
  })().catch(err=>{cadAssetPromise=null;throw err;});
  return cadAssetPromise;
}
async function startCADLoad(){
  const needed=Object.keys(cadStates).filter(k=>cadStates[k]==="pending"||cadStates[k]==="error");
  if(!needed.length)return;
  for(const k of needed)setCADState(k,"loading");
  let payload;
  try{payload=await loadCADPayload();}
  catch(err){console.warn("原模型资源暂未加载:",err.message);for(const k of needed)setCADState(k,"error");return;}
  if(needed.includes("steering"))void loadEmbeddedCAD(payload.steering);
  if(needed.includes("suspension"))void loadEmbeddedSuspensionCAD(payload.suspension);
}
function startLazyAssets(){
  if(lazyStarted)return;lazyStarted=true;
  void startCADLoad();
  const meta=document.querySelector('meta[name="labspace-pbr-source"]');
  if(meta)void loadClassicAsset(meta.content).catch(()=>window.__LABSPACE_USE_ENGINEERING__?.("写实渲染资源暂不可用"));
}
window.labspaceStartup=Object.freeze({status:()=>({firstFrame:firstSceneFrame,readyAt:cadReadyAt,steering:cadStates.steering,suspension:cadStates.suspension,assetSource:cadAssetSource,cache:cadCacheState})});

async function loadEmbeddedCAD(encoded){
  const allocated=[];
  const status=$("#cadStatus");
  try{
    if(status)status.textContent="正在解压 SolidWorks 装配体…";
    const glb=await decodeCADGzip(encoded);await yieldScene();
    const dv=new DataView(glb);
    if(dv.byteLength<28||dv.getUint32(0,true)!==0x46546c67)throw new Error("CAD 数据头校验失败");
    if(dv.getUint32(4,true)!==2)throw new Error("不支持的 GLB 版本");
    if(dv.getUint32(8,true)!==glb.byteLength)throw new Error("CAD 数据长度不完整");
    const jsonLength=dv.getUint32(12,true);
    const gltf=JSON.parse(new TextDecoder().decode(new Uint8Array(glb,20,jsonLength)).trim());
    const binHeader=20+jsonLength;
    const binLength=dv.getUint32(binHeader,true);
    const binStart=binHeader+8;
    if(binStart+binLength>glb.byteLength)throw new Error("CAD 二进制数据块不完整");
    const binData=new Uint8Array(glb,binStart,binLength);
    const positionBoundsCache=new Map();
    const threeGeometryCache=new Map();

    // Upload each GLB bufferView separately. Vertex and index data never share a WebGL target.
    const viewBuffers=(gltf.bufferViews||[]).map((view,index)=>{
      const start=view.byteOffset||0,end=start+view.byteLength;
      if(start<0||end>binData.byteLength)throw new Error("CAD 缓冲区越界："+index);
      const target=view.target===34963?gl.ELEMENT_ARRAY_BUFFER:gl.ARRAY_BUFFER;
      const buffer=gl.createBuffer();
      if(!buffer)throw new Error("WebGL 无法分配 CAD 缓冲区");
      allocated.push(buffer);gl.bindBuffer(target,buffer);
      gl.bufferData(target,binData.subarray(start,end),gl.STATIC_DRAW);
      return {buffer,target,byteStride:view.byteStride||0};
    });

    const drawables=[];let lastYield=performance.now();
    async function visit(nodeIndex,parentMatrix){
      if(performance.now()-lastYield>12){await yieldScene();lastYield=performance.now();}
      const node=gltf.nodes[nodeIndex];
      if(!node)throw new Error("CAD 装配节点索引无效");
      const world=mul(parentMatrix,gltfNodeMatrix(node));
      if(node.mesh!==undefined){
        const mesh=gltf.meshes[node.mesh];
        if(!mesh)throw new Error("CAD 网格索引无效");
        for(const primitive of mesh.primitives||[]){
          if(primitive.mode!==undefined&&primitive.mode!==4)continue;
          const pa=gltf.accessors[primitive.attributes.POSITION];
          const na=gltf.accessors[primitive.attributes.NORMAL];
          const ia=gltf.accessors[primitive.indices];
          const bounds=gltfPositionBounds(gltf,binData,primitive.attributes.POSITION,positionBoundsCache);
          if(!pa||!na||!ia)throw new Error("CAD 零件缺少顶点、法向或索引数据");
          if(pa.componentType!==5126||na.componentType!==5126)throw new Error("CAD 顶点格式不受支持");
          const indexType=ia.componentType===5123?gl.UNSIGNED_SHORT:
                          ia.componentType===5125?gl.UNSIGNED_INT:null;
          if(!indexType)throw new Error("CAD 索引格式不受支持");
          if(indexType===gl.UNSIGNED_INT&&!gl.getExtension("OES_element_index_uint"))
            throw new Error("当前显卡不支持 32 位 CAD 索引");
          const pbv=gltf.bufferViews[pa.bufferView],nbv=gltf.bufferViews[na.bufferView],ibv=gltf.bufferViews[ia.bufferView];
          if(!viewBuffers[pa.bufferView]||!viewBuffers[na.bufferView]||!viewBuffers[ia.bufferView])
            throw new Error("CAD 缓冲区引用无效");
          drawables.push({
            world,
            name:mesh.name||node.name||"",bounds,
            pView:pa.bufferView,nView:na.bufferView,iView:ia.bufferView,
            pOffset:pa.byteOffset||0,nOffset:na.byteOffset||0,iOffset:ia.byteOffset||0,
            pStride:pbv.byteStride||12,nStride:nbv.byteStride||12,
            iCount:ia.count,iType:indexType,
            color:cadColorForName(mesh.name||node.name),
            threeGeometry:gltfThreeGeometryData(gltf,binData,primitive.attributes.POSITION,primitive.attributes.NORMAL,primitive.indices,threeGeometryCache)
          });
        }
      }
      for(const child of (node.children||[]))await visit(child,world);
    }
    const sceneIndex=gltf.scene||0;
    const roots=(gltf.scenes[sceneIndex]||{}).nodes||[];
    for(const root of roots)await visit(root,identity());
    if(drawables.length!==544)throw new Error("转向 STEP 原始网格数量不正确："+drawables.length);
    cadModel={viewBuffers,drawables,collisionParts:buildCADCollisionParts(drawables,CAD_SIZE,CAD_CENTER)};
    cadRenderChecked=false;walkCollisionCache=new WeakMap();setCADState("steering","loaded");
    if(status)status.textContent="SolidWorks 已载入 · "+drawables.length+" 个零件网格";
    console.info("SolidWorks CAD loaded:",drawables.length,"mesh instances");
  }catch(err){
    console.warn("转向原模型加载失败:",err.message);for(const buffer of allocated)gl.deleteBuffer(buffer);
    cadModel=null;setCADState("steering","error");if(status)status.textContent="转向原模型加载失败";
  }
}

async function loadEmbeddedSuspensionCAD(encoded){
  const allocated=[];
  try{
    const glb=await decodeCADGzip(encoded);await yieldScene();
    const dv=new DataView(glb);
    if(dv.byteLength<28||dv.getUint32(0,true)!==0x46546c67)throw new Error("悬架 CAD 数据头校验失败");
    if(dv.getUint32(4,true)!==2)throw new Error("悬架 CAD GLB 版本不受支持");
    if(dv.getUint32(8,true)!==glb.byteLength)throw new Error("悬架 CAD 数据长度不完整");
    const jsonLength=dv.getUint32(12,true);
    const gltf=JSON.parse(new TextDecoder().decode(new Uint8Array(glb,20,jsonLength)).trim());
    const binHeader=20+jsonLength;
    const binLength=dv.getUint32(binHeader,true);
    const binStart=binHeader+8;
    if(binStart+binLength>glb.byteLength)throw new Error("悬架 CAD 二进制数据块不完整");
    const binData=new Uint8Array(glb,binStart,binLength);
    const positionBoundsCache=new Map();
    const threeGeometryCache=new Map();
    const suspensionIndexViews=new Set();
    for(const mesh of (gltf.meshes||[]))for(const primitive of (mesh.primitives||[])){
      const indexAccessor=gltf.accessors[primitive.indices];
      if(indexAccessor&&indexAccessor.bufferView!==undefined)suspensionIndexViews.add(indexAccessor.bufferView);
    }
    const viewBuffers=(gltf.bufferViews||[]).map((view,index)=>{
      const start=view.byteOffset||0,end=start+view.byteLength;
      if(start<0||end>binData.byteLength)throw new Error("悬架 CAD 缓冲区越界："+index);
      const target=(view.target===34963||suspensionIndexViews.has(index))?gl.ELEMENT_ARRAY_BUFFER:gl.ARRAY_BUFFER;
      const buffer=gl.createBuffer();
      if(!buffer)throw new Error("WebGL 无法分配悬架 CAD 缓冲区");
      allocated.push(buffer);gl.bindBuffer(target,buffer);
      gl.bufferData(target,binData.subarray(start,end),gl.STATIC_DRAW);
      return {buffer,target,byteStride:view.byteStride||0};
    });
    const drawables=[];let lastYield=performance.now();
    async function visit(nodeIndex,parentMatrix){
      if(performance.now()-lastYield>12){await yieldScene();lastYield=performance.now();}
      const node=gltf.nodes[nodeIndex];
      if(!node)throw new Error("悬架 CAD 装配节点索引无效");
      const world=mul(parentMatrix,gltfNodeMatrix(node));
      if(node.mesh!==undefined){
        const mesh=gltf.meshes[node.mesh];
        if(!mesh)throw new Error("悬架 CAD 网格索引无效");
        for(const primitive of mesh.primitives||[]){
          if(primitive.mode!==undefined&&primitive.mode!==4)continue;
          const pa=gltf.accessors[primitive.attributes.POSITION];
          const na=gltf.accessors[primitive.attributes.NORMAL];
          const ia=gltf.accessors[primitive.indices];
          const bounds=gltfPositionBounds(gltf,binData,primitive.attributes.POSITION,positionBoundsCache);
          if(!pa||!na||!ia)throw new Error("悬架 CAD 零件缺少顶点、法向或索引数据");
          if(pa.componentType!==5126||na.componentType!==5126)throw new Error("悬架 CAD 顶点格式不受支持");
          const indexType=ia.componentType===5123?gl.UNSIGNED_SHORT:
                          ia.componentType===5125?gl.UNSIGNED_INT:null;
          if(!indexType)throw new Error("悬架 CAD 索引格式不受支持");
          if(indexType===gl.UNSIGNED_INT&&!gl.getExtension("OES_element_index_uint"))
            throw new Error("当前显卡不支持悬架 CAD 的 32 位索引");
          const pbv=gltf.bufferViews[pa.bufferView],nbv=gltf.bufferViews[na.bufferView];
          if(!viewBuffers[pa.bufferView]||!viewBuffers[na.bufferView]||!viewBuffers[ia.bufferView])
            throw new Error("悬架 CAD 缓冲区引用无效");
          drawables.push({
            world,
            name:mesh.name||node.name||"",bounds,
            pView:pa.bufferView,nView:na.bufferView,iView:ia.bufferView,
            pOffset:pa.byteOffset||0,nOffset:na.byteOffset||0,iOffset:ia.byteOffset||0,
            pStride:pbv.byteStride||12,nStride:nbv.byteStride||12,
            iCount:ia.count,iType:indexType,
            color:suspensionCadColorForName(mesh.name||node.name),
            threeGeometry:gltfThreeGeometryData(gltf,binData,primitive.attributes.POSITION,primitive.attributes.NORMAL,primitive.indices,threeGeometryCache)
          });
        }
      }
      for(const child of (node.children||[]))await visit(child,world);
    }
    const sceneIndex=gltf.scene||0;
    const roots=(gltf.scenes[sceneIndex]||{}).nodes||[];
    for(const root of roots)await visit(root,identity());
    if(!drawables.length)throw new Error("悬架 STEP 装配体没有可绘制网格");
    if(drawables.length!==88)throw new Error("悬架 STEP 模型版本不正确：预期88个零件网格，实际"+drawables.length+"个");
    suspensionCadModel={viewBuffers,drawables,collisionParts:buildCADCollisionParts(drawables,SUSPENSION_CAD_SIZE,SUSPENSION_CAD_CENTER)};
    suspensionCadRenderChecked=false;walkCollisionCache=new WeakMap();setCADState("suspension","loaded");
    console.info("Suspension STEP CAD loaded:",drawables.length,"part meshes; hydraulic cylinders: 7; mechanical connectors: 12; revision:",SUSPENSION_CAD_REVISION);
    if($("#cadStatus"))$("#cadStatus").textContent="悬架 STEP 已载入：7套液压缸 + 连接导向件 · 88个零件网格";
  }catch(err){
    console.warn("悬架原模型加载失败:",err.message);for(const buffer of allocated)gl.deleteBuffer(buffer);
    suspensionCadModel=null;setCADState("suspension","error");
  }
}

function invalidateCAD(kind){
  const model=kind==="suspension"?suspensionCadModel:cadModel;
  for(const view of model?.viewBuffers||[])gl.deleteBuffer(view.buffer);
  if(kind==="suspension")suspensionCadModel=null;else cadModel=null;
  walkCollisionCache=new WeakMap();setCADState(kind,"error");
  if(walkMode)exitWalkthrough();
}
function drawCADObject(o,modelOverride=null){
  const isSuspension=!!modelOverride;
  const activeModel=modelOverride||cadModel;
  if(!activeModel)return; // Never present the old schematic as a complete original model.
  const modelSize=isSuspension?SUSPENSION_CAD_SIZE:CAD_SIZE;
  const modelCenter=isSuspension?SUSPENSION_CAD_CENTER:CAD_CENTER;
  const renderChecked=isSuspension?suspensionCadRenderChecked:cadRenderChecked;
  try{
    const posLoc=gl.getAttribLocation(meshProgram,"aPosition");
    const normLoc=gl.getAttribLocation(meshProgram,"aNormal");
    gl.useProgram(meshProgram);
    gl.enableVertexAttribArray(posLoc);
    gl.enableVertexAttribArray(normLoc);
    const sx=o.w/modelSize[0],sy=o.h/modelSize[1],sz=o.d/modelSize[2];
    const [wx,wz]=roomToWorld(o.x,o.z);
    const root=mul(trans(wx,0,wz),mul(rotY(o.yaw||0),mul(scale(sx,sy,sz),trans(-modelCenter[0],-modelCenter[1],-modelCenter[2]))));
    const uModel=gl.getUniformLocation(meshProgram,"uModel");
    const uMVP=gl.getUniformLocation(meshProgram,"uMVP");
    const uColor=gl.getUniformLocation(meshProgram,"uColor");
    for(let k=0;k<16;k++){const e=gl.getError();if(e===gl.NO_ERROR)break;}
    let firstError=gl.NO_ERROR;
    for(const item of activeModel.drawables){
      const pv=activeModel.viewBuffers[item.pView],nv=activeModel.viewBuffers[item.nView],iv=activeModel.viewBuffers[item.iView];
      gl.bindBuffer(gl.ARRAY_BUFFER,pv.buffer);
      gl.vertexAttribPointer(posLoc,3,gl.FLOAT,false,item.pStride,item.pOffset);
      gl.bindBuffer(gl.ARRAY_BUFFER,nv.buffer);
      gl.vertexAttribPointer(normLoc,3,gl.FLOAT,false,item.nStride,item.nOffset);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,iv.buffer);
      const modelMatrix=mul(root,item.world);
      if(realisticRendering&&window.__LABSPACE_THREE_BRIDGE__&&item.threeGeometry){window.__LABSPACE_THREE_BRIDGE__.addMesh(item.threeGeometry,modelMatrix,item.color);continue;}
      gl.uniformMatrix4fv(uModel,false,modelMatrix);
      gl.uniformMatrix4fv(uMVP,false,mul(vp,modelMatrix));
      gl.uniform4fv(uColor,hexColor(item.color));
      gl.drawElements(gl.TRIANGLES,item.iCount,item.iType,item.iOffset);
      if(!renderChecked){
        const e=gl.getError();
        if(e!==gl.NO_ERROR&&firstError===gl.NO_ERROR)firstError=e;
      }
    }
    if(!renderChecked){
      if(isSuspension)suspensionCadRenderChecked=true;
      else cadRenderChecked=true;
      if(firstError!==gl.NO_ERROR){
        console.error(isSuspension?"Suspension CAD WebGL draw error:":"Steering CAD WebGL draw error:",firstError);
        invalidateCAD(isSuspension?"suspension":"steering");if($("#cadStatus"))$("#cadStatus").textContent="原模型绘制异常，可重试";
      }else if(!isSuspension&&$("#cadStatus")){
        $("#cadStatus").textContent="SolidWorks 模型显示正常 · "+activeModel.drawables.length+" 个网格";
      }
    }
  }catch(err){
    console.error(isSuspension?"Suspension CAD draw failed:":"Steering CAD draw failed:",err);
    invalidateCAD(isSuspension?"suspension":"steering");if($("#cadStatus"))$("#cadStatus").textContent="原模型绘制失败，可重试";
  }
}
function createDefaultPumpModel(o){
  // Reset/fallback uses the latest user-supplied baseline, not an older generic pump model.
  const baseline=Array.isArray(initialObjects)?initialObjects.find(item=>item.id===o.id)?.pumpModel:null;
  if(baseline&&Array.isArray(baseline.groups)&&Array.isArray(baseline.parts))return structuredClone(baseline);
  // Editable subassemblies are stored inside the existing pump object.
  // The default primitive geometry reproduces the original V16 pump branch.
  const model={groups:[],parts:[]};
  const identityTransform=()=>({dx:0,dy:0,dz:0,sx:1,sy:1,sz:1,ry:0});
  const addGroup=(id,name,desc,pivot)=>model.groups.push({id,name,desc,pivot,transform:identityTransform()});
  addGroup("base","底座与防滑平台","蓝色底座、红褐色隔层、黑色平台及表面网格。",{x:0,y:.38,z:0});
  addGroup("tank","白色液压油箱","油箱主体、顶部盖板及四角支撑腿。",{x:0,y:1.42,z:-o.d*.17});
  addGroup("tankHardware","油箱检修盖与顶部附件","圆形检修盖、油箱附近的连接管、棕色管段及蓝色过滤件。",{x:0,y:1.55,z:-o.d*.16});
  addGroup("motorA","蓝色电机 A","左侧蓝色电机本体、端盖、接线盒和散热筋。",{x:-o.w*.16,y:.60,z:-o.d*.36});
  addGroup("motorB","蓝色电机 B","右侧蓝色电机本体、端盖、接线盒和散热筋。",{x:o.w*.10,y:.60,z:-o.d*.36});
  addGroup("plumbing","管路与阀块","黑色软管、阀块、立式接头及管路连接件。",{x:o.w*.10,y:1.12,z:o.d*.04});
  addGroup("accessories","辅助附件","电机底部安装板、红色支承件及前侧辅助小件。",{x:o.w*.12,y:.25,z:-o.d*.30});

  let seq=0;
  const add=(groupId,name,x,y,z,w,h,d,color,rx=0,rz=0,shape="box")=>{
    model.parts.push({id:"pump-part-"+(++seq),groupId,name,x,y,z,w,h,d,color,rx,rz,shape});
  };
  const blue="#1f5f92",deck="#1d2225",grid="#6b777b";
  const white="#d8d9d2",white2="#eef0ea",brown="#8a422f",brown2="#6d2f22";
  const grey="#7b878a",dark="#303a40";

  // Front square valve-block test platform.
  // The pump object's W×D is the complete fixed assembly envelope (rear pump + front test platform),
  // not the dimensions of this individual platform.
  const platformSide=Math.min(o.d,o.w*.5);
  const platformCenterX=-o.w/2+platformSide/2;
  add("base","方形阀块试验平台·蓝色底座",platformCenterX,.18,0,platformSide,.32,platformSide,blue);
  add("base","方形阀块试验平台·红褐色隔层",platformCenterX,.32,0,platformSide,.07,platformSide,"#4c2421");
  add("base","方形阀块试验平台·黑色防滑面",platformCenterX,.47,0,platformSide,.16,platformSide,deck);
  let gridIndex=0;
  for(let z=-platformSide/2+.12;z<=platformSide/2-.12;z+=.22){
    add("base","方形平台横向网格线 "+(++gridIndex),platformCenterX,.56,z,platformSide-.06,.012,.014,grid);
  }
  gridIndex=0;
  for(let x=platformCenterX-platformSide/2+.12;x<=platformCenterX+platformSide/2-.12;x+=.22){
    add("base","方形平台纵向网格线 "+(++gridIndex),x,.56,0,.014,.012,platformSide-.06,grid);
  }

  // White reservoir and four supports.
  add("tank","白色油箱主体",0,1.47,-o.d*.17,o.w*.34,1.68,o.d*.28,white);
  add("tank","油箱顶部盖板",0,2.34,-o.d*.17,o.w*.36,.08,o.d*.30,white2);
  let legIndex=0;
  for(const x of [-o.w*.14,o.w*.14])for(const z of [-o.d*.28,-o.d*.06])
    add("tank","油箱支撑腿 "+(++legIndex),x,.53,z,.08,1.06,.08,white);

  // Inspection cover, manifold, rigid side pipes and filters.
  add("tankHardware","圆形检修盖外圈",0,1.52,-o.d*.03,.31,.05,.31,grey,Math.PI/2,0,"cylinder");
  add("tankHardware","圆形检修盖内圈",0,1.52,-o.d*.00,.26,.03,.26,"#b6bebd",Math.PI/2,0,"cylinder");
  add("tankHardware","油箱下方横向歧管",0,.92,-o.d*.00,.09,o.w*.30,.09,"#4e595d",0,Math.PI/2,"cylinder");
  let pipeIndex=0;
  for(const x of [-o.w*.13,o.w*.13]){
    add("tankHardware","棕色立管 "+(++pipeIndex),x,1.72,-o.d*.27,.045,1.30,.045,brown,0,0,"cylinder");
    add("tankHardware","棕色横管 "+pipeIndex,x,2.28,-o.d*.15,.045,o.d*.24,.045,brown,Math.PI/2,0,"cylinder");
  }
  let filterIndex=0;
  for(const x of [o.w*.14,o.w*.20])
    add("tankHardware","蓝色顶部过滤件 "+(++filterIndex),x,2.00,-o.d*.26,.08,.42,.08,"#245d92",0,0,"cylinder");

  // Two independently editable blue motors.
  const motorXs=[-o.w*.16,o.w*.10];
  motorXs.forEach((x,index)=>{
    const gid=index===0?"motorA":"motorB",label=index===0?"电机 A":"电机 B";
    add(gid,label+"·电机本体",x,.54,-o.d*.36,.22,.88,.22,"#80a9ba",0,Math.PI/2,"cylinder");
    add(gid,label+"·前端盖",x-.18,.54,-o.d*.36,.18,.30,.18,"#98afb8",0,Math.PI/2,"cylinder");
    add(gid,label+"·接线盒",x+.02,.94,-o.d*.36,.24,.16,.20,"#7ea7b9");
    for(let k=-3;k<=3;k++)add(gid,label+"·散热筋 "+(k+4),x,.54+k*.05,-o.d*.36,.015,.014,.46,"#6b8d9b");
  });
  add("base","电机共用安装板",-o.w*.04,.15,-o.d*.36,o.w*.52,.10,o.d*.18,"#8f8b74");
  let footIndex=0;
  for(const x of [-o.w*.22,0,o.w*.22])add("base","电机红色支承件 "+(++footIndex),x,.19,-o.d*.36,.10,.20,.10,"#cb4940",0,0,"cylinder");

  // Valve block, connectors and black pipe runs.
  add("plumbing","阀块主体",o.w*.18,.78,o.d*.08,.32,.20,.20,"#737e81");
  let connectorIndex=0;
  for(const x of [-o.w*.05,o.w*.02,o.w*.09,o.w*.16])
    add("plumbing","阀块立式接头 "+(++connectorIndex),x,.98,o.d*.10,.05,.42,.05,dark,0,0,"cylinder");
  const pipeSpecs=[[-o.w*.05,1.65,-o.d*.02,.55],[o.w*.12,1.78,-o.d*.02,.72],[o.w*.24,1.86,-o.d*.04,.50]];
  pipeSpecs.forEach((p,i)=>add("plumbing","黑色横向管段 "+(i+1),p[0],p[1],p[2],.045,p[3],.045,"#263c47",Math.PI/2,0,"cylinder"));
  add("plumbing","右侧黑色立管",o.w*.30,1.30,-o.d*.14,.045,1.10,.045,"#263c47",0,0,"cylinder");

  // Small service accessories near the front-right corner.
  add("accessories","浅棕色辅助盒",o.w*.32,.18,-o.d*.30,.18,.20,.18,"#dccbb3");
  add("accessories","米白色小型附件",o.w*.39,.14,-o.d*.24,.15,.16,.15,"#e6d9c8");

  return model;
}
function pumpGroupBounds(parts){
  if(!parts.length)return {minX:-.5,maxX:.5,minY:0,maxY:1,minZ:-.5,maxZ:.5};
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const p of parts){
    if(p.shape==="tube"&&Array.isArray(p.path)&&p.path.length){
      const r=Math.max(.004,Number(p.radius)||.025);
      p.path.forEach(q=>{
        const v=Array.isArray(q)?q:[q.x,q.y,q.z];
        minX=Math.min(minX,v[0]-r);maxX=Math.max(maxX,v[0]+r);
        minY=Math.min(minY,v[1]-r);maxY=Math.max(maxY,v[1]+r);
        minZ=Math.min(minZ,v[2]-r);maxZ=Math.max(maxZ,v[2]+r);
      });
      continue;
    }
    const yaw=Number(p.yaw)||0,rx=Number(p.rx)||0,rz=Number(p.rz)||0;
    const cy=Math.cos(yaw),sy=Math.sin(yaw),cx=Math.cos(rx),sx=Math.sin(rx),cz=Math.cos(rz),sz=Math.sin(rz);
    const hx=Math.max(.002,Number(p.w)||.002)/2;
    const hy=Math.max(.002,Number(p.h)||.002)/2;
    const hz=Math.max(.002,Number(p.d)||.002)/2;
    for(const ix of [-1,1])for(const iy of [-1,1])for(const iz of [-1,1]){
      // Part model order: Ry(yaw) * Rz(rz) * Rx(rx).
      const x0=ix*hx,y0=iy*hy,z0=iz*hz;
      const x1=x0,y1=y0*cx-z0*sx,z1=y0*sx+z0*cx;
      const x2=x1*cz-y1*sz,y2=x1*sz+y1*cz,z2=z1;
      const x3=x2*cy+z2*sy,z3=-x2*sy+z2*cy,y3=y2;
      minX=Math.min(minX,p.x+x3);maxX=Math.max(maxX,p.x+x3);
      minY=Math.min(minY,p.y+y3);maxY=Math.max(maxY,p.y+y3);
      minZ=Math.min(minZ,p.z+z3);maxZ=Math.max(maxZ,p.z+z3);
    }
  }
  return {minX,maxX,minY,maxY,minZ,maxZ};
}
// Convert a requested component envelope into the actual dimensions and positions
// of its member solids. The immutable geometry snapshot prevents cumulative drift
// while the user edits a dimension field repeatedly.
function pumpPartAxisStretch(p,sx,sy,sz){
  const yaw=Number(p.yaw)||0,rx=Number(p.rx)||0,rz=Number(p.rz)||0;
  const cy=Math.cos(yaw),syaw=Math.sin(yaw),cx=Math.cos(rx),sxr=Math.sin(rx),cz=Math.cos(rz),szr=Math.sin(rz);
  const rotateLocalAxis=v=>{
    const x=v[0],y=v[1],z=v[2];
    const y1=y*cx-z*sxr,z1=y*sxr+z*cx;
    const x2=x*cz-y1*szr,y2=x*szr+y1*cz;
    return [x2*cy+z1*syaw,y2,-x2*syaw+z1*cy];
  };
  const lengthAfterStretch=v=>Math.hypot(v[0]*sx,v[1]*sy,v[2]*sz);
  return {
    w:lengthAfterStretch(rotateLocalAxis([1,0,0])),
    h:lengthAfterStretch(rotateLocalAxis([0,1,0])),
    d:lengthAfterStretch(rotateLocalAxis([0,0,1]))
  };
}
function applyPumpGroupDimensions(model,group){
  if(!model||!group||!Array.isArray(group.geometryBaseParts))return;
  const base=group.baseDimensions||{w:1,d:1,h:1};
  const dim=group.dimensions||base;
  const sx=Math.max(.001,Number(dim.w)/Math.max(.001,Number(base.w)||1));
  const sy=Math.max(.001,Number(dim.h)/Math.max(.001,Number(base.h)||1));
  const sz=Math.max(.001,Number(dim.d)/Math.max(.001,Number(base.d)||1));
  const b=group.geometryBaseBounds||group.bounds||{minX:0,maxX:0,minY:0,maxY:0,minZ:0,maxZ:0};
  const cx=(b.minX+b.maxX)/2,cy=(b.minY+b.maxY)/2,cz=(b.minZ+b.maxZ)/2;
  const liveParts=new Map(model.parts.filter(p=>p.groupId===group.id).map(p=>[p.id,p]));
  for(const bp of group.geometryBaseParts){
    const p=liveParts.get(bp.id);if(!p)continue;
    p.x=cx+(Number(bp.x||0)-cx)*sx;
    p.y=cy+(Number(bp.y||0)-cy)*sy;
    p.z=cz+(Number(bp.z||0)-cz)*sz;
    if(Array.isArray(bp.path)){
      p.path=bp.path.map(q=>[cx+(q[0]-cx)*sx,cy+(q[1]-cy)*sy,cz+(q[2]-cz)*sz]);
      p.radius=(Number(bp.radius)||.025)*Math.sqrt(Math.max(.001,sx*sz));
    }
    const stretch=pumpPartAxisStretch(bp,sx,sy,sz);
    p.w=Math.max(.002,Number(bp.w||.002)*stretch.w);
    p.h=Math.max(.002,Number(bp.h||.002)*stretch.h);
    p.d=Math.max(.002,Number(bp.d||.002)*stretch.d);
  }
}
function clonePumpGeometryPart(p){
  return {
    id:p.id,x:Number(p.x||0),y:Number(p.y||0),z:Number(p.z||0),
    w:Number(p.w||.002),h:Number(p.h||.002),d:Number(p.d||.002),
    yaw:Number(p.yaw)||0,rx:Number(p.rx)||0,rz:Number(p.rz)||0,shape:p.shape||"box",color:p.color,
    ...(Array.isArray(p.path)?{path:p.path.map(q=>Array.isArray(q)?q.slice():[q.x,q.y,q.z]),radius:Number(p.radius)||.025}:{})
  };
}
function bakePumpTransformIntoPartGeometry(p,t,pv){
  const angle=(Number(t.ry)||0)*Math.PI/180,ca=Math.cos(angle),sa=Math.sin(angle);
  const x=Number(p.x||0),y=Number(p.y||0),z=Number(p.z||0);
  const ux=x-pv.x,uz=z-pv.z;
  p.x=pv.x+ux*ca+uz*sa+(Number(t.dx)||0);
  p.y=y+(Number(t.dy)||0);
  p.z=pv.z-ux*sa+uz*ca+(Number(t.dz)||0);
  p.yaw=(Number(p.yaw)||0)+angle;
  if(Array.isArray(p.path)){
    p.path=p.path.map(q=>{
      const qq=Array.isArray(q)?q:[q.x,q.y,q.z];
      const qux=Number(qq[0])-pv.x,quz=Number(qq[2])-pv.z;
      return [pv.x+qux*ca+quz*sa+(Number(t.dx)||0), Number(qq[1]||0)+(Number(t.dy)||0), pv.z-qux*sa+quz*ca+(Number(t.dz)||0)];
    });
  }
}
function mergePumpMotorGroups(model){
  if(!model||!Array.isArray(model.groups)||!Array.isArray(model.parts))return;
  // One-time compatibility migration for R12 and earlier saved layouts. R12 could
  // leave motor solids tagged as groupId="motor" while its group list already had
  // only platform/pump; the old merger then filtered those motor solids out.
  if(model.editorGroupVersion===3)return;

  const identity={dx:0,dy:0,dz:0,sx:1,sy:1,sz:1,ry:0};
  const groupMap=new Map(model.groups.map(g=>[g.id,g]));
  let platformGroup=groupMap.get("platform");
  let pumpGroup=groupMap.get("pump");
  const motorGroup=groupMap.get("motor");
  if(!platformGroup){
    const parts=model.parts.filter(p=>p.groupId==="platform"||p.groupId==="base");
    const b=pumpGroupBounds(parts);
    const d={w:Math.max(.01,b.maxX-b.minX),d:Math.max(.01,b.maxZ-b.minZ),h:Math.max(.01,b.maxY-b.minY)};
    platformGroup={id:"platform",name:"试验平台",desc:"蓝色底座、红褐色隔层、黑色防滑面及网格。",pivot:{x:(b.minX+b.maxX)/2,y:(b.minY+b.maxY)/2,z:(b.minZ+b.maxZ)/2},bounds:{...b},baseDimensions:{...d},dimensions:{...d},transform:{...identity}};
  }
  if(!pumpGroup){
    const parts=model.parts.filter(p=>p.groupId!=="platform"&&p.groupId!=="base");
    const b=pumpGroupBounds(parts);
    const d={w:Math.max(.01,b.maxX-b.minX),d:Math.max(.01,b.maxZ-b.minZ),h:Math.max(.01,b.maxY-b.minY)};
    pumpGroup={id:"pump",name:"泵站电机",desc:"泵站与电机合并后的整体组件。",pivot:{x:(b.minX+b.maxX)/2,y:(b.minY+b.maxY)/2,z:(b.minZ+b.maxZ)/2},bounds:{...b},baseDimensions:{...d},dimensions:{...d},transform:{...identity}};
  }

  // Preserve the current appearance of any pre-existing group transforms by
  // baking them into their own solids exactly once before joining the groups.
  for(const p of model.parts){
    if(p.groupId==="platform"||p.groupId==="base"){
      p.groupId="platform";
      continue;
    }
    const sourceGroup=(p.groupId==="motor"&&motorGroup)?motorGroup:pumpGroup;
    if(sourceGroup){
      const t={...identity,...(sourceGroup.transform||{})};
      const pv=sourceGroup.pivot||{x:0,y:0,z:0};
      if(Math.abs(Number(t.ry)||0)>1e-9||Math.abs(Number(t.dx)||0)>1e-9||Math.abs(Number(t.dy)||0)>1e-9||Math.abs(Number(t.dz)||0)>1e-9){
        bakePumpTransformIntoPartGeometry(p,t,pv);
      }
    }
    p.groupId="pump";
  }

  const pumpParts=model.parts.filter(p=>p.groupId==="pump");
  const b=pumpGroupBounds(pumpParts);
  const dims={w:Math.max(.01,b.maxX-b.minX),d:Math.max(.01,b.maxZ-b.minZ),h:Math.max(.01,b.maxY-b.minY)};
  pumpGroup.id="pump";
  pumpGroup.name="泵站电机";
  pumpGroup.desc="泵站电机整体：包含白色油箱、阀块、液压管路、过滤件、泵站附件以及两台蓝色电机和安装结构。";
  pumpGroup.pivot={x:(b.minX+b.maxX)/2,y:(b.minY+b.maxY)/2,z:(b.minZ+b.maxZ)/2};
  pumpGroup.bounds={...b};
  pumpGroup.baseDimensions={...dims};
  pumpGroup.dimensions={...dims};
  pumpGroup.transform={...identity};
  pumpGroup.geometryBaseBounds={...b};
  pumpGroup.geometryBaseParts=pumpParts.map(clonePumpGeometryPart);

  // Rebuild the platform's immutable geometry snapshot only if it is missing.
  const platformParts=model.parts.filter(p=>p.groupId==="platform");
  if(!platformGroup.geometryBaseParts||!platformGroup.geometryBaseBounds){
    const pb=pumpGroupBounds(platformParts);
    const pd={w:Math.max(.01,pb.maxX-pb.minX),d:Math.max(.01,pb.maxZ-pb.minZ),h:Math.max(.01,pb.maxY-pb.minY)};
    platformGroup.pivot={x:(pb.minX+pb.maxX)/2,y:(pb.minY+pb.maxY)/2,z:(pb.minZ+pb.maxZ)/2};
    platformGroup.bounds={...pb};platformGroup.baseDimensions={...pd};platformGroup.dimensions={...pd};
    platformGroup.transform={...identity};platformGroup.geometryBaseBounds={...pb};
    platformGroup.geometryBaseParts=platformParts.map(clonePumpGeometryPart);
  }
  model.groups=[platformGroup,pumpGroup];
  model.parts=model.parts.filter(p=>p.groupId==="platform"||p.groupId==="pump");
  model.editorGroupVersion=3;
  model.actualDimensionsVersion=1;
}

function initializePumpActualGeometry(model){
  if(!model||!Array.isArray(model.groups)||!Array.isArray(model.parts))return;
  if(model.actualDimensionsVersion===1&&model.groups.every(g=>Array.isArray(g.geometryBaseParts)&&g.geometryBaseBounds))return;
  model.groups.forEach(g=>{
    const parts=model.parts.filter(p=>p.groupId===g.id);
    const bounds=g.bounds||pumpGroupBounds(parts);
    g.geometryBaseBounds={...bounds};
    g.geometryBaseParts=parts.map(p=>({
      id:p.id,x:Number(p.x||0),y:Number(p.y||0),z:Number(p.z||0),
      w:Number(p.w||.002),h:Number(p.h||.002),d:Number(p.d||.002),
      yaw:Number(p.yaw)||0,rx:Number(p.rx)||0,rz:Number(p.rz)||0,
      ...(Array.isArray(p.path)?{path:p.path.map(q=>Array.isArray(q)?q.slice():[q.x,q.y,q.z]),radius:Number(p.radius)||.025}:{})
    }));
    if(!g.baseDimensions){
      g.baseDimensions={
        w:Math.max(.01,bounds.maxX-bounds.minX),
        d:Math.max(.01,bounds.maxZ-bounds.minZ),
        h:Math.max(.01,bounds.maxY-bounds.minY)
      };
    }
    if(!g.dimensions)g.dimensions={...g.baseDimensions};
  });
  // Preserve any dimensions already saved in an R2 file, but bake them into each
  // component's member geometry before switching the renderer to direct dimensions.
  model.groups.forEach(g=>applyPumpGroupDimensions(model,g));
  model.actualDimensionsVersion=1;
}

function ensurePumpModel(o){
  if(!o.pumpModel||!Array.isArray(o.pumpModel.groups)||!Array.isArray(o.pumpModel.parts))o.pumpModel=createDefaultPumpModel(o);
  const model=o.pumpModel;

  // These two structures are intentionally absent from the pump-station model.
  const removedGroups=new Set(["frame","actuator"]);
  model.groups=model.groups.filter(g=>!removedGroups.has(g.id));
  model.parts=model.parts.filter(p=>!removedGroups.has(p.groupId));

  const identity={dx:0,dy:0,dz:0,sx:1,sy:1,sz:1,ry:0};
  model.groups.forEach(g=>{
    g.pivot=g.pivot||{x:0,y:0,z:0};
    g.transform={...identity,...(g.transform||{})};
  });

  // V16.4 used hidden group scale ratios. Convert them into real metre geometry once.
  if(!model.geometryScaleBaked){
    // Snapshot each group's original scale first. Do not reset it inside the part loop:
    // doing so would scale only the first part and leave the remaining platform layers oversized.
    const scaleByGroup=new Map(model.groups.map(g=>{
      const t=g.transform||identity;
      return [g.id,{
        pivot:g.pivot||{x:0,y:0,z:0},
        sx:Math.max(.001,Number(t.sx)||1),
        sy:Math.max(.001,Number(t.sy)||1),
        sz:Math.max(.001,Number(t.sz)||1)
      }];
    }));
    model.parts.forEach(p=>{
      const sc=scaleByGroup.get(p.groupId);if(!sc)return;
      const pv=sc.pivot,{sx,sy,sz}=sc;
      p.x=pv.x+(Number(p.x||0)-pv.x)*sx;
      p.y=pv.y+(Number(p.y||0)-pv.y)*sy;
      p.z=pv.z+(Number(p.z||0)-pv.z)*sz;
      p.h=Number(p.h||0)*sy;
      if(p.shape==="cylinder"){
        // Legacy cylinder W/D values represented radii; convert to actual diameters.
        const diameter=Number(p.w||0)*(sx+sz);
        p.w=diameter;p.d=diameter;
      }else{
        p.w=Number(p.w||0)*sx;
        p.d=Number(p.d||0)*sz;
      }
    });
    model.groups.forEach(g=>{g.transform.sx=1;g.transform.sy=1;g.transform.sz=1;});
    model.geometryScaleBaked=true;
  }

  // Compatibility repair for R1 exports: its earlier scale migration reset the group scale
  // during the first part iteration, leaving the first blue layer scaled but later layers full-size.
  if(model.geometryScaleBaked&&model.groupingVersion!==2){
    const baseGroup=model.groups.find(g=>g.id==="base");
    const blueBase=model.parts.find(p=>p.groupId==="base"&&String(p.name||"").includes("蓝色底座"));
    const blackDeck=model.parts.find(p=>p.groupId==="base"&&String(p.name||"").includes("黑色防滑面"));
    if(baseGroup&&blueBase&&blackDeck&&Number(blueBase.w)>0&&Number(blackDeck.w)>Number(blueBase.w)*1.4){
      const pv=baseGroup.pivot||{x:0,y:0,z:0};
      const ratio=Number(blueBase.w)/Number(blackDeck.w);
      model.parts.filter(p=>p.groupId==="base"&&p.id!==blueBase.id).forEach(p=>{
        p.x=pv.x+(Number(p.x||0)-pv.x)*ratio;
        p.w=Number(p.w||0)*ratio;
      });
    }
  }

  // Collapse all detailed subassemblies into two user-facing groups:
  // platform = base; pump = reservoir + hydraulic block/pipes/accessories + both electric motors.
  // Bake each old group's offset/rotation into geometry.
  if(model.groupingVersion!==2){
    const oldGroupMap=new Map(model.groups.map(g=>[g.id,g]));
    const groupMapToNew=id=>{
      if(id==="base"||id==="platform")return "platform";
      if(id==="motorA"||id==="motorB"||id==="motor")return "pump";
      if(["tank","tankHardware","plumbing","accessories","pump"].includes(id))return "pump";
      if(String(id).toLowerCase().includes("motor"))return "pump";
      return "pump";
    };
    for(const p of model.parts){
      const oldId=p.groupId,g=oldGroupMap.get(oldId);
      if(g){
        const t=g.transform||identity,pv=g.pivot||{x:0,y:0,z:0};
        const sx=Math.max(.001,Number(t.sx)||1),sy=Math.max(.001,Number(t.sy)||1),sz=Math.max(.001,Number(t.sz)||1);
        const px=pv.x+(Number(p.x||0)-pv.x)*sx;
        const py=pv.y+(Number(p.y||0)-pv.y)*sy;
        const pz=pv.z+(Number(p.z||0)-pv.z)*sz;
        const angle=(Number(t.ry)||0)*Math.PI/180,ca=Math.cos(angle),sa=Math.sin(angle);
        const ux=px-pv.x,uz=pz-pv.z;
        p.x=pv.x+ux*ca+uz*sa+(Number(t.dx)||0);
        p.y=py+(Number(t.dy)||0);
        p.z=pv.z-ux*sa+uz*ca+(Number(t.dz)||0);
        p.yaw=(Number(p.yaw)||0)+angle;
        if(sx!==1||sy!==1||sz!==1){
          p.w=Number(p.w||0)*sx;p.h=Number(p.h||0)*sy;p.d=Number(p.d||0)*sz;
        }
      }
      p.groupId=groupMapToNew(oldId);
    }

    // The platform is explicitly square; rebuild its surface grid at equal spacing on both axes.
    const platformParts=model.parts.filter(p=>p.groupId==="platform");
    const blueBase=platformParts.find(p=>p.name.includes("蓝色底座"));
    if(blueBase){
      const side=Math.min(Number(blueBase.w)||2.75,Number(blueBase.d)||2.75);
      const cx=blueBase.x,cz=blueBase.z;
      model.parts=model.parts.filter(p=>!(p.groupId==="platform"&&String(p.name).includes("网格线")));
      let n=0;
      for(let z=-side/2+.12;z<=side/2-.12+1e-8;z+=.22){
        model.parts.push({id:"pump-platform-grid-h-"+(++n),groupId:"platform",name:"平台网格线 X "+n,
          x:cx,y:.56,z:cz+z,w:side-.06,h:.012,d:.014,color:"#6b777b",rx:0,rz:0,yaw:0,shape:"box"});
      }
      n=0;
      for(let x=-side/2+.12;x<=side/2-.12+1e-8;x+=.22){
        model.parts.push({id:"pump-platform-grid-v-"+(++n),groupId:"platform",name:"平台网格线 Y "+n,
          x:cx+x,y:.56,z:cz,w:.014,h:.012,d:side-.06,color:"#6b777b",rx:0,rz:0,yaw:0,shape:"box"});
      }
    }

    const definitions=[
      {id:"platform",name:"试验平台",desc:"蓝色底座、红褐色隔层、黑色防滑面及网格。平台为独立正方形。"},
      {id:"pump",name:"泵站电机",desc:"泵站与电机合并后的整体组件：白色液压油箱、阀块、管路、过滤件、泵站附件以及两台蓝色电机。"}
    ];
    model.groups=definitions.map(def=>{
      const parts=model.parts.filter(p=>p.groupId===def.id);
      // For the platform, W/D/H refer to the square deck itself; attached small support pieces
      // remain in the same group but do not distort the deck's displayed dimensions.
      const dimensionParts=def.id==="platform"
        ? parts.filter(p=>/蓝色底座|红褐色隔层|黑色防滑面/.test(String(p.name||"")))
        : parts;
      const b=pumpGroupBounds(dimensionParts.length?dimensionParts:parts);
      const dims={w:Math.max(.01,b.maxX-b.minX),d:Math.max(.01,b.maxZ-b.minZ),h:Math.max(.01,b.maxY-b.minY)};
      return {...def,pivot:{x:(b.minX+b.maxX)/2,y:(b.minY+b.maxY)/2,z:(b.minZ+b.maxZ)/2},
        bounds:b,baseDimensions:{...dims},dimensions:{...dims},transform:{...identity}};
    });
    model.groupingVersion=2;
  }

  // Merge the legacy motor group into the pump group so the editor exposes only two components.
  mergePumpMotorGroups(model);

  // Keep imported/previously saved group records compatible with the simplified editor.
  const required=[
    {id:"platform",name:"试验平台",desc:"蓝色底座、红褐色隔层、黑色防滑面及网格。"},
    {id:"pump",name:"泵站电机",desc:"泵站电机整体：包含白色液压油箱、阀块、液压管路、过滤件、两台蓝色电机及其安装结构。"}
  ];
  const present=new Set(model.groups.map(g=>g.id));
  required.forEach(def=>{
    if(!present.has(def.id)){
      const parts=model.parts.filter(p=>p.groupId===def.id);
      const dimensionParts=def.id==="platform"
        ? parts.filter(p=>/蓝色底座|红褐色隔层|黑色防滑面/.test(String(p.name||"")))
        : parts;
      const b=pumpGroupBounds(dimensionParts.length?dimensionParts:parts);
      const dims={w:Math.max(.01,b.maxX-b.minX),d:Math.max(.01,b.maxZ-b.minZ),h:Math.max(.01,b.maxY-b.minY)};
      model.groups.push({...def,pivot:{x:(b.minX+b.maxX)/2,y:(b.minY+b.maxY)/2,z:(b.minZ+b.maxZ)/2},
        bounds:b,baseDimensions:{...dims},dimensions:{...dims},transform:{...identity}});
    }
  });
  model.groups=required.map(def=>model.groups.find(g=>g.id===def.id));
  model.groups.forEach(g=>{
    g.transform={...identity,...(g.transform||{})};
    if(!g.bounds)g.bounds=pumpGroupBounds(model.parts.filter(p=>p.groupId===g.id));
    if(!g.baseDimensions){
      const b=g.bounds;g.baseDimensions={w:Math.max(.01,b.maxX-b.minX),d:Math.max(.01,b.maxZ-b.minZ),h:Math.max(.01,b.maxY-b.minY)};
    }
    if(!g.dimensions)g.dimensions={...g.baseDimensions};
  });
  initializePumpActualGeometry(model);
  return model;
}
// Internal pump geometry is stored as x=width, y=height, z=depth; the editor exposes room axes X/Y/Z and maps Y<->local z, Z<->local y.
function renderPumpModel(o){
  const model=ensurePumpModel(o);
  const [wx,wz]=roomToWorld(o.x,o.z);
  const objectMatrix=mul(trans(wx,0,wz),rotY(o.yaw||0));
  const groupMap=new Map(model.groups.map(g=>[g.id,g]));
  for(const p of model.parts){
    const g=groupMap.get(p.groupId);if(!g)continue;
    const b=g.geometryBaseBounds||g.bounds||pumpGroupBounds(model.parts.filter(x=>x.groupId===g.id));
    const cx=(b.minX+b.maxX)/2,cy=(b.minY+b.maxY)/2,cz=(b.minZ+b.maxZ)/2;
    const t=g.transform||{dx:0,dy:0,dz:0,ry:0};
    const angle=(Number(t.ry)||0)*Math.PI/180;
    // Component dimensions have already been baked into p.x/p.y/p.z and p.w/p.h/p.d.
    // This matrix now handles position and orientation only; no hidden scale ratio remains.
    const groupMatrix=mul(
      trans(cx+(Number(t.dx)||0),cy+(Number(t.dy)||0),cz+(Number(t.dz)||0)),
      mul(rotY(angle),trans(-cx,-cy,-cz))
    );
    if(p.shape==="tube"&&Array.isArray(p.path)&&p.path.length>=2){
      drawMesh(getTubeMesh(p),mul(objectMatrix,groupMatrix),p.color||o.color);
      continue;
    }
    const partScale=p.shape==="cylinder"
      ? scale(Math.max(.002,p.w/2),Math.max(.002,p.h),Math.max(.002,p.d/2))
      : scale(Math.max(.002,p.w),Math.max(.002,p.h),Math.max(.002,p.d));
    const partMatrix=mul(
      trans(p.x,p.y,p.z),
      mul(rotY(Number(p.yaw)||0),mul(rotZ(p.rz||0),mul(rotX(p.rx||0),partScale)))
    );
    const finalMatrix=mul(objectMatrix,mul(groupMatrix,partMatrix));
    drawMesh(p.shape==="cylinder"?cylinder:cube,finalMatrix,p.color||o.color);
  }
}
function enterPumpEditMode(o){
  if(!o||o.type!=="pump")return;
  const model=ensurePumpModel(o);
  pumpEditState={pumpId:o.id,groupId:"platform"};
  selectedId=o.id;selectedIds=[o.id];
  $("#selectionChip").textContent=o.name+" · 建模编辑";
  renderList();renderInspector();focusObject(o);
  showToast("已进入泵站建模编辑模式");
}
function exitPumpEditMode(){
  if(!pumpEditState)return;
  const id=pumpEditState.pumpId;
  pumpEditState=null;selectedId=id;selectedIds=objects.some(x=>x.id===id&&isObjectEffectivelyVisible(x))?[id]:[];
  const o=objects.find(x=>x.id===id);
  $("#selectionChip").textContent=o?o.name:"未选择对象";
  renderList();renderInspector();
  showToast("已退出泵站建模编辑模式");
}
function renderPumpEditor(host,o){
  const model=ensurePumpModel(o);
  let group=model.groups.find(g=>g.id===pumpEditState.groupId);
  if(!group){group=model.groups.find(g=>g.id==="pump")||model.groups[0];pumpEditState.groupId=group?.id||"platform";}
  if(!group){host.innerHTML='<div class="inspector-empty">泵站模型数据为空。</div>';return;}
  const t=group.transform,dim=group.dimensions,base=group.baseDimensions;
  const fmt=v=>Number(v||0).toFixed(3);
  const descriptions={
    platform:"仅包含蓝色平台底座、红褐色隔层、黑色防滑面和表面网格。该组按正方形平台整体调整。",
    pump:"泵站电机整体组：包含白色油箱、阀块、过滤件、液压管路、泵站附件以及两台蓝色电机和安装结构。"
  };
  host.innerHTML=`
    <div class="pump-edit-head">
      <div><div class="pump-edit-title">泵站组件编辑</div><div class="pump-edit-subtitle">${escapeHtml(o.name)} · 仅保留 2 个可编辑组件</div><span class="pump-edit-active-tag">组件整体尺寸编辑</span></div>
      <button class="btn" id="pumpEditExit">退出</button>
    </div>
    <div class="pump-edit-note">泵站内部只分为“试验平台”和“泵站电机”两个组件。选中组件后，可直接修改其实际长、宽、高（m）；修改时同步更新组件内实体的实际坐标与长宽高，保存后仍然有效，不依赖整体缩放比例。位置和朝向仍可单独调整；旋转角度修改会立即更新三维模型；如需移除，只能按整个组件删除，并可用 Ctrl+Z 恢复。</div>
    <div class="pump-edit-section-title">组件 / COMPONENTS</div>
    <div class="pump-group-list">
      ${model.groups.map(g=>`<button class="pump-group-btn ${g.id===group.id?'active':''}" data-pump-group="${escapeHtml(g.id)}">${escapeHtml(g.name)}</button>`).join('')}
    </div>
    <div class="pump-edit-section">
      <div class="pump-edit-section-title">${escapeHtml(group.name)} · 实际尺寸</div>
      <p class="pump-edit-group-desc">${escapeHtml(descriptions[group.id]||group.desc||"组件整体编辑。")}</p>
      <div class="field-grid">
        <div class="field"><label>X 向长度 W</label><div class="unit"><input data-pump-dim="w" type="number" min=".05" step=".01" value="${fmt(dim.w)}"><em>m</em></div></div>
        <div class="field"><label>Y 向宽度 D</label><div class="unit"><input data-pump-dim="d" type="number" min=".05" step=".01" value="${fmt(dim.d)}"><em>m</em></div></div>
        <div class="field"><label>Z 向高度 H</label><div class="unit"><input data-pump-dim="h" type="number" min=".05" step=".01" value="${fmt(dim.h)}"><em>m</em></div></div>
      </div>
    </div>
    <div class="pump-edit-section">
      <div class="pump-edit-section-title">组件位置与朝向</div>
      <div class="field-grid">
        <div class="field"><label>局部偏移 X</label><div class="unit"><input data-pump-transform="dx" type="number" step=".01" value="${fmt(t.dx)}"><em>m</em></div></div>
        <div class="field"><label>局部偏移 Y（纵深）</label><div class="unit"><input data-pump-transform="dz" type="number" step=".01" value="${fmt(t.dz)}"><em>m</em></div></div>
        <div class="field"><label>局部偏移 Z（竖直）</label><div class="unit"><input data-pump-transform="dy" type="number" step=".01" value="${fmt(t.dy)}"><em>m</em></div></div>
        <div class="field"><label>绕竖直 Z 轴旋转</label><div class="unit"><input data-pump-transform="ry" type="number" min="-180" max="180" step="1" value="${fmt(t.ry)}"><em>°</em></div></div>
      </div>
      <div class="pump-edit-actions">
        <button class="btn" id="pumpGroupFocus">聚焦当前组件</button>
        <button class="btn" id="pumpGroupReset">恢复组件初始尺寸与位置</button>
        <button class="btn danger" id="pumpGroupDelete">删除当前组件</button>
        <button class="btn danger wide" id="pumpModelReset">恢复泵站初始模型</button>
      </div>
    </div>
    <div class="pump-group-summary">当前组件：<b>${escapeHtml(group.name)}</b><br>基准尺寸：${fmt(base.w)} m × ${fmt(base.d)} m × ${fmt(base.h)} m<br>内部几何保持为一个整体，不再列出几十个小零件，也不需要分别修改小零件尺寸。</div>`;

  host.querySelectorAll('[data-pump-group]').forEach(btn=>btn.addEventListener('click',()=>{
    pumpEditState.groupId=btn.dataset.pumpGroup;
    renderInspector();
  }));

  host.querySelectorAll('[data-pump-dim]').forEach(inp=>{
    const initialValue=inp.value;let recorded=false;
    const apply=()=>{
      if(inp.value.trim()==="")return false;
      const key=inp.dataset.pumpDim,value=Number(inp.value);
      if(!Number.isFinite(value)||value<=0)return false;
      dim[key]=Math.max(.05,value);
      applyPumpGroupDimensions(model,group);
      return true;
    };
    inp.addEventListener('input',()=>{
      const valid=inp.value.trim()!==""&&Number.isFinite(Number(inp.value))&&Number(inp.value)>0;
      if(valid&&!recorded&&inp.value!==initialValue){pushUndoState();recorded=true;}
      if(valid)apply();
    });
    inp.addEventListener('change',()=>{
      if(apply()){inp.value=fmt(dim[inp.dataset.pumpDim]);renderInspector();}
    });
  });

  host.querySelectorAll('[data-pump-transform]').forEach(inp=>{
    const initialValue=inp.value;let recorded=false;
    const apply=()=>{
      const key=inp.dataset.pumpTransform,value=Number(inp.value);
      if(!Number.isFinite(value))return false;
      // Always write to the currently selected group's canonical transform object.
      // The renderer reads this same object every frame, so rotation previews are live.
      const activeGroup=model.groups.find(g=>g.id===pumpEditState?.groupId&&g.id===group.id)||group;
      if(!activeGroup.transform)activeGroup.transform={dx:0,dy:0,dz:0,ry:0};
      if(key==="ry")activeGroup.transform.ry=Math.max(-180,Math.min(180,value));
      else activeGroup.transform[key]=value;
      group.bounds=group.geometryBaseBounds||group.bounds||pumpGroupBounds(model.parts.filter(p=>p.groupId===group.id));
      return true;
    };
    inp.addEventListener('input',()=>{
      if(!recorded&&inp.value!==initialValue&&Number.isFinite(Number(inp.value))){pushUndoState();recorded=true;}
      if(apply()){
        // Render a fresh frame immediately instead of waiting for the next animation tick.
        drawSceneFrame();
      }
    });
    inp.addEventListener('change',()=>{if(apply()){inp.value=fmt(group.transform[inp.dataset.pumpTransform]);renderInspector();drawSceneFrame();}});
  });

  $("#pumpEditExit").addEventListener("click",exitPumpEditMode);
  $("#pumpGroupFocus").addEventListener("click",()=>{
    const b=group.bounds||pumpGroupBounds(model.parts.filter(p=>p.groupId===group.id));
    const cx=(b.minX+b.maxX)/2,cy=(b.minY+b.maxY)/2,cz=(b.minZ+b.maxZ)/2;
    const pos=localPos(o,cx+(Number(t.dx)||0),cy+(Number(t.dy)||0),cz+(Number(t.dz)||0));
    camera.target=[pos[0],pos[1],pos[2]];camera.distance=Math.max(4.2,Math.min(7,Math.max(dim.w,dim.d,dim.h)*2.2));
  });
  $("#pumpGroupReset").addEventListener("click",()=>{
    pushUndoState();
    group.transform={dx:0,dy:0,dz:0,sx:1,sy:1,sz:1,ry:0};
    group.dimensions={...group.baseDimensions};
    applyPumpGroupDimensions(model,group);
    renderInspector();showToast("当前组件已恢复初始尺寸与位置");
  });
  $("#pumpGroupDelete").addEventListener("click",()=>{
    if(!confirm(`确定删除整个“${group.name}”组件？该组全部模型将被移除，可使用 Ctrl+Z 撤销。`))return;
    pushUndoState();
    model.parts=model.parts.filter(p=>p.groupId!==group.id);
    renderInspector();showToast(`已删除“${group.name}”组件，可用 Ctrl+Z 恢复`);
  });
  $("#pumpModelReset").addEventListener("click",()=>{
    if(!confirm("恢复本次导入的泵站基准模型？当前两个组件的尺寸和位置调整将被覆盖。"))return;
    pushUndoState();
    o.pumpModel=createDefaultPumpModel(o);
    pumpEditState.groupId="platform";
    renderInspector();showToast("泵站两个组件已恢复初始模型");
  });
}
// Storage display only: reuse the existing board extent and 12×9 display pattern.
// This is a generic perforated-board model, not a measured hole count or pitch.
let storagePegboardMesh=null;
function makeStoragePegboard(){
  const w=1.089,h=.760,stepX=1.134*.88/11,stepY=(h-.070)/8,r=.005;
  const positions=[],normals=[],indices=[];
  const F=-.5,B=.5;
  const quad=(verts,normal)=>{
    const b=positions.length/3;
    for(const [x,y,z] of verts){positions.push(x/w,y/h,z);normals.push(...normal);}
    indices.push(b,b+1,b+2,b,b+2,b+3);
  };
  const xs=Array.from({length:12},(_,i)=>(i-5.5)*stepX);
  const ys=Array.from({length:9},(_,i)=>(i-4)*stepY);
  const tau=Math.PI*2;
  for(let j=0;j<ys.length;j++)for(let i=0;i<xs.length;i++){
    const cx=xs[i],cy=ys[j];
    const l=i===0?-w/2:(xs[i-1]+cx)/2;
    const rr=i===xs.length-1?w/2:(xs[i+1]+cx)/2;
    const d=j===0?-h/2:(ys[j-1]+cy)/2;
    const u=j===ys.length-1?h/2:(ys[j+1]+cy)/2;
    // Each cell ring meets the next at its edges. Include the exact rectangle corners
    // among the circular samples so the aperture doesn't cut gaps between cells.
    const angles=Array.from({length:16},(_,n)=>tau*n/16);
    for(const [x,y] of [[l,d],[rr,d],[rr,u],[l,u]])angles.push((Math.atan2(y-cy,x-cx)+tau)%tau);
    angles.sort((a,b)=>a-b);
    const samples=angles.filter((a,n)=>n===0||a-angles[n-1]>1e-8);
    const rings=samples.map(a=>{
      const co=Math.cos(a),si=Math.sin(a);
      const tx=co>1e-9?(rr-cx)/co:co< -1e-9?(l-cx)/co:Infinity;
      const ty=si>1e-9?(u-cy)/si:si< -1e-9?(d-cy)/si:Infinity;
      const t=Math.min(tx,ty);
      return {outer:[cx+t*co,cy+t*si],inner:[cx+r*co,cy+r*si]};
    });
    for(let n=0;n<samples.length;n++){
      const a=rings[n],b=rings[(n+1)%rings.length];
      quad([[...a.outer,F],[...a.inner,F],[...b.inner,F],[...b.outer,F]],[0,0,-1]);
      quad([[...a.outer,B],[...b.outer,B],[...b.inner,B],[...a.inner,B]],[0,0,1]);
      const mid=(samples[n]+(n+1<samples.length?samples[n+1]:tau+samples[0]))/2;
      quad([[...a.inner,B],[...b.inner,B],[...b.inner,F],[...a.inner,F]],[-Math.cos(mid),-Math.sin(mid),0]);
    }
  }
  const l=-w/2,rr=w/2,d=-h/2,u=h/2;
  quad([[l,d,F],[l,d,B],[l,u,B],[l,u,F]],[-1,0,0]);
  quad([[rr,d,F],[rr,u,F],[rr,u,B],[rr,d,B]],[1,0,0]);
  quad([[l,d,F],[rr,d,F],[rr,d,B],[l,d,B]],[0,-1,0]);
  quad([[l,u,F],[l,u,B],[rr,u,B],[rr,u,F]],[0,1,0]);
  return createMesh(positions,normals,indices);
}
// Storage hard hats: molded outer skin, wall thickness, visor, suspended headband
// and webbing. Dimensions here are display geometry, not a product specification.
let storageHelmetMeshes;
function makeStorageHelmetMeshes(){
  const N=80,M=28,D=Math.PI*2;
  const rings=(point,steps,inward=false)=>{
    const p=[],n=[],k=[];
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      for(let j=0;j<N;j++){
        const a=D*j/N,pos=point(t,a);
        const before=point(Math.max(0,t-.0002),a),after=point(Math.min(1,t+.0002),a);
        const right=point(t,a+.0002),left=point(t,a-.0002);
        const normal=normalize(cross(after.map((v,h)=>v-before[h]),right.map((v,h)=>v-left[h])));
        p.push(...pos);n.push(...normal.map(v=>v*(inward?-1:1)));
      }
    }
    for(let i=0;i<steps;i++)for(let j=0;j<N;j++){
      const a=i*N+j,b=i*N+(j+1)%N,c=a+N,d=b+N;
      if(inward)k.push(a,b,c,b,d,c);else k.push(a,c,b,b,c,d);
    }
    return {p,n,k};
  };
  const join=(...chunks)=>{
    const p=[],n=[],k=[];
    for(const chunk of chunks){
      const offset=p.length/3;
      p.push(...chunk.p);n.push(...chunk.n);k.push(...chunk.k.map(i=>i+offset));
    }
    return createMesh(p,n,k);
  };
  const lower=a=>{
    const s=Math.sin(a),c=Math.cos(a),front=Math.max(0,-s),rear=Math.max(0,s);
    return .021+.012*front*front-.010*rear*rear+.016*Math.pow(Math.abs(c),4);
  };
  const wall=(inner,t,a)=>{
    const u=t*.99995,c=Math.cos(a),s=Math.sin(a),b=Math.cos(u*Math.PI/2);
    const swell=b*(1+.15*Math.sin(Math.PI*u));
    const x=(.099-(inner?.0024:0))*swell*c;
    const z=(.116-(inner?.0027:0))*swell*s+.004+.010*Math.sin(u*Math.PI/2);
    const rise=Math.sin(u*Math.PI/2);
    const crownRib=.0030*Math.exp(-(x*x)/.00032-Math.pow((z-.014)/.092,4))*rise*(1-.35*rise);
    const y=.154*rise+lower(a)*(1-rise)+crownRib-(inner?.0025*rise+.001*(1-rise):0);
    return [x,y,z];
  };
  const bridge=(from,to,reverse=false)=>{
    const p=[],n=[],k=[];
    for(let j=0;j<N;j++){
      const a=D*j/N,v=from(a),w=to(a),v2=from(a+.002);
      const norm=normalize(cross(w.map((u,h)=>u-v[h]),v2.map((u,h)=>u-v[h])));
      p.push(...v,...w);const face=reverse?norm.map(v=>-v):norm;n.push(...face,...face);
      const u=j*2,r=((j+1)%N)*2;
      if(reverse)k.push(u,r,u+1,u+1,r,r+1);else k.push(u,u+1,r,r,u+1,r+1);
    }
    return {p,n,k};
  };
  const cap=(inner)=>{
    const p=[0,wall(inner,1,0)[1],.014],n=[0,inner?-1:1,0],k=[];
    for(let j=0;j<N;j++){
      p.push(...wall(inner,1,D*j/N));n.push(0,inner?-1:1,0);
      if(inner)k.push(0,1+j,1+(j+1)%N);else k.push(0,1+(j+1)%N,1+j);
    }
    return {p,n,k};
  };
  const shell=join(rings((t,a)=>wall(false,t,a),M),cap(false),
    rings((t,a)=>wall(true,t,a),M,true),cap(true),bridge(a=>wall(true,0,a),a=>wall(false,0,a)));
  const rimPoint=(a,out,bottom)=>{
    const c=Math.cos(a),s=Math.sin(a),f=Math.max(0,-s);
    const tip=f**6;
    const px=c*(out?.110:.097);
    const pz=.004+s*(out?.125:.113)- (out?.032*tip:0);
    // The two ends of the lower rim contact the shelf; side cutouts clear the board.
    const rimY=.011*Math.pow(Math.abs(c),1.6)+(bottom?0:.0038);
    const innerY=lower(a)-(bottom?.0038:0);
    return [px,out?rimY:innerY,pz];
  };
  const rim=join(bridge(a=>rimPoint(a,false,false),a=>rimPoint(a,true,false),true),
    bridge(a=>rimPoint(a,true,true),a=>rimPoint(a,false,true),true),
    bridge(a=>rimPoint(a,true,false),a=>rimPoint(a,true,true),true),
    bridge(a=>rimPoint(a,false,true),a=>rimPoint(a,false,false),true));
  // Open adjustable band inside the molded shell, not an opaque fill or a second dome.
  const bandPoint=(a,out,bottom)=>{
    const c=Math.cos(a),s=Math.sin(a);
    return [c*(out?.090:.085),.041+(bottom?-.008:.012)-.005*Math.max(0,s),.007+s*(out?.105:.100)];
  };
  const band=join(bridge(a=>bandPoint(a,false,false),a=>bandPoint(a,true,false),true),
    bridge(a=>bandPoint(a,true,true),a=>bandPoint(a,false,true),true),
    bridge(a=>bandPoint(a,true,false),a=>bandPoint(a,true,true),true),
    bridge(a=>bandPoint(a,false,true),a=>bandPoint(a,false,false),true));
  const web=(axis,shift)=>{
    const p=[],n=[],k=[],S=18,W=.015;
    for(let i=0;i<=S;i++){
      const q=-1+2*i/S,h=.047+(1-q*q)*.063+shift;
      const u=axis===0?q*.086:q*.095;
      for(const offset of [-W/2,W/2]){
        p.push(axis===0?u:offset,h,axis===0?.012+offset:.008+u);
        n.push(...normalize(axis===0?[.126*q/.086,1,0]:[0,1,.126*q/.095]));
      }
      if(i<S){const a=i*2;if(axis===0)k.push(a,a+1,a+2,a+1,a+3,a+2);else k.push(a,a+2,a+1,a+1,a+2,a+3);}
    }
    return {p,n,k};
  };
  return {shell,rim,band,web:join(web(0,0),web(1,.0018))};
}

// New pump-side storage geometry. All dimensions use the existing local X/Y/Z convention.
function shelfTint(hex,factor){
  const value=parseInt(hex.slice(1),16);
  const shade=n=>Math.max(0,Math.min(255,Math.round(n*factor))).toString(16).padStart(2,"0");
  return "#"+shade((value>>16)&255)+shade((value>>8)&255)+shade(value&255);
}
let hoseRackGeometry=null,hoseFittingHex=null,storageRollMesh=null;
// Reusable molded and machined detail meshes. Meshes are cached by shape, not rebuilt each frame.
const rackDetailMeshes=new Map();
function rackDetailMesh(key,builder){
  if(!rackDetailMeshes.has(key))rackDetailMeshes.set(key,builder());
  return rackDetailMeshes.get(key);
}
function rackMeshBuilder(){
  const p=[],n=[],idx=[];
  const face=(verts,normal)=>{
    const b=p.length/3;
    if(!normal){
      const u=verts[1].map((v,i)=>v-verts[0][i]),v=verts[2].map((v,i)=>v-verts[0][i]);
      normal=normalize(cross(u,v));
    }
    for(const a of verts){p.push(...a);n.push(...normal);}
    for(let j=1;j+1<verts.length;j++)idx.push(b,b+j,b+j+1);
  };
  const box=(x,y,z,w,h,d)=>{
    const a=[x-w/2,y-h/2,z-d/2],b=[x+w/2,y+h/2,z+d/2];
    const v=(i,j,k)=>[i?a[0]:b[0],j?a[1]:b[1],k?a[2]:b[2]];
    face([v(1,1,1),v(0,1,1),v(0,0,1),v(1,0,1)],[0,0,-1]);
    face([v(0,1,0),v(1,1,0),v(1,0,0),v(0,0,0)],[0,0,1]);
    face([v(1,1,0),v(1,1,1),v(1,0,1),v(1,0,0)],[-1,0,0]);
    face([v(0,1,1),v(0,1,0),v(0,0,0),v(0,0,1)],[1,0,0]);
    face([v(1,0,1),v(0,0,1),v(0,0,0),v(1,0,0)],[0,1,0]);
    face([v(1,1,0),v(0,1,0),v(0,1,1),v(1,1,1)],[0,-1,0]);
  };
  const finish=()=>createMesh(p,n,idx);
  return {face,box,finish};
}
function detailRoundOutline(hx,hz,r){
  const out=[],arc=(x,z,a)=>{for(let j=0;j<=5;j++){const t=a+j*Math.PI/10;out.push([x+r*Math.cos(t),z+r*Math.sin(t)]);}};
  arc(-hx+r,-hz+r,Math.PI);
  const hole=out.length;out.push([-.32*hx,-hz],[.32*hx,-hz]);
  arc(hx-r,-hz+r,-Math.PI/2);
  arc(hx-r,hz-r,0);arc(-hx+r,hz-r,Math.PI/2);
  return {out,hole};
}
function makeMoldedCrate(style){
  const scoop=style==="scoop",closed=style==="closed",slot=!scoop;
  const shell=rackMeshBuilder(),rim=rackMeshBuilder(),ribs=rackMeshBuilder(),lid=rackMeshBuilder();
  const levels=[.025,.075,.14,.72,.79,.88,.93,.97];
  const f=(y,inner=false)=>{
    const w=.433+.050*Math.min(1,y/.93)-(inner?.021:0);
    const d=.435+.043*Math.min(1,y/.93)-(inner?.021:0);
    const {out,hole}=detailRoundOutline(w,d,.045);
    return {ring:out.map(([x,z])=>[x,scoop&&y>.14?.14+(y-.14)*(.37+.63*(z/d+1)/2):y,z]),hole};
  };
  const outer=levels.map(y=>f(y)),inner=levels.map(y=>f(y,true));
  const strip=(batch,a,b,reverse=false,skip=-1)=>{
    for(let i=0;i<a.length;i++){
      if(i===skip)continue;
      const j=(i+1)%a.length,quad=[a[i],b[i],b[j],a[j]];
      batch.face(reverse?quad.reverse():quad);
    }
  };
  const plane=(batch,ring,up=true)=>{
    const cy=ring.reduce((s,a)=>s+a[1],0)/ring.length,center=[0,cy,0];
    for(let i=0;i<ring.length;i++){const j=(i+1)%ring.length;batch.face(up?[center,ring[j],ring[i]]:[center,ring[i],ring[j]],up?[0,1,0]:[0,-1,0]);}
  };
  for(let i=0;i<levels.length-1;i++){
    const a=outer[i],b=outer[i+1],c=inner[i],d=inner[i+1];
    const skip=slot&&levels[i]===.79?a.hole:-1;
    strip(shell,a.ring,b.ring,false,skip);
    if(i>0)strip(shell,c.ring,d.ring,true,skip);
    if(skip>=0){
      const k=skip,j=k+1;
      shell.face([a.ring[k],c.ring[k],c.ring[j],a.ring[j]],[0,1,0]);
      shell.face([b.ring[k],b.ring[j],d.ring[j],d.ring[k]],[0,-1,0]);
      shell.face([a.ring[k],b.ring[k],d.ring[k],c.ring[k]],[1,0,0]);
      shell.face([a.ring[j],c.ring[j],d.ring[j],b.ring[j]],[-1,0,0]);
    }
  }
  plane(shell,outer[0].ring,false);plane(shell,inner[1].ring,true);
  const lip0=outer[levels.length-2].ring;
  const lip1=outer[levels.length-1].ring;
  const spread=(a,s,y)=>a.map(v=>[v[0]*s,v[1]+y,v[2]*s]);
  const lipOuter=spread(lip1,1.025,0);
  const lipTop=spread(lipOuter,1.002,.018);
  strip(rim,lip0,spread(lip0,1.025,.01));
  strip(rim,spread(lip0,1.025,.01),lipOuter);
  strip(rim,lipOuter,lipTop);
  strip(rim,lipTop,inner[levels.length-1].ring,true);
  const foot1=f(.025).ring,foot0=spread(foot1,.95,-.025);
  strip(ribs,foot0,foot1);plane(ribs,foot0,false);
  // Mold the ribs on the *outer* tapered wall. Each inner rib face sits just
  // into that wall, leaving the interior entirely clear of decorative strips.
  const rib=(side,axis,location)=>{
    const row=(y)=>{
      const hx=.433+.050*Math.min(1,y/.93),hz=.435+.043*Math.min(1,y/.93);
      const wall=axis===2?hz:hx,z=axis===2?side*hz:location;
      const yy=scoop&&y>.14?.14+(y-.14)*(.37+.63*(z/hz+1)/2):y;
      const w=y<.2?.016:.011;
      const p=(x,r)=>axis===2?[location+x,yy,side*r]:[side*r,yy,location+x];
      return [p(-w,wall-.003),p(w,wall-.003),p(w,wall+.017),p(-w,wall+.017)];
    };
    const low=row(.105),high=row(.70);
    for(let i=0;i<4;i++){const j=(i+1)%4;ribs.face([low[i],high[i],high[j],low[j]]);}
    ribs.face(low.slice().reverse());ribs.face(high);
  };
  for(const side of [-1,1]){
    for(const x of [-.345,-.205,.205,.345])rib(side,2,x);
    for(const z of [-.32,-.14,.14,.32])rib(side,0,z);
    // Continuous molded lower rail and formed horizontal shoulder.
    ribs.box(0,.15,side*.449,.81,.028,.015);
    ribs.box(side*.450,.15,0,.015,.028,.81);
    if(!scoop)ribs.box(0,.735,side*.476,.84,.028,.012);
  }
  // A closed lid is a rounded raised plate with a visible shallow skirt and stacking border.
  if(closed){
    const ring=(y,w,d)=>detailRoundOutline(w,d,.055).out.map(([x,z])=>[x,y,z]);
    const a=ring(.955,.486,.485),b=ring(.992,.499,.495),c=ring(1,.475,.471);
    strip(lid,a,b);strip(lid,b,c);plane(lid,c,true);plane(lid,a,false);
    lid.box(0,.986,0,.67,.010,.66);
  }
  return {shell:shell.finish(),rim:rim.finish(),ribs:ribs.finish(),lid:closed?lid.finish():null};
}
function drawMoldedCrate(o,x,y,z,w,h,d,color,style="open",transparent=false){
  const m=rackDetailMesh("crate-"+style,()=>makeMoldedCrate(style)),pos=localPos(o,x,y,z);
  const matrix=modelMatrix(...pos,w,h,d,o.yaw);
  drawMesh(m.shell,matrix,color,false,"plastic");
  drawMesh(m.rim,matrix,transparent?"#a6bec2":shelfTint(color,1.09),false,"plastic");
  drawMesh(m.ribs,matrix,transparent?"#a6bec2":shelfTint(color,.91),false,"plastic");
  if(m.lid)drawMesh(m.lid,matrix,shelfTint(color,1.11),false,"plastic");
}
// Axis is local Y. A closed radial section gives genuine annular holes and metallic shoulders.
function makeRackTurned(profile,segments=32){
  const p=[],n=[],ind=[];
  for(let k=0;k<profile.length-1;k++){
    const [r0,y0]=profile[k],[r1,y1]=profile[k+1];
    const dy=y1-y0,dr=r1-r0;
    if(Math.abs(dy)+Math.abs(dr)<1e-9)continue;
    for(let i=0;i<segments;i++){
      const a=i*Math.PI*2/segments,b=(i+1)*Math.PI*2/segments,m=(a+b)/2;
      const q=(r,y,t)=>[r*Math.cos(t),y,r*Math.sin(t)];
      const normal=t=>normalize([dy*Math.cos(t),-dr,dy*Math.sin(t)]);
      const verts=[q(r0,y0,a),q(r1,y1,a),q(r1,y1,b),q(r0,y0,b)];
      const normals=segments===6?Array(4).fill(normal(m)):[normal(a),normal(a),normal(b),normal(b)];
      const off=p.length/3;for(let j=0;j<4;j++){p.push(...verts[j]);n.push(...normals[j]);}
      ind.push(off,off+1,off+2,off,off+2,off+3);
    }
  }
  return createMesh(p,n,ind);
}
function rackTurned(key,profile,segments=32){return rackDetailMesh("turn-"+key,()=>makeRackTurned(profile,segments));}
function rackMetal(o,mesh,x,y,z,r,h,color,rx=0,rz=0,yaw=0){
  const pt=localPos(o,x,y,z);
  drawMesh(mesh,modelMatrix(...pt,r,h,r,o.yaw+yaw,rx,rz),color,false,color==="#273036"?"rubber":"bare-metal");
}
const metalPalette={steel:"#b8c3c7",chrome:"#d7e0e1",dark:"#5d686c",brass:"#c0a568",rubber:"#273036"};
function rackNutMesh(){
  return rackTurned("nut",[[.50,-.5],[.88,-.5],[1,-.34],[1,.34],[.88,.5],[.50,.5],[.50,-.5]],6);
}
function rackWasherMesh(){
  return rackTurned("washer",[[.48,-.5],[.96,-.5],[1,-.30],[1,.30],[.96,.5],[.48,.5],[.48,-.5]],32);
}
function rackBoltMesh(){
  const profile=[[0,-.5],[.78,-.5],[.92,-.41],[.92,-.22],[.64,-.18],[.49,-.16]];
  for(let i=0;i<6;i++){const y=-.12+i*.092;profile.push([.48,y],[.58,y+.025],[.48,y+.054]);}
  profile.push([.43,.5],[0,.5]);
  return rackTurned("bolt",profile,12);
}
function rackLooseParts(o,x,y,z,w,d,kind){
  const n=rackNutMesh(),wash=rackWasherMesh(),bolt=rackBoltMesh();
  const draw=(m,dx,dz,r,h,cy,c,rx=0,rz=0,yaw=0)=>rackMetal(o,m,x+dx,y+cy,z+dz,r,h,c,rx,rz,yaw);
  if(kind%4===0){
    draw(bolt,-w*.20,-d*.12,.016,.047,.016,metalPalette.steel,Math.PI/2,0,.6);
    draw(bolt,w*.20,d*.13,.014,.043,.014,metalPalette.dark,Math.PI/2,0,-.9);
    draw(wash,-w*.04,d*.18,.020,.004,.002,metalPalette.chrome);
    draw(n,w*.16,-d*.16,.018,.014,.007,metalPalette.steel);
  }else if(kind%4===1){
    for(let j=0;j<4;j++)draw(n,(j%2-.5)*w*.32,(Math.floor(j/2)-.5)*d*.36,.016+.003*(j%2),.014,.007,j===1?metalPalette.brass:metalPalette.steel,0,0,j*.5);
    draw(wash,-w*.22,-d*.25,.022,.004,.002,metalPalette.chrome);
  }else if(kind%4===2){
    draw(wash,-w*.25,-d*.18,.023,.006,.003,metalPalette.dark);
    draw(wash,w*.18,.02,.018,.007,.0035,metalPalette.rubber);
    draw(wash,-w*.10,d*.19,.015,.004,.002,metalPalette.chrome);
    draw(n,w*.22,-d*.18,.019,.024,.012,metalPalette.brass);
  }else{
    draw(n,-w*.22,-d*.15,.022,.025,.0125,metalPalette.steel);
    draw(bolt,w*.13,d*.19,.015,.056,.015,metalPalette.steel,Math.PI/2,0,.8);
    draw(n,w*.18,-d*.20,.018,.018,.009,metalPalette.brass);
  }
}
function drawWoundRoll(o,x,y,z,r,len,rx=0,yaw=0,white="#e9ebe4"){
  const body=rackTurned("paper",[[.28,-.5],[.98,-.5],[1,-.48],[1,.48],[.98,.5],[.28,.5],[.28,-.5]],64);
  const core=rackTurned("paper-core",[[.24,-.5],[.30,-.5],[.30,.5],[.24,.5],[.24,-.5]],48);
  const rings=rackDetailMesh("paper-edges",()=>{
    const b=rackMeshBuilder(),N=64;
    for(const y of [-.501,.501])for(let k=0;k<7;k++){
      const rr=.36+k*.088,w=.008;
      for(let i=0;i<N;i++){
        const a=i*Math.PI*2/N,t=(i+1)*Math.PI*2/N,pt=(u,v)=>[u*Math.cos(v),y,u*Math.sin(v)];
        const quad=[pt(rr,a),pt(rr+w,a),pt(rr+w,t),pt(rr,t)];
        b.face(y>0?quad.reverse():quad,[0,Math.sign(y),0]);
      }
    }
    return b.finish();
  });
  rackMetal(o,body,x,y,z,r,len,white,rx,0,yaw);
  rackMetal(o,core,x,y,z,r,len*1.012,"#acaa96",rx,0,yaw);
  rackMetal(o,rings,x,y,z,r,len,"#cdd0c7",rx,0,yaw);
}

function makeStorageRoll(){
  const p=[],n=[],idx=[],N=36,ri=.25;
  const quad=(a,b,c,d,normal)=>{const i=p.length/3;for(const v of [a,b,c,d]){p.push(...v);n.push(...normal);}idx.push(i,i+1,i+2,i,i+2,i+3);};
  for(let i=0;i<N;i++){
    const a=i/N*Math.PI*2,b=(i+1)/N*Math.PI*2,m=(a+b)/2;
    const v=(r,y,t)=>[r*Math.cos(t),y,r*Math.sin(t)];
    const u=[Math.cos(m),0,Math.sin(m)];
    quad(v(1,-.5,a),v(1,-.5,b),v(1,.5,b),v(1,.5,a),u);
    quad(v(ri,-.5,b),v(ri,-.5,a),v(ri,.5,a),v(ri,.5,b),u.map(x=>-x));
    quad(v(ri,.5,a),v(1,.5,a),v(1,.5,b),v(ri,.5,b),[0,1,0]);
    quad(v(ri,-.5,b),v(1,-.5,b),v(1,-.5,a),v(ri,-.5,a),[0,-1,0]);
  }
  return createMesh(p,n,idx);
}
function drawStorageRoll(o,x,y,z,r,h,color,rx=0,rz=0){
  const pt=localPos(o,x,y,z);
  drawMesh(storageRollMesh ||= makeStorageRoll(),modelMatrix(...pt,r,h,r,o.yaw,rx,rz),color,false);
}
function makeHoseTube(points,radius){
  // A continuous swept rubber tube, sharing vertices along the sampled centreline.
  const p=[],normal=[],indices=[],segments=14;
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  points.forEach((v,i)=>{
    const tangent=normalize(sub(points[Math.min(i+1,points.length-1)],points[Math.max(0,i-1)]));
    const u=normalize(cross(tangent,Math.abs(tangent[2])>.95?[1,0,0]:[0,0,1]));
    const w=normalize(cross(tangent,u));
    for(let j=0;j<segments;j++){
      const a=j*Math.PI*2/segments,c=Math.cos(a),s=Math.sin(a);
      const q=u.map((x,k)=>x*c+w[k]*s);
      p.push(...v.map((x,k)=>x+radius*q[k]));normal.push(...q);
      if(i<points.length-1){const A=i*segments+j,B=i*segments+(j+1)%segments,C=A+segments,D=B+segments;indices.push(A,C,B,B,C,D);}
    }
  });
  // All fittings sit on the ends of the same continuous rubber path.
  return createMesh(p,normal,indices);
}
function sampleHoseCurve(nodes,steps=5){
  const out=[];
  for(let i=0;i<nodes.length-1;i++){
    const a=nodes[Math.max(0,i-1)],b=nodes[i],c=nodes[i+1],d=nodes[Math.min(nodes.length-1,i+2)];
    for(let j=0;j<steps;j++){
      const t=j/steps,t2=t*t,t3=t2*t;
      out.push(b.map((v,k)=>.5*(2*v+(-a[k]+c[k])*t+(2*a[k]-5*v+4*c[k]-d[k])*t2+(-a[k]+3*v-3*c[k]+d[k])*t3)));
    }
  }
  out.push(nodes[nodes.length-1]);return out;
}
function buildPumpHoseGeometry(){
  const result=[],levels=[.62,1.18,1.74],xs=[-.72,-.24,.24,.72];
  const turns=[1.3,1.8,2.0,1.25,1.85,2.25,1.4,1.1,1.0,2.15,1.65,2.0];
  for(let row=0;row<3;row++)for(let col=0;col<4;col++){
    const k=row*4+col,r=[.010,.012,.0125,.009,.013,.014,.011,.009,.010,.012,.011,.013][k];
    const cx=xs[col],top=levels[row]+.023+r;
    const width=[.157,.184,.169,.142][(col+row)%4];
    const drop=[.417,.435,.352,.392][(row*2+col)%4];
    const endAngle=turns[k]*Math.PI*2+.55;
    const nodes=[];const count=Math.ceil((endAngle+.55)/(Math.PI/10));
    for(let i=0;i<=count;i++){
      const t=-.55+(endAngle+.55)*i/count;
      const v=i/count,shape=1+.075*Math.sin(t+.4*k);
      const sag=(1-Math.cos(t))*.5;
      nodes.push([cx+width*Math.sin(t)*(1+.11*Math.sin(t+.8*k))+(k%2?-.023:.019)*sag,
        top-drop*.5*(1-Math.cos(t))*shape,
        .139-.214*v+.009*Math.sin(2*t+.6*k)]);
    }
    // Tail ends sag naturally from the loosely wound coil.
    const first=nodes[0],last=nodes[nodes.length-1];
    nodes.unshift([first[0]-.038-(k%3)*.010,Math.max(levels[row]-.445,first[1]-.115-(k%3)*.025),first[2]-.012]);
    nodes.push([last[0]+.020+(k%3)*.009,Math.max(levels[row]-.448,last[1]-.105-(k%2)*.029),last[2]-.018]);
    const points=sampleHoseCurve(nodes,4);
    const ends=[{point:points[0],dir:normalize(points[0].map((v,i)=>v-points[1][i]))},
      {point:points[points.length-1],dir:normalize(points[points.length-1].map((v,i)=>v-points[points.length-2][i]))}];
    const mesh=makeHoseTube(points,r);
    result.push({mesh,r,ends,color:k===8?"#a2b5b9":["#25282b","#222629","#303436","#191e21"][k%4],fitting:k%4===2?"#b6a477":"#a9b7be"});
  }
  return result;
}
function renderPumpHoseRack(o){
  const sx=o.w/2,sy=o.h/2,sz=o.d/.5,blue="#125c9e",edge="#287ab9",dark="#153d65";
  const box=(x,y,z,w,h,d,c,rx=0,rz=0)=>part(o,x*sx,y*sy,z*sz,w*sx,h*sy,d*sz,c,rx,rz);
  // A rear two-upright steel rack, NOT a shelving rack or perforated panel.
  for(const x of [-.97,.97]){
    box(x,1,.222,.060,2,.056,blue);
    box(x,.027,0,.060,.054,.50,blue);
    box(x,.022,-.221,.065,.044,.058,dark);
    box(x,.2265,.0235,.025,Math.hypot(.347,.397),.025,edge,Math.atan2(.397,.347));
  }
  box(0,.08,.222,1.94,.050,.056,blue);
  for(const y of [.62,1.18,1.74]){
    box(0,y,.221,1.94,.046,.052,blue);
    for(const x of [-.72,-.24,.24,.72]){
      box(x,y,.004,.048,.046,.410,edge);
      box(x,y,-.209,.048,.046,.016,dark);
      // small end stop of the actual projecting square-tube arm
      box(x,y+.031,-.201,.048,.020,.024,edge);
    }
  }
  hoseRackGeometry ||= buildPumpHoseGeometry();
  hoseFittingHex ||= rackNutMesh();
  const sleeve=rackTurned("hose-crimp",[[.68,-.5],[.94,-.5],[1,-.43],[1,-.29],[.91,-.27],[1,-.25],[1,-.10],[.91,-.08],[1,-.06],[1,.10],[.91,.12],[1,.14],[1,.36],[.92,.5],[.68,.5],[.68,-.5]],28);
  const stem=rackTurned("hose-end",[[.48,-.5],[.92,-.5],[.99,-.39],[.99,-.10],[.78,-.07],[.78,.36],[.88,.41],[.78,.5],[.48,.5],[.48,-.5]],28);
  const [wx,wz]=roomToWorld(o.x,o.z);
  const model=modelMatrix(wx,0,wz,sx,sy,sz,o.yaw);
  const rod=(a,b,r,c,mesh=cylinder)=>{
    const A=a.map((v,i)=>v*[sx,sy,sz][i]),B=b.map((v,i)=>v*[sx,sy,sz][i]);
    const delta=B.map((v,i)=>v-A[i]),len=Math.hypot(...delta);
    if(len<.00001)return;
    const center=A.map((v,i)=>(v+B[i])/2),p=localPos(o,...center);
    drawMesh(mesh,modelMatrix(...p,r*sx,len,r*sz,o.yaw,
      Math.atan2(delta[2],Math.hypot(delta[0],delta[1])),Math.atan2(-delta[0],delta[1])),c,false);
  };
  hoseRackGeometry.forEach(h=>{
    drawMesh(h.mesh,model,h.color,false,"rubber");
    for(const e of h.ends){
      const point=t=>e.point.map((v,i)=>v+e.dir[i]*t);
      rod(point(-.009),point(.030),h.r*1.32,metalPalette.steel,sleeve);
      rod(point(.029),point(.051),h.r*1.48,h.fitting.includes("b6a477")?metalPalette.brass:metalPalette.chrome,hoseFittingHex);
      rod(point(.049),point(.069),h.r*1.02,metalPalette.chrome,stem);
    }
  });
}
function renderPumpStorageRack(o){
  const sx=o.w/1.2,sy=o.h/2,sz=o.d/.5;
  const blue="#1469ac",edge="#267bb7",deck="#315c80",dark="#184a78";
  const p=(x,y,z,w,h,d,c,rx=0,rz=0,mesh="box",yaw=0)=>part(o,x*sx,y*sy,z*sz,w*sx,h*sy,d*sz,c,rx,rz,mesh,yaw);
  const decks=[.12,.52,.92,1.32,1.79];
  for(const x of [-.575,.575])for(const z of [-.225,.225]){
    p(x,1,z,.05,2,.05,blue);
    p(x,.025,z,.05,.05,.05,dark);
    for(let y=.12;y<1.94;y+=.095)p(x,y,z+(z<0?-.024:.024),.008,.016,.003,"#124e7d");
  }
  for(const y of decks){
    for(const z of [-.225,.225])p(0,y,z,1.10,.042,.05,blue);
    for(const x of [-.575,.575])p(x,y,0,.05,.042,.40,edge);
    p(0,y+.022,0,1.10,.020,.402,deck);
  }
  const top=decks.map(y=>y+.032);
  const crate=(x,y,z,w,h,d,c,type="open",transparent=false)=>drawMoldedCrate(o,x*sx,y*sy,z*sz,w*sx,h*sy,d*sz,c,type,transparent);
  const mm=(mesh,x,y,z,r,h,c,rx=0,rz=0,yaw=0)=>{
    rackMetal(o,mesh,x*sx,y*sy,z*sz,r*sx,h*sy,c,rx,rz,yaw);
  };
  const caseBox=(x,y,z,w,h,d,c)=>crate(x,y,z,w,h,d,c,"closed");
  const cylinderBody=rackTurned("cylinder-body",[[.58,-.5],[.86,-.5],[.98,-.43],[.98,-.36],[.87,-.34],[.87,.30],[1,.32],[1,.41],[.90,.50],[.58,.50],[.58,-.5]],32);
  // Horizontal hydraulic pieces, stepped gland and polished output rods.
  for(const [i,xx,zz,r] of [[0,.29,-.13,.032],[1,.23,-.018,.040],[2,.26,.115,.026]]){
    const y=top[0]+r;
    mm(cylinderBody,xx+.075,y,zz,r,.39,i===1?metalPalette.rubber:metalPalette.steel,Math.PI/2,0,Math.PI/2);
    p(xx-.17,y,zz,r*.58,.28,r*.58,metalPalette.chrome,Math.PI/2,0,"cylinder",Math.PI/2);
    mm(rackNutMesh(),xx-.31,y,zz,r*.63,.025,metalPalette.steel,Math.PI/2,0,Math.PI/2);
    mm(rackWasherMesh(),xx+.269,y,zz,r*.91,.012,metalPalette.dark,Math.PI/2,0,Math.PI/2);
  }
  // Bench vice: swivel base, cast body, two replaceable jaws, guide and lead screw.
  p(-.375,top[0]+.014,0,.088,.028,.088,"#236da4",0,0,"cylinder");
  p(-.375,top[0]+.061,.022,.167,.088,.178,"#21689c");
  p(-.375,top[0]+.120,.073,.177,.066,.062,"#236caa");
  p(-.375,top[0]+.120,-.072,.177,.066,.062,"#236caa");
  for(const z of [-.037,.038]){
    p(-.375,top[0]+.160,z,.175,.025,.023,metalPalette.chrome);
    for(const dx of [-.054,.054])mm(rackNutMesh(),-.375+dx,top[0]+.175,z,.008,.004,metalPalette.dark);
  }
  p(-.375,top[0]+.073,-.060,.017,.178,.017,metalPalette.steel,Math.PI/2,0,"cylinder");
  p(-.375,top[0]+.071,-.166,.025,.022,.025,metalPalette.dark,Math.PI/2,0,"cylinder");
  p(-.375,top[0]+.071,-.184,.006,.140,.006,metalPalette.chrome,0,0,"cylinder");
  for(const y of [top[0]+.006,top[0]+.136])p(-.375,y,-.184,.012,.012,.012,metalPalette.chrome,0,0,"sphere");
  // Real open injection-molded boxes, with a translucent parts box and loose fittings.
  crate(.39,top[1],-.010,.26,.155,.32,"#1869a9");
  crate(.095,top[1],-.010,.25,.145,.32,"#2878b9");
  crate(-.175,top[1],-.015,.23,.133,.31,"#a6bec2","open",true);
  rackLooseParts(o,.39*sx,(top[1]+.014)*sy,-.010*sz,.21*sx,.26*sz,1);
  rackLooseParts(o,.095*sx,(top[1]+.013)*sy,-.010*sz,.20*sx,.25*sz,0);
  rackLooseParts(o,-.175*sx,(top[1]+.014)*sy,-.015*sz,.18*sx,.24*sz,3);
  caseBox(-.445,top[1],.030,.18,.115,.255,"#30373b");
  mm(rackWasherMesh(),-.445,top[1]+.119,-.070,.045,.009,metalPalette.brass);
  // Machined manifold blocks with stepped annular ports, mounting feet and screw plugs.
  const port=rackTurned("manifold-port",[[.42,-.5],[.84,-.5],[1,-.31],[1,.08],[.80,.12],[.80,.5],[.42,.5],[.42,-.5]],6);
  const darkPort=rackTurned("manifold-bore",[[.62,-.5],[1,-.5],[1,.5],[.62,.5],[.62,-.5]],24);
  p(.45,top[2]+.023,.025,.18,.046,.235,"#354647");
  p(.42,top[2]+.072,-.044,.033,.106,.033,metalPalette.steel,Math.PI/2,0,"cylinder",Math.PI/2);
  mm(rackNutMesh(),.366,top[2]+.072,-.044,.040,.028,metalPalette.chrome,Math.PI/2,0,Math.PI/2);
  for(const [x,w,h,d] of [[.155,.220,.105,.249],[-.105,.216,.119,.212]]){
    for(const dx of [-w*.35,w*.35])p(x+dx,top[2]+.010,0,.045,.020,d*.92,metalPalette.dark);
    p(x,top[2]+.020+h/2,0,w,h,d,"#919da0");
    for(const z of [-.058,.058])for(const dx of [-.051,.051]){
      mm(port,x+dx,top[2]+.020+h+.015,z,.024,.030,metalPalette.chrome);
      mm(darkPort,x+dx,top[2]+.020+h+.030,z,.013,.006,metalPalette.dark);
    }
    for(const dx of [-.067,0,.067]){
      mm(port,x+dx,top[2]+h*.56+.020,-d/2-.009,.021,.018,metalPalette.steel,Math.PI/2);
      mm(darkPort,x+dx,top[2]+h*.56+.020,-d/2-.019,.012,.004,metalPalette.dark,Math.PI/2);
    }
  }
  // Small aluminium extrusion test fixture: supported frame and an interior plate.
  for(const x of [-.50,-.27])for(const z of [-.12,.12]){
    p(x,top[2]+.105,z,.026,.21,.026,"#a6b5bd");
    p(x,top[2]+.105,z-.014,.005,.19,.004,"#5b686c");
  }
  for(const y of [top[2]+.013,top[2]+.105,top[2]+.201]){
    for(const z of [-.12,.12])p(-.385,y,z,.255,.022,.026,"#a9b8bf");
    for(const x of [-.50,-.27])p(x,y,0,.026,.022,.24,"#a9b8bf");
    for(const x of [-.50,-.27])for(const z of [-.12,.12])mm(rackNutMesh(),x,y+.014,z,.009,.008,metalPalette.dark);
  }
  p(-.385,top[2]+.142,0,.194,.025,.20,"#8c9b9f");
  p(-.385,top[2]+.175,-.055,.088,.025,.027,"#be4f3d");
  // Five molded hats rest on the board, with the small case behind them.
  caseBox(0,top[3],.136,.38,.19,.13,"#393a3c");
  p(0,top[3]+.16,.067,.25,.022,.016,"#d8ab2e");
  const hat=storageHelmetMeshes ||= makeStorageHelmetMeshes();
  const helmetColors=["#2878c7","#2e79c2","#3183ce","#236eaf","#2e80c5"];
  [-.436,-.218,0,.218,.436].forEach((x,i)=>{
    const pt=localPos(o,x*sx,top[3]*sy,-.066*sz);
    const m=modelMatrix(...pt,.91*sx,.91*sy,.91*sz,o.yaw+[.06,-.06,.025,-.04,.05][i]);
    drawMesh(hat.shell,m,helmetColors[i],false);drawMesh(hat.rim,m,shelfTint(helmetColors[i],.94),false);
    drawMesh(hat.band,m,"#384347",false);drawMesh(hat.web,m,"#8f9da2",false);
  });
  // Three wound rolls lying horizontally, with concentric exposed edges and open paper cores.
  [[-.295,.082,.176],[.015,.085,.182],[.320,.080,.182]].forEach(([x,r,len],i)=>drawWoundRoll(o,x*sx,(top[4]+r)*sy,0,r*sx,len*sz,Math.PI/2,0,["#eceee8","#f1f3ed","#e1e4df"][i]));
}

function renderObject(o){
  if(o.id==="pump-hose-rack"){renderPumpHoseRack(o);return;}
  if(o.id==="pump-blue-rack"){renderPumpStorageRack(o);return;}
  const c=o.color||"#87949a",dark="#3b4a55",metal="#78868b",top="#c0c4bc";
  if(o.type==="shelf"){
    const heavyRack=o.id==="tool-rack-3"||o.id==="tool-rack-2";
    const rackH=o.h, post=heavyRack?.066:.048, beamT=heavyRack?.050:.038;
    const xL=-o.w/2+post/2, xR=o.w/2-post/2;
    const zB=-o.d/2+post/2, zF=o.d/2-post/2;
    const innerW=o.w-post, innerD=o.d-post;
    const frame=heavyRack?"#efbb12":"#30363b", frameHi=heavyRack?"#282b2d":"#454d53", deck=heavyRack?"#e8b91b":"#9da7ac", deckEdge=heavyRack?"#d29b0a":"#c1c8cb", foot=heavyRack?"#42474a":"#1e2327";
    const slotColor=heavyRack?"#111416":"#171e22";
    const braceColor=heavyRack?"#292e30":"#69737a";
    const addFrame=(beamYs,skipFrontBeamYs=[])=>{
      if(heavyRack){
        const basePadW=Math.min(.13,o.w*.12),basePadD=Math.min(.13,o.d*.22);
        for(const x of [xL,xR])for(const z of [zB,zF]){
          part(o,x,rackH/2,z,post,rackH,post,frameHi);
          part(o,x,.018,z,basePadW,.036,basePadD,foot);
          // front-face slot rows
          for(let y=.12;y<rackH-.08;y+=.115){
            part(o,x,y,zF+post*.22,.010,.020,.006,slotColor);
            part(o,x,y,zB-post*.22,.010,.020,.006,slotColor);
          }
        }
        for(const y of beamYs){
          // Front cross-beam may be omitted at an open storage level; rear and side ties remain.
          if(!skipFrontBeamYs.some(v=>Math.abs(v-y)<.0001))
            part(o,0,y,zB,innerW,.060,beamT,frame);
          part(o,0,y,zF,innerW,.060,beamT,frame);
          // side ties slightly slimmer
          part(o,xL,y,0,beamT,.052,innerD,frame);
          part(o,xR,y,0,beamT,.052,innerD,frame);
        }
        // Side diagonal braces: two stacked X-patterns per side for the heavy-duty rack look.
        const braceSpan=Math.max(.1,innerD-.055), braceInset=post*.18;
        const segments=[[.16,beamYs[Math.min(2,beamYs.length-1)]-.03],[beamYs[Math.min(2,beamYs.length-1)]+.03,rackH-.18]];
        for(const x of [xL-braceInset,xR+braceInset]) for(const seg of segments){
          const y0=seg[0], y1=seg[1], dy=y1-y0, dz=braceSpan, len=Math.hypot(dy,dz), ang=Math.atan2(dz,dy);
          const yMid=(y0+y1)/2;
          part(o,x,yMid,0,.012,len,.012,braceColor,ang,0,"box");
          part(o,x,yMid,0,.012,len,.012,braceColor,-ang,0,"box");
        }
      }else{
        for(const x of [xL,xR])for(const z of [zB,zF]){
          part(o,x,rackH/2,z,post,rackH,post,frame);
          part(o,x,.032,z,.105,.064,.105,foot);
        }
        for(const y of beamYs){
          part(o,0,y,zB,innerW,.04,beamT,frameHi);
          part(o,0,y,zF,innerW,.04,beamT,frameHi);
          part(o,xL,y,0,beamT,.04,innerD,frameHi);
          part(o,xR,y,0,beamT,.04,innerD,frameHi);
        }
        // Repeated punched slots on the front uprights make the adjustable-rack structure legible.
        for(const x of [xL,xR])for(let y=.14;y<rackH-.08;y+=.12)
          part(o,x,y,zB-.026,.010,.024,.007,"#171e22");
      }
    };
    const addDeck=(y)=>{
      if(heavyRack){
        const deckW=innerW-.030, deckD=innerD-.030;
        part(o,0,y+.010,0,deckW,.020,deckD,deck);
        part(o,0,y+.024,zB+.010,deckW-.015,.014,.022,deckEdge);
        part(o,0,y+.024,zF-.010,deckW-.015,.014,.022,deckEdge);
      }else{
        part(o,0,y,0,innerW-.025,.032,innerD-.025,deck);
        part(o,0,y+.019,zB+.01,innerW-.05,.009,.018,deckEdge);
        part(o,0,y+.014,zF-.01,innerW-.05,.012,.018,"#778287");
        part(o,-innerW/2+.012,y+.012,0,.014,.012,innerD-.045,"#778287");
        part(o,innerW/2-.012,y+.012,0,.014,.012,innerD-.045,"#778287");
      }
    };
    const addCase=(x,y,z,w,h,d,color,tag,style="open")=>{
      if(heavyRack){
        drawMoldedCrate(o,x,y-h/2-.008,z,w,h+.028,d,color,style);
      }else{
        part(o,x,y,z,w,h,d,color);
        part(o,x,y+h/2+.010,z,w*1.025,.024,d*1.025,shelfTint(color,1.12));
        part(o,x,y+.018,z-d/2-.009,Math.min(.18,w*.42),.040,.012,tag);
      }
    };

    if(o.id==="tool-rack-3"){
      // Existing 200 × 50 × 250 cm rack, unchanged position and shelf heights.
      // Six rows from the floor to the top are arranged as in the current lab.
      const shelfYs=[.451,.902,1.354,1.880,2.181];
      addFrame([.10,...shelfYs],[.10]);
      shelfYs.forEach(addDeck);
      const blue="#126db2",deepBlue="#16478c",yellow="#eac315",black="#272b2e";
      const addBox=(x,baseY,w,h,d,color,z=0,style="closed")=>{
        const bodyH=h-.028;
        addCase(x,baseY+.008+bodyH/2,z,w,bodyH,d,color,shelfTint(color,1.12),style);
      };
      // The bottom row is supported by the floor, not by an absent board.
      addBox(.641,0,.55,.315,.435,black,0,"closed");
      addBox(.025,0,.59,.325,.435,"#2d3134",0,"closed");
      addBox(-.664,0,.48,.302,.435,blue);
      // Existing tier dimensions, with the blue and yellow box rows restored.
      [.75,.25,-.25,-.75].forEach((x,i)=>addBox(x,shelfYs[0]+.020,.42,.33,.46,
        [deepBlue,"#1b4e97","#164487","#2052a0"][i]));
      [.75,.25,-.25,-.75].forEach((x,i)=>addBox(x,shelfYs[1]+.020,.42,.33,.46,
        [yellow,"#f0c51b","#e8bf11","#f1c921"][i]));
      const middle=shelfYs[2]+.020;
      // Local +X is the left side when viewing the working face (-Z).
      addBox(.448,middle,.37,.29,.43,blue);
      addBox(.025,middle,.34,.16,.43,"#0d69ac",0,"closed");
      addBox(.025,middle+.160,.34,.16,.43,"#217db9");
      addBox(-.564,middle,.70,.34,.44,black,0,"closed");
      // Soft cable bundle at the outside end of the same board, resting on it.
      for(let i=0;i<3;i++)part(o,.825,middle+.014+.02784*i,.015,.20,.087,.25,"#272b2f",0,0,"ropeCoil");
      [.75,.25,-.25,-.75].forEach((x,i)=>addBox(x,shelfYs[3]+.020,.385,.23,.46,
        ["#edc321",yellow,"#f1c619","#e0b915"][i]));
      const top=shelfYs[4]+.020;
      [[.735,.355],[.26,.37],[-.21,.37],[-.70,.46]].forEach(([x,w],i)=>
        addBox(x,top,w,.21,.45,[blue,"#1a79bb","#086cb1","#1776b5"][i]));
      // Rear bracing stays behind the cases.
      part(o,0,1.27,zF-.012,innerW*.94,.018,.018,braceColor,0,0,"box",.16);
      part(o,0,1.27,zF-.012,innerW*.94,.018,.018,braceColor,0,0,"box",-.16);
    }else if(o.id==="tool-rack-2"){
      // 2号架：120 × 50 × 250 cm，六层；底部三层分格，中部120 × 80 cm洞洞板，顶部两层箱体。
      const levelDecks=[.226,.602,.977,1.805,2.180];
      // The 100 mm front cross-beam crossed the first row of bins; keep the rear tie and side ties only.
      addFrame([.10,.226,.602,.977,1.805,2.180],[.10]);
      levelDecks.forEach(addDeck);
      // Lowest shelf needs a proper bottom plate like 1号架; keep it shallow so the bins can sit on it
      // without reintroducing the blocking front beam.
      part(o,0,.018,0,innerW-.030,.022,innerD-.030,deck);
      part(o,0,.030,zB+.010,innerW-.045,.010,.020,deckEdge);
      part(o,0,.030,zF-.010,innerW-.045,.010,.020,deckEdge);

      const binDepth=Math.min(.414,innerD-.020); // 500 mm rack depth minus uprights and 10 mm fitting clearance
      const addOpenBin=(x,baseY,w,h,d,body,label,reserved,index)=>{
        drawMoldedCrate(o,x,baseY,0,w,h,d,body,"scoop");
        if(!reserved)rackLooseParts(o,x,baseY+.012,0,w*.85,d*.88,index);
      };
      const binWidth=.234, binGap=(innerW-4*binWidth)/5, binPitch=binWidth+binGap;
      const binXs=[-1.5*binPitch,-.5*binPitch,.5*binPitch,1.5*binPitch];
      // Three lower rows: 4 × 234 × 500 × 140 mm boxes per level.
      const binRows=[
        {base:.029,label:["常用螺栓","其他螺栓","直接/转接头","三通/变径"]},
        {base:levelDecks[0]+.020,label:["螺母","弯头接头","垫片/销钉","快速接头"]},
        {base:levelDecks[1]+.020,label:["常用O形圈","密封圈","预留盒1","预留盒2"]}
      ];
      binRows.forEach((row,ri)=>binXs.forEach((x,i)=>
        addOpenBin(x,row.base,binWidth,.14,binDepth,
          ["#858c8d","#798183","#92999a","#798487"][i],
          ["#c1a66b","#9eabb0","#b6bdc0","#9da8ad"][i],row.label[i].startsWith("预留"),ri*4+i)));

      // 120 × 80 cm perforated tool board.
      const boardBottom=1.035,boardTop=1.795,boardY=(boardBottom+boardTop)/2,boardH=boardTop-boardBottom;
      const boardZ=zF-.025;
      const boardCenter=localPos(o,0,boardY,boardZ);
      storagePegboardMesh ||= makeStoragePegboard();
      drawMesh(storagePegboardMesh,modelMatrix(boardCenter[0],boardCenter[1],boardCenter[2],
        innerW-.045,boardH,.026,o.yaw),"#d35c30",false);
      part(o,0,boardTop+.015,boardZ-.002,innerW-.025,.020,.022,"#ad4626");
      for(const x of [-innerW*.47,innerW*.47])
        part(o,x,boardY,boardZ-.003,.018,boardH+.02,.018,"#ad4626");

      const boardFace=boardZ-.013, toolFront=boardFace-.047;
      const toolSteel=metalPalette.steel, grindSteel=metalPalette.chrome, darkSteel=metalPalette.dark, hookSteel="#88999e";
      const rodOnBoard=(a,b,r,color=toolSteel)=>{
        const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
        const length=Math.hypot(dx,dy,dz);
        if(length<1e-7)return;
        part(o,(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2,r,length,r,color,
          Math.atan2(dz,Math.hypot(dx,dy)),Math.atan2(-dx,dy),"cylinder");
      };
      const bentRod=(nodes,r,color=hookSteel)=>{
        for(let i=1;i<nodes.length;i++)rodOnBoard(nodes[i-1],nodes[i],r,color);
        for(let i=1;i<nodes.length-1;i++)
          part(o,...nodes[i],2*r,2*r,2*r,color,0,0,"sphere");
      };
      const pinHole=(x,y)=>{
        const sx=(1.134*.88/11)*(innerW-.045)/1.089, sy=(boardH-.070)/8;
        return [(Math.max(0,Math.min(11,Math.round(x/sx+5.5)))-5.5)*sx,
          boardY+Math.max(-4,Math.min(4,Math.round((y-boardY)/sy)))*sy];
      };
      // The shank occupies a real 10 mm hole; tube bends are continuous,
      // seating below the shoulder, pivot or battery rather than floating.
      const hook=(x,y,z)=>{
        const [hx,hy]=pinHole(x,y+.035);
        bentRod([[hx,hy,boardFace+.018],[hx,hy,boardFace-.010],
          [x,y,z+.013],[x,y,z-.012],[x,y+.012,z-.015]],.0035);
      };
      const fork=(x,y,z,span)=>{
        const [hx,hy]=pinHole(x,y+.030);
        const bridgeZ=z+.028;
        bentRod([[hx,hy,boardFace+.018],[hx,hy,boardFace-.010],[x,y,bridgeZ]],.0035);
        rodOnBoard([x-span,y,bridgeZ],[x+span,y,bridgeZ],.0035,hookSteel);
        for(const d of [-span,span])
          bentRod([[x+d,y,bridgeZ],[x+d,y,z-.013],[x+d,y+.013,z-.016]],.0035);
      };
      const yShaft=(x,y,z,r,h,color)=>part(o,x,y,z,r,h,r,color,0,0,"cylinder");
      const zFace=(x,y,z,r,h,color)=>part(o,x,y,z,r,h,r,color,Math.PI/2,0,"cylinder");
      const grip=(x,y,z,h,r,color)=>{
        // A continuous molded handle, with longitudinal fluting and round ends.
        const mesh=renderObject.__labspaceToolGrip ??= (() => {
          const rows=[[-.51,.0],[-.50,.25],[-.47,.50],[-.43,.70],[-.36,.84],
            [-.26,.92],[-.14,.98],[.0,1],[.17,.96],[.29,.86],[.37,.73],
            [.43,.56],[.47,.37],[.485,.0]];
          const pp=[],nn=[],ii=[],N=36;
          for(let i=0;i<rows.length;i++){
            const [y,R]=rows[i],a=rows[Math.max(0,i-1)],b=rows[Math.min(rows.length-1,i+1)];
            for(let j=0;j<N;j++){
              const t=j/N*Math.PI*2,c=Math.cos(t),s=Math.sin(t);
              const flutes=1-.060*Math.cos(6*t)*Math.sin(Math.PI*(y+.51))**2;
              pp.push(R*flutes*c,y,R*flutes*s);
              nn.push(...normalize([(b[0]-a[0])*c,a[1]-b[1],(b[0]-a[0])*s]));
              if(i>0){const A=(i-1)*N+j,B=(i-1)*N+(j+1)%N,C=i*N+j,D=i*N+(j+1)%N;
                ii.push(A,C,B,B,C,D);}
            }
          }
          return createMesh(pp,nn,ii);
        })();
        const pt=localPos(o,x,y,z);
        drawMesh(mesh,modelMatrix(...pt,r,h,r,o.yaw),color,false);
      };
      const addScrewdriver=(x,y,handleColor)=>{
        // Shaft points down; a fork under the enlarged insulated shoulder restrains it.
        const z=toolFront;
        grip(x,y+.177,z,.102,.016,handleColor);
        yShaft(x,y+.120,z,.012,.017,handleColor);
        yShaft(x,y+.102,z,.008,.014,darkSteel);
        yShaft(x,y+.057,z,.0038,.077,grindSteel);
        rodOnBoard([x,y+.006,z],[x,y+.020,z],.0027,darkSteel);
        fork(x,y+.1085,z,.008);
      };
      // True extruded outlines, not rectangles with decorative marks for cuts.
      const toolMesh=renderObject.__labspaceToolMesh ??= (() => {
        const profile=(input,t)=>{
          const q=input.slice(), area=q.reduce((s,a,i)=>{
            const b=q[(i+1)%q.length];return s+a[0]*b[1]-b[0]*a[1];
          },0);
          if(area<0)q.reverse();
          const p=[],n=[],ids=[],front=-t/2,back=t/2,edge=(a,b,c)=>
            (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
          const push=(v,norm)=>{p.push(...v);n.push(...norm);};
          for(const z of [front,back])
            for(const a of q)push([...a,z],[0,0,z===front?-1:1]);
          const rem=q.map((_,i)=>i),num=q.length;
          while(rem.length>=3){
            let found=false;
            for(let j=0;j<rem.length;j++){
              const b=rem[j],a=rem[(j+rem.length-1)%rem.length],c=rem[(j+1)%rem.length];
              if(edge(q[a],q[b],q[c])<=1e-11)continue;
              if(rem.some(k=>k!==a&&k!==b&&k!==c&&edge(q[a],q[b],q[k])>=-1e-11&&
                edge(q[b],q[c],q[k])>=-1e-11&&edge(q[c],q[a],q[k])>=-1e-11))continue;
              ids.push(c,b,a,num+a,num+b,num+c);rem.splice(j,1);found=true;break;
            }
            if(!found)break;
          }
          for(let i=0;i<num;i++){
            const a=q[i],b=q[(i+1)%num],nn=Math.hypot(b[0]-a[0],b[1]-a[1]),
              normal=[(b[1]-a[1])/nn,(a[0]-b[0])/nn,0],base=p.length/3;
            push([...a,front],normal);push([...b,front],normal);
            push([...b,back],normal);push([...a,back],normal);
            ids.push(base,base+1,base+2,base,base+2,base+3);
          }
          return createMesh(p,n,ids);
        };
        const ring=(r,inside,t)=>{
          const p=[],n=[],ids=[];
          const point=(a,R,z)=>[R*Math.cos(a),R*Math.sin(a),z];
          for(let i=0;i<32;i++){
            const a=i*Math.PI/16,b=(i+1)*Math.PI/16,m=(a+b)/2,z=t/2,N=[Math.cos(m),Math.sin(m),0];
            const of=point(a,r,-z),of2=point(b,r,-z),if1=point(a,inside,-z),if2=point(b,inside,-z);
            const ob=point(a,r,z),ob2=point(b,r,z),ib=point(a,inside,z),ib2=point(b,inside,z);
            const q=(v,nn)=>{const k=p.length/3;for(const t of v){p.push(...t);n.push(...nn);}
              ids.push(k,k+1,k+2,k,k+2,k+3);};
            q([of,if1,if2,of2],[0,0,-1]); q([ob,ob2,ib2,ib],[0,0,1]);
            q([of,of2,ob2,ob],N);q([if1,ib,ib2,if2],N.map(v=>-v));
          }
          return createMesh(p,n,ids);
        };
        return {
          wrench:profile([[-.010,.042],[.010,.044],[.013,.202],[.026,.219],[.032,.244],
            [.027,.270],[.016,.278],[.013,.252],[.005,.241],[-.009,.242],[-.017,.253],
            [-.017,.275],[-.029,.271],[-.034,.249],[-.030,.224],[-.016,.203]],.012),
          ring:ring(.021,.011,.013),
          adjustable:profile([[-.011,.029],[.011,.029],[.016,.168],[.038,.192],[.039,.243],
            [.008,.257],[.007,.237],[.019,.221],[.014,.207],[-.008,.205],[-.019,.222],
            [-.021,.247],[-.042,.245],[-.043,.202],[-.022,.176],[-.013,.150]],.014),
          hammer:profile([[-.077,.208],[-.059,.194],[-.025,.192],[.006,.196],[.027,.193],
            [.056,.179],[.067,.187],[.052,.216],[.021,.234],[-.046,.237],[-.062,.246],[-.077,.242]],.032),
          jawA:profile([[-.011,.133],[.010,.143],[.014,.175],[.011,.210],[.005,.251],
            [.001,.258],[-.008,.246],[-.014,.221],[-.021,.170]],.012),
          jawB:profile([[.011,.133],[-.009,.145],[-.010,.176],[.000,.205],[.009,.243],
            [.014,.255],[.020,.253],[.023,.231],[.024,.185],[.021,.153]],.012)
        };
      })();
      const faceTool=(m,x,y,z,color)=>{
        const pt=localPos(o,x,y,z);
        drawMesh(m,modelMatrix(...pt,1,1,1,o.yaw),color,false);
      };
      const addWrench=(x,y)=>{
        // Ring end up, on the through-hook. Open jaws face down, with a real cut-out.
        const z=toolFront;
        const point=localPos(o,x,y+.302,z);
        drawMesh(toolMesh.wrench,modelMatrix(...point,1,1,1,o.yaw,0,Math.PI),toolSteel,false);
        faceTool(toolMesh.ring,x,y+.277,z,grindSteel);
        hook(x,y+.2845,z);
      };
      const addHammer=(x,y)=>{
        const z=toolFront-.013;
        const a=[x-.008,y+.018,z],b=[x+.002,y+.215,z];
        rodOnBoard(a,b,.011,"#746351");
        part(o,x-.007,y+.065,z,.027,.116,.023,"#515956",0,-.035,"box");
        faceTool(toolMesh.hammer,x,y,z,toolSteel);
        rodOnBoard([x-.082,y+.222,z],[x-.064,y+.222,z],.017,grindSteel);
        fork(x,y+.189,z,.022);
      };
      const addPliers=(x,y,handleColor)=>{
        const z=toolFront;
        faceTool(toolMesh.jawA,x,y,z-.003,toolSteel);
        faceTool(toolMesh.jawB,x,y,z+.003,grindSteel);
        zFace(x,y+.161,z-.010,.012,.008,darkSteel);
        zFace(x,y+.161,z-.015,.006,.004,grindSteel);
        for(const s of [-1,1]){
          const handle=[[x+s*.041,y+.032,z],[x+s*.033,y+.083,z],[x+s*.009,y+.149,z]];
          bentRod(handle,.009,handleColor);
        }
        hook(x,y+.135,z);
      };
      const addDrill=(x,y)=>{
        const z=toolFront-.025;
        const caseGreen="#527469", panelGreen="#68877b", rubber="#30393a";
        // A rounded housing, separately molded grip, slide-on battery, steel chuck.
        part(o,x-.015,y+.156,z,.114,.067,.059,caseGreen);
        part(o,x-.061,y+.156,z,.051,.063,.058,caseGreen,0,0,"sphere");
        part(o,x-.010,y+.171,z-.029,.095,.025,.009,panelGreen);
        part(o,x-.019,y+.097,z,.038,.092,.038,rubber,0,-.20,"box");
        part(o,x+.002,y+.116,z-.006,.014,.013,.018,"#9d815e",0,0,"box");
        part(o,x-.024,y+.047,z,.092,.037,.061,rubber);
        part(o,x-.021,y+.064,z,.075,.015,.056,"#596469");
        part(o,x+.017,y+.051,z-.023,.014,.014,.012,panelGreen);
        for(let i=0;i<4;i++)part(o,x-.045+i*.011,y+.154,z-.032,.0035,.014,.004,rubber,0,-.20);
        const axisX=(a,b,r,c)=>rodOnBoard([x+a,y+.156,z],[x+b,y+.156,z],r,c);
        axisX(.040,.057,.0235,darkSteel);axisX(.057,.090,.018,rubber);
        axisX(.092,.101,.011,toolSteel);axisX(.100,.151,.004,grindSteel);
        for(const i of [.062,.068,.074,.080,.086])axisX(i,i+.002,.019,hookSteel);
        fork(x-.024,y+.025,z,.031);
      };
      // Use the real board holes and supporting hooks for every hanging tool.
      const addSmallWrench=(x,y,s)=>{
        const z=toolFront,pt=localPos(o,x,y+.302*s,z);
        drawMesh(toolMesh.wrench,modelMatrix(...pt,s,s,s,o.yaw,0,Math.PI),toolSteel,false);
        const ringPos=localPos(o,x,y+.277*s,z);
        drawMesh(toolMesh.ring,modelMatrix(...ringPos,s,s,s,o.yaw),grindSteel,false);
        hook(x,y+.2845*s,z);
      };
      // Upper-left horizontal mallet, top-mounted small open spanners,
      // central two vertical large wrenches and right-side insulated pliers.
      const hz=toolFront-.01;
      rodOnBoard([.275,1.682,hz],[.47,1.682,hz],.012,"#806f5b");
      part(o,.49,1.682,hz,.065,.090,.056,"#303437");
      fork(.38,1.672,hz,.031);
      addSmallWrench(.22,1.58,.52);
      addSmallWrench(.09,1.60,.46);
      addSmallWrench(-.04,1.60,.48);
      addWrench(.17,1.285);
      {
        const x=.035,y=1.285,z=toolFront,pt=localPos(o,x,y+.295,z);
        drawMesh(toolMesh.adjustable,modelMatrix(...pt,1,1,1,o.yaw,0,Math.PI),toolSteel,false);
        faceTool(toolMesh.ring,x,y+.268,z,grindSteel);
        const wheel=rackTurned("adjust-wheel",[[.76,-.5],[1,-.42],[1,-.28],[.85,-.22],[1,-.16],[1,-.04],[.85,.02],[1,.08],[1,.20],[.85,.26],[1,.32],[1,.42],[.76,.5]],20);
        rackMetal(o,wheel,x,y+.112,z-.009,.010,.023,grindSteel,0,Math.PI/2);
        hook(x,y+.275,z);
      }
      addPliers(-.40,1.395,"#d2b540");
      addPliers(-.25,1.39,"#b8533e");
      // A visible graduated row of smaller ring/open-end tools under the larger ones.
      for(let i=0;i<8;i++)addSmallWrench(.455-i*.106,1.095,.51-.023*i);
      addScrewdriver(-.46,1.075,"#2b6292");
      addScrewdriver(-.355,1.075,"#c44838");

      // Work surface accessories sit on the actual board, with 3D open grid baskets.
      const workY=levelDecks[2]+.020;
      const basket=(x,z,w,d,h)=>{
        const white="#e1e6e3",light="#cdd7d5";
        part(o,x,workY+.006,z,w,.012,d,light);
        for(const xx of [x-w/2+.006,x+w/2-.006]){
          for(let j=0;j<5;j++)part(o,xx,workY+h*.52,z-d*.4+j*d*.2,.009,h-.014,.010,white);
          for(let j=0;j<3;j++)part(o,xx,workY+.019+j*(h-.027)/2,z,.012,.009,d,white);
        }
        for(const zz of [z-d/2+.006,z+d/2-.006]){
          for(let j=0;j<6;j++)part(o,x-w*.4+j*w*.16,workY+h*.52,zz,.009,h-.014,.010,white);
          for(let j=0;j<3;j++)part(o,x,workY+.019+j*(h-.027)/2,zz,w,.009,.012,white);
        }
      };
      basket(.425,-.044,.184,.25,.083);
      basket(.212,-.044,.19,.25,.086);
      drawWoundRoll(o,.012,workY+.085,-.08,.085,.20,Math.PI/2,0,"#e7eae5");
      part(o,-.215,workY+.027,-.115,.16,.054,.116,"#343c40");
      part(o,-.215,workY+.047,-.169,.15,.010,.004,"#798083");
      part(o,-.215,workY+.043,-.173,.036,.009,.009,"#b1b6b6");
      for(const x of [-.271,-.159])part(o,x,workY+.030,-.171,.009,.037,.006,"#585f60");
      rodOnBoard([-.46,workY+.015,-.090],[-.29,workY+.015,-.090],.005,"#b2bdbd");
      rodOnBoard([-.46,workY+.018,-.140],[-.40,workY+.018,-.140],.012,"#2b5984");
      rodOnBoard([-.40,workY+.018,-.140],[-.27,workY+.018,-.140],.004,grindSteel);

      // Level 5 and 6: three storage cases per row. Overall depth is limited by the 434 mm clear rack depth.
      const topCaseDepth=Math.min(.414,innerD-.020);
      const addTopCase=(x,baseY,label,color,overallH)=>{
        const bodyH=overallH-.024; // lid thickness is included in the specified outside height
        const centerY=baseY+.008+bodyH/2;
        addCase(x,centerY,0,.30,bodyH,topCaseDepth,color,"#8d999c",overallH<.25?"closed":"open");
      };
      // The boxes sit directly on the deck; their outside heights include the lid and clear the next beam.
      [-.40,0,.40].forEach((x,i)=>
        addTopCase(x,1.825,["收纳箱6","收纳箱7","收纳箱8"][i],
          ["#116bad","#1776b7","#105a98"][i],.28));
      [-.40,0,.40].forEach((x,i)=>
        addTopCase(x,2.200,["低频箱1","低频箱2","预留箱"][i],
          ["#777f82","#82898b","#737c7e"][i],.23));

    }else{
      // Generic shelf fallback for user-added storage racks.
      addFrame([.12,.62,1.12,1.62,rackH-.08]);
      [.18,.68,1.18,1.68].forEach(y=>{if(y<rackH-.12)addDeck(y);});
    }
  }else if(o.type==="column")
  {
    const colH=room.h;
    part(o,0,colH/2,0,o.w,colH,o.d,"#71787c");
    part(o,0,.05,0,o.w*1.04,.10,o.d*1.04,"#61696d");
    part(o,0,colH-.04,0,o.w*1.08,.08,o.d*1.08,"#8e9699");
  }else if(o.type==="cabinet"){
    if(o.id==="bottom-left-cabinet"){
      const body="#c9cdca", topc="#d9d7ce", handle="#6b767a";
      part(o,0,o.h*.89,0,o.w*.98,.06,o.d*1.02,topc);
      part(o,0,o.h*.73,-o.d*.38,o.w*.96,.24,o.d*.18,"#d9ddd8");
      part(o,-o.w*.30,o.h*.34,0,o.w*.28,o.h*.68,o.d*.88,body);
      for(let i=0;i<3;i++){ const y=o.h*(0.13+i*0.17); part(o,-o.w*.30,y,o.d*.46,o.w*.23,o.h*.14,.03,"#dfe2dd"); part(o,-o.w*.30,y,o.d*.48,o.w*.07,.018,.018,handle);} 
      part(o,o.w*.30,o.h*.34,0,o.w*.28,o.h*.68,o.d*.88,body);
      for(let i=0;i<3;i++){ const y=o.h*(0.13+i*0.17); part(o,o.w*.30,y,o.d*.46,o.w*.23,o.h*.14,.03,"#dfe2dd"); part(o,o.w*.30,y,o.d*.48,o.w*.07,.018,.018,handle);} 
      part(o,0,o.h*.15,-o.d*.34,o.w*.28,o.h*.30,o.d*.18,"#e7eae4");
      for(const x of [-o.w*.12,o.w*.12])for(const z of [-o.d*.34,o.d*.34])part(o,x,o.h*.42,z,.035,o.h*.84,.035,"#8c9699");
      part(o,0,0.04,0,o.w*.94,.08,o.d*.92,"#8d9698");
    }else{
      const front=o.d/2;
      part(o,0,o.h/2,0,o.w,o.h,o.d,c);
      part(o,0,o.h*.52,front+.018,o.w*.92,o.h*.88,.035,"#d2d7d1");
      // Split front doors with recessed vertical pulls and visible hinge barrels.
      part(o,0,o.h*.52,front+.039,.010,o.h*.80,.010,"#7b8584");
      for(const x of [-o.w*.19,o.w*.19]){
        part(o,x,o.h*.52,front+.052,.018,o.h*.22,.018,"#4e5b60");
        part(o,x,o.h*.52,front+.064,.008,o.h*.16,.010,"#aeb8b8");
      }
      for(const y of [o.h*.22,o.h*.78])for(const x of [-o.w*.43,o.w*.43])
        part(o,x,y,front+.035,.018,.075,.022,"#657176",0,0,"cylinder");
      // Upper ventilation slots, equipment label and status indicators.
      for(let i=0;i<5;i++)part(o,-o.w*.25+i*o.w*.125,o.h*.88,front+.043,.065,.010,.010,"#788487");
      part(o,-o.w*.28,o.h*.27,front+.045,.16,.09,.012,"#aab4b2");
      part(o,-o.w*.28,o.h*.27,front+.054,.12,.055,.006,"#34434a");
      part(o,o.w*.36,o.h*.86,front+.05,.022,.022,.014,"#6eaa8d",0,0,"sphere");
      part(o,o.w*.36,o.h*.80,front+.05,.022,.022,.014,"#c99a4d",0,0,"sphere");
      part(o,0,.055,0,o.w*.94,.11,o.d*.94,"#465258");
      part(o,0,o.h-.035,0,o.w*1.02,.07,o.d*1.02,"#c5cbc6");
    }
  }else if(o.type==="electricCabinet"){
    const isBench=o.modelVariant==="control-bench";
    if(isBench){
      // V4: photo-led reconstruction of the hydraulic servo / proportional-valve test console.
      // Local +Z is the operator-facing side. The operator panel is one continuous inclined plane;
      // all meters, HMI, pushbutton modules and selector switches are positioned on that plane.
      const shell="#ddd8ca",shellMid="#d1cbbb",shellEdge="#bdb6a8";
      const panel="#f1ecdf",panelEdge="#b9b2a5",ivory="#eee9dc";
      const stainless="#96978f",stainlessLip="#737a75";
      const bezel="#30363a",screen="#59666d",screenGlass="#74838a";
      const handle="#667075",door="#e7e2d7",doorLine="#c9c2b6";
      const baseH=o.h*.44, topH=o.h*.60;
      const slope=-0.36; // upper edge recedes toward the rear, as in the side-view photograph
      const panelCenterY=baseH+topH*.47;
      const panelCenterZ=o.d*.105;
      const panelHeight=topH*.78;
      const panelZ=(y,offset=0)=>panelCenterZ+(y-panelCenterY)*Math.sin(slope)+offset;

      // Lower cabinet and plinth
      part(o,0,baseH*.50,0,o.w*.985,baseH,o.d*.80,shell);
      part(o,0,.035,0,o.w*.94,.070,o.d*.74,"#858b84");
      // Stainless work surface: slightly wider and deeper than the lower cabinet
      part(o,0,baseH+.030,o.d*.035,o.w*1.045,.060,o.d*.94,stainless);
      part(o,0,baseH+.010,o.d*.475,o.w*1.025,.018,o.d*.055,stainlessLip);
      // Three lower access doors and a shallow central drawer
      const lowerDoors=[[-o.w*.335,o.w*.245],[-o.w*.055,o.w*.265],[o.w*.285,o.w*.285]];
      lowerDoors.forEach(([x,w])=>{
        part(o,x,baseH*.39,o.d*.405,w,baseH*.74,.025,door);
        part(o,x,baseH*.39,o.d*.420,.010,baseH*.70,.006,doorLine);
        part(o,x+w*.34,baseH*.40,o.d*.430,.018,baseH*.15,.014,handle);
      });
      part(o,0,baseH*.77,o.d*.420,o.w*.43,.070,.026,door);
      part(o,0,baseH*.77,o.d*.438,o.w*.13,.016,.012,handle);
      // Lower-left ventilation / computer bay visible in the front view
      part(o,-o.w*.355,baseH*.25,o.d*.414,o.w*.205,baseH*.27,.018,"#777e7d");
      part(o,-o.w*.355,baseH*.25,o.d*.428,o.w*.165,baseH*.20,.010,"#394349");
      for(let k=0;k<7;k++)part(o,-o.w*.355,baseH*(.17+k*.025),o.d*.437,o.w*.13,.006,.006,"#87908e");

      // Upper enclosure: deep rear housing with a light, normally coloured top cover
      part(o,0,baseH+topH*.52,-o.d*.105,o.w*.98,topH*.60,o.d*.43,shellMid);
      part(o,0,baseH+topH*.835,-o.d*.105,o.w*1.015,.045,o.d*.47,ivory);
      // Side cheeks and front frame around the inclined operator surface
      for(const x of [-o.w*.485,o.w*.485]){
        part(o,x,baseH+topH*.52,-o.d*.095,.026,topH*.60,o.d*.43,shellEdge);
        part(o,x,panelCenterY,panelCenterZ,.026,panelHeight+.035,.075,shellEdge,slope,0);
      }
      // One continuous inclined face: bottom edge projects forward, top edge retreats backward
      part(o,0,panelCenterY,panelCenterZ,o.w*.925,panelHeight,.060,panel,slope,0);
      // Panel perimeter trim follows the same plane
      for(const y of [panelCenterY-panelHeight*.50,panelCenterY+panelHeight*.50]){
        part(o,0,y,panelZ(y,.040),o.w*.90,.012,.014,panelEdge,slope,0);
      }
      // Red title band and corner fasteners near the upper edge
      const titleY=baseH+topH*.835;
      part(o,-o.w*.075,titleY,panelZ(titleY,.043),o.w*.57,.030,.012,"#9e554e",slope,0);
      for(const x of [-o.w*.425,o.w*.425])part(o,x,titleY,panelZ(titleY,.052),.026,.026,.018,"#4a5052",0,0,"cylinder");

      // Central HMI screen, mounted flush to the inclined panel
      const screenY=baseH+topH*.475, screenX=-o.w*.015;
      part(o,screenX,screenY,panelZ(screenY,.050),o.w*.305,topH*.355,.030,bezel,slope,0);
      part(o,screenX,screenY,panelZ(screenY,.069),o.w*.258,topH*.300,.010,"#242d32",slope,0);
      part(o,screenX,screenY,panelZ(screenY,.076),o.w*.238,topH*.278,.006,screen,slope,0);
      part(o,screenX,screenY,panelZ(screenY,.080),o.w*.224,topH*.260,.003,screenGlass,slope,0);
      part(o,o.w*.118,screenY,panelZ(screenY,.083),.012,topH*.18,.010,"#6d95b2",slope,0);

      // Left digital meter bank: three columns by four rows, plus two dark blank windows
      for(let r=0;r<4;r++)for(let c=0;c<3;c++){
        const x=-o.w*.345+c*o.w*.112;
        const y=baseH+topH*(.225+r*.118);
        part(o,x,y,panelZ(y,.048),o.w*.078,topH*.075,.020,"#424a50",slope,0);
        part(o,x,y,panelZ(y,.062),o.w*.057,topH*.032,.008,"#526a7b",slope,0);
        part(o,x,y+topH*.046,panelZ(y+topH*.046,.050),o.w*.036,.009,.006,"#89867e",slope,0);
      }
      for(const y of [baseH+topH*.225,baseH+topH*.465]){
        part(o,-o.w*.445,y,panelZ(y,.050),o.w*.060,topH*.058,.018,"#15191c",slope,0);
      }

      // Right-side six modular control panels (two columns × three rows)
      const moduleXs=[o.w*.245,o.w*.405];
      const moduleYs=[baseH+topH*.635,baseH+topH*.435,baseH+topH*.235];
      moduleXs.forEach(x=>moduleYs.forEach((y,row)=>{
        part(o,x,y,panelZ(y,.047),o.w*.145,topH*.168,.018,"#f8f5ed",slope,0);
        if(row<2){
          const buttonRows=["#b84f4a","#279768","#d99b43"];
          for(let rr=0;rr<3;rr++)for(let cc=0;cc<2;cc++){
            const bx=x+(-.027+cc*.054)*o.w;
            const by=y+topH*(.043-rr*.043);
            part(o,bx,by,panelZ(by,.065),o.w*.014,topH*.029,o.w*.014,buttonRows[rr],slope,0,"cylinder");
            part(o,bx,by,panelZ(by,.074),o.w*.008,topH*.018,o.w*.008,buttonRows[rr],slope,0,"cylinder");
          }
        }else{
          for(let cc=0;cc<2;cc++){
            const bx=x+(-.027+cc*.054)*o.w;
            part(o,bx,y+topH*.030,panelZ(y+topH*.030,.066),o.w*.016,topH*.032,o.w*.016,"#d99b43",slope,0,"cylinder");
            part(o,bx,y-topH*.030,panelZ(y-topH*.030,.066),o.w*.017,topH*.036,o.w*.017,"#454b4e",slope,0,"cylinder");
          }
        }
      }));

      // Key switches and emergency stop along the lower-right part of the inclined face
      for(const x of [o.w*.035,o.w*.115]){
        const y=baseH+topH*.105;
        part(o,x,y,panelZ(y,.065),o.w*.024,topH*.050,o.w*.024,"#4b5356",slope,0,"cylinder");
        part(o,x,y+topH*.006,panelZ(y,.079),o.w*.010,topH*.030,o.w*.010,"#a7a99f",slope,0,"cylinder");
      }
      const stopY=baseH+topH*.105;
      part(o,o.w*.215,stopY,panelZ(stopY,.065),o.w*.040,topH*.065,o.w*.040,"#d1b33f",slope,0,"cylinder");
      part(o,o.w*.215,stopY+topH*.010,panelZ(stopY,.085),o.w*.027,topH*.044,o.w*.027,"#b13e39",slope,0,"cylinder");

      // Three-colour signal tower mounted on the top rear of the enclosure
      part(o,0,o.h+.045,-o.d*.105,.085,.075,.085,"#454b4d",0,0,"cylinder");
      part(o,0,o.h+.105,-o.d*.105,.070,.060,.070,"#b84b48",0,0,"cylinder");
      part(o,0,o.h+.165,-o.d*.105,.070,.060,.070,"#d89b42",0,0,"cylinder");
      part(o,0,o.h+.225,-o.d*.105,.070,.060,.070,"#4b9164",0,0,"cylinder");
      // Rear cable conduit, kept behind the console rather than across the operator face
      part(o,o.w*.445,baseH*.34,-o.d*.30,.026,baseH*.42,.026,"#252a2d",0,0,"cylinder");    }else{
      const f=o.d/2;
      part(o,0,o.h/2,0,o.w,o.h,o.d,"#bcc2bc");
      part(o,0,o.h*.50,f+.020,o.w*.92,o.h*.92,.032,"#dde0d8");
      part(o,0,o.h*.50,f+.043,.016,o.h*.88,.022,"#adb5b0");
      for(const x of [-o.w*.46,o.w*.46])part(o,x,o.h*.50,f+.042,.022,o.h*.90,.042,"#7f8b8d");
      for(const yy of [o.h*.76,o.h*.28]){ part(o,0,yy,f+.050,o.w*.26,o.h*.10,.016,"#c4cac5"); for(let k=0;k<5;k++)part(o,0,yy-o.h*.035+k*o.h*.017,f+.058,o.w*.20,.006,.012,"#6c777a"); }
      part(o,o.w*.16,o.h*.50,f+.070,.024,o.h*.20,.018,"#57656a");
      part(o,-o.w*.18,o.h*.85,f+.055,o.w*.20,o.h*.14,.016,"#e2c14b");
      part(o,-o.w*.18,o.h*.85,f+.067,o.w*.12,o.h*.08,.010,"#3f474b");
      for(const x of [-o.w*.30,o.w*.30])part(o,x,.045,0,o.w*.10,.09,o.d*.30,"#5d686b");
      part(o,0,o.h-.025,0,o.w*1.02,.05,o.d*1.02,"#efefe7");
    }
  }else if(o.type==="electricCabinetBlue"){
    const f=o.d/2; const blue="#145f9e",blueDark="#104a7b",glass="#8fb3c4";
    part(o,0,o.h/2,0,o.w,o.h,o.d,blue); part(o,0,o.h*.70,0,o.w*.91,o.h*.55,o.d*.88,"#243d4b"); part(o,0,o.h*.24,0,o.w*.94,o.h*.43,o.d*.91,blueDark);
    part(o,0,o.h*.985,0,o.w*1.02,.055,o.d*1.02,blue); part(o,0,o.h*.43,f+.018,o.w*.94,.045,.05,blue); part(o,0,o.h*.98,f+.018,o.w*.94,.045,.05,blue); part(o,-o.w*.47,o.h*.70,f+.018,.055,o.h*.54,.05,blue); part(o,o.w*.47,o.h*.70,f+.018,.055,o.h*.54,.05,blue);
    for(const x of [-o.w*.235,o.w*.235]){ part(o,x,o.h*.70,f+.045,o.w*.43,o.h*.49,.025,glass); part(o,x+o.w*.13,o.h*.70,f+.066,.018,o.h*.22,.025,"#d5e0e1"); }
    for(const y of [o.h*.55,o.h*.78])part(o,0,y,0,o.w*.82,.025,o.d*.72,"#b8c5c7");
    for(let i=0;i<3;i++)part(o,-o.w*.28+i*o.w*.28,o.h*.61,-o.d*.08,o.w*.20,.13,o.d*.30,["#1c70b4","#286fa8","#1b5f9b"][i]);
    part(o,0,o.h*.23,f+.025,o.w*.88,o.h*.38,.035,"#1768a9"); part(o,0,o.h*.23,f+.048,.018,o.h*.34,.025,"#0b3d68");
    for(const x of [-o.w*.16,o.w*.16])part(o,x,o.h*.23,f+.073,.025,o.h*.18,.025,"#c4d0d0"); for(const x of [-o.w*.36,o.w*.36])part(o,x,.05,0,.10,.10,o.d*.76,"#35434b");
    part(o,0,o.h*.47,f+.025,o.w*.84,.035,.035,"#d2d8d5");
  }else if(o.type==="doorStorage"){
    const f=o.d/2,blue="#1767a6",blueDark="#0f4e80",glass="#93b9c8";
    part(o,0,o.h*.22,0,o.w,o.h*.44,o.d,"#b9bfba"); part(o,0,o.h*.445,0,o.w*1.03,.07,o.d*1.04,"#e5e4dc");
    for(const x of [-o.w*.19,o.w*.19]){ part(o,x,o.h*.18,f+.020,o.w*.28,o.h*.28,.03, x<0?"#d4d7d1":"#1a6dad"); part(o,x,o.h*.05,f+.020,o.w*.28,o.h*.12,.03, x<0?"#d4d7d1":"#1a6dad"); part(o,x+o.w*.09,o.h*.14,f+.050,.018,o.h*.14,.018,"#5f6c71"); }
    for(let i=0;i<2;i++){ const x=-o.w*.18+i*o.w*.36; part(o,x,o.h*.39,f+.018,o.w*.28,o.h*.10,.03,"#d7dbd5"); part(o,x,o.h*.39,f+.048,o.w*.08,.018,.018,"#6c777a"); }
    const upperY=o.h*.72, upperH=o.h*.43; part(o,0,upperY,0,o.w*.96,upperH,o.d*.92,blueDark); part(o,0,upperY+upperH*.49,f+.018,o.w*.92,.035,.04,blue); part(o,0,upperY-upperH*.49,f+.018,o.w*.92,.035,.04,blue); for(const x of [-o.w*.47,o.w*.47])part(o,x,upperY,f+.018,.045,upperH,.045,blue); for(const x of [-o.w*.235,o.w*.235]){ part(o,x,upperY,f+.043,o.w*.43,upperH*.84,.025,glass); part(o,x+o.w*.13,upperY,f+.064,.018,upperH*.35,.022,"#d6e1e0"); }
    part(o,0,upperY-upperH*.12,0,o.w*.82,.025,o.d*.70,"#c3cecc"); for(let i=0;i<3;i++)part(o,-o.w*.28+i*o.w*.28,upperY-upperH*.30,-o.d*.08,o.w*.19,.13,o.d*.30,["#236fa8","#287ab5","#1c5e96"][i]); part(o,0,o.h-.025,0,o.w*1.02,.05,o.d*1.02,"#e7e6df");
  }else if(o.type==="instrumentPanel"){
    const f=o.d/2, shell="#d8d4c7", front="#ece9e0";
    part(o,0,o.h*.20,0,o.w*.92,o.h*.40,o.d*.92,shell); part(o,0,o.h*.40,-o.d*.12,o.w*.82,o.h*.12,o.d*.52,shell); part(o,0,o.h*.42,o.d*.10,o.w*.98,.05,o.d*.34,"#8d8e88");
    part(o,0,o.h*.82,-o.d*.03,o.w*.96,o.h*.36,o.d*.84,shell,0,-0.22); part(o,0,o.h*.82,f+.028,o.w*.90,o.h*.30,.040,front,0,-0.22);
    part(o,0,o.h*.80,f+.060,o.w*.30,o.h*.19,.022,"#2f3639",0,-0.22); part(o,0,o.h*.80,f+.074,o.w*.25,o.h*.15,.010,"#8aa1a8",0,-0.22);
    for(let r=0;r<4;r++)for(let c2=0;c2<3;c2++){ const x=-o.w*.28 + c2*o.w*.10, y=o.h*(0.68+r*0.07); part(o,x,y,f+.062,.070,.040,.018,"#404954",0,-0.22); part(o,x,y,f+.073,.048,.025,.008,"#738a95",0,-0.22);} 
    const cols=["#c35b53","#61a587","#d2ad5a"]; for(let r=0;r<4;r++)for(let c2=0;c2<3;c2++){ const x=o.w*.26 + c2*o.w*.085, y=o.h*(0.68+r*0.07); part(o,x,y,f+.062,.045,.045,.018,cols[(r+c2)%3],0,-0.22);} 
    for(let i=0;i<4;i++)part(o,o.w*.14+i*o.w*.10,o.h*.57,f+.062,.032,.040,.032,"#2f373b",Math.PI/2,0,"cylinder"); part(o,0,o.h*.99,f+.038,o.w*.68,.028,.022,"#b16a60",0,-0.22); for(let i=0;i<3;i++)part(o,0,o.h*(1.02+i*0.03),-o.d*.26,.065,.055,.065,["#c55c52","#dd9d48","#58a17d"][i],0,0,"cylinder");
    for(const x of [-o.w*.22,0,o.w*.22]){ part(o,x,o.h*.15,f+.020,o.w*.25,o.h*.22,.028,"#d9ddd8"); part(o,x+o.w*.07,o.h*.15,f+.048,.018,o.h*.10,.018,"#5c686e"); } part(o,0,o.h-.025,0,o.w*1.02,.05,o.d*1.02,"#eceae0");
  }else if(o.type==="computerDesk"){
    // Powder-coated frame, laminated worktop and a compact drawer pedestal.
    part(o,0,o.h-.045,0,o.w,.09,o.d,"#b8bfbb");
    part(o,0,o.h-.094,o.d*.02,o.w*.98,.018,o.d*.96,"#737f82");
    for(let x of [-o.w/2+.07,o.w/2-.07])for(let z of [-o.d/2+.07,o.d/2-.07]){
      part(o,x,(o.h-.09)/2,z,.055,o.h-.09,.055,"#69777b");
      part(o,x,.035,z,.075,.035,.075,"#3c474c");
    }
    part(o,o.w*.34,o.h*.43,-o.d*.08,o.w*.27,o.h*.82,o.d*.72,"#a6afac");
    part(o,o.w*.34,o.h*.44,o.d*.30,o.w*.22,.025,.025,"#59676b");
    for(let i=0;i<3;i++){
      const yy=o.h*(.25+i*.17);
      part(o,o.w*.34,yy,o.d*.285,o.w*.22,.012,.012,"#727d7f");
      part(o,o.w*.34,yy+.025,o.d*.302,.10,.018,.012,"#46545a");
    }
    // Monitor housing, inset dark display, stand, foot and status indicator.
    part(o,-.05,o.h+.25,-o.d*.20,.62,.40,.055,"#202a30");
    part(o,-.05,o.h+.25,-o.d*.168,.565,.345,.012,"#304b59");
    part(o,-.05,o.h+.25,-o.d*.159,.48,.265,.004,"#263d49");
    for(let i=0;i<4;i++)part(o,-.22+i*.105,o.h+.30,-o.d*.155,.075,.006,.003,"#6c8790");
    part(o,.235,o.h+.075,-o.d*.158,.012,.012,.008,"#79a99b",0,0,"sphere");
    part(o,-.05,o.h+.055,-o.d*.18,.065,.30,.065,"#707c80");
    part(o,-.05,o.h+.025,-o.d*.18,.29,.035,.18,"#59666b");
    // Keyboard with discrete keycaps and a separate mouse.
    part(o,-.02,o.h+.012,o.d*.20,.46,.025,.16,"#303b42");
    for(let row=0;row<3;row++)for(let col=0;col<10;col++)
      part(o,-.22+col*.044,o.h+.027,o.d*.145+row*.043,.030,.008,.026,"#aab3b5");
    part(o,.34,o.h+.025,o.d*.20,.072,.038,.105,"#414d53",0,0,"sphere");
    part(o,.34,o.h+.045,o.d*.20,.006,.008,.035,"#9ca9ac");
    // Desktop tower: front ventilation, power switch and lower feet.
    part(o,-o.w*.39,o.h*.37,-o.d*.05,.22,o.h*.72,.40,"#59686e");
    part(o,-o.w*.39,o.h*.55,o.d*.16,.17,.26,.012,"#37454b");
    for(let r=0;r<4;r++)for(let col=0;col<5;col++)
      part(o,-o.w*.39-.065+col*.032,o.h*.59-r*.045,o.d*.17,.010,.008,.006,"#9aa5a7");
    part(o,-o.w*.39,o.h*.36,o.d*.17,.035,.035,.012,"#79a99b",0,0,"sphere");
    // Cable tray and a restrained cable drop behind the desk.
    part(o,-.05,o.h-.16,-o.d*.28,.56,.045,.18,"#414d52");
    part(o,.48,o.h*.45,-o.d*.34,.018,.42,.018,"#242d32",0,0,"cylinder");
  }else if(o.type==="table"){
    part(o,0,o.h-.08,0,o.w,.16,o.d,top);
    for(let x of [-o.w/2+.09,o.w/2-.09])for(let z of [-o.d/2+.09,o.d/2-.09])part(o,x,(o.h-.16)/2,z,.075,o.h-.16,.075,metal);
    if(o.name.includes("操作"))part(o,0,o.h+.035,0,o.w*.55,.035,o.d*.65,"#d6d7d0");
  }else if(o.type==="chair"){
    const seatY=o.h*.46,frame="#59676e",cushion=c||"#303b46";
    // Seat pan and padded seat/backrest with a slight rearward recline.
    part(o,0,seatY,0,o.w*.84,.075,o.d*.78,"#252f36");
    part(o,0,seatY+.055,0,o.w*.88,.115,o.d*.84,cushion);
    part(o,0,seatY+.26,-o.d*.31,o.w*.78,o.h*.43,.095,"#26323a",-.12,0);
    part(o,0,seatY+.26,-o.d*.255,o.w*.68,o.h*.37,.050,cushion,-.12,0);
    part(o,0,seatY+.48,-o.d*.33,o.w*.36,.115,.075,cushion,-.12,0);
    // Armrest brackets and soft pads.
    for(const x of [-o.w*.34,o.w*.34]){
      part(o,x,seatY+.13,-o.d*.015,.035,.22,.035,frame);
      part(o,x,seatY+.255,-o.d*.015,.105,.035,.23,"#303b42");
    }
    // Gas lift, height-adjustment collar and five radial spokes.
    part(o,0,seatY*.48,0,.032,seatY*.88,.032,"#879396",0,0,"cylinder");
    part(o,0,.105,0,.075,.055,.075,"#3d494f",0,0,"cylinder");
    for(let i=0;i<5;i++){
      const a=i*Math.PI*2/5,dx=Math.cos(a)*.135,dz=Math.sin(a)*.135;
      part(o,dx,.075,dz,.245,.035,.048,frame,0,0,"box",a);
      part(o,Math.cos(a)*.245,.055,Math.sin(a)*.245,.070,.065,.070,"#222b30",0,0,"sphere");
    }
  }else if(o.type==="console"){
    part(o,0,o.h*.35,0,o.w,o.h*.7,o.d,c);
    part(o,0,o.h*.76,-o.d*.05,o.w*.9,.09,o.d*.86,"#d4d2c8",0,0,-.16);
    part(o,0,o.h*.82,-o.d*.05,o.w*.58,.38,.035,"#596a72",0,0,-.16);
    for(let i=0;i<4;i++)part(o,-o.w*.34+i*o.w*.22,o.h*.78,o.d*.3,.055,.055,.055,i%2?"#c75f51":"#69a58d");
    part(o,0,.08,0,o.w*.8,.12,o.d*.72,dark);
  }else if(o.type==="cart"){
    part(o,0,o.h*.8,0,o.w,.08,o.d,c);
    part(o,0,o.h*.42,0,o.w,.07,o.d,"#89989d");
    for(let x of [-o.w*.42,o.w*.42])for(let z of [-o.d*.38,o.d*.38])part(o,x,.09,z,.12,.12,.12,dark);
    for(let x of [-o.w*.43,o.w*.43])part(o,x,o.h*.45,-o.d*.4,.04,o.h*.85,.04,metal);
  }else if(o.type==="crate"){
    part(o,0,o.h/2,0,o.w,o.h,o.d,c);
    part(o,0,o.h+.012,0,o.w*.92,.025,o.d*.92,"#d0b084");
    for(let x of [-.2,0,.2])if(o.w>.5)part(o,x,o.h*.5,o.d/2+.01,.025,o.h*.72,.02,"#8e714e");
  }else if(o.type==="machine"){
    part(o,0,o.h/2,0,o.w,o.h,o.d,c);
    part(o,0,o.h*.68,o.d/2+.02,o.w*.72,o.h*.35,.035,"#4a5962");
    part(o,-o.w*.3,o.h*.7,o.d/2+.05,.07,.07,.05,"#d9a75e");
    part(o,o.w*.25,o.h*.7,o.d/2+.05,.07,.07,.05,"#67a78f");
  }else if(o.type==="pump"){
    renderPumpModel(o);
  }else if(o.type==="rig"){
    drawCADObject(o);
  }else if(o.type==="rig2"){
    part(o,0,.18,0,o.w,.36,o.d,"#727f83");
    for(let x of [-o.w*.42,o.w*.42])for(let z of [-o.d*.35,o.d*.35])part(o,x,o.h*.48,z,.13,o.h*.9,.13,"#aeb7b3");
    part(o,0,o.h*.88,0,o.w,.15,.18,"#b8bfba");
    part(o,0,o.h*.58,0,.55,.85,.55,"#89999a");
    part(o,0,o.h*.33,o.d*.43,o.w*.7,.14,.12,"#4e5d65");
    part(o,-o.w*.25,.52,0,.12,.68,.12,"#7b898d");
    part(o,o.w*.25,.52,0,.12,.68,.12,"#7b898d");
  }else if(o.type==="suspension"){
    // STEP assembly only. Deliberately do not render the legacy photo-based schematic as a fallback.
    if(suspensionCadModel)drawCADObject(o,suspensionCadModel);
  }else if(o.type==="crane"){
    part(o,0,room.h-.28,0,o.w,.18,o.d,c);
    part(o,-o.w/2+.18,room.h-.48,0,.22,.28,.34,"#27343a");
    part(o,o.w/2-.18,room.h-.48,0,.22,.28,.34,"#27343a");
  }
}
function drawRoomBox(x,y,z,w,h,d,color,yaw=0,rx=0,rz=0){
  const finish=color===ROOM_WALL_WHITE||color===ROOM_CEILING_WHITE||color===ROOM_FLOOR_BLUE;
  drawMesh(cube,modelMatrix(x,y,z,w,h,d,yaw,rx,rz),color,false,finish?"room-finish":"");
}


/* LABSPACE_DECOR_START */
/* Fixed display fixtures, 2026-12-29. These are visual attachments, not inventory locations.
 * R02 art is drawn locally; the honour corner uses only approved rectified source-image surfaces.
 * The R02 panel follows its parent rack; the wall exhibits follow the room corner. */
const labDecorArt = new Map();
const labDecorGLTextures = new WeakMap();
// Cropped RGBA pixels from the existing public assets/lab102-team-brand.png emblem.
const labDecorLogo=document.createElement("canvas");labDecorLogo.width=33;labDecorLogo.height=35;
const labDecorLogoData=Uint8ClampedArray.from(atob("///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////9/P/75uf/9tPT//LIyf/zy8v/+NnZ//7z8//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////54uL/5omK/9tiY//kgYP/76Om/+yzsv/tsK//7JeX/99scf/fYWT/8LKy//339//////////////////////////////////////////////////////////////////////////////////////////////////99vf/88nJ/+idnv/kkpP/9tza//77+v/69fP/14uL/+vf4P/crar/5bW3/+zc3f/uxcX/6q6u/+aLi//usa//+ODg///9/f////////////////////////////////////////////////////////////////////////////zx8f/ol5n/7raz/+Ooqv/jy8z//f38//3//f/+/Pr/0nFx/+jc2//Xvr7/4ZmX/+Oppf/kqan/68C+/+C6t//xzcv/6JiZ//G8u////////////////////////////////////////////////////////////////////v7/++rq/+F2df/ltLL/57O1/+3AwP/rv77/49fY//rx8P/14eP/47e3/+Opqf/hqar/6cbH/+GpqP/y3dv/5rGy/+nJyf/sxsD/2qem/+aRkP/qn53//vn5///////////////////////////////////////////////////////33d3/6JGR/+/Jyv/ms7D/5q6w/+S1tP/dqqr/6r6+/+Oho//jfH3/63Nz//J0dP/wdHT/53R2/+GGh//ms7P/4re2//DV1//Uf3r/48fF/+3My//jnp7/66qq//78/f////////////////////////////////////////////76+v/nl5b/6sTA/9h4c//quLf/5cLC/9uhoP/ptbL/5lpd//QeHv/7Dw3//AUF//wDAv/8AwP//AgI//oTFP/tKyf/646N/9yioP/fsbH/4LO0/9dmZv/blpf/56Si/++3tf////////////////////////////////////////7+/+qiov/pr6z/3ZGS/9uQkP/doZ7/2p6h/+2Ulf/vJyr//AUC//0CAv/8AgH//gEB//4BAf/+AQH//wEB//4BAv/9AgL/9gkH/+5eW//ioqH/3qmq/9Z9fv/rxsP/8NjX/955df/119f/////////////////////////////////9dHR/+WLiP/lubj/68zM/+Cnpv/hra//5n58//AaGv/4Bgb/+gQE//oEBf/6BAT/+gQE//sDA//5BAP/+gQD//oFA//6BQP/+wUE//gGB//tOjz/4pya/96vr//csLH/2Jyc//fn5P/llpT//PT0/////////////////////////f3/5YmG//rx8P/Sl5X/2aei/9yvrv/ihob/5j0///bOy//1zsz/9c3P//TMzf/zzcv/87y8/+5ZV//vs7X/78DE//DAwP/vv73/77y7/+65uP/uo6H/6VBO/9aOjP/nxsT/7sHB/8pucP/st7L/9M/N///////////////////////33Nv/7a6r/+rd3v/u397/3a+u/9yYlf/yPz7/8B0c/+xvbP/tb2//7m5t/+5ubP/tbmr/7mVl/+82Nv/oenj/9ujo//7+/v///v///v3+/+uysP/kg37/7ExK/++Ojf/UlpX/46up//fk5f/jtbP/7rCu///////////////////////2zM3/6Kqr/9uBgv/gsrH/0pqZ/+2Yl//5CAr/8kE///nBwP/5wsL/+8HC//rBwf/5wb//966s/+xKSv/2tLP/34qK//rm5f/++vn/77q6/+6wsf/mj5D/6Wdk/+wjJP/pvrz/2aCg/9d6ef/fpqj/5YqJ///////////////////////utLL/783M//ry8//x0tD/4K6s/+lCQf/+AwH/8UpL//bf3v/46uj//v7+//z19P/34+T/9MvL/+hdW//77ez/5kdH//AoLP/uNjn/7R8g//fBwf/rrrD/62Fe//UhHv/mhYD/5L28//36+f/15uj/55WS//zv7v/////////////////soJ7/6Kyt/+KYmf/nwsH/68bH//AODP//AwH/7ycn/+qop//knJn///7+//C9u//lkJH/6qCi/+lKSf/42df/9s/N//jDxP/4w8X/98TC//rn5v/tgIH/+AcF//wFBP/pS0n/6cTC/+Wrq//nqKn/7a2s//O/vf/////////////////tlJP//fT0//3z8//tysf/6rCu//gGAv/+AwH/7jIw//729v/prar//v7+//CysP/zvLr//OXm//ArKv/0Gx3/63p9//LGxv/319f/7qWl/+lCR//5DAr//gQB//wDAf/yNDf/6bm4//bp6f/06en/8MbH/+ufm//////////////////pi4j//O7u//ne3//z1dL/7aWi//oFAv/+AwH/7jMx//729v/nrKj//v7+//CysP/zvLr/+efn/+lYV//0XWD/8l9d/+1gYP/rYWD/715e//NcXf/zUlL/+Q0K//4BAv/1NTX/6rm3//vt7f/61dX/99HQ/+mUkf/////////////////slZT/84uL//I7Pf/twr//67az//YHBv/+AwL/7jIz//729P/nrKj//v7+//CysP/zu7r/9+jn/+iopP/14N//7ISD//Cpqv/x29n/7Ht7/++srv/85uX/8xwa//4BAf/yOzv/8MrH/+6jpP/yRkX/8rKx/+6mof/////////////////toKD/9sfH//KjpP/14eD/8szK//ANC//+AwL/7jI0//729P/nq6f//v7+//Cyr//zu7r/9+jn/+eopP/ux8n/9RIQ//FbWP/tvL//9REO//Bsaf/85+b/9B0a//4CAf/yXFr/8tPT//729v/5zc3/8be3//XEwf/////////////////zvLr/+Nzb///////9+fn/5bW0//FWVv/+BAL/7jMx//729v/oqqf//v7+//Cyr//zu7r/9+jn/+inpf/26un/76Sj//LBwP/14+b/8Kem//LJx//85uf/9B0a//wDBf/woKD/8dfX////////////6ZmX//zx8f/////////////////0zcv/9MvJ////////////57e2//i4tv/5DAj/7jIx//729v/nq6f//v7+//Cyr//zu7r/9+fn/+enpf/ty8r/8iIi//BlZf/vvLz/9CMi/+93df/85uj/8x8c//UvMP/x0M7/9ubm///////++fn/6JOQ///////////////////////54uL/7q+w/////////////ff4/+Wipv/0T0//7TMy//719v/nq6b//v7+//Cyr//0vLv/+Ofl/+WLh//y1tX/7i8s//BWVv/vtbX/8xwa//KUkf/3xsT/8SAd//Snpf/ot7P///7+///////429r/8Lm2///////////////////////++/z/6puc//vv7/////////////LV1v/qmpn/5kI9//bBv//nmJL//v39//Cxrv/vmJX/9be3/+swLf/yfHz/9srN//XCw//14eH/9by8//Gsq//vLjL/9WZl/+eurv/67+7////////////wuLf/99fX////////////////////////////++fn/+N5c/////////////78/P/ovL3/8bO0/+0WFv/zKyr/8HN3//FPU//3DAz/+wcH//4EA//+BQT/7ico/++EhP/znp3/61RS//cNC//xQEH/7Li5//jp6f/////////////8/P/njYz///39/////////////////////////////////++urf/zwsH///7+//36+v/uzs//4a2q/+uZmP/yQUX/+QkI//0FA//9BAH//gIB//8DAf//AwH//gIC//0DBP/7BQb/+R8e//FrZv/ssrH/67m6///9/f///////fT0/+aKh//54N7////////////////////////////////////////7+//tpKP/+N7e/+egov/ciIf/2JmZ/+rDw//cmZn/9Z6d//BEQf/3Dgv//QUD//4EAv/+BAL/+gYE//kjIP/4dHP/866u/+q3tf/ot7f/5KKj//v19f/++/v/7qWn//XOzv/////////////////////////////////////////////////86+v/64mH/+y4uP/ZmJj/7M7Q//7+/f/04OH/1JCR/+i0tf/419j/97S1//agoP/1pKL/98bF//bU1f/mq63/7srJ//77+//8+Pj/5bGx/+aws//yvr7/8bK0///+/v//////////////////////////////////////////////////////++rq/+uUkv/jhIX/9Obn//nv8P/ntrf/5bKz//nt7f/x1Nb/89LS//POzv/yzM3/89TW//fj5P/67+//6rS0//rx8f//////9+Hi/+KOjv/wtrb//vn5//////////////////////////////////////////////////////////////////739//wr67/54qG//Xa2v/ptbf/3piX/+3Z2f/u0dL/+Ojo/+jFxv/oxcX/8dna/+nGx//tubj/5p6d//fk5f/419n/54eI//ng4P///v3/////////////////////////////////////////////////////////////////////////////////+eDf/+qRk//ytbb/6aan//LW1//rzMr/+/Pz//HZ2v/u1db/7tbW/+i8vf/33Nz/8Ly8/+yfnv/uo6X//fX1//////////////////////////////////////////////////////////////////////////////////////////////////76+v/53Nz/9MLB//Gxsv/unaD/7JWV/+6dnP/tmZj/7ZaX/++mqP/yu7z/9czM//zt7f//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////"),c=>c.charCodeAt(0));
labDecorLogo.getContext("2d").putImageData(new ImageData(labDecorLogoData,33,35),0,0);
let labDecorQuad=null,labDecorProgram=null;
function decorCanvas(key,w,h,paint){
  if(labDecorArt.has(key))return labDecorArt.get(key);
  const c=document.createElement("canvas");c.width=w;c.height=h;const x=c.getContext("2d");
  paint(x,w,h);labDecorArt.set(key,c);return c;
}
function decorText(ctx,s,x,y,size,color="#24364b",weight=600,align="center"){
  ctx.font=weight+" "+size+"px 'Microsoft YaHei','PingFang SC','Noto Sans CJK SC',sans-serif";
  ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline="middle";ctx.fillText(s,x,y);
}
function decorRect(ctx,x,y,w,h,color,stroke=null,lw=1){
  ctx.fillStyle=color;ctx.fillRect(x,y,w,h);
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw;ctx.strokeRect(x+lw/2,y+lw/2,w-lw,h-lw);}
}
function rackInfoArt(){
  return decorCanvas("rack-info",500,1600,(g,w,h)=>{
    const blue="#174caa",white="#f8fafc",black="#202734";
    decorRect(g,0,0,w,h,blue);decorRect(g,0,0,w,125,white);
    g.fillStyle=blue;g.beginPath();g.moveTo(175,0);g.lineTo(w,0);g.lineTo(w,125);g.lineTo(112,125);g.closePath();g.fill();
    if(labDecorLogo.width>0)g.drawImage(labDecorLogo,18,10,104,110);
    else {g.fillStyle="#b4242d";g.beginPath();g.arc(67,61,48,0,Math.PI*2);g.fill();decorText(g,"福",67,61,63,"white",700);}
    decorText(g,"102实验室",328,65,52,white,700);
    decorRect(g,0,125,w,6,white);
    const xl=23,xr=174,lw=125,rw=303,head=54,y0=148;
    decorRect(g,xl,y0,lw,head,white);decorRect(g,xr,y0,rw,head,white);
    decorText(g,"层数",xl+lw/2,y0+head/2,31,black,700);
    decorText(g,"物料信息",xr+rw/2,y0+head/2,32,black,700);
    const labels=["六","五","四","三","二","一"],gap=9,row=214;
    for(let i=0;i<6;i++){
      const y=y0+head+gap+i*(row+gap);
      decorRect(g,xl,y,lw,row,white);decorRect(g,xr,y,rw,row,white);
      for(const [j,q] of ["第",labels[i],"层"].entries())decorText(g,q,xl+lw/2,y+row/2+(j-1)*52,44,black,700);
      // The half-round thumb cutouts are shown on the right edge of each blank information pocket.
      g.fillStyle=blue;g.beginPath();g.arc(xr+rw,y+row/2,12,0,Math.PI*2);g.fill();
    }
    decorText(g,"志存高远 · 脚踏实地 · 挺膺担当",250,1572,24,white,600);
    for(const x of [8,w-8])for(const y of [10,h-10]){
      g.fillStyle="#212b35";g.beginPath();g.arc(x,y,4.1,0,Math.PI*2);g.fill();
      g.strokeStyle="#c4c9cd";g.lineWidth=1.2;g.stroke();
    }
  });
}
/* Exact source-image surfaces, individually rectified and packed in the approved public atlas.
 * No whole-room photo is used as a texture. The surrounding wall, shelf and frame geometry stays unchanged.
 * A local Blob URL is used so the same atlas works from file: and GitHub Pages. */
const labHonourAtlas=window.LABSPACE_HONOUR_ATLAS;
const labHonourPhoto=new Image();
if(labHonourAtlas?.webp){
  const bytes=Uint8Array.from(atob(labHonourAtlas.webp),ch=>ch.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:"image/webp"}));
  labHonourPhoto.addEventListener("load",()=>URL.revokeObjectURL(url),{once:true});
  labHonourPhoto.addEventListener("error",()=>{URL.revokeObjectURL(url);console.warn("Honour display texture unavailable; preserving the physical display geometry.");},{once:true});
  labHonourPhoto.src=url;
}
function honourPhotoArt(key){
  const area=labHonourAtlas?.rects?.[key];
  if(!area||!labHonourPhoto.complete||!labHonourPhoto.naturalWidth)return null;
  const [x,y,w,h]=area;
  return decorCanvas("honour-original-"+key,w,h,g=>g.drawImage(labHonourPhoto,x,y,w,h,0,0,w,h));
}
function plaqueArt(i){return honourPhotoArt("plaque-"+i);}
function certificateArt(i){return honourPhotoArt("certificate-"+i);}
function teamWallArt(){return honourPhotoArt("team-wall");}
function honourTitleArt(){
  const title=honourPhotoArt("honour-title");if(!title)return null;
  // Lay out the original lettering at the left above the certificate row, as in the reference photo.
  return decorCanvas("honour-title-placement",780,180,g=>g.drawImage(title,12,34,430,112));
}
function warmLightArt(){
  return decorCanvas("warm-light",256,128,(g,w,h)=>{
    const grad=g.createLinearGradient(0,0,0,h);grad.addColorStop(0,"rgba(255,209,124,0.56)");grad.addColorStop(.35,"rgba(255,199,104,0.23)");grad.addColorStop(1,"rgba(255,198,110,0)");
    g.fillStyle=grad;g.fillRect(0,0,w,h);
  });
}
function drawDecorSurface(art,x,y,z,w,h,yaw=0,alpha=false,kind=""){
  if(!art)return;
  const mat=modelMatrix(x,y,z,w,h,1,yaw);
  if(realisticRendering&&window.__LABSPACE_THREE_BRIDGE__?.addSurface){
    window.__LABSPACE_THREE_BRIDGE__.addSurface(art,mat,alpha,kind);return;
  }
  if(!labDecorProgram){
    labDecorProgram=program(
      "attribute vec3 aPosition; attribute vec2 aUV; uniform mat4 uMVP; varying vec2 vUV; void main(){gl_Position=uMVP*vec4(aPosition,1.);vUV=aUV;}",
      "precision mediump float; uniform sampler2D uMap; varying vec2 vUV; void main(){vec4 c=texture2D(uMap,vUV);if(c.a<.012)discard;gl_FragColor=c;}"
    );
    labDecorQuad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,labDecorQuad);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-.5,-.5,0,0,0,.5,-.5,0,1,0,.5,.5,0,1,1,-.5,-.5,0,0,0,.5,.5,0,1,1,-.5,.5,0,0,1]),gl.STATIC_DRAW);
  }
  let tex=labDecorGLTextures.get(art);
  if(!tex){
    tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,art);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    labDecorGLTextures.set(art,tex);
  }
  gl.useProgram(labDecorProgram);gl.bindBuffer(gl.ARRAY_BUFFER,labDecorQuad);
  const p=gl.getAttribLocation(labDecorProgram,"aPosition"),u=gl.getAttribLocation(labDecorProgram,"aUV");
  gl.enableVertexAttribArray(p);gl.vertexAttribPointer(p,3,gl.FLOAT,false,20,0);
  gl.enableVertexAttribArray(u);gl.vertexAttribPointer(u,2,gl.FLOAT,false,20,12);
  gl.uniformMatrix4fv(gl.getUniformLocation(labDecorProgram,"uMVP"),false,mul(vp,mat));
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(gl.getUniformLocation(labDecorProgram,"uMap"),0);
  gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);
  if(alpha){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);}
  gl.drawArrays(gl.TRIANGLES,0,6);
  if(alpha){gl.depthMask(true);gl.disable(gl.BLEND);}gl.disable(gl.CULL_FACE);
}
function drawRackInfoFixture(o){
  // Local -X is the outer end toward the door/corner (positive plan Z for the original R02).
  const midY=Math.max(.815,o.h-.035-.8),end=-o.w/2-.007;
  part(o,end,midY,0,.008,1.6,.5,"#174caa");
  const point=localPos(o,end-.0048,midY,0);
  drawDecorSurface(rackInfoArt(),...point,.5,1.6,(o.yaw||0)-Math.PI/2);
  for(const y of [midY-.785,midY+.785])for(const dz of [-.238,.238]){
    part(o,end+.003,y,dz,.016,.012,.019,"#263139");
  }
}
function drawHonourCorner(){
  if(activeZoneFocus&&activeZoneFocus!=="test")return;
  // The user-marked corner is the doorway wall (-X) meeting the far wall (-Z).
  // Flush wall fixtures occupy no floor area and do not change collision, shelf or equipment IDs.
  const X=-room.w/2+.070,Z=-room.d/2+.070,mx=X+.855,W=1.56;
  for(const sy of [.65,1.91]){
    drawRoomBox(mx,sy,Z+.095,W,.043,.18,"#765238");
    drawRoomBox(mx,sy+.023,Z+.095,W,.008,.18,"#9c7954");
    drawRoomBox(mx,sy-.026,Z+.143,W-.10,.011,.018,"#ffe1a5");
    drawDecorSurface(warmLightArt(),mx,sy-.16,Z+.004,W-.08,.26,0,true);
    for(let i=0;i<6;i++){
      const px=mx+(i-2.5)*.250,cy=sy+.026+.176;
      drawRoomBox(px,cy,Z+.073,.230,.352,.032,"#25282b");
      drawRoomBox(px,cy,Z+.091,.212,.329,.008,"#c9bda3");
      drawDecorSurface(certificateArt(i+(sy>1?6:0)),px,cy,Z+.096,.207,.324);
    }
  }
  drawRoomBox(mx,1.465,Z+.023,W-.045,.740,.026,"#c6ddeb");
  drawDecorSurface(teamWallArt(),mx,1.465,Z+.037,W-.065,.727);
  drawDecorSurface(honourTitleArt(),mx,2.54,Z+.033,1.30,.302,0,true);
  // Match the original cutaway: plaques disappear only when their hosting doorway wall is hidden.
  if(walkMode||Math.sin(camera.yaw)>=-.20){
    const pz=Z+.72;
    for(let i=0;i<4;i++){
      const py=2.23-i*.49;
      drawRoomBox(X+.016,py,pz,.028,.407,1.17,"#c6a45b");
      drawDecorSurface(plaqueArt(i),X+.031,py,pz,1.151,.391,Math.PI/2);
    }
  }
}

/* LABSPACE_DECOR_END */
// Illustrative openings follow the current public room dimensions.
function originalLeftDoors(){return [{c:-2.55,w:1.40},{c:3.58,w:1.40}];}

function getStorageWallElevationGeometry(){
  const column=objects.find(o=>o.id==="left-wall-fixed-column");
  const columnWorld=column?roomToWorld(column.x,column.z):[-room.w/2,room.d/2-4.535683041390068];
  const columnCenterZ=columnWorld[1];
  const drawingOriginZ=columnCenterZ+2.495;
  const width=4.59,height=2.66;
  return {width,height,centerZ:drawingOriginZ-width/2,highZ:drawingOriginZ,lowZ:drawingOriginZ-width};
}
function drawLeftWallWithStorageBay(wallH,doorHeight,wallColor){
  const wallX=-room.w/2,doors=originalLeftDoors();
  const first=doors[0],last=doors[1];
  const firstStart=first.c-first.w/2,firstEnd=first.c+first.w/2;
  const lastStart=last.c-last.w/2,lastEnd=last.c+last.w/2;
  const bay=getStorageWallElevationGeometry();

  // Wall returns outside the two door openings remain at the room's original 4.20 m height.
  if(firstStart>-room.d/2)
    drawRoomBox(wallX,wallH/2,(-room.d/2+firstStart)/2,.14,wallH,firstStart+room.d/2,wallColor);
  if(wallH-doorHeight>.001)
    drawRoomBox(wallX,(wallH+doorHeight)/2,first.c,.14,wallH-doorHeight,first.w,wallColor);

  // Original storage-wall panel envelope.
  drawRoomBox(wallX,bay.height/2,bay.centerZ,.14,bay.height,bay.width,wallColor);

  // Short end returns bridge the measured panel to the existing door jambs.
  if(bay.lowZ>firstEnd+.001)
    drawRoomBox(wallX,bay.height/2,(firstEnd+bay.lowZ)/2,.14,bay.height,bay.lowZ-firstEnd,wallColor);
  if(bay.highZ<lastStart-.001)
    drawRoomBox(wallX,bay.height/2,(bay.highZ+lastStart)/2,.14,bay.height,lastStart-bay.highZ,wallColor);

  // Restore the upper wall above the storage bay.
  // The 459 × 266 cm dimension describes the storage-wall elevation zone,
  // not the full room wall height. Continue the wall from 266 cm to the
  // room's original 420 cm height, between the two existing door openings.
  const upperWallHeight=Math.max(0,wallH-bay.height);
  if(upperWallHeight>.001 && lastStart>firstEnd+.001)
    drawRoomBox(
      wallX,
      bay.height+upperWallHeight/2,
      (firstEnd+lastStart)/2,
      .14,
      upperWallHeight,
      lastStart-firstEnd,
      wallColor
    );

  if(wallH-doorHeight>.001)
    drawRoomBox(wallX,(wallH+doorHeight)/2,last.c,.14,wallH-doorHeight,last.w,wallColor);
  if(lastEnd<room.d/2)
    drawRoomBox(wallX,wallH/2,(lastEnd+room.d/2)/2,.14,wallH,room.d/2-lastEnd,wallColor);
}
function drawStorageWallFixtures(){
  // The door-side cutaway hides the left wall; hide its attached fixtures as well.
  if(!walkMode && Math.sin(camera.yaw)<-.20)return;

  const bay=getStorageWallElevationGeometry();
  const drawingOriginZ=bay.highZ;

  const wallThickness=.14;
  const wallInnerFaceX=-room.w/2+wallThickness/2;
  const blockDepth=.045;
  const blockCenterX=wallInnerFaceX+blockDepth/2;

  // Box positions in the original renderer: horizontal and vertical offsets in cm.
  // Horizontal direction is reversed in world Z because this elevation faces the room.
  const fixtures=[
    // Larger solid wall fixtures.
    {x:76,   y:152.5, w:57,   h:43.5, color:"#5d8190"},
    {x:157,  y:150,   w:44,   h:49.5, color:"#55798a"},
    {x:307.3,y:147.8, w:42.2, h:26,   color:"#64868e"},
    // Smaller solid wall fixtures.
    {x:34,   y:150,   w:14,   h:18,   color:"#c18e4e"},
    {x:6.7,  y:129.5, w:9.1,  h:9.1,  color:"#d0a45c"},
    {x:23.3, y:126,   w:44.2, h:14,   color:"#bd9256"},
    {x:405,  y:125.7, w:20.2, h:14,  color:"#c99b55"},
    {x:432.3,y:128.2, w:9,    h:8.5,  color:"#b98549"}
  ];

  for(const f of fixtures){
    const z=drawingOriginZ-(f.x+f.w/2)/100;
    const y=(f.y+f.h/2)/100;
    drawRoomBox(blockCenterX,y,z,blockDepth,f.h/100,f.w/100,f.color);
  }
}

/* LABSPACE_WINDOW_START */
const ROOM_WALL_WHITE="#f6f7f7",ROOM_CEILING_WHITE="#ffffff",ROOM_FLOOR_BLUE="#b6d3e6";
const WINDOW_FRAME="#68757b",WINDOW_GLAZING="#f8fcff";
function pumpWindowPlan(d,h){
  // Photo-led inverted-U opening on the +X wall. Dimensions are visual proportions, not a site survey.
  // The top band connects two narrow descending wings; the central wall and the sill below remain opaque.
  const E=d*.463,C=d*.293,leg=E-C,headerLow=h*.728,headerHigh=h*.927,wingLow=h*.27;
  const smallZ=d*.030,smallW=d*.070,smallLow=h*.292,smallHigh=h*.447;
  const A=smallZ-smallW/2,B=smallZ+smallW/2;
  const outer=Math.min(.055,d*.008,h*.015),inner=Math.min(.043,d*.006,h*.012),seam=outer*.60;
  const walls=[],frames=[],panes=[],openings=[];
  const pushRect=(list,z0,z1,y0,y1,group)=>{
    if(z1-z0<=1e-8||y1-y0<=1e-8)return;
    list.push({z:(z0+z1)/2,y:(y0+y1)/2,w:z1-z0,h:y1-y0,group});
  };
  function wall(z0,z1,y0,y1,g="wall"){pushRect(walls,z0,z1,y0,y1,g);}
  function grid(group,xs,ys,bottom=outer,top=outer){
    const zl=xs[0],zr=xs[xs.length-1],yl=ys[0],yr=ys[ys.length-1];
    pushRect(openings,zl,zr,yl,yr,group);
    const x0=i=>xs[i]+(i===0?outer:inner/2),x1=i=>xs[i+1]-(i+1===xs.length-1?outer:inner/2);
    const y0=i=>ys[i]+(i===0?bottom:inner/2),y1=i=>ys[i+1]-(i+1===ys.length-1?top:inner/2);
    // Full-width horizontal rails; vertical sections fit between them, so no overlapping coplanar boxes.
    pushRect(frames,zl,zr,yl,yl+bottom,group);
    pushRect(frames,zl,zr,yr-top,yr,group);
    for(let r=1;r<ys.length-1;r++)pushRect(frames,zl,zr,ys[r]-inner/2,ys[r]+inner/2,group);
    for(let r=0;r<ys.length-1;r++){
      pushRect(frames,zl,zl+outer,y0(r),y1(r),group);
      pushRect(frames,zr-outer,zr,y0(r),y1(r),group);
      for(let c=1;c<xs.length-1;c++)pushRect(frames,xs[c]-inner/2,xs[c]+inner/2,y0(r),y1(r),group);
      for(let c=0;c<xs.length-1;c++)pushRect(panes,x0(c),x1(c),y0(r),y1(r),group);
    }
  }
  wall(-d/2,-E,0,h,"left-jamb");wall(E,d/2,0,h,"right-jamb");
  wall(-E,E,headerHigh,h,"lintel");wall(-E,E,0,wingLow,"sill");
  // Split the opaque central span around the one small independent, double-leaf window.
  wall(-C,A,wingLow,headerLow,"centre-left");wall(B,C,wingLow,headerLow,"centre-right");
  wall(A,B,wingLow,smallLow,"centre-below-small");wall(A,B,smallHigh,headerLow,"centre-above-small");
  const xs=[-E,-E+leg/2,-C];for(let k=1;k<=6;k++)xs.push(-C+2*C*k/6);xs.push(C+leg/2,E);
  grid("header",xs,[headerLow,headerHigh],seam,outer);
  const ys=[wingLow,(wingLow+headerLow)/2,headerLow];
  grid("left-wing",[-E,-E+leg/2,-C],ys,outer,seam);
  grid("right-wing",[C,C+leg/2,E],ys,outer,seam);
  grid("small",[A,smallZ,B],[smallLow,smallHigh]);
  const area=arr=>arr.reduce((sum,r)=>sum+r.w*r.h,0);
  return {walls,frames,panes,openings,wallArea:d*h,glassArea:area(panes),frameArea:area(frames),solidArea:area(walls),
    headerLow,headerHigh,wingLow,centralHalf:C,smallZ,smallW,smallLow,smallHigh};
}
function pumpWindowVisible(){
  // Retain the original near-wall cutaway in overhead/side views; walk mode always has a complete envelope.
  return walkMode||(camera.pitch<1.35&&viewMode!=="top"&&Math.sin(camera.yaw)<.20);
}
function outdoorDaylightArt(){
  return decorCanvas("window-daylight-distant",1600,640,(g,w,h)=>{
    // Illustrative daylight, with the horizon at ground level on a distant world-space plane.
    const sky=g.createLinearGradient(0,0,0,h);
    sky.addColorStop(0,"#a7cde7");sky.addColorStop(.60,"#d3e8f3");sky.addColorStop(.77,"#eef4f1");sky.addColorStop(1,"#c4d1b5");
    g.fillStyle=sky;g.fillRect(0,0,w,h);
    for(const [x,y,rx,ry] of [[.17,.20,.22,.095],[.68,.15,.24,.12],[.94,.37,.20,.07]]){
      g.save();g.translate(x*w,y*h);g.scale(rx*w,ry*h);
      const cloud=g.createRadialGradient(0,0,0,0,0,1);cloud.addColorStop(0,"rgba(255,255,255,.35)");cloud.addColorStop(1,"rgba(255,255,255,0)");
      g.fillStyle=cloud;g.fillRect(-1,-1,2,2);g.restore();
    }
    for(const [base,color,amp] of [[.72,"#b6c8b0",.022],[.77,"#abbda4",.013]]){
      g.fillStyle=color;g.beginPath();g.moveTo(0,h*base);
      for(let i=0;i<=110;i++){const x=w*i/110,y=h*(base+amp*Math.sin(i*.17)+amp*.45*Math.cos(i*.41));g.lineTo(x,y);}
      g.lineTo(w,h);g.lineTo(0,h);g.closePath();g.fill();
    }
  });
}
function outdoorTreeArt(seed){
  return decorCanvas("window-tree-v1-"+seed,512,640,(g,w,h)=>{
    let state=seed>>>0;
    const rand=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296;};
    const range=(a,b)=>a+(b-a)*rand();
    const pick=list=>list[Math.floor(rand()*list.length)];
    const cx=w*(.48+range(-.045,.045)),base=h-7,top=range(90,137),bend=range(-20,20);
    const bark=["#736757","#8c806a","#9a8a72"];
    function branch(x1,y1,x2,y2,r1,r2,color){
      const dx=x2-x1,dy=y2-y1,L=Math.hypot(dx,dy)||1,nx=-dy/L,ny=dx/L;
      g.fillStyle=color;g.beginPath();g.moveTo(x1+nx*r1,y1+ny*r1);g.lineTo(x2+nx*r2,y2+ny*r2);g.lineTo(x2-nx*r2,y2-ny*r2);g.lineTo(x1-nx*r1,y1-ny*r1);g.closePath();g.fill();
    }
    const midX=cx+bend*.40,midY=h*.58,tipX=cx+bend;
    branch(cx,base,midX,midY,12,7,bark[0]);branch(midX,midY,tipX,top,7,1,bark[1]);
    branch(cx-5,base,midX-3,midY,2.2,1.4,bark[2]);
    const crowns=[];
    // Small overlapping, irregular leaf masses rooted at distinct branching points.
    for(let k=0;k<11;k++){
      const side=k%2?1:-1,level=Math.floor(k/2),fy=range(.30,.46)+level*.055;
      const rootX=cx+bend*(1-fy),rootY=h*fy,ex=cx+side*range(62,151)*(1-level*.055),ey=rootY-range(76,149);
      const elbowX=rootX+(ex-rootX)*.56,elbowY=rootY+(ey-rootY)*.52;
      branch(rootX,rootY,elbowX,elbowY,4.3-level*.26,2.4,bark[0]);
      branch(elbowX,elbowY,ex,ey,2.4,.65,bark[1]);
      for(let j=0;j<2;j++){
        const tx=ex+range(-44,44),ty=ey+range(-39,36);
        branch(elbowX,elbowY,tx,ty,1.55,.45,bark[1]);
        crowns.push({x:tx,y:ty,rx:range(48,76),ry:range(36,56)});
      }
    }
    for(let k=0;k<6;k++)crowns.push({x:tipX+range(-92,92),y:top+range(-24,100),rx:range(45,72),ry:range(40,66)});
    g.save();
    // Work back to front with varied olive/spring-green tones and fine light flecks.
    const deep=["#48633d","#566f43","#617b49","#6d854d"],light=["#758e53","#88a061","#9aaf70","#6d8c50"];
    for(const c of crowns.sort((a,b)=>a.y-b.y)){
      for(let j=0;j<430;j++){
        const a=rand()*Math.PI*2,r=Math.sqrt(rand()),rough=1+.10*Math.sin(a*5+seed)+.055*Math.cos(a*9);
        const px=c.x+Math.cos(a)*r*c.rx*rough,py=c.y+Math.sin(a)*r*c.ry*rough;
        const sun=(1-(py-c.y+c.ry)/(2*c.ry))*.65+(1-(px-c.x+c.rx)/(2*c.rx))*.35;
        g.fillStyle=rand()<Math.max(.14,sun*.72)?pick(light):pick(deep);
        g.globalAlpha=range(.78,1);
        g.beginPath();g.ellipse(px,py,range(1.6,5.7),range(1.0,3.8),range(-1.2,1.2),0,Math.PI*2);g.fill();
      }
    }
    g.restore();
  });
}
function drawFirstPersonOutdoors(){
  // No exterior geometry, textures or tree draw calls in orbit, top or third-person views.
  if(!walkMode||walkCamera.view!=="first")return;
  const x=room.w/2;
  // The backdrop is distant; separate tree planes occupy staggered world positions for real parallax.
  drawDecorSurface(outdoorDaylightArt(),x+28,7.5,0,room.d+72,30,-Math.PI/2,false,"window-backdrop");
  drawMesh(cube,modelMatrix(x+14.04,-.085,0,28,.15,room.d+72),"#a0b68b",false,"window-landscape-ground");
  const trees=[
    {offset:10.2,z:-6.8,h:4.85,w:3.88,seed:8274},
    {offset:7.4,z:4.95,h:4.55,w:3.64,seed:1461},
    {offset:5.6,z:-3.60,h:4.75,w:3.80,seed:9273},
    {offset:4.25,z:1.85,h:3.80,w:3.04,seed:4481},
    {offset:2.75,z:-.75,h:4.25,w:3.40,seed:1296}
  ];
  for(const t of trees)drawDecorSurface(outdoorTreeArt(t.seed),x+t.offset,t.h/2-.01,t.z,t.w,t.h,-Math.PI/2,true,"window-tree");
}
function windowGlassSheen(){
  return decorCanvas("room-window-sheen-clear",128,128,(g,w,h)=>{
    g.clearRect(0,0,w,h);
    const sheen=g.createLinearGradient(0,0,w,h);sheen.addColorStop(0,"rgba(255,255,255,.035)");
    sheen.addColorStop(.27,"rgba(255,255,255,0)");sheen.addColorStop(.72,"rgba(255,255,255,0)");sheen.addColorStop(1,"rgba(255,255,255,.023)");
    g.fillStyle=sheen;g.fillRect(0,0,w,h);
  });
}
function wallElectricalWarning(){
  return decorCanvas("wall-electrical-symbol",128,128,(g,w,h)=>{
    g.clearRect(0,0,w,h);g.fillStyle="#e6bf43";g.strokeStyle="#30302a";g.lineWidth=5;
    g.beginPath();g.moveTo(64,11);g.lineTo(116,111);g.lineTo(12,111);g.closePath();g.fill();g.stroke();
    g.fillStyle="#3b362b";g.beginPath();g.moveTo(64,34);g.lineTo(45,75);g.lineTo(60,75);g.lineTo(53,95);g.lineTo(82,59);g.lineTo(66,59);g.closePath();g.fill();
  });
}
function pumpWallCabinetPlan(w,d,h){
  // Approximate photo dimensions. The front is embedded in the +X wall beside the small window.
  const sx=d/9.6,sy=h/4.2,wallX=w/2-.07,center=1.46*sx,width=.80*sx,height=2.04*sy;
  return {wallX,center,width,height,sx,sy,minX:wallX-.149,maxX:wallX+.050,minY:0,maxY:height,
    minZ:center-width/2,maxZ:center+width/2};
}
function embeddedCabinetDoorArt(){
  return decorCanvas("pump-wall-cabinet-door",512,1232,(g,w,h)=>{
    g.clearRect(0,0,w,h);
    const border="#898b80",ink="#464a43",light="#eeeae0",slot="#4b4e47";
    const rect=(u,v,a,b,c)=>{g.fillStyle=c;g.fillRect(w*u,h*v,w*a,h*b);};
    const stroke=(u,v,a,b,c,l=2)=>{g.strokeStyle=c;g.lineWidth=l;g.strokeRect(w*u,h*v,w*a,h*b);};
    // Ventilation grids above the instruments.
    for(const u of [.145,.665]){
      rect(u,.072,.185,.079,"#dedcd0");stroke(u,.072,.185,.079,border,2);
      for(let i=0;i<12;i++)rect(u+.012,.078+i*.0057,.161,.00255,slot);
    }
    // Black selector between the grids and two small safety labels directly beneath it.
    rect(.456,.088,.092,.043,"#30342e");stroke(.456,.088,.092,.043,"#6b6e65",1.5);
    g.strokeStyle="#d8d7c9";g.lineWidth=3;g.beginPath();g.moveTo(w*.50,h*.111);g.lineTo(w*.524,h*.094);g.stroke();
    rect(.463,.138,.073,.008,"#b24c40");rect(.53,.138,.032,.008,"#d7b539");
    // Three conventional analog meter faces, without made-up numerical readings.
    for(const u of [.235,.50,.742]){
      const cx=w*u,cy=h*.197,a=w*.105;
      g.fillStyle="#373d36";g.fillRect(cx-a/2-4,cy-a/2-4,a+8,a+8);
      g.fillStyle="#f6f5ed";g.fillRect(cx-a/2,cy-a/2,a,a);
      g.strokeStyle="#889083";g.lineWidth=1.7;g.beginPath();g.arc(cx,cy+a*.22,a*.31,Math.PI*1.14,Math.PI*1.86);g.stroke();
      g.strokeStyle="#575f55";g.lineWidth=1.6;g.beginPath();g.moveTo(cx,cy+a*.22);g.lineTo(cx+a*.15,cy-a*.045);g.stroke();
      g.fillStyle="#e6e5d9";g.fillRect(cx-a*.34,cy+a*.30,a*.68,a*.06);
    }
    // Standard caution symbol on the door, not a source-photo texture.
    const cx=w*.49,cy=h*.276,r=w*.073;
    g.fillStyle="#ecc949";g.strokeStyle="#4a4130";g.lineWidth=4;
    g.beginPath();g.moveTo(cx,cy-r);g.lineTo(cx+r,cy+r*.83);g.lineTo(cx-r,cy+r*.83);g.closePath();g.fill();g.stroke();
    g.fillStyle="#3e3729";g.beginPath();g.moveTo(cx+2,cy-r*.61);g.lineTo(cx-r*.34,cy+3);g.lineTo(cx-3,cy+3);g.lineTo(cx-r*.20,cy+r*.60);g.lineTo(cx+r*.43,cy-r*.13);g.lineTo(cx+2,cy-r*.13);g.closePath();g.fill();
    g.font="bold 19px Arial";g.textAlign="center";g.textBaseline="middle";g.fillStyle=ink;g.fillText("\u5f53\u5fc3\u89e6\u7535",cx,h*.314);
    // Small square latch/selector left and short labels above the actual raised buttons.
    rect(.205,.301,.082,.038,"#8f9186");stroke(.205,.301,.082,.038,"#4d544a",2);
    rect(.221,.311,.05,.018,"#cbc9bb");rect(.228,.314,.037,.008,"#60645a");
    for(const [u,v] of [[.65,.305],[.79,.305],[.65,.364],[.79,.364]])rect(u-.032,v-.028,.064,.0044,"#5c5f53");
    // Two rows of deep, slender vertical cooling slots near the base.
    for(const v of [.762,.815]){
      for(let n=0;n<24;n++)rect(.225+n*.0233,v,.010,.040,slot);
    }
  });
}
function drawEmbeddedPumpWallCabinet(){
  const c=pumpWallCabinetPlan(room.w,room.d,room.h),x=c.wallX,z=c.center,w=c.width,h=c.height;
  const shell="#ded9cb",door="#eeeadd",trim="#b9b9ab",plinth=h*.058,doorBottom=plinth+.026*c.sy,doorTop=h-.105*c.sy;
  const doorH=doorTop-doorBottom,doorW=w*.936,doorY=(doorBottom+doorTop)/2;
  const mesh=(geo,px,y,pz,dx,dy,dz,color)=>drawMesh(geo,modelMatrix(px,y,pz,dx,dy,dz),color,false,"room-embedded-cabinet");
  const box=(px,y,pz,dx,dy,dz,color)=>mesh(cube,px,y,pz,dx,dy,dz,color);
  // The back enters the solid wall; the shallow metal enclosure, real door and plinth project into the room.
  box(x-.026,(plinth+h)/2,z,.15,h-plinth,w,shell);
  box(x-.040,plinth/2,z,.173,plinth,w*.995,"#30332f");
  box(x-.107,doorY,z,.022,doorH,doorW,door);
  box(x-.112,h-.054*c.sy,z,.025,.103*c.sy,w*.947,"#e4dfd1");
  const face=x-.118;
  for(const side of [-1,1])box(face+.006,doorY,z+side*doorW/2,.012,doorH,.012*c.sx,trim);
  box(face+.005,doorTop,z,.012,.010*c.sy,doorW,trim);
  box(face+.005,doorBottom,z,.012,.010*c.sy,doorW,trim);
  drawDecorSurface(embeddedCabinetDoorArt(),face-.002,doorY,z,doorW,doorH,-Math.PI/2,true,"wall-embedded-cabinet-face");
  const position=(u,v)=>[doorTop-v*doorH,z+(u-.5)*doorW];
  // Low-relief coloured pushbuttons: the emergency stop is yellow-backed, with no functional wiring.
  for(const [u,v,color] of [[.65,.305,"#b54d57"],[.79,.305,"#3b8a68"],[.65,.364,"#e4b543"],[.79,.364,"#d0a13b"]]){
    const [y,pz]=position(u,v);
    if(v===.364&&u===.79)mesh(sphere,face-.010,y,pz,.018,.067*c.sy,.067*c.sx,"#e2c348");
    mesh(sphere,face-.017,y,pz,.018,.039*c.sy,.039*c.sx,color);
  }
  const [hy,hz]=position(.058,.472);
  box(face-.010,hy,hz,.020,.105*c.sy,.025*c.sx,"#c7c6b7");
  box(face-.016,hy,hz,.013,.045*c.sy,.010*c.sx,"#85877b");
}
function drawPumpWallElectrical(){
  // Three shallow, fixed electrical enclosures seen to the left of the existing XL-21 floor cabinet.
  // Photo-based exterior detail only; no stock address, device duplication or invented electrical wiring.
  const wallX=room.w/2-.07,sx=room.d/9.6,sy=room.h/4.2;
  const box=(x,y,z,w,h,d,c)=>drawMesh(cube,modelMatrix(x,y*sy,z*sx,w,h*sy,d*sx),c,false,"room-electrical-fixture");
  const body=(z,y,w,h,depth,color,trim)=>{
    const cx=wallX-depth*.34,front=wallX-depth*.84;
    box(cx,y,z,depth,h,w,trim);
    box(front-.005,y,z,.018,h*.93,w*.92,color);
    return front-.014;
  };
  const left=-2.37,mid=-1.93,right=-1.48,center=1.51;
  const leftFace=body(left,center+.055,.33,.45,.113,"#aeb3ad","#808983");
  // Door seam, compact steel latch, generic electrical hazard mark.
  box(leftFace-.003,center+.055,left+.144,.006,.405,.011,"#777f7b");
  box(leftFace-.012,center+.03,left+.097,.017,.089,.027,"#596260");
  drawDecorSurface(wallElectricalWarning(),leftFace-.007,(center+.13)*sy,(left-.067)*sx,.100*sx,.100*sy,-Math.PI/2,true,"wall-electrical-face");
  const midFace=body(mid,center+.005,.21,.36,.073,"#b6bbb6","#919990");
  box(midFace-.009,center-.015,mid+.066,.015,.065,.018,"#676d68");
  const greenFace=body(right,center,.40,.32,.065,"#f2f3f0","#d1d7d4");
  // White outer frame, dark green tinted inspection cover; brief unlabelled switch silhouettes.
  box(greenFace-.003,center+.026,right,.009,.207,.337,"#234a43");
  box(greenFace-.009,center+.028,right,.011,.183,.311,"#426e5d");
  for(let k=0;k<6;k++)box(greenFace-.014,center+.008,right+(-.112+k*.045),.009,.077,.027,"#79a08a");
  box(greenFace-.020,center+.089,right,.003,.019,.278,"#a7beb1");
  box(greenFace-.014,center-.113,right,.016,.031,.085,"#daddd7");
  box(greenFace-.012,center-.090,right-.103,.009,.012,.071,"#65716a");
  // Exterior conduit outlines follow the photographed wall route; kept against the finished surface.
  for(const [z,from,shade] of [[left,center-.17,"#b4b8b1"],[mid,center-.18,"#858b84"],[right,center-.16,"#69706a"]]){
    box(wallX-.022,(from+.31)/2,z,.025,from-.31,.020,shade);
  }
  box(wallX-.021,.31,(left+right)/2,.024,.022,right-left+.020,"#a8aea6");
}
function drawPumpWindowWall(){
  const p=pumpWindowPlan(room.d,room.h),x=room.w/2;
  drawFirstPersonOutdoors();
  for(const r of p.walls)drawRoomBox(x,r.y,r.z,.14,r.h,r.w,ROOM_WALL_WHITE);
  for(const r of p.frames)drawRoomBox(x,r.y,r.z,.116,r.h,r.w,WINDOW_FRAME);
  drawPumpWallElectrical();
  drawEmbeddedPumpWallCabinet();
}
function drawPumpWindowGlazing(){
  if(!pumpWindowVisible())return;
  const p=pumpWindowPlan(room.d,room.h),x=room.w/2;
  for(const pane of p.panes){
    drawMesh(cube,modelMatrix(x-.002,pane.y,pane.z,.014,pane.h,pane.w),WINDOW_GLAZING,false,"room-window-glass");
    // The original engineering renderer has no environment reflection: a subtle
    // transparent sheen texture communicates the same clear glass without obscuring it.
    if(!realisticRendering)drawDecorSurface(windowGlassSheen(),x-.012,pane.y,pane.z,pane.w,pane.h,-Math.PI/2,true,"window-sheen");
  }
}
/* LABSPACE_WINDOW_END */
function drawRoom(){
  drawRoomBox(0,-.12,0,room.w,.24,room.d,ROOM_FLOOR_BLUE);
  const wallH=room.h;
  const wallColor=ROOM_WALL_WHITE;

  if(walkMode){
    // Room enclosure remains 7.58 × 9.60 × 4.20 m; only the measured storage-wall bay is 4.59 × 2.66 m.
    drawRoomBox(0,wallH/2,-room.d/2,room.w,wallH,.14,wallColor);
    drawRoomBox(0,.105,-room.d/2+.078,room.w-.04,.21,.025,"#e1e7eb");
    drawRoomBox(0,wallH/2,room.d/2,room.w,wallH,.14,wallColor);
    drawPumpWindowWall();
    const doorHeight=Math.min(Math.max(.1,Number(room.doorHeight)||2.6),wallH);
    drawLeftWallWithStorageBay(wallH,doorHeight,wallColor);
    drawRoomBox(0,wallH+.07,0,room.w,.14,room.d,ROOM_CEILING_WHITE);
    return;
  }

  // Preserve the far display wall, and keep the existing overhead/near-wall cutaway.
  drawRoomBox(0,wallH/2,-room.d/2,room.w,wallH,.14,wallColor);
  drawRoomBox(0,.105,-room.d/2+.078,room.w-.04,.21,.025,"#e1e7eb");
  if(pumpWindowVisible())drawPumpWindowWall();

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
function drawLines(points,color,width=1){
  if(!points.length)return;
  if(realisticRendering&&window.__LABSPACE_THREE_BRIDGE__){window.__LABSPACE_THREE_BRIDGE__.addLines(points,color,width);return;}
  const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.STREAM_DRAW);
  gl.useProgram(lineProgram);const p=gl.getAttribLocation(lineProgram,"aPosition");gl.enableVertexAttribArray(p);gl.vertexAttribPointer(p,3,gl.FLOAT,false,0,0);
  gl.uniformMatrix4fv(gl.getUniformLocation(lineProgram,"uMVP"),false,vp);
  gl.uniform4fv(gl.getUniformLocation(lineProgram,"uColor"),hexColor(color));
  gl.lineWidth(width);gl.drawArrays(gl.LINES,0,points.length/3);gl.deleteBuffer(b);
}
function drawGrid(){
  if(!showGrid||walkMode)return;
  const pts=[],step=Math.max(.1,room.grid);
  for(let x=-room.w/2;x<=room.w/2+.001;x+=step){pts.push(x,.006,-room.d/2,x,.006,room.d/2)}
  for(let z=-room.d/2;z<=room.d/2+.001;z+=step){pts.push(-room.w/2,.006,z,room.w/2,.006,z)}
  drawLines(pts,realisticRendering?"#a1b6c4":"#a9becb",1);
  // O is the lower-left corner in the floor plan. X/Y span the floor; Z is vertical.
  const ox=-room.w/2,oz=room.d/2,axisLen=1.15;
  drawLines([ox,.025,oz,ox+axisLen,.025,oz],"#e0786f",2.8);
  drawLines([ox,.025,oz,ox,.025,oz-axisLen],"#62c3a6",2.8);
  drawLines([ox,.025,oz,ox,axisLen,oz],"#a9a0ff",2.8);
  drawLines([ox-.10,.025,oz,ox+.10,.025,oz, ox,.025,oz-.10,ox,.025,oz+.10],"#f1c66e",2.2);
}
function drawSelection(o){
  const c=Math.cos(o.yaw||0),s=Math.sin(o.yaw||0),x=o.w/2+.05,z=o.d/2+.05,y0=.025,y1=o.h+.06;
  const corners=[[-x,y0,-z],[x,y0,-z],[x,y0,z],[-x,y0,z],[-x,y1,-z],[x,y1,-z],[x,y1,z],[-x,y1,z]];
  const pts=[],edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  const [cx,cz]=roomToWorld(o.x,o.z);
  const world=p=>[cx+p[0]*c+p[2]*s,p[1],cz-p[0]*s+p[2]*c];
  edges.forEach(e=>{pts.push(...world(corners[e[0]]),...world(corners[e[1]]))});
  drawLines(pts,"#5ce0c5",2.4);
}
function drawFrontMarker(o){
  if(o.type!=="rig" && o.type!=="suspension")return;
  // Front (+local Z) direction. For the steering CAD model yaw=-90° points toward the door.
  const a=o.yaw||0,fx=Math.sin(a),fz=Math.cos(a),[cx,cz]=roomToWorld(o.x,o.z);
  const startDist=o.d/2+.06,endDist=startDist+.52,side=.16;
  const sx=cx+fx*startDist,sz=cz+fz*startDist;
  const ex=cx+fx*endDist,ez=cz+fz*endDist;
  const px=-fz,pz=fx;
  drawLines([
    sx,.035,sz, ex,.035,ez,
    ex,.035,ez, ex-fx*.16+px*side,.035,ez-fz*.16+pz*side,
    ex,.035,ez, ex-fx*.16-px*side,.035,ez-fz*.16-pz*side
  ],"#59d9c5",2.5);
}
function projectOverlayPoint(p){
  const q=transform4(vp,[p[0],p[1],p[2],1]);
  if(!q[3]||q[3]<=0.001)return null;
  const nx=q[0]/q[3],ny=q[1]/q[3],nz=q[2]/q[3];
  if(nz<-1.15||nz>1.15)return null;
  const r=canvas.getBoundingClientRect();
  return {x:(nx*.5+.5)*r.width,y:(1-(ny*.5+.5))*r.height};
}
// Independent, camera-aware screen-space layout for a selected rack.
// Uses three zones: global height (outer), tier heights (inner) and purpose labels (other side).
// The zones may reverse sides near viewport boundaries; each label column has vertical collision avoidance.
function drawRackScreenAnnotations(ctx,o,r,drawArrow,allowOverflow=true){
  const showPurpose=showRackLayerMarkers,showHeight=showObjectDimensions;
  if(!showPurpose&&!showHeight)return;
  const vw=r.width,vh=r.height;
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const corners=[];
  for(const dx of [-o.w/2,o.w/2])for(const dz of [-o.d/2,o.d/2])for(const y of [0,o.h]){
    const p=projectOverlayPoint(localPos(o,dx,y,dz));
    if(p)corners.push({dx,dz,y,x:p.x,sy:p.y});
  }
  if(corners.length<4)return;
  const left=Math.min(...corners.map(p=>p.x));
  const right=Math.max(...corners.map(p=>p.x));
  const top=Math.min(...corners.map(p=>p.sy));
  const bottom=Math.max(...corners.map(p=>p.sy));
  const leftRoom=Math.max(0,left-6),rightRoom=Math.max(0,vw-right-6);

  // Evaluate both possible layouts. On ordinary views: tier heights on the left and purposes on the right.
  // When the model approaches an edge, reverse directions to minimize clipping.
  const desiredHeightWidth=showHeight?220:0,desiredPurposeWidth=showPurpose?272:0;
  const penalty=(leftNeed,rightNeed)=>
    Math.max(0,leftNeed-leftRoom)*2+Math.max(0,rightNeed-rightRoom)*2;
  let purposeSide='right';
  if(showPurpose&&showHeight){
    if(penalty(desiredHeightWidth,desiredPurposeWidth)>penalty(desiredPurposeWidth,desiredHeightWidth)+2)purposeSide='left';
  }else if(showPurpose){purposeSide=rightRoom>=leftRoom?'right':'left';}
  const heightSide=showPurpose?(purposeSide==='right'?'left':'right'):(leftRoom>=rightRoom?'left':'right');
  const hSign=heightSide==='left'?-1:1;
  const pSign=purposeSide==='left'?-1:1;
  const heightEdge=heightSide==='left'?left:right;
  const purposeEdge=purposeSide==='left'?left:right;
  const heightRoom=heightSide==='left'?leftRoom:rightRoom;
  const purposeRoom=purposeSide==='left'?leftRoom:rightRoom;

  // Compact dimension pills use screen-edge clamping; the function-label pills below are multiline and never truncate.
  const pill=(label,x,y,w,color,textColor='#eef4f7')=>{
    w=Math.min(w,vw-14);
    x=clamp(x,w/2+6,vw-w/2-6);y=clamp(y,13,vh-13);
    ctx.save();ctx.font='600 10px Inter, Microsoft YaHei, Arial, sans-serif';
    let txt=String(label);
    while(txt.length>2&&ctx.measureText(txt).width>w-13)txt=txt.slice(0,-2)+'…';
    ctx.beginPath();ctx.roundRect(x-w/2,y-10,w,20,5);
    ctx.fillStyle='rgba(12,20,29,.95)';ctx.fill();
    ctx.strokeStyle=color;ctx.lineWidth=1.1;ctx.stroke();
    ctx.fillStyle=textColor;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(txt,x,y+.3);
    ctx.restore();
    return {x,y,w};
  };
  const lead=(a,b,color,width=1.15)=>{
    if(!a||!b)return;
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
  };
  const leaderDot=(p,color)=>{
    if(!p)return;
    ctx.beginPath();ctx.arc(p.x,p.y,2.3,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  };

  // Shelves use a dedicated layer-annotation layout, but their overall length and
  // width must be dimensioned just like every other model. Offset the lines outward
  // from the projected rack footprint and keep the labels complete.
  const drawOverallPlanDimension=(aWorld,bWorld,baseAWorld,baseBWorld,label,color)=>{
    const A=projectOverlayPoint(aWorld),B=projectOverlayPoint(bWorld);
    const baseA=projectOverlayPoint(baseAWorld),baseB=projectOverlayPoint(baseBWorld);
    if(!A||!B)return;
    const dx=B.x-A.x,dy=B.y-A.y,len=Math.hypot(dx,dy);
    if(len<2)return;
    const nx=-dy/len,ny=dx/len;
    const center=projectOverlayPoint(localPos(o,0,o.h/2,0))||{x:(left+right)/2,y:(top+bottom)/2};
    const mid={x:(A.x+B.x)/2,y:(A.y+B.y)/2};
    const offset=15;
    const plus={x:mid.x+nx*offset,y:mid.y+ny*offset};
    const minus={x:mid.x-nx*offset,y:mid.y-ny*offset};
    const plusDist=Math.hypot(plus.x-center.x,plus.y-center.y);
    const minusDist=Math.hypot(minus.x-center.x,minus.y-center.y);
    const sign=plusDist>=minusDist?1:-1;
    const p0={x:A.x+nx*offset*sign,y:A.y+ny*offset*sign};
    const p1={x:B.x+nx*offset*sign,y:B.y+ny*offset*sign};
    if(baseA)lead(baseA,p0,color,.9);
    if(baseB)lead(baseB,p1,color,.9);
    lead(p0,p1,color,1.85);
    const angle=Math.atan2(p1.y-p0.y,p1.x-p0.x);
    drawArrow(p0,angle+Math.PI,color);drawArrow(p1,angle,color);
    const labelPos={x:(p0.x+p1.x)/2+nx*sign*15,y:(p0.y+p1.y)/2+ny*sign*15};
    const box=pill(label,labelPos.x,labelPos.y,126,color);
    const labelEdge={x:box.x-nx*sign*(box.w/2),y:box.y-ny*sign*10};
    lead({x:(p0.x+p1.x)/2,y:(p0.y+p1.y)/2},labelEdge,color,.8);
  };

  // Collision avoidance within each annotation column.
  // The proposed y coordinates follow actual tier heights; push neighbouring pill boxes apart.
  function solveColumn(entries,sep=23){
    if(!entries.length)return entries;
    const low=16,high=vh-16;
    const gap=Math.min(sep,entries.length>1?(high-low)/(entries.length-1):sep);
    const ordered=entries.map((e,i)=>({...e,i})).sort((a,b)=>a.targetY-b.targetY);
    ordered.forEach((e,i)=>{e.y=clamp(e.targetY,low,high);if(i)e.y=Math.max(e.y,ordered[i-1].y+gap);});
    if(ordered[ordered.length-1].y>high){
      ordered[ordered.length-1].y=high;
      for(let i=ordered.length-2;i>=0;i--)ordered[i].y=Math.min(ordered[i].y,ordered[i+1].y-gap);
    }
    if(ordered[0].y<low){
      ordered[0].y=low;
      for(let i=1;i<ordered.length;i++)ordered[i].y=Math.max(ordered[i].y,ordered[i-1].y+gap);
    }
    return ordered;
  }

  // Attach metric lines to the same physical corner post so the height is dimensioned in 3D,
  // not guessed from the projected bounding-box height.
  const posts=corners.filter(p=>p.y===0);
  const post=posts.reduce((best,p)=>
    (heightSide==='left'?p.x<best.x:p.x>best.x)?p:best,posts[0]);
  const projectPost=y=>projectOverlayPoint(localPos(o,post.dx,y,post.dz));

  if(showHeight){
    const planGap=Math.max(.16,Math.min(.38,Math.max(o.w,o.d)*.055));
    const lengthA=localPos(o,-o.w/2,o.h+.18,-o.d/2-planGap);
    const lengthB=localPos(o, o.w/2,o.h+.18,-o.d/2-planGap);
    const lengthBaseA=localPos(o,-o.w/2,o.h+.02,-o.d/2);
    const lengthBaseB=localPos(o, o.w/2,o.h+.02,-o.d/2);
    const widthA=localPos(o,o.w/2+planGap,o.h+.18,-o.d/2);
    const widthB=localPos(o,o.w/2+planGap,o.h+.18, o.d/2);
    const widthBaseA=localPos(o,o.w/2,o.h+.02,-o.d/2);
    const widthBaseB=localPos(o,o.w/2,o.h+.02, o.d/2);
    drawOverallPlanDimension(lengthA,lengthB,lengthBaseA,lengthBaseB,
      '总长 X  '+o.w.toFixed(2)+' m','#54d8c2');
    drawOverallPlanDimension(widthA,widthB,widthBaseA,widthBaseB,
      '总宽 Y  '+o.d.toFixed(2)+' m','#f0bd65');

    const dimLineX=clamp(heightEdge+hSign*14,8,vw-8);
    const perTierTextX=clamp(dimLineX+hSign*49,55,vw-55);
    const tight=heightRoom<220;
    const totalLineX=clamp(dimLineX+hSign*(tight?23:101),8,vw-8);
    const totalTextX=clamp(dimLineX+hSign*(tight?96:166),64,vw-64);
    const spans=rackLayerHeightIntervals(o);
    const tierEntries=[];
    spans.forEach((span,i)=>{
      const a=projectPost(span.lo),b=projectPost(span.hi);
      if(!a||!b)return;
      tierEntries.push({i,span,a,b,targetY:(a.y+b.y)/2,
        label:'第'+(i+1)+'层 '+(span.hi-span.lo).toFixed(2)+'m'});
    });
    // Draw a light stepped dimension line and end ticks, then label every interval.
    // If the rack is viewed nearly from above, the small span still shows a label with a leader.
    const positioned=solveColumn(tierEntries,23);

    // Overall height: far outer column. With little screen space, put its text above the rack
    // while retaining a dedicated total-height dimension line (not on top of the tier labels).
    const a=projectPost(0),b=projectPost(o.h);
    if(a&&b){
      const p0={x:totalLineX,y:a.y},p1={x:totalLineX,y:b.y};
      lead(a,p0,'rgba(169,160,255,.60)',1);
      lead(b,p1,'rgba(169,160,255,.60)',1);
      if(Math.abs(p0.y-p1.y)>8){
        lead(p0,p1,'#b7a8ff',2);
        const ang=Math.atan2(p1.y-p0.y,p1.x-p0.x);
        drawArrow(p0,ang+Math.PI,'#b7a8ff');drawArrow(p1,ang,'#b7a8ff');
      }
      // Compact view: select an unoccupied vertical slot above or below the rack.
      // This avoids the first/last tier pill even when the object reaches the screen edge.
      const candidates=[top-28,bottom+28,(a.y+b.y)/2].map(v=>clamp(v,14,vh-14));
      const y=tight?candidates.reduce((best,v)=>{
        const penalty=y=>positioned.reduce((sum,e)=>sum+Math.max(0,25-Math.abs(y-e.y))*20,0);
        return penalty(v)<penalty(best)?v:best;
      },candidates[0]):clamp((a.y+b.y)/2,14,vh-14);
      const box=pill('总高 Z  '+o.h.toFixed(2)+' m',totalTextX,y,118,'#b7a8ff','#e7e1ff');
      const labelEnd={x:box.x-hSign*box.w/2,y:box.y};
      lead({x:totalLineX,y:(p0.y+p1.y)/2},labelEnd,'rgba(183,168,255,.74)',.9);
    }

    positioned.forEach(e=>{
      const a={x:dimLineX,y:e.a.y},b={x:dimLineX,y:e.b.y};
      lead(e.a,a,'rgba(255,209,102,.63)',.9);
      lead(e.b,b,'rgba(255,209,102,.63)',.9);
      if(Math.abs(a.y-b.y)>7){
        lead(a,b,'#ffd166',1.85);
        const angle=Math.atan2(b.y-a.y,b.x-a.x);
        drawArrow(a,angle+Math.PI,'#ffd166');drawArrow(b,angle,'#ffd166');
      }
      const box=pill(e.label,perTierTextX,e.y,94,'#e4b955','#ffe7aa');
      lead({x:dimLineX,y:(a.y+b.y)/2},
           {x:box.x-hSign*box.w/2,y:box.y},'rgba(228,185,85,.72)',.9);
    });

  }

  if(showPurpose){
    const layers=ensureRackLayerFunctions(o);
    if(layers.length){
      // Preserve the EXACT editable name and purpose: no punctuation splitting and no ellipsis.
      // Allocate a larger lane for labels, and wrap long values across as many lines as necessary.
      const labelFont='600 10px Inter, Microsoft YaHei, Arial, sans-serif';
      const labelLineH=14, padX=9, padY=7;
      const maxW=Math.min(vw-16,290);
      const labelW=Math.min(maxW,Math.max(172,Math.min(290,purposeRoom-18)));
      const labelX=clamp(purposeEdge+pSign*(14+labelW/2),labelW/2+7,vw-labelW/2-7);
      const usableTextW=Math.max(35,labelW-2*padX);

      function splitWrapped(text){
        ctx.save();ctx.font=labelFont;
        const result=[];
        const parts=String(text).replace(/\r/g,'').split('\n');
        for(const part of parts){
          if(part===''){result.push('');continue;}
          let line='';
          for(const ch of Array.from(part)){
            if(line && ctx.measureText(line+ch).width>usableTextW){
              result.push(line);
              line=ch;
            }else line+=ch;
          }
          result.push(line);
        }
        ctx.restore();
        return result;
      }

      const entries=[];
      layers.forEach((layer,i)=>{
        const anchor=projectOverlayPoint(localPos(o,0,layer.y,o.d/2+.045));
        if(!anchor)return;
        const fullName=String(layer.name||('第'+(i+1)+'层'));
        const fullPurpose=String(layer.purpose??'');
        const lines=[...splitWrapped(fullName),...splitWrapped(fullPurpose)];
        const height=Math.max(22,lines.length*labelLineH+padY*2);
        entries.push({anchor,i,targetY:anchor.y,lines,height,label:fullName+'：'+fullPurpose});
      });

      // Variable-height collision avoidance. Each box has its own line count;
      // separate all boxes without ever shrinking the text or hiding any characters.
      function solveWrappedColumn(items){
        const sorted=items.slice().sort((a,b)=>a.targetY-b.targetY);
        const viewportTop=9,viewportBottom=vh-9;
        const available=Math.max(1,viewportBottom-viewportTop);
        const totalH=sorted.reduce((sum,e)=>sum+e.height,0);
        let gap=6;
        if(sorted.length>1 && totalH+gap*(sorted.length-1)>available)
          gap=Math.max(0,(available-totalH)/(sorted.length-1));

        // For extremely short viewport windows, keep complete text in an optional
        // scrollable DOM overlay instead of clipping any label at the canvas edge.
        if(totalH>available){return {items:sorted,overflow:true};}

        sorted.forEach((e,i)=>{
          let top=e.targetY-e.height/2;
          if(i)top=Math.max(top,sorted[i-1].y+sorted[i-1].height/2+gap);
          e.y=top+e.height/2;
        });
        const last=sorted[sorted.length-1];
        let adjust=Math.max(0,last.y+last.height/2-viewportBottom);
        if(adjust)for(const e of sorted)e.y-=adjust;
        const first=sorted[0];
        adjust=Math.max(0,viewportTop-(first.y-first.height/2));
        if(adjust)for(const e of sorted)e.y+=adjust;
        return {items:sorted,overflow:false};
      }

      const positioned=solveWrappedColumn(entries);
      if(positioned.overflow){
        // This fallback is used only where all full-length labels cannot fit vertically.
        // A scrollable inset shows the unabridged text in such very small windows.
        const panel=document.getElementById('rackPurposeOverflow');
        if(panel&&allowOverflow){
          panel.hidden=false;
          panel.style.left=clamp(labelX-labelW/2,6,vw-labelW-6)+'px';
          panel.style.width=labelW+'px';
          // Rebuild only after a selection/text change. Do not reset scrolling every animation frame.
          const contentKey=o.id+'|'+labelW+'|'+JSON.stringify(layers.map(v=>[v.name,v.purpose]));
          if(panel.dataset.annotationKey!==contentKey){
            panel.dataset.annotationKey=contentKey;
            panel.textContent='';
            const head=document.createElement('div');head.className='rack-overflow-head';
            head.textContent='层位用途（完整内容，可滚动）';panel.appendChild(head);
            for(const e of positioned.items){
              const node=document.createElement('div');node.className='rack-overflow-item';
              const name=document.createElement('strong');name.textContent=String(layers[e.i].name||('第'+(e.i+1)+'层'));
              const desc=document.createElement('div');desc.textContent=String(layers[e.i].purpose??'');
              node.append(name,desc);panel.appendChild(node);
            }
          }
        }
      }else{
        const panel=document.getElementById('rackPurposeOverflow');
        if(panel&&allowOverflow)panel.hidden=true;
        for(const e of positioned.items){
          ctx.save();
          ctx.beginPath();ctx.roundRect(labelX-labelW/2,e.y-e.height/2,labelW,e.height,6);
          ctx.fillStyle='rgba(12,20,29,.96)';ctx.fill();
          ctx.strokeStyle='#6bd5c1';ctx.lineWidth=1.15;ctx.stroke();
          ctx.font=labelFont;ctx.fillStyle='#e6faf3';ctx.textAlign='left';ctx.textBaseline='middle';
          const lineTop=e.y-e.height/2+padY+labelLineH/2;
          e.lines.forEach((line,k)=>ctx.fillText(line,labelX-labelW/2+padX,lineTop+k*labelLineH));
          ctx.restore();
          const nearX=labelX-pSign*labelW/2;
          const elbow={x:purposeEdge+pSign*7,y:e.anchor.y};
          lead(e.anchor,elbow,'rgba(107,213,193,.67)',1);
          lead(elbow,{x:nearX,y:e.y},'rgba(107,213,193,.90)',1.05);
          leaderDot(e.anchor,'#72e2ce');
        }
      }
    }
  }

}

function drawDimensionOverlay(){
  if(!measureCtx)return;
  const r=canvas.getBoundingClientRect();
  measureCtx.clearRect(0,0,r.width,r.height);
  const rackOverflow=document.getElementById('rackPurposeOverflow');
  const editing=labLayoutEditing();
  const activeRack=objects.find(x=>x.id===selectedId);
  if(rackOverflow && (!editing || !activeRack || !isObjectEffectivelyVisible(activeRack) || activeRack.type!=="shelf" || !showRackLayerMarkers))rackOverflow.hidden=true;

  const ctx=measureCtx;
  ctx.save();ctx.lineCap="round";ctx.lineJoin="round";
  const annotationIds=editing?selectedIds:(uiMeasuredObjectId===selectedId&&selectedId?[selectedId]:[]);
  const selectedObjects=annotationIds
    .map(id=>objects.find(o=>o.id===id))
    .filter(o=>isObjectEffectivelyVisible(o));
  const drawArrow=(p,angle,color)=>{
    ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x-8*Math.cos(angle-.48),p.y-8*Math.sin(angle-.48));
    ctx.moveTo(p.x,p.y);ctx.lineTo(p.x-8*Math.cos(angle+.48),p.y-8*Math.sin(angle+.48));ctx.strokeStyle=color;ctx.lineWidth=1.8;ctx.stroke();
  };
  const drawPill=(text,x,y,color)=>{
    ctx.font="600 12px Inter, Microsoft YaHei, Arial, sans-serif";
    const w=ctx.measureText(text).width+18,h=23,bx=x-w/2,by=y-h/2;
    ctx.beginPath();ctx.roundRect(bx,by,w,h,6);ctx.fillStyle="rgba(12,20,29,.94)";ctx.fill();
    ctx.strokeStyle=color;ctx.lineWidth=1.2;ctx.stroke();ctx.fillStyle="#f1f6f8";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(text,x,y+.5);
  };
  const drawDim=(a,b,label,color,labelOffset=-16)=>{
    const A=projectOverlayPoint(a),B=projectOverlayPoint(b);if(!A||!B)return;
    const dx=B.x-A.x,dy=B.y-A.y,len=Math.hypot(dx,dy),ang=Math.atan2(dy,dx);
    if(len<12){drawPill(label,B.x+42,B.y+labelOffset,color);return;}
    ctx.beginPath();ctx.moveTo(A.x,A.y);ctx.lineTo(B.x,B.y);ctx.strokeStyle=color;ctx.lineWidth=2.2;ctx.stroke();
    drawArrow(A,ang+Math.PI,color);drawArrow(B,ang,color);
    drawPill(label,(A.x+B.x)/2,(A.y+B.y)/2+labelOffset,color);
  };
  const drawExt=(a,b,color)=>{
    const A=projectOverlayPoint(a),B=projectOverlayPoint(b);if(!A||!B)return;
    ctx.beginPath();ctx.setLineDash([3,4]);ctx.moveTo(A.x,A.y);ctx.lineTo(B.x,B.y);ctx.setLineDash([]);ctx.strokeStyle=color;ctx.globalAlpha=.72;ctx.lineWidth=1;ctx.stroke();ctx.globalAlpha=1;
  };

  selectedObjects.forEach((o,index)=>{
    const lane=index*18;

    // Shelves retain their dedicated dimension/layer annotation layout.
    // All other objects use the standard length/width/height dimension routine.
    if(editing&&o.type==="shelf"){
      if(showRackLayerMarkers||showObjectDimensions)
        drawRackScreenAnnotations(ctx,o,r,drawArrow,true);
    }else if(editing&&showObjectDimensions){
      const gap=Math.max(.16,Math.min(.38,Math.max(o.w,o.d)*.055));
      const wA=localPos(o,-o.w/2,o.h+.18,-o.d/2-gap),wB=localPos(o,o.w/2,o.h+.18,-o.d/2-gap);
      const wA0=localPos(o,-o.w/2,o.h+.02,-o.d/2),wB0=localPos(o,o.w/2,o.h+.02,-o.d/2);
      const dA=localPos(o,o.w/2+gap,o.h+.18,-o.d/2),dB=localPos(o,o.w/2+gap,o.h+.18,o.d/2);
      const dA0=localPos(o,o.w/2,o.h+.02,-o.d/2),dB0=localPos(o,o.w/2,o.h+.02,o.d/2);
      const hA=localPos(o,o.w/2+gap,0,o.d/2+gap),hB=localPos(o,o.w/2+gap,o.h,o.d/2+gap);
      drawExt(wA0,wA,"#54d8c2");drawExt(wB0,wB,"#54d8c2");
      drawExt(dA0,dA,"#f0bd65");drawExt(dB0,dB,"#f0bd65");
      drawDim(wA,wB,"总长 X  "+o.w.toFixed(2)+" m","#54d8c2",-16-lane);
      drawDim(dA,dB,"总宽 Y  "+o.d.toFixed(2)+" m","#f0bd65",-16-lane);
      drawDim(hA,hB,"总高 Z  "+o.h.toFixed(2)+" m","#a9a0ff",-16-lane);
    }

    // Identical four-side clearance labels, dimension lines, arrows and pill styling
    // for racks and all other fixed objects.
    if(editing?(o.clearanceVisible!==false&&showRoomClearanceHighlights):uiMeasuredObjectId===o.id){
      const clear=getRoomClearances(o);
      const clearanceLabel=(name,item)=>item.distance>=0
        ? name+"净距  "+item.distance.toFixed(2)+" m"
        : name+"越界  "+Math.abs(item.distance).toFixed(2)+" m";
      const clearanceColor=(item,fallback)=>item.distance>=0?fallback:"#ff7777";
      drawDim(clear.left.a,clear.left.b,clearanceLabel("左墙",clear.left),clearanceColor(clear.left,"#e3a86d"),-25-lane);
      drawDim(clear.right.a,clear.right.b,clearanceLabel("右墙",clear.right),clearanceColor(clear.right,"#f0bd65"),25+lane);
      drawDim(clear.doorway.a,clear.doorway.b,clearanceLabel("门洞墙",clear.doorway),clearanceColor(clear.doorway,"#65d8c4"),-25-lane);
      drawDim(clear.rear.a,clear.rear.b,clearanceLabel("后墙",clear.rear),clearanceColor(clear.rear,"#70b7ff"),25+lane);
    }
  });

  // Origin and right-handed XYZ triad: X/Y lie on the floor; Z is vertical.
  const O=[-room.w/2,.035,room.d/2],X=[-room.w/2+1.15,.035,room.d/2],Y=[-room.w/2,.035,room.d/2-1.15],Z=[-room.w/2,1.15,room.d/2];
  const po=projectOverlayPoint(O),px=projectOverlayPoint(X),py=projectOverlayPoint(Y),pz=projectOverlayPoint(Z);
  if(po){ctx.beginPath();ctx.arc(po.x,po.y,5,0,Math.PI*2);ctx.fillStyle="#f2c76d";ctx.fill();drawPill("O  (0, 0, 0)",po.x+56,po.y+18,"#f2c76d");}
  if(px)drawPill("X+",px.x+14,px.y-10,"#e0786f");
  if(py)drawPill("Y+",py.x+14,py.y-10,"#62c3a6");
  if(pz)drawPill("Z+",pz.x+14,pz.y-10,"#a9a0ff");
  ctx.restore();
}
function resize(){
  const r=canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);
  const w=Math.max(1,Math.floor(r.width*dpr)),h=Math.max(1,Math.floor(r.height*dpr));
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  if(measureOverlay.width!==w||measureOverlay.height!==h){measureOverlay.width=w;measureOverlay.height=h;}
  overlayDpr=dpr;measureCtx.setTransform(dpr,0,0,dpr,0,0);
  gl.viewport(0,0,w,h);aspect=w/h;
}
function drawWalkAvatar(){
  if(walkCamera.view!=="third"||!walkThirdPose?.avatar)return;
  const feet=walkCamera.footY||0,h=walkBodyHeight(),c=Math.cos(walkCamera.yaw),s=Math.sin(walkCamera.yaw);
  const bend=(WALK_BODY_HEIGHT-h)/(WALK_BODY_HEIGHT-WALK_CROUCH_HEIGHT);
  const hipY=.88-.39*bend,hipF=-.12*bend,shoulderY=h-.32,headY=h-.130;
  const swing=walkMoving&&walkIsGrounded()?Math.sin(walkStride)*.13:0;
  const pos=(side,y,fwd)=>[walkCamera.x-side*s+fwd*c,feet+y,walkCamera.z+side*c+fwd*s];
  const sphereAt=(p,w,h,d,color)=>drawMesh(sphere,modelMatrix(p[0],p[1],p[2],w,h,d),color);
  const limb=(a,b,r,color)=>{
    const d=b.map((v,i)=>v-a[i]),l=Math.hypot(...d);if(l<1e-5)return;
    const y=d.map(v=>v/l),ref=Math.abs(y[2])>.95?[1,0,0]:[0,0,1],x=normalize(cross(y,ref)),z=cross(x,y);
    const mid=a.map((v,i)=>(v+b[i])/2);
    drawMesh(cylinder,new Float32Array([x[0]*r,x[1]*r,x[2]*r,0,y[0]*l,y[1]*l,y[2]*l,0,z[0]*r,z[1]*r,z[2]*r,0,...mid,1]),color);
  };
  const yaw=Math.PI/2-walkCamera.yaw,uniform="#3c647e",pants="#293e52",skin="#d9b59a",shoe="#303a43";
  const hip=pos(0,hipY,hipF),top=pos(0,shoulderY,.025*bend);
  // Rounded jacket, collar and head; body is attached to the true foot position, not a second scene object.
  const torso=pos(0,(hipY+shoulderY)/2,(hipF+.025*bend)/2);
  drawBox(...torso,.34,Math.max(.22,shoulderY-hipY+.07),.23,uniform,yaw);
  sphereAt(pos(0,headY,.035*bend),.205,.230,.190,skin);
  sphereAt(pos(0,h-.043,.018*bend),.208,.084,.196,"#344453");
  limb(top,pos(0,headY-.070,.025*bend),.050,skin); drawBox(...pos(0,shoulderY+.018,.025*bend),.17,.045,.165,"#2f4d64",yaw);
  for(const side of [-1,1]){
    const ff=swing*side,knee=pos(side*.102,.44-.14*bend,.15*bend+ff*.45),ankle=pos(side*.105,.075,ff),start=pos(side*.10,hipY,hipF);
    limb(start,knee,.078,pants);sphereAt(knee,.14,.14,.14,pants);limb(knee,ankle,.062,pants);
    drawBox(...pos(side*.105,.045,.055+ff),.145,.09,.25,shoe,yaw);
    const shoulder=pos(side*.153,shoulderY-.02,.015*bend),elbow=pos(side*.167,shoulderY-.24,.04+.08*bend-ff),hand=pos(side*.174,shoulderY-.46,.06+.12*bend-ff);
    sphereAt(shoulder,.108,.108,.108,uniform);limb(shoulder,elbow,.050,uniform);sphereAt(elbow,.096,.096,.096,uniform);limb(elbow,hand,.041,uniform);sphereAt(hand,.084,.100,.075,skin);
  }
}
function drawSceneFrame(){
  try{
    resize();updateCamera();
    gl.clearColor(.91,.935,.955,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
    const shading=realisticRendering?window.__LABSPACE_THREE_BRIDGE__:null;
    shading?.setScope?.("room");drawRoom();if(!walkMode)drawGrid();shading?.setScope?.("wall-fixture");drawStorageWallFixtures();shading?.setScope?.("honour");drawHonourCorner();
    objects.forEach(o=>{
      if(!isObjectEffectivelyVisible(o))return;
      shading?.setScope?.(o.type);
      try{renderObject(o);if(o.id==="tool-rack-2")drawRackInfoFixture(o)}catch(e){
        console.error("Object render failed:",o.id,e);
        if(o.type==="rig")invalidateCAD("steering");else if(o.type==="suspension")invalidateCAD("suspension");
      }
      if(!walkMode){
        try{if(cadObjectReady(o))drawFrontMarker(o);if(selectedIds.includes(o.id)){if(o.type==="shelf"&&showRackLayerMarkers&&labLayoutEditing())drawRackLayerGuides(o);drawSelection(o)}}catch(e){console.error("Object overlay failed:",o.id,e)}
      }
    });
    if(walkMode&&walkCamera.view==="third"){shading?.setScope?.("avatar");drawWalkAvatar();}
    shading?.setScope?.("room");drawPumpWindowGlazing();
    if(!walkMode)drawDimensionOverlay();
  }catch(e){console.error("Scene render failed:",e)}
}
function render(now=0){
  if(walkMode){updateWalkMovement(now);if(walkInputActive()||!walkThirdPose)updateWalkThirdCamera(now);else walkFollowTime=now;}
  const bridge=window.__LABSPACE_THREE_BRIDGE__;
  if(realisticRendering&&bridge){
    try{
      bridge.beginFrame({room:[room.w,room.h,room.d],walk:walkMode});
      drawSceneFrame();
      bridge.renderFrame(getThreeCameraState());
    }catch(error){
      console.warn("LABSPACE PBR stopped; using the engineering renderer:",error);
      window.__LABSPACE_USE_ENGINEERING__("写实渲染中断");
      drawSceneFrame();
    }
  }else drawSceneFrame();
  if(!firstSceneFrame)firstSceneFrame=performance.now();markCADRendered();updateCADMarkers();
  updateWalkStockHint(now);
  requestAnimationFrame(render);
}

function getRay(clientX,clientY){
  const r=canvas.getBoundingClientRect(),x=(clientX-r.left)/r.width*2-1,y=1-(clientY-r.top)/r.height*2;
  const a=transform4(invVP,[x,y,-1,1]),b=transform4(invVP,[x,y,1,1]);
  const near=[a[0]/a[3],a[1]/a[3],a[2]/a[3]],far=[b[0]/b[3],b[1]/b[3],b[2]/b[3]];
  return {origin:near,dir:normalize([far[0]-near[0],far[1]-near[1],far[2]-near[2]])};
}
function intersectGround(ray){
  if(Math.abs(ray.dir[1])<1e-6)return null;
  const t=-ray.origin[1]/ray.dir[1];if(t<0)return null;
  return [ray.origin[0]+ray.dir[0]*t,0,ray.origin[2]+ray.dir[2]*t];
}
function rayObject(ray,o){
  const a=o.yaw||0,c=Math.cos(a),s=Math.sin(a);
  const [cx,cz]=roomToWorld(o.x,o.z);
  const ox=ray.origin[0]-cx,oz=ray.origin[2]-cz;
  const ro=[ox*c-oz*s,ray.origin[1],ox*s+oz*c];
  const rd=[ray.dir[0]*c-ray.dir[2]*s,ray.dir[1],ray.dir[0]*s+ray.dir[2]*c];
  const mn=[-o.w/2,0,-o.d/2],mx=[o.w/2,o.h,o.d/2];
  let tmin=-Infinity,tmax=Infinity;
  for(let i=0;i<3;i++){
    if(Math.abs(rd[i])<1e-8){if(ro[i]<mn[i]||ro[i]>mx[i])return null;}
    else{
      let t1=(mn[i]-ro[i])/rd[i],t2=(mx[i]-ro[i])/rd[i];
      if(t1>t2){const t=t1;t1=t2;t2=t}
      tmin=Math.max(tmin,t1);tmax=Math.min(tmax,t2);
      if(tmin>tmax)return null;
    }
  }
  const t=tmin>0?tmin:tmax;return t>0?t:null;
}
function pickObject(ray){
  let best=null,bestT=Infinity;
  for(const o of objects){if(!isObjectEffectivelyVisible(o)||!cadObjectReady(o))continue;const t=rayObject(ray,o);if(t!==null&&t<bestT){best=o;bestT=t}}
  return best;
}
function updateSelectionUI(){
  const primary=objects.find(o=>o.id===selectedId&&isObjectEffectivelyVisible(o));
  if(uiMeasuredObjectId!==primary?.id)uiMeasuredObjectId=null;
  const count=selectedIds.length;
  $("#selectionChip").textContent=pumpEditState&&primary
    ? primary.name+" · 建模编辑"
    : count>1
      ? "已高亮 "+count+" 个 · "+(primary?primary.name:"")
      : (primary?primary.name:"未选择对象");
  renderList();renderInspector();renderZoneFocusUI();
}
function selectObject(id){
  if(pumpEditState&&id!==pumpEditState.pumpId)pumpEditState=null;
  const o=objects.find(x=>x.id===id&&isObjectEffectivelyVisible(x));
  selectedId=o?o.id:null;
  selectedIds=o?[o.id]:[];
  updateSelectionUI();
}
function toggleObjectSelection(id){
  const o=objects.find(x=>x.id===id&&isObjectEffectivelyVisible(x));
  if(!o)return false;
  if(pumpEditState&&id!==pumpEditState.pumpId)pumpEditState=null;
  const index=selectedIds.indexOf(id);
  if(index>=0){
    selectedIds.splice(index,1);
    if(selectedId===id)selectedId=selectedIds[selectedIds.length-1]||null;
    if(pumpEditState&&pumpEditState.pumpId===id)pumpEditState=null;
  }else{
    selectedIds.push(id);
    selectedId=id;
  }
  updateSelectionUI();
  return selectedIds.includes(id);
}
function addObjectToSelection(id){
  const o=objects.find(x=>x.id===id&&isObjectEffectivelyVisible(x));
  if(!o)return;
  if(pumpEditState&&id!==pumpEditState.pumpId)pumpEditState=null;
  if(!selectedIds.includes(id))selectedIds.push(id);
  selectedId=id;
  updateSelectionUI();
}
function setObjectVisibility(o,visible){
  const next=!!visible;
  if((o.visible!==false)===next)return;
  pushUndoState();
  o.visible=next;
  if(!next&&selectedIds.includes(o.id)){
    selectedIds=selectedIds.filter(id=>id!==o.id);
    if(selectedId===o.id)selectedId=selectedIds[selectedIds.length-1]||null;
    if(pumpEditState&&pumpEditState.pumpId===o.id)pumpEditState=null;
    updateSelectionUI();
  }else{
    renderList();
    if(selectedId===o.id)renderInspector();
  }
  renderZoneFocusUI();
  showToast(next?"已显示："+o.name:"已隐藏："+o.name);
}
function renderList(){
  $("#objectCount").textContent=objects.length+" 个对象";
  const list=$("#objectList");list.innerHTML="";
  objects.forEach(o=>{
    const wrap=document.createElement("div");
    const zoneHidden=!!activeZoneFocus&&o.zoneId!==activeZoneFocus;
    wrap.className="object-row-wrap"+(o.visible===false?" is-hidden":"")+(zoneHidden?" is-zone-hidden":"");
    const b=document.createElement("button");
    b.type="button";
    b.disabled=zoneHidden||o.visible===false;
    b.dataset.objectId=o.id;
    b.className="object-row"+(selectedIds.includes(o.id)?" active":"");
    b.innerHTML=`<span class="object-icon">${typeIcons[o.type]||"□"}</span><span class="object-info"><span class="object-name">${escapeHtml(o.name)}</span><span class="object-meta">${typeNames[o.type]||o.type} · ${o.fixed?"固定":"可移动"}${o.visible===false?" · 已隐藏":zoneHidden?" · 分区外暂时隐藏":""}</span></span><span class="lock">${o.fixed?"▣":""}</span>`;
    b.addEventListener("click",()=>{
      if(labLayoutEditing()){
        if(toggleObjectSelection(o.id))focusObject(o);
      }else{
        selectObject(o.id);
        document.dispatchEvent(new Event("labspace:detail-request"));
      }
    });
    if(o.type==="pump")b.addEventListener("dblclick",()=>{if(labLayoutEditing())enterPumpEditMode(o);});
    const locate=document.createElement("button");
    locate.type="button";locate.className="ui-locate";locate.textContent="定位";
    locate.dataset.uiLocate=o.id;
    locate.disabled=o.visible===false;
    locate.setAttribute("aria-label","定位"+o.name);
    locate.addEventListener("click",()=>revealUIObject(o.id,true));
    const toggle=document.createElement("label");
    toggle.className="model-visibility-switch";
    toggle.title=(o.visible===false?"显示":"隐藏")+"该模型";
    const input=document.createElement("input");
    input.type="checkbox";input.checked=o.visible!==false;input.disabled=zoneHidden||!labLayoutEditing();
    input.setAttribute("aria-label",(o.visible===false?"显示":"隐藏")+o.name);
    input.addEventListener("change",e=>setObjectVisibility(o,e.target.checked));
    const slider=document.createElement("span");slider.className="slider";
    toggle.append(input,slider);
    wrap.append(b,locate,toggle);
    list.appendChild(wrap);
  });
  notifyLabUI();
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function readRackLayerFunctions(o){
  const defs=RACK_LAYER_DEFAULTS[o?.id];
  if(!defs)return [];
  const previous=Array.isArray(o.layerFunctions)?o.layerFunctions:[];
  const oldPublic=Number(o.rackLayerCatalogVersion)<RACK_LAYER_DEFAULT_VERSION
    || !Number.isFinite(Number(o.rackLayerCatalogVersion));
  return defs.map((d,i)=>{
    const current=previous[i]||{};
    const legacyName="第"+(i+1)+"层", previousDefault=previousRackLayers[o.id]?.[i];
    const oldName=oldPublic&&(current.name===legacyName||current.name===previousDefault?.[0]);
    const oldPurpose=oldPublic&&(current.purpose===oldPublicRackPurposes[o.id]||current.purpose===previousDefault?.[1]);
    const name=(typeof current.name==="string"&&!oldName)?current.name:d.name;
    const purpose=(typeof current.purpose==="string"&&!oldPurpose)?current.purpose:d.purpose;
    return {name,purpose,y:d.y};
  });
}
function ensureRackLayerFunctions(o){
  if(!RACK_LAYER_DEFAULTS[o?.id])return [];
  o.layerFunctions=readRackLayerFunctions(o);
  o.rackLayerCatalogVersion=RACK_LAYER_DEFAULT_VERSION;
  return o.layerFunctions;
}
function rackLayerBoundaryYs(o){
  if(o.id==="tool-rack-3")return [.451,.902,1.354,1.880,2.181,2.50];
  if(o.id==="tool-rack-2")return [.226,.602,.977,1.805,2.180,2.50];
  if(o.id==="pump-hose-rack")return [.62,1.18,1.74];
  if(o.id==="pump-blue-rack")return [.52,.92,1.32,1.79,2.00];
  return [];
}
function rackLayerHeightIntervals(o){
  if(o.id==="tool-rack-3")return [
    {name:"第1层",lo:0,hi:.451},
    {name:"第2层",lo:.507,hi:.902},
    {name:"第3层",lo:.959,hi:1.354},
    {name:"第4层",lo:1.410,hi:1.880},
    {name:"第5层",lo:1.936,hi:2.181},
    {name:"第6层",lo:2.238,hi:2.50}
  ];
  if(o.id==="tool-rack-2")return [
    {name:"第1层",lo:0,hi:.226},
    {name:"第2层",lo:.282,hi:.602},
    {name:"第3层",lo:.658,hi:.977},
    {name:"第4层（洞洞板）",lo:1.034,hi:1.805},
    {name:"第5层",lo:1.861,hi:2.180},
    {name:"第6层",lo:2.236,hi:2.50}
  ];
  if(o.id==="pump-hose-rack")return [
    {name:"下层",lo:0,hi:.62},{name:"中层",lo:.62,hi:1.18},{name:"上层",lo:1.18,hi:1.74}
  ];
  if(o.id==="pump-blue-rack")return [
    {name:"第1层",lo:.152,hi:.499},{name:"第2层",lo:.552,hi:.899},
    {name:"第3层",lo:.952,hi:1.299},{name:"第4层",lo:1.352,hi:1.769},{name:"第5层",lo:1.822,hi:2}
  ];
  return [];
}
function rackLayerEditorMarkup(o){
  const layers=ensureRackLayerFunctions(o);
  if(!layers.length)return "";
  return `<div class="section-head" style="margin-top:18px"><div class="section-title">层位功能标注 / RACK LAYER FUNCTIONS</div></div>
    <div class="inspector-note" style="margin:7px 0 10px">选中架子后，三维模型会同步标出各层用途。可直接修改层位名称和用途说明；修改后会保存在布局 JSON 中。</div>
    <div style="display:grid;gap:9px">
      ${layers.map((layer,i)=>`<div style="padding:9px;border:1px solid #334454;border-radius:8px;background:#17232e">
        <div style="display:flex;align-items:center;gap:7px;margin-bottom:7px"><span style="display:inline-grid;place-items:center;min-width:23px;height:23px;border-radius:6px;background:#214b50;color:#8fe2d1;font-size:11px;font-weight:700">${i+1}</span><span style="font-size:11px;color:#b8c7d2;font-weight:650">层位 ${i+1}</span></div>
        <div class="field" style="margin-bottom:6px"><label>层位名称</label><input data-layer-index="${i}" data-layer-field="name" type="text" maxlength="24" value="${escapeHtml(layer.name)}"></div>
        <div class="field"><label>用途说明</label><input data-layer-index="${i}" data-layer-field="purpose" type="text" maxlength="48" value="${escapeHtml(layer.purpose)}"></div>
      </div>`).join("")}
    </div>`;
}
function drawRackLayerGuides(o){
  const ys=rackLayerBoundaryYs(o);if(!ys.length)return;
  const pts=[];
  ys.forEach(y=>{
    const a=localPos(o,-o.w/2-.012,y,-o.d/2-.045);
    const b=localPos(o,o.w/2+.012,y,-o.d/2-.045);
    pts.push(...a,...b);
  });
  drawLines(pts,"#f2c66d",2.0);
}

function renderInspector(){
  const host=$("#inspector"),o=objects.find(x=>x.id===selectedId&&isObjectEffectivelyVisible(x));
  notifyLabUI();
  if(!labLayoutEditing()){host.replaceChildren();return;}
  if(!o){host.innerHTML='<div class="inspector-empty">尚未选择对象。<br>请在左侧对象列表或三维视图中选择一个设备，以编辑其位置、尺寸和朝向。</div>';return;}
  if(pumpEditState&&o.type==="pump"&&o.id===pumpEditState.pumpId){renderPumpEditor(host,o);return;}
  const roomClearances=getRoomClearances(o);
  const clearanceText=item=>item.distance>=0?item.distance.toFixed(2)+" m":"越界 "+Math.abs(item.distance).toFixed(2)+" m";
  host.innerHTML=`
    <div class="selected-head"><div class="selected-symbol">${typeIcons[o.type]||"□"}</div><div><div class="selected-name">${escapeHtml(o.name)}</div><div class="selected-type">${typeNames[o.type]||o.type}</div><div class="tag ${o.fixed?"fixed":""}">${o.fixed?"▣ 固定对象":"↔ 可移动对象"}</div></div></div>
    <div class="section-head"><div class="section-title">所属分区 / ZONE</div></div>
    <div class="field-grid">
      <div class="field full"><label>分区归属（用于左侧分区聚焦）</label><select id="objectZoneSelect">
        <option value="none" ${o.zoneId==="none"?"selected":""}>未分区</option>
        <option value="pump" ${o.zoneId==="pump"?"selected":""}>泵站区</option>
        <option value="test" ${o.zoneId==="test"?"selected":""}>转悬试验区</option>
        <option value="storage" ${o.zoneId==="storage"?"selected":""}>置物区</option>
      </select></div>
    </div>
    <div class="section-head" style="margin-top:14px"><div class="section-title">位置 / POSITION</div></div>
    <div class="field-grid">
      <div class="field"><label>X 距前侧边界</label><div class="unit"><input data-prop="x" type="number" step=".05" value="${o.x.toFixed(2)}"><em>m</em></div></div>
      <div class="field"><label>Y 距右墙侧边界</label><div class="unit"><input data-prop="z" type="number" step=".05" value="${o.z.toFixed(2)}"><em>m</em></div></div>
      <div class="field full"><label>旋转角度</label><div class="unit"><input data-prop="yawDeg" type="number" step="5" value="${(o.yaw*180/Math.PI).toFixed(1)}"><em>°</em></div></div>
    </div>
    <div class="section-head" style="margin-top:18px"><div class="section-title">外形尺寸 / DIMENSIONS</div></div>
    <div class="field-grid">
      <div class="field"><label>${Number.isFinite(o.physicalW)?"标称宽度":"局部 X 尺寸"}</label><div class="unit"><input data-prop="w" type="number" min=".1" step=".05" value="${(o.physicalW??o.w).toFixed(2)}"><em>m</em></div></div>
      <div class="field"><label>${Number.isFinite(o.physicalD)?"标称长度":"局部 Y 尺寸"}</label><div class="unit"><input data-prop="d" type="number" min=".1" step=".05" value="${(o.physicalD??o.d).toFixed(2)}"><em>m</em></div></div>
      <div class="field"><label>高度 Z</label><div class="unit"><input data-prop="h" type="number" min=".1" step=".05" value="${o.h.toFixed(2)}"><em>m</em></div></div>
      <div class="field"><label>对象颜色</label><input data-prop="color" type="color" value="${o.color||"#87949a"}" style="height:34px;padding:3px"></div>
    </div>
    ${o.type==="shelf"?rackLayerEditorMarkup(o):""}
    <div class="section-head" style="margin-top:14px"><div class="section-title">房间四边净距 / ROOM CLEARANCES</div></div>
    <div class="toggle-row"><span>显示该模型四边净距高亮</span><input class="toggle" id="objectClearanceToggle" type="checkbox" ${o.clearanceVisible!==false?"checked":""}></div>
    <div class="inspector-note" style="margin-top:8px">X 方向：门洞墙 <strong>${clearanceText(roomClearances.doorway)}</strong>　后墙 <strong>${clearanceText(roomClearances.rear)}</strong><br>Y 方向：右墙 <strong>${clearanceText(roomClearances.right)}</strong>　左墙 <strong>${clearanceText(roomClearances.left)}</strong><br><span style="color:#8b9bad">可移动和固定模型均可独立显示；依据旋转后的实际占地轮廓计算，越界时以红色标注。顶部「四边净距」开关仍可统一控制所有模型的高亮显示。</span></div>
    <div class="toggle-row"><span>模型可见（关闭后隐藏三维模型）</span><input class="toggle" id="visibilityToggle" type="checkbox" ${o.visible!==false?"checked":""}></div>
    <div class="toggle-row"><span>固定位置（关闭后可拖动）</span><input class="toggle" id="fixedToggle" type="checkbox" ${o.fixed?"checked":""}></div>
    <div class="inspector-note">${escapeHtml(o.desc||"可移动设备。调整前请结合现场管线、供电和安全距离确认。")}</div>
    <div class="inspector-actions">
      <button class="btn" id="duplicateBtn">复制对象</button>
      <button class="btn danger" id="deleteBtn">删除对象</button>
    </div>`;
  const zoneSelect=host.querySelector("#objectZoneSelect");
  if(zoneSelect)zoneSelect.addEventListener("change",()=>{
    const next=zoneSelect.value;
    if(o.zoneId===next)return;
    pushUndoState();
    o.zoneId=next;
    if(activeZoneFocus&&o.zoneId!==activeZoneFocus){
      selectedIds=selectedIds.filter(id=>id!==o.id);
      if(selectedId===o.id)selectedId=selectedIds[selectedIds.length-1]||null;
      if(pumpEditState&&pumpEditState.pumpId===o.id)pumpEditState=null;
    }
    updateSelectionUI();
  });
  host.querySelectorAll("[data-prop]").forEach(inp=>{
    inp.addEventListener("change",()=>{
      const prop=inp.dataset.prop;let v=parseFloat(inp.value);
      if((prop==="color"&&inp.value!==o.color)||(prop!=="color"&&Number.isFinite(v)))pushUndoState();
      if(prop==="color"){o.color=inp.value;}
      else if(Number.isFinite(v)){
        if(prop==="yawDeg")o.yaw=v*Math.PI/180;
        else if(prop==="w" && Number.isFinite(o.physicalW)){o.physicalW=Math.max(.1,v);o.d=o.physicalW;}
        else if(prop==="d" && Number.isFinite(o.physicalD)){o.physicalD=Math.max(.1,v);o.w=o.physicalD;}
        else o[prop]=v;
      }
      if(["w","d","h"].includes(prop)){
        if(Number.isFinite(o.physicalW)){o.physicalW=Math.max(.1,o.physicalW);o.d=o.physicalW;}
        if(Number.isFinite(o.physicalD)){o.physicalD=Math.max(.1,o.physicalD);o.w=o.physicalD;}
        if(!Number.isFinite(o.physicalW)&&o.w<.1)o.w=.1;
        if(!Number.isFinite(o.physicalD)&&o.d<.1)o.d=.1;
        if(o.h<.1)o.h=.1;
      }
      renderList();renderInspector();
    });
  });
  host.querySelectorAll("[data-layer-index][data-layer-field]").forEach(inp=>{
    inp.addEventListener("change",()=>{
      const index=Number(inp.dataset.layerIndex),field=inp.dataset.layerField;
      if(!Number.isInteger(index)||!['name','purpose'].includes(field))return;
      const layers=ensureRackLayerFunctions(o),next=String(inp.value||"").trim();
      if(!layers[index]||!next)return;
      if(layers[index][field]===next)return;
      pushUndoState();layers[index][field]=next;
      renderInspector();showToast("架子第"+(index+1)+"层用途已更新");
    });
  });
  $("#objectClearanceToggle").addEventListener("change",e=>{
    const next=!!e.target.checked;
    if((o.clearanceVisible!==false)!==next)pushUndoState();
    o.clearanceVisible=next;
    renderInspector();
  });
  $("#visibilityToggle").addEventListener("change",e=>setObjectVisibility(o,e.target.checked));
  $("#fixedToggle").addEventListener("change",e=>{if(o.fixed!==e.target.checked)pushUndoState();o.fixed=e.target.checked;renderList();renderInspector();});
  $("#duplicateBtn").addEventListener("click",()=>duplicateObject(o));
  $("#deleteBtn").addEventListener("click",()=>deleteObject(o));
}
function focusObject(o){
  const [wx,wz]=roomToWorld(o.x,o.z);
  camera.target=[wx,Math.max(.7,o.h*.55),wz];
  camera.distance=Math.max(5,Math.max(o.w,o.d)*3.4);
}
function focusObjectGroup(group){
  const members=group.filter(o=>o&&o.visible!==false);
  if(!members.length)return false;
  const points=[];
  members.forEach(o=>{
    [-o.w/2,o.w/2].forEach(x=>{
      [-o.d/2,o.d/2].forEach(z=>{
        points.push(localPos(o,x,0,z),localPos(o,x,o.h,z));
      });
    });
  });
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),zs=points.map(p=>p[2]);
  const minX=Math.min(...xs),maxX=Math.max(...xs);
  const minY=Math.min(...ys),maxY=Math.max(...ys);
  const minZ=Math.min(...zs),maxZ=Math.max(...zs);
  camera.target=[(minX+maxX)/2,Math.max(.7,(minY+maxY)/2),(minZ+maxZ)/2];
  const span=Math.max(maxX-minX,maxZ-minZ,(maxY-minY)*1.15);
  camera.distance=Math.max(5,span*3.4);
  return true;
}
function renderZoneFocusUI(){
  ZONE_DEFINITIONS.forEach(zone=>{
    const button=document.querySelector('[data-zone-focus="'+zone.id+'"]');
    const count=document.getElementById("zoneCount-"+zone.id);
    const total=objects.filter(o=>o.zoneId===zone.id).length;
    const visible=objects.filter(o=>o.zoneId===zone.id&&o.visible!==false).length;
    if(button){
      button.classList.toggle("active",activeZoneFocus===zone.id);
      button.setAttribute("aria-pressed",activeZoneFocus===zone.id?"true":"false");
      button.title=zone.name+"："+visible+" 个模型当前可见 / "+total+" 个已归属模型";
    }
    if(count)count.textContent=String(total);
  });
  const status=document.getElementById("zoneFocusStatus");
  const cancel=document.getElementById("clearZoneFocus");
  if(status){
    if(activeZoneFocus){
      const zone=ZONE_DEFINITIONS.find(z=>z.id===activeZoneFocus);
      const visible=objects.filter(o=>o.zoneId===activeZoneFocus&&o.visible!==false).length;
      status.textContent="当前聚焦："+(zone?.name||activeZoneFocus)+"；显示 "+visible+" 个模型，其余模型暂时隐藏。再次点击当前分区或点击取消聚焦即可恢复。";
    }else{
      status.textContent="未启用分区聚焦，当前显示全部模型。";
    }
  }
  if(cancel)cancel.disabled=!activeZoneFocus;
}
function toggleZoneFocus(zoneId){
  if(!ZONE_DEFINITIONS.some(z=>z.id===zoneId))return;
  if(activeZoneFocus===zoneId){clearZoneFocus();return;}
  if(!activeZoneFocus){
    zoneFocusRestoreState={
      camera:{...camera,target:[...camera.target]},
      selectedId,
      selectedIds:[...selectedIds],
      pumpEditState:pumpEditState?{...pumpEditState}:null
    };
  }
  activeZoneFocus=zoneId;
  selectedId=null;selectedIds=[];pumpEditState=null;
  const group=objects.filter(o=>o.zoneId===zoneId&&o.visible!==false);
  focusObjectGroup(group);
  updateSelectionUI();
  showToast("已聚焦："+(ZONE_DEFINITIONS.find(z=>z.id===zoneId)?.name||zoneId));
}
function clearZoneFocus(restoreState=true,notify=true){
  if(!activeZoneFocus)return;
  activeZoneFocus=null;
  const saved=zoneFocusRestoreState;
  zoneFocusRestoreState=null;
  if(restoreState&&saved){
    camera={...saved.camera,target:[...saved.camera.target]};
    selectedIds=saved.selectedIds.filter(id=>objects.some(o=>o.id===id&&o.visible!==false));
    selectedId=saved.selectedId&&selectedIds.includes(saved.selectedId)?saved.selectedId:(selectedIds[selectedIds.length-1]||null);
    pumpEditState=saved.pumpEditState&&objects.some(o=>o.id===saved.pumpEditState.pumpId&&o.visible!==false)?saved.pumpEditState:null;
  }else{
    selectedId=null;selectedIds=[];pumpEditState=null;
  }
  updateSelectionUI();
  if(notify)showToast("已取消分区聚焦，恢复完整场景");
}
function addObject(type){
  const defaults={
    shelf:{name:"新建储物架",w:1.2,d:.6,h:2.0,color:"#397da9"},
    cabinet:{name:"新建工具柜",w:1.0,d:.65,h:1.7,color:"#9da9a8"},
    table:{name:"新建工作桌",w:1.5,d:.75,h:.85,color:"#a5aaa6"},
    chair:{name:"新建座椅",w:.58,d:.58,h:1.0,color:"#35434d"},
    console:{name:"新建控制台",w:1.2,d:.8,h:1.25,color:"#b8b9ad"},
    cart:{name:"新建工具车",w:.9,d:.55,h:1.0,color:"#697b87"},
    crate:{name:"新建周转箱",w:.65,d:.55,h:.5,color:"#b18b5e"},
    machine:{name:"新建设备箱",w:1.0,d:.8,h:1.4,color:"#82949a"},
    electricCabinet:{name:"新建电气柜",w:.65,d:.75,h:1.8,color:"#c8cbc6"},
    electricCabinetBlue:{name:"新建蓝色双门电气柜",w:.85,d:.72,h:1.9,color:"#1766a6"},
    instrumentPanel:{name:"新建仪表控制台",w:1.0,d:.78,h:1.55,color:"#d8d5c9"},
    doorStorage:{name:"新建靠门组合柜",w:1.2,d:.68,h:1.82,color:"#c7cbc6"},
    computerDesk:{name:"新建电脑桌",w:1.5,d:.8,h:.78,color:"#bfc3bf"},
    suspension:{name:"新建悬架试验台架",w:2.15,d:1.55,physicalW:1.55,physicalD:2.15,h:2.35,color:"#d8d6c9"}
  };
  const d=defaults[type];if(!d)return;
  const isFixed=false;
  const o={id:"obj-"+Date.now()+"-"+Math.floor(Math.random()*1000),...d,type,zoneId:activeZoneFocus||"none",...(type==="electricCabinet"?{modelVariant:"standard-cabinet"}:{}),x:room.w/2,z:room.d/2,yaw:(type==="suspension"||type==="rig")?-Math.PI/2:0,fixed:isFixed,visible:true,desc:type==="suspension"?"新增的悬架试验台架。尺寸为临时占位值，请以现场实测尺寸替换；固定状态可自行切换。":"新添加的可移动对象。请根据实物测量值调整尺寸，并确认移动路径和连接管线。固定状态可自行切换。"};
  pushUndoState();objects.push(o);selectObject(o.id);focusObject(o);showToast("已添加："+o.name);
}
function duplicateObject(o){
  // Deep clone the complete model definition. The copy keeps the same visual variant,
  // but all dimensions, transforms, visibility, layer settings and nested model data
  // belong to a separate object instance.
  const copy=normalizeObjectModelVariant(structuredClone(o));
  copy.id="obj-"+Date.now()+"-"+Math.floor(Math.random()*1000000);
  copy.name=o.name+"（副本）";
  copy.x=o.x+.6;
  copy.z=o.z+.6;
  copy.fixed=false;
  copy.visible=true;
  copy.clearanceVisible=true;
  copy.desc=(o.desc||"")+"\n该对象由独立副本生成；后续位置、尺寸、旋转、显隐、四边净距及内部参数均独立编辑。";
  if(copy.type==="electricCabinet"&&!copy.modelVariant)
    copy.modelVariant="standard-cabinet";
  pushUndoState();
  objects.push(copy);
  selectObject(copy.id);
  focusObject(copy);
  showToast("已创建独立副本："+copy.name);
}
function deleteObject(o){
  if(o.fixed){showToast("固定对象不能删除");return;}
  if(!confirm("确定删除“"+o.name+"”？"))return;
  pushUndoState();objects=objects.filter(x=>x.id!==o.id);selectObject(null);showToast("对象已删除");
}
function showToast(msg){
  const el=$("#toast");el.textContent=msg;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),2100);
}

canvas.addEventListener("contextmenu",e=>e.preventDefault());
canvas.addEventListener("auxclick",e=>{if(e.button===1)e.preventDefault();});
canvas.addEventListener("dblclick",e=>{
  if(walkMode||!labLayoutEditing())return;
  const hit=pickObject(getRay(e.clientX,e.clientY));
  if(hit&&hit.type==="pump"){e.preventDefault();enterPumpEditMode(hit);}
});
canvas.addEventListener("pointerdown",e=>{
  if(walkMode){
    if(e.button===0&&(e.pointerType==="touch"||e.isPrimary!==false)&&!document.pointerLockElement&&!walkDragLook){
      if(walkInputMode==="drag"){
        clearWalkDrag();canvas.focus({preventScroll:true});
        walkDragLook=true;walkLastPointer={id:e.pointerId,x:e.clientX,y:e.clientY,type:e.pointerType};
        $(".app").classList.add("walk-dragging");
        try{canvas.setPointerCapture(e.pointerId);}catch{}
        e.preventDefault();
      }else if(walkInputMode==="paused"&&e.pointerType!=="touch"){
        requestWalkPointerLock(e);e.preventDefault();
      }
    }
    return;
  }
  const ray=getRay(e.clientX,e.clientY);
  if(e.button===0){
    const o=pickObject(ray);
    if(o){
      const movable=labLayoutEditing()&&!o.fixed&&!(pumpEditState&&pumpEditState.pumpId===o.id);
      const hit=movable?intersectGround(ray):null;
      const rp=hit?worldToRoom(hit[0],hit[2]):null;
      dragState={
        kind:movable&&rp?"pending-object":"pending-select",
        obj:o,startX:e.clientX,startY:e.clientY,
        offsetX:rp?o.x-rp[0]:0,offsetZ:rp?o.z-rp[1]:0
      };
      canvas.setPointerCapture(e.pointerId);
    }else{
      dragState={kind:"orbit",x:e.clientX,y:e.clientY};
      canvas.setPointerCapture(e.pointerId);
    }
  }else if(e.button===1||e.button===2){
    e.preventDefault();
    dragState={kind:"pan",x:e.clientX,y:e.clientY,button:e.button};
    canvas.setPointerCapture(e.pointerId);
  }
});
canvas.addEventListener("pointermove",e=>{
  if(walkMode){
    // Pointer lock uses only relative mousemove. Unlocked drag uses only client deltas.
    if(walkInputMode!=="drag"||document.pointerLockElement===canvas){clearWalkDrag();return;}
    if(walkDragLook&&walkLastPointer&&e.pointerId===walkLastPointer.id){
      const r=canvas.getBoundingClientRect();
      if((walkLastPointer.type==="mouse"&&!(e.buttons&1))||e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){
        clearWalkDrag();clearWalkLook();return;
      }
      const dx=e.clientX-walkLastPointer.x,dy=e.clientY-walkLastPointer.y;
      walkLastPointer.x=e.clientX;walkLastPointer.y=e.clientY;queueWalkLook(dx,dy);
    }
    return;
  }
  if(!dragState)return;
  if(dragState.kind==="pending-object"||dragState.kind==="pending-select"){
    const distance=Math.hypot(e.clientX-dragState.startX,e.clientY-dragState.startY);
    if(distance>4&&dragState.kind==="pending-object"){
      addObjectToSelection(dragState.obj.id);
      dragState.kind="object";
      dragState.historyRecorded=false;
    }
    if(distance>4&&dragState.kind==="pending-select"&&!labLayoutEditing()){
      dragState={kind:"orbit",x:dragState.startX,y:dragState.startY};
    }
    if(dragState.kind!=="object"&&dragState.kind!=="orbit")return;
  }
  if(dragState.kind==="object"){
    const hit=intersectGround(getRay(e.clientX,e.clientY));
    if(hit){
      const rp=worldToRoom(hit[0],hit[2]);
      const nextX=rp[0]+dragState.offsetX,nextZ=rp[1]+dragState.offsetZ;
      if(Math.abs(nextX-dragState.obj.x)>1e-7||Math.abs(nextZ-dragState.obj.z)>1e-7){
        if(!dragState.historyRecorded){pushUndoState();dragState.historyRecorded=true;}
        dragState.obj.x=nextX;dragState.obj.z=nextZ;
      }
      syncInspectorPosition();renderList();
    }
  }else if(dragState.kind==="orbit"){
    const dx=e.clientX-dragState.x,dy=e.clientY-dragState.y;
    camera.yaw-=dx*.008;camera.pitch=Math.max(.08,Math.min(1.48,camera.pitch+dy*.006));
    dragState.x=e.clientX;dragState.y=e.clientY;
  }else if(dragState.kind==="pan"){
    const dx=e.clientX-dragState.x,dy=e.clientY-dragState.y;
    panCameraScreen(dx,dy);
    dragState.x=e.clientX;dragState.y=e.clientY;
  }
});
function panCameraScreen(dx,dy){
  const cp=Math.cos(camera.pitch),sp=Math.sin(camera.pitch),sy=Math.sin(camera.yaw),cy=Math.cos(camera.yaw);
  const eye=[camera.target[0]+camera.distance*cp*sy,camera.target[1]+camera.distance*sp,camera.target[2]+camera.distance*cp*cy];
  const forward=normalize([camera.target[0]-eye[0],camera.target[1]-eye[1],camera.target[2]-eye[2]]);
  let right=normalize(cross(forward,[0,1,0]));
  if(!Number.isFinite(right[0])||Math.hypot(right[0],right[1],right[2])<1e-6) right=[1,0,0];
  let up=normalize(cross(right,forward));
  if(!Number.isFinite(up[0])||Math.hypot(up[0],up[1],up[2])<1e-6) up=[0,1,0];
  const rate=Math.max(0.0025,camera.distance*0.00115);
  const mx=-dx*rate,my=dy*rate;
  camera.target[0]+=right[0]*mx+up[0]*my;
  camera.target[1]+=right[1]*mx+up[1]*my;
  camera.target[2]+=right[2]*mx+up[2]*my;
}
function endDrag(){dragState=null;}
document.addEventListener("keydown",e=>{
  if(document.getElementById('stockWindow')?.open){clearWalkInput(true);return;}
  if(walkMode){
    const key=e.key.toLowerCase();
    if(key==="escape"){
      e.preventDefault();
      pauseWalkInput("鼠标已解锁。点击重新锁定后继续漫游。");
      return;
    }
    if(handleWalkCrouchKey(e))return;
    if(!walkInputActive()||!walkPlainTarget(e))return;
    // Ctrl+W/S/D/A and Ctrl+F5 are browser shortcuts. Arrow keys work while Ctrl
    // is physically held; C can be held with WASD without a browser shortcut.
    if(e.ctrlKey&&!(key.startsWith("arrow")&&[...walkCrouchKeys].some(k=>k.startsWith("Control"))))return;
    if(key==="e"){e.preventDefault();if(!e.repeat)openWalkStock();return;}
    if(key==="v"){e.preventDefault();if(!e.repeat)toggleWalkPerspective();return;}
    if(e.code==="Space"||key===" "){
      e.preventDefault();if(!e.repeat)requestWalkJump();return;
    }
    if(["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright","shift"].includes(key)){
      e.preventDefault();walkKeys.add(key);
    }
    return;
  }
  const modifier=e.ctrlKey||e.metaKey;
  if(labLayoutEditing()&&modifier&&!e.altKey&&!e.target.matches?.("input,textarea,[contenteditable]")){
    const key=e.key.toLowerCase();
    if(key==="z"){
      e.preventDefault();
      if(e.shiftKey)redoLayout();else undoLayout();
      return;
    }
    if(key==="y"){
      e.preventDefault();redoLayout();return;
    }
  }
  if(e.key==="Escape"&&pumpEditState)exitPumpEditMode();
});
document.addEventListener("keyup",e=>{
  walkKeys.delete(e.key.toLowerCase());
  if(e.code==="Space"||e.key===" ")walkJumpHeld=false;
  if(e.code==="KeyC"||e.key.toLowerCase()==="c")walkCrouchKeys.delete("KeyC");
  if(e.code==="ControlLeft"||e.code==="ControlRight")walkCrouchKeys.delete(e.code);
  else if(e.key==="Control")walkCrouchKeys.delete("Control");
});
window.addEventListener("blur",()=>{if(walkMode)pauseWalkInput("窗口失去焦点，漫游已暂停。");});
document.addEventListener("visibilitychange",()=>{if(walkMode&&document.hidden)pauseWalkInput("页面暂时离开，漫游已暂停。");});
document.addEventListener("mousemove",e=>{
  if(!walkMode||walkInputMode!=="locked"||document.pointerLockElement!==canvas||!e.isTrusted)return;
  const dx=e.movementX,dy=e.movementY;
  if(walkDiscardFirst){walkDiscardFirst=false;if(Math.hypot(dx,dy)>48)return;}
  if(performance.now()<walkLockGuardUntil&&Math.hypot(dx,dy)>96)return;
  queueWalkLook(dx,dy);
});
document.addEventListener("pointerlockchange",()=>{
  if(document.pointerLockElement===canvas){
    if(walkMode&&(walkInputMode==="pending"||walkInputMode==="locked")&&!document.hidden)acceptWalkLock();
    else document.exitPointerLock(); // A late lock must not capture the cursor after exit.
  }else if(walkMode&&(walkInputMode==="locked"||walkInputMode==="pending")){
    pauseWalkInput("鼠标已解锁。点击重新锁定后继续漫游。",false);
  }
});
document.addEventListener("pointerlockerror",()=>failWalkLock(walkLockRequest));
function finishPointerInteraction(e){
  if(walkMode){if(e.pointerId===walkLastPointer?.id)clearWalkDrag();return;}
  if(dragState&&(dragState.kind==="pending-select"||dragState.kind==="pending-object")){
    if(labLayoutEditing())toggleObjectSelection(dragState.obj.id);
    else {
      const ray=getRay(e.clientX,e.clientY),box=boxHit(dragState.obj,ray)||directLayerHit(dragState.obj,ray);
      if(box){dragState=null;locateStock(box.id);return;}
      selectObject(dragState.obj.id);
    }
  }
  dragState=null;
}
function cancelPointerInteraction(e){
  if(walkMode){if(!e||e.pointerId===walkLastPointer?.id){clearWalkDrag();clearWalkLook();}return;}
  dragState=null;
}
canvas.addEventListener("pointerup",finishPointerInteraction);
canvas.addEventListener("pointercancel",cancelPointerInteraction);
canvas.addEventListener("lostpointercapture",e=>{if(walkMode&&walkDragLook&&e.pointerId===walkLastPointer?.id){clearWalkDrag();clearWalkLook();}});
canvas.addEventListener("pointerleave",e=>{if(walkMode&&walkInputMode==="drag"&&walkDragLook&&e.pointerId===walkLastPointer?.id&&e.pointerType!=="touch"){clearWalkDrag();clearWalkLook();}});
document.addEventListener("pointerup",e=>{if(walkMode&&walkDragLook&&e.pointerId===walkLastPointer?.id)clearWalkDrag();});
canvas.addEventListener("wheel",e=>{
  if(walkMode){e.preventDefault();return;}
  e.preventDefault();camera.distance=Math.max(.8,Math.min(35,camera.distance*Math.exp(e.deltaY*.001)));
},{passive:false});
function syncInspectorPosition(){
  if(!selectedId)return;
  const o=objects.find(x=>x.id===selectedId);if(!o)return;
  const x=$('#inspector [data-prop="x"]'),z=$('#inspector [data-prop="z"]');
  if(x)x.value=o.x.toFixed(2);if(z)z.value=o.z.toFixed(2);
}

$("#walkthroughBtn").addEventListener("click",()=>{$("#walkIntro").hidden=false;});
$("#walkCancelBtn").addEventListener("click",()=>{$("#walkIntro").hidden=true;});
$("#walkStartBtn").addEventListener("click",startWalkthrough);
$("#walkResumeBtn").addEventListener("click",requestWalkPointerLock);
$("#walkDragBtn").addEventListener("click",enableWalkDrag);
$("#walkCaptureBtn").addEventListener("click",requestWalkPointerLock);
$("#walkExitBtn").addEventListener("click",exitWalkthrough);
for(const b of document.querySelectorAll("[data-touch-walk]")){
  const action=b.dataset.touchWalk;
  b.addEventListener("pointerdown",e=>{
    if(!walkInputActive()||e.pointerType!=="touch")return;
    e.preventDefault();try{b.setPointerCapture(e.pointerId);}catch{}
    if(["w","a","s","d"].includes(action))walkTouchKeys.set(e.pointerId,action);
    else if(action==="crouch")walkCrouchKeys.add("Touch"+e.pointerId);
    else if(action==="jump"){walkTouchKeys.set(e.pointerId,"jump");requestWalkJump();}
    else if(action==="view")toggleWalkPerspective();
    else if(action==="stock")openWalkStock();
  });
  const release=e=>{const key=walkTouchKeys.get(e.pointerId);walkTouchKeys.delete(e.pointerId);walkCrouchKeys.delete("Touch"+e.pointerId);if(key==="jump"&&![...walkTouchKeys.values()].includes("jump"))walkJumpHeld=false;};
  for(const event of ["pointerup","pointercancel","lostpointercapture"])b.addEventListener(event,release);
}

document.querySelectorAll("[data-add]").forEach(b=>b.addEventListener("click",()=>addObject(b.dataset.add)));
document.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll("[data-view]").forEach(x=>x.classList.remove("active"));b.classList.add("active");
  viewMode=b.dataset.view;
  if(viewMode==="door"){camera.yaw=-Math.PI/2;camera.pitch=.40;camera.distance=13.2;camera.target=[0,1,0];}
  if(viewMode==="3d"){camera.yaw=.72;camera.pitch=.48;camera.distance=14.2;camera.target=[0,1,0];}
  if(viewMode==="top"){camera.yaw=0;camera.pitch=1.47;camera.distance=14.8;camera.target=[0,0,0];}
  if(viewMode==="front"){camera.yaw=0;camera.pitch=.08;camera.distance=14.8;camera.target=[0,1.6,0];}
}));
document.querySelectorAll("[data-zone-focus]").forEach(button=>{
  button.addEventListener("click",()=>toggleZoneFocus(button.dataset.zoneFocus));
});
$("#clearZoneFocus").addEventListener("click",()=>clearZoneFocus());
$("#gridToggle").addEventListener("click",e=>{showGrid=!showGrid;e.target.classList.toggle("active",showGrid);e.target.textContent="网格 "+(showGrid?"ON":"OFF")});
$("#clearanceToggle").addEventListener("click",e=>{
  showRoomClearanceHighlights=!showRoomClearanceHighlights;
  e.currentTarget.classList.toggle("active",showRoomClearanceHighlights);
  e.currentTarget.textContent="四边净距 "+(showRoomClearanceHighlights?"ON":"OFF");
});
$("#objectDimensionsToggle").addEventListener("click",e=>{
  showObjectDimensions=!showObjectDimensions;
  e.currentTarget.classList.toggle("active",showObjectDimensions);
  e.currentTarget.textContent="自身尺寸 "+(showObjectDimensions?"ON":"OFF");
});
$("#realisticToggle").addEventListener("click",()=>setRealisticMode(!realisticRendering));
$("#rackMarkersToggle").addEventListener("click",e=>{
  showRackLayerMarkers=!showRackLayerMarkers;
  e.currentTarget.classList.toggle("active",showRackLayerMarkers);
  e.currentTarget.textContent="层位标识 "+(showRackLayerMarkers?"ON":"OFF");
});
$("#undoBtn").addEventListener("click",undoLayout);
$("#redoBtn").addEventListener("click",redoLayout);
$("#applyRoom").addEventListener("click",()=>{
  const nextRoom={w:Math.max(4,Number($("#roomW").value)||initialRoom.w),d:Math.max(4,Number($("#roomD").value)||initialRoom.d),h:Math.max(2,Number($("#roomH").value)||initialRoom.h),grid:Math.max(.1,Number($("#gridStep").value)||.5)};
  if(Object.keys(nextRoom).some(k=>nextRoom[k]!==room[k]))pushUndoState();
  room.w=nextRoom.w;room.d=nextRoom.d;room.h=nextRoom.h;room.grid=nextRoom.grid;
  $("#roomSizeChip").textContent=room.w.toFixed(2)+" m × "+room.d.toFixed(2)+" m";
  renderInspector();
  showToast("空间参数已应用");
});
$("#focusBtn").addEventListener("click",()=>{const o=objects.find(x=>x.id===selectedId);if(o)focusObject(o);else showToast("请先选择一个对象")});
$("#resetBtn").addEventListener("click",()=>{
  if(!confirm("恢复原始布局？当前未导出的修改将丢失。"))return;
  pushUndoState();clearZoneFocus(false,false);room={...initialRoom};objects=structuredClone(initialObjects).map(o=>normalizeObjectModelVariant({...o,visible:true}));selectObject(null);
  $("#roomW").value=room.w;$("#roomD").value=room.d;$("#roomH").value=room.h;$("#gridStep").value=room.grid;
  $("#roomSizeChip").textContent=room.w.toFixed(2)+" m × "+room.d.toFixed(2)+" m";
  camera={yaw:-Math.PI/2,pitch:.40,distance:13.2,target:[0,1,0]};showToast("已恢复原始布局");
});
function snapshot(){return {app:"LABSPACE",version:"public-v2",storageLayoutRevision:2,coordinateSystem:"lower-left-floor-corner",coordinateDescription:"O is the corner of the doorway wall and the right wall; plan X points from the doorway wall towards the rear wall, plan Y from the right wall towards the left wall, and Z is vertical. x/z retain the plan X/Y coordinates in metres.",savedAt:new Date().toISOString(),room,objects,selectedId,selectedIds};}
function saveLocal(){
  try{localStorage.setItem("labspace-public-layout-v1",JSON.stringify(snapshot()));showToast("布局已保存到本机浏览器");}
  catch(e){showToast("本地保存失败，请导出 JSON 备份");}
}
$("#saveBtn").addEventListener("click",saveLocal);$("#saveLocalBtn").addEventListener("click",saveLocal);
// Update only fields that still have the v1 default. Explicit edits, removed items
// and user-added objects are kept. The old data remains reversible until Save.
const legacyRooms = {"w":8,"d":10,"h":4.1,"doorHeight":2.5};
const legacyIds = {"aux-control-cabinet":"obj-1793600542683-951","pump-control-cabinet":"obj-1793671232771-462","aux-wall-column":"obj-1794488130204-99"};
const legacyObjectValues = {
  "steering-rig": {
    "x": 6.25,
    "z": 7.5,
    "w": 3.3,
    "physicalD": 3.3,
    "h": 2.8
  },
  "suspension-rig": {
    "x": 3.0,
    "z": 8.75,
    "w": 2.1,
    "d": 1.3,
    "physicalW": 1.3,
    "physicalD": 2.1
  },
  "pump-station": {
    "x": 4.75,
    "z": 2.5,
    "h": 2.6
  },
  "computer-desk": {
    "x": 4.75,
    "z": 6.25
  },
  "right-upper-box": {
    "x": 7.75,
    "z": 5.5,
    "d": 0.4
  },
  "right-lower-box": {
    "x": 5.0,
    "z": 7.5
  },
  "operator-chair": {
    "x": 4.0,
    "z": 6.25,
    "w": 0.6,
    "d": 0.6
  },
  "aux-control-cabinet": {
    "x": 5.0,
    "z": 9.75,
    "d": 0.4
  },
  "pump-control-cabinet": {
    "x": 5.75,
    "z": 4.25
  },
  "left-wall-fixed-column": {
    "x": 0.25,
    "z": 4.75,
    "w": 0.2,
    "h": 2.7
  },
  "aux-wall-column": {
    "z": 0.0,
    "w": 0.4
  },
  "tool-rack-2": {
    "x": 0.5,
    "z": 5.75
  },
  "tool-rack-3": {
    "x": 0.5,
    "z": 3.25
  }
};
function migratePublicV1(data){
  if(data.version!=="public-v1") return data;
  const updatedRoom={...data.room};
  for(const [key,old] of Object.entries(legacyRooms)){
    if(updatedRoom[key]===old) updatedRoom[key]=initialRoom[key];
  }
  const updatedObjects=data.objects.map(item=>{
    const values=legacyObjectValues[item.id];
    const id=legacyIds[item.id]||item.id;
    const original=initialObjects.find(o=>o.id===id);
    if(!original||!values) return item;
    const next={...item,id};
    for(const [key,old] of Object.entries(values)){
      if(next[key]===old) next[key]=original[key];
    }
    return next;
  });
  return {...data,version:"public-v2",room:updatedRoom,objects:updatedObjects};
}
function normalizeLayoutObjects(rawObjects, roomInfo, coordinateSystem){
  const legacy=coordinateSystem!=="lower-left-floor-corner";
  const obsoleteIds=new Set(["left-long-shelf","tool-rack-1"]);
  return rawObjects.filter(raw=>!obsoleteIds.has(raw.id)).map(raw=>{
    const item={...raw};
    if(legacy){
      item.x=Number(item.x||0)+roomInfo.w/2;
      item.z=roomInfo.d/2-Number(item.z||0);
    }
    const base=initialObjects.find(d=>d.id===item.id);
    if(base&&base.id==="pump-station") {
      const savedRevision=Number(item.pumpModel?.modelRevision)||0;
      const baseRevision=Number(base.pumpModel?.modelRevision)||9;
      if(savedRevision<baseRevision)item.pumpModel=structuredClone(base.pumpModel);
    }
    const merged=base?{...base,...item,type:base.type}:item;
    merged.visible=merged.visible!==false;
    return normalizeObjectModelVariant(merged);
  });
}
function downloadJSON(){
  const blob=new Blob([JSON.stringify(snapshot(),null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="labspace-layout-"+new Date().toISOString().slice(0,10)+".json";a.click();URL.revokeObjectURL(url);showToast("布局 JSON 已导出");
}
$("#exportBtn").addEventListener("click",downloadJSON);
$("#importBtn").addEventListener("click",()=>$("#fileInput").click());
$("#fileInput").addEventListener("change",e=>{
  const f=e.target.files[0];if(!f||!labLayoutEditing()){e.target.value="";return;}
  const reader=new FileReader();reader.onload=()=>{
    try{
      let data=JSON.parse(reader.result);
      if(!data.room||!Array.isArray(data.objects))throw new Error("格式不正确");
      data=migratePublicV1(data);
      clearZoneFocus(true,false);
      pushUndoState();
      room={...initialRoom,...data.room};
      const imported=normalizeLayoutObjects(data.objects,room,data.coordinateSystem);
      const importedIds=new Set(imported.map(o=>o.id));
      const missing=initialObjects.filter(o=>!importedIds.has(o.id)).map(o=>normalizeObjectModelVariant({...o,visible:true}));
      objects=[...imported,...missing];selectObject(null);
      $("#roomSizeChip").textContent=room.w.toFixed(2)+" m × "+room.d.toFixed(2)+" m";
      $("#roomW").value=room.w;$("#roomD").value=room.d;$("#roomH").value=room.h;$("#gridStep").value=room.grid;
      showToast("布局导入成功");
    }catch(err){alert("导入失败："+err.message)}
    e.target.value="";
  };reader.readAsText(f);
});

try{
  const saved=localStorage.getItem("labspace-public-layout-v1");
  if(saved){
    const raw=JSON.parse(saved);
    if(raw.room&&Array.isArray(raw.objects)){
      const data=migratePublicV1(raw);
      room={...room,...data.room};
      objects=normalizeLayoutObjects(data.objects,room,data.coordinateSystem);
      // Upgrade an old saved layout once; retain every other user edit or custom object.
      if(Number(data.storageLayoutRevision||0)<2){
        const ids=new Set(objects.map(o=>o.id));
        const appeared=initialObjects.filter(o=>["pump-hose-rack","pump-blue-rack"].includes(o.id)&&!ids.has(o.id));
        objects.push(...appeared.map(o=>normalizeObjectModelVariant({...structuredClone(o),visible:true})));
      }
    }
  }
}catch(e){}
$("#roomW").value=room.w;$("#roomD").value=room.d;$("#roomH").value=room.h;$("#gridStep").value=room.grid;
$("#roomSizeChip").textContent=room.w.toFixed(2)+" m × "+room.d.toFixed(2)+" m";
// UI-only accessors: copy display facts; reuse the existing focus and selection routines.
function revealUIObject(id,focus=false){
  const o=objects.find(item=>item.id===id&&item.visible!==false);
  if(!o)return false;
  if(activeZoneFocus&&o.zoneId!==activeZoneFocus)clearZoneFocus(false,false);
  selectObject(o.id);
  if(focus)focusObject(o);
  return true;
}
function readLabUI(){
  const o=objects.find(item=>item.id===selectedId&&isObjectEffectivelyVisible(item));
  const clear=o?getRoomClearances(o):null;
  const catalog=objects.map(item=>({
    id:item.id,name:item.name,zone:item.zoneId,visible:item.visible!==false,layers:readRackLayerFunctions(item)
  }));
  return {
    catalog,
    selected:o?{
      ...catalog.find(item=>item.id===o.id),type:typeNames[o.type]||o.type,fixed:o.fixed,
      dimensions:[o.w,o.d,o.h],clearances:Object.fromEntries(Object.entries(clear).map(([name,item])=>[name,item.distance]))
    }:null,
    measured:!!o&&uiMeasuredObjectId===o.id&&!labLayoutEditing()
  };
}
// 此段只在本地服务响应中嵌入现有场景闭包，使用与原渲染器相同的坐标、层高及投影。
let inventoryTarget=null;
// 油管架前的泵站会遮住下层。只在定位浏览时隐藏前景，退出聚焦或进入编辑即恢复。
const visibleInLayout=isObjectEffectivelyVisible;
isObjectEffectivelyVisible=function(o){
  if(inventoryTarget?.id==='pump-hose-rack'&&selectedId===inventoryTarget.id&&activeZoneFocus==='pump'
     &&!walkMode&&!labLayoutEditing()&&o?.id==='pump-station')return false;
  return visibleInLayout(o);
};
window.focusInventoryLayer=(id,num)=>{
  const o=objects.find(row=>row.id===id&&row.visible!==false);
  if(!o||!rackLayerHeightIntervals(o)[num-1])return false;
  if(activeZoneFocus!==o.zoneId)toggleZoneFocus(o.zoneId);
  inventoryTarget={id,num};
  if(!revealUIObject(id,true))return false;
  const aspect=canvas.clientWidth/Math.max(canvas.clientHeight,1);
  camera.yaw=(o.yaw||0)+Math.PI+.11;
  camera.pitch=.135;
  camera.target[1]=o.h*.5;
  camera.distance=Math.max(o.h*1.63,o.w*1.6/Math.max(.45,aspect))+.25;
  return true;
};
function markInventoryLayer(){
  if(!inventoryTarget||walkMode||labLayoutEditing()||selectedId!==inventoryTarget.id)return;
  const o=objects.find(x=>x.id===selectedId);
  if(!o||!isObjectEffectivelyVisible(o))return;
  const span=rackLayerHeightIntervals(o)[inventoryTarget.num-1];
  if(!span)return;
  const points=[[-1,span.lo],[1,span.lo],[1,span.hi],[-1,span.hi]]
    .map(([x,h])=>projectOverlayPoint(localPos(o,x*o.w*.5,h,-o.d*.5-.012)));
  if(points.some(p=>!p))return;
  const ctx=measureCtx;
  ctx.save();ctx.setTransform(overlayDpr,0,0,overlayDpr,0,0);
  ctx.beginPath();points.forEach(({x,y},i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();
  ctx.fillStyle='rgba(30,232,195,.14)';ctx.fill();
  ctx.strokeStyle='#024c4d';ctx.lineWidth=5;ctx.stroke();
  ctx.strokeStyle='#60ffe0';ctx.lineWidth=2.5;ctx.stroke();
  const x=Math.max(...points.map(p=>p.x)),y=points.reduce((v,p)=>v+p.y/4,0);
  const cx=Math.min(canvas.clientWidth-28,x+26);
  ctx.fillStyle='#045a56';ctx.beginPath();ctx.roundRect(cx-20,y-13,40,26,5);ctx.fill();
  ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 13px Segoe UI';
  ctx.fillText('L'+String(inventoryTarget.num).padStart(2,'0'),cx,y);
  ctx.restore();
}


const stockMap=window.inventoryMap;
const stockDialog=document.getElementById('stockWindow');
const stockActions=document.createElement('div');stockActions.id='stockActions';stockActions.hidden=true;
const stockTarget=document.createElement('button');
stockTarget.id='stockTarget';stockTarget.type='button';stockTarget.hidden=true;
const stockCancel=document.createElement('button');stockCancel.id='stockCancel';stockCancel.type='button';stockCancel.textContent='取消';
stockCancel.setAttribute('aria-label','取消库位及分区聚焦，保持当前视角');
stockActions.append(stockTarget,stockCancel);canvas.parentElement.append(stockActions);
function showStockActions(show){stockTarget.hidden=!show;stockActions.hidden=!show;}
function placeStockActions(bounds=null){
  if(stockActions.hidden)return;
  const pad=10,stage=canvas.parentElement,w=stockActions.offsetWidth,h=stockActions.offsetHeight;
  const maxX=Math.max(pad,stage.clientWidth-w-pad),maxY=Math.max(pad,stage.clientHeight-h-pad);
  let x=pad,y=maxY-52;
  if(bounds){
    const right=canvas.offsetLeft+bounds.right,left=canvas.offsetLeft+bounds.left;
    const top=canvas.offsetTop+bounds.top,bottom=canvas.offsetTop+bounds.bottom;
    x=right+12<=maxX?right+12:left-w-12>=pad?left-w-12:(left+right-w)/2;
    y=(top+bottom-h)/2;
    if(right+12>maxX&&left-w-12<pad)y=top-h-12>=pad?top-h-12:bottom+12;
  }
  stockActions.style.left=Math.round(Math.max(pad,Math.min(maxX,x)))+'px';
  stockActions.style.top=Math.round(Math.max(pad,Math.min(maxY,y)))+'px';
}
let stockBox=null,stockFrame=null,pendingStockPlace='',pendingStockItem='',stockCloseLocation='',stockReturnState=null;
const canonicalStockPlace=id=>stockMap.retiredSlots?.[id]||id;
function captureStockView(){
  return {camera:structuredClone(camera),viewMode,zone:activeZoneFocus,zoneRestore:structuredClone(zoneFocusRestoreState),
    selectedId,selectedIds:[...selectedIds],pumpEditState:structuredClone(pumpEditState),measured:uiMeasuredObjectId,
    inventoryTarget:structuredClone(inventoryTarget),boxId:stockBox?.id||'',place:stockTarget.dataset.place||'',
    stockVisible:!stockActions.hidden,walk:walkMode,walkCamera:structuredClone(walkCamera),walkVerticalSpeed,walkReturn:structuredClone(walkReturnCamera),
    scrollX:window.scrollX,scrollY:window.scrollY};
}
function restoreStockView(saved){
  if(!saved)return;
  camera=structuredClone(saved.camera);viewMode=saved.viewMode;
  activeZoneFocus=saved.zone;zoneFocusRestoreState=structuredClone(saved.zoneRestore);
  selectedId=saved.selectedId;selectedIds=[...saved.selectedIds];pumpEditState=structuredClone(saved.pumpEditState);
  uiMeasuredObjectId=saved.measured;inventoryTarget=structuredClone(saved.inventoryTarget);
  stockBox=stockMap.slots.find(b=>b.id===saved.boxId)||null;stockTarget.dataset.place=saved.place;
  showStockActions(saved.stockVisible);
  if(saved.walk&&walkMode){walkCamera=structuredClone(saved.walkCamera);walkVerticalSpeed=saved.walkVerticalSpeed||0;walkReturnCamera=structuredClone(saved.walkReturn);clearWalkInput(true);}
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===viewMode));
  updateSelectionUI();
  window.scrollTo(saved.scrollX,saved.scrollY);
}
const sharedStockOrigin=window.LAB102_DEPLOYMENT.inventoryOrigin;
const publicStockEmbed=location.origin==='https://xuqixu-fzu.github.io';
function normalizeStockItem(raw){
  const id=String(raw||'').trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_.-]{0,31}$/.test(id)?id:'';
}
function stockFrameUrl(place,item){
  const query=new URLSearchParams();
  if(publicStockEmbed)query.set('embed','1');
  if(item)query.set('item',item);else if(place)query.set('place',place);
  return (publicStockEmbed?sharedStockOrigin+'/':'./inventory.html')+'?'+query.toString();
}
let stockRequestId=0,stockWaitTimer=0,stockResume=false,stockReceived=false,stockReturnWalk=null;
const stockOverlay=document.createElement("div");stockOverlay.id="stockConnection";stockOverlay.hidden=true;
stockOverlay.innerHTML='<div><strong id="stockConnectionTitle" role="status">正在连接物资台账…</strong><p id="stockConnectionText">将保留当前视角和所选库位。</p><button class="btn primary" id="stockRetry" hidden>重试连接</button><button class="btn" id="stockQuit">返回场景</button></div>';
stockDialog.append(stockOverlay);
function stockProgress(state){
  clearTimeout(stockWaitTimer);stockWaitTimer=0;
  stockOverlay.hidden=state==="ready";
  if(state==="ready")return;
  $("#stockConnectionTitle").textContent=state==="failed"?"台账连接暂未成功":"正在连接物资台账…";
  $("#stockConnectionText").textContent=state==="failed"?"网络可能较慢。可以重试，或返回当前场景。":"正在等待台账确认数据可用。";
  $("#stockRetry").hidden=state!=="failed";
  if(state!=="failed")stockWaitTimer=setTimeout(()=>{if(stockDialog.open)stockProgress("failed");},9000);
}
function sendStockPlace(){
  if(!stockFrame||!stockDialog.open)return;
  if(publicStockEmbed)stockFrame.contentWindow.postMessage({type:"labspace:stock-open",place:pendingStockItem?"":pendingStockPlace,resume:stockResume||!!pendingStockItem,requestId:stockRequestId},sharedStockOrigin);
  else if(!pendingStockItem&&!stockResume)stockFrame.contentWindow.postMessage({openStock:pendingStockPlace},location.origin==="null"?"*":location.origin);
}
function openStock(id="",item="",resume=false){
  id=canonicalStockPlace(id);item=normalizeStockItem(item);
  if(!stockDialog.open){if(walkMode)pauseWalkInput("物资窗口已打开，漫游已暂停");stockReturnState=captureStockView();}
  pendingStockPlace=item?"":id;pendingStockItem=item;stockResume=resume;stockRequestId++;
  stockProgress("loading");
  if(!stockDialog.open)stockDialog.showModal();
  if(!stockFrame){
    stockReceived=false;stockFrame=document.createElement("iframe");stockFrame.title="物资管理";
    stockFrame.src=stockFrameUrl(pendingStockPlace,pendingStockItem);
    stockFrame.addEventListener("load",()=>{if(!stockDialog.open)return;sendStockPlace();if(!publicStockEmbed)stockProgress("ready");});
    stockDialog.insertBefore(stockFrame,stockOverlay);
  }else if(pendingStockItem){stockReceived=false;stockFrame.src=stockFrameUrl("",pendingStockItem);}
  else{sendStockPlace();if(!publicStockEmbed)stockProgress("ready");}
}
$("#stockRetry").onclick=()=>{
  stockRequestId++;stockProgress("loading");
  if(!stockReceived){stockFrame.src=stockFrameUrl(pendingStockPlace,pendingStockItem);}
  else {stockResume=true;sendStockPlace();}
};
$("#stockQuit").onclick=()=>stockDialog.close();
$("#stockOpen").onclick=()=>openStock("","",!!stockFrame);
$("#stockReturnBtn").onclick=()=>{openStock("","",true);$("#stockReturnBtn").hidden=true;};
$("#walkReturnBtn").onclick=()=>{
  const saved=stockReturnWalk;if(!saved||!cadModelsReady())return;
  const w=saved.walkCamera;walkCollisionCache=new WeakMap();
  if(walkPointBlocked(w.x,w.z,(w.bodyHeight||WALK_BODY_HEIGHT)+(w.footY||0),w.footY||0)){showToast("原漫游位置已被占用，无法安全恢复");return;}
  walkMode=true;$(".app").classList.add("walk-mode");$("#walkHud").hidden=false;$("#walkIntro").hidden=true;
  restoreStockView(saved);walkThirdPose=null;walkFollowTime=0;stockReturnWalk=null;
  $("#walkReturnBtn").hidden=true;$("#stockReturnBtn").hidden=true;
  updateWalkPostureUI();pauseWalkInput("已返回原位置，点击继续漫游",false);
  if(matchMedia("(pointer: coarse)").matches)enableWalkDrag();
};
stockTarget.onclick=()=>openStock(stockTarget.dataset.place);
stockCancel.onclick=()=>cancelStockSelection();
stockDialog.addEventListener('click',e=>{if(e.target===stockDialog)stockDialog.close();});
function cancelStockSelection(){
  // Clear the inventory selection and zone visibility filter without restoring the old camera.
  inventoryTarget=null;stockBox=null;showStockActions(false);stockTarget.dataset.place='';
  pendingStockPlace='';uiMeasuredObjectId=null;
  if(activeZoneFocus)clearZoneFocus(false,false);else selectObject(null);
}
stockDialog.addEventListener('close',()=>{
  const id=stockCloseLocation,saved=stockReturnState;stockCloseLocation='';stockReturnState=null;
  clearTimeout(stockWaitTimer);stockWaitTimer=0;stockOverlay.hidden=true;
  if(publicStockEmbed&&stockFrame)stockFrame.contentWindow.postMessage({type:"labspace:stock-visible",visible:false},sharedStockOrigin);
  if(id){if(walkMode){stockReturnWalk=saved;exitWalkthrough();}locateStock(id);$("#stockReturnBtn").hidden=false;$("#walkReturnBtn").hidden=!stockReturnWalk;}
  else {restoreStockView(saved);if(saved?.walk&&matchMedia("(pointer: coarse)").matches)enableWalkDrag();}
});
function boxGeometry(o,b){
  const scale=o.id==='pump-blue-rack'?[o.w/1.2,o.h/2,o.d/.5]:[1,1,1];
  const [sx,sy,sz]=scale;
  return {...b,x:b.x*sx,y:b.y*sy,z:b.z*sz,w:b.w*sx,h:b.h*sy,d:b.d*sz};
}
function boxRayHit(o,ray){
  let nearest=Infinity,box=null;
  for(const slot of stockMap.slots){
    if(slot.object!==o.id)continue;
    const b=boxGeometry(o,slot),[wx,,wz]=localPos(o,b.x,0,b.z),[x,z]=worldToRoom(wx,wz);
    const t=rayObject({origin:[ray.origin[0],ray.origin[1]-b.y,ray.origin[2]],dir:ray.dir},{...b,x,z,yaw:o.yaw});
    if(t!==null&&t<nearest){nearest=t;box=slot;}
  }
  return box?{slot:box,t:nearest}:null;
}
function boxHit(o,ray){return boxRayHit(o,ray)?.slot||null;}
function directLayerHit(o,ray){
  if(o.id!=='tool-rack-2')return null;
  const span=rackLayerHeightIntervals(o)[3];
  if(!span)return null;
  // Include the physical work surface immediately below the pegboard in the same single target.
  const low=span.lo-.037,hit=rayObject({origin:[ray.origin[0],ray.origin[1]-low,ray.origin[2]],dir:ray.dir},
    {...o,w:o.w-.066,h:span.hi-low});
  return hit===null?null:stockMap.layers.find(l=>l.id==='R02-L04');
}
function walkStockTarget(){
  if(!walkMode||walkCamera.view!=="first"||!walkInputActive()||stockDialog.open)return "";
  const pose=walkCameraPose();
  const ray={origin:pose.position,dir:normalize(pose.target.map((v,i)=>v-pose.position[i]))};
  const o=pickObject(ray);if(!o||!stockMap.layers.some(l=>l.object===o.id))return "";
  // Pick only the nearest visible object's front, then an exact box or a real boxless shelf level.
  const [cx,cz]=roomToWorld(o.x,o.z),c=Math.cos(o.yaw||0),sin=Math.sin(o.yaw||0);
  const localZ=(ray.origin[0]-cx)*sin+(ray.origin[2]-cz)*c;
  const dz=ray.dir[0]*sin+ray.dir[2]*c;
  if(localZ>=-o.d*.5||dz<=1e-6)return "";
  const front=(-o.d*.5-localZ)/dz;if(front<0||front>2)return "";
  const hit=boxRayHit(o,ray);if(hit&&hit.t<=2)return hit.slot.id;
  const y=ray.origin[1]+front*ray.dir[1],spans=rackLayerHeightIntervals(o);
  const layer=stockMap.layers.find(l=>l.object===o.id&&spans[l.num-1]&&y>=spans[l.num-1].lo-.037&&y<=spans[l.num-1].hi&&!stockMap.slots.some(b=>b.layer===l.id));
  return layer?.id||"";
}
let walkStockHintTime=0;
function updateWalkStockHint(now){
  if(now-walkStockHintTime<120)return;walkStockHintTime=now;
  const id=walkStockTarget(),hint=$("#walkStockHint"),button=$("#walkTouchStock");
  hint.hidden=!id;if(id){const text=id+" · E 查看物资";if(hint.textContent!==text)hint.textContent=text;}
  button.disabled=!id;
}
function openWalkStock(){const id=walkStockTarget();if(id)openStock(id);else showToast("请靠近货架，将准星对准盒位或置物层");}
function locateStock(id){
  id=canonicalStockPlace(id);
  const box=stockMap.slots.find(s=>s.id===id);
  const layer=stockMap.layers.find(l=>l.id===(box?.layer||id));
  if(!layer)return;
  if(labLayoutEditing())document.getElementById('uiEditMode').click();
  if(!window.focusInventoryLayer(layer.object,layer.num)){showToast('架体已隐藏或缺失，请先核对布局');return;}
  stockBox=box||null;
  stockTarget.dataset.place=id;
  const codeLabel=document.createElement('span');codeLabel.className='stock-code-label';codeLabel.textContent=id;
  stockTarget.replaceChildren(codeLabel,document.createTextNode('查看台账'));
  stockTarget.setAttribute('aria-label',id+' 查看台账');stockTarget.title=id+' · '+(box?.name||layer.name);
  showStockActions(true);placeStockActions();
  if(box?.id==='P02-L04-B01'){camera.pitch=.28;camera.yaw=Math.PI;}
  if(document.querySelector('.app.ui-detail-open'))document.getElementById('uiHideDetails').click();
  canvas.scrollIntoView({block:'nearest'});
}
window.addEventListener('message',e=>{
  if(!stockFrame||e.source!==stockFrame.contentWindow)return;
  if(publicStockEmbed){
    if(e.origin!==sharedStockOrigin)return;
    if(e.data?.type==='labspace:stock-status'){if(stockDialog.open&&e.data.requestId===stockRequestId){stockReceived=true;if(e.data.status==='ready'||!stockOverlay.hidden&&['loading','failed'].includes(e.data.status))stockProgress(e.data.status);}return;}
    if(e.data?.type==='labspace:stock-ready'){if(stockDialog.open&&!stockReceived)sendStockPlace();return;}
    if(e.data?.type!=='labspace:stock-close')return;
  }else if(e.origin!==location.origin||!e.data?.closeStock&&!e.data?.locate)return;
  if(!stockDialog.open)return;
  const id=typeof e.data?.locate==='string'?canonicalStockPlace(e.data.locate):'';
  stockCloseLocation=typeof id==='string'&&(stockMap.slots.some(x=>x.id===id)||stockMap.layers.some(x=>x.id===id))?id:'';
  stockDialog.close();
});
const originalDimensions=drawDimensionOverlay;
drawDimensionOverlay=function(){
  originalDimensions();
  const o=objects.find(o=>o.id===selectedId);
  if(!inventoryTarget||inventoryTarget.id!==selectedId||!o||activeZoneFocus!==o.zoneId||labLayoutEditing()||walkMode){
    inventoryTarget=null;stockBox=null;showStockActions(false);return;
  }
  if(!stockBox){
    markInventoryLayer();showStockActions(true);
    const span=rackLayerHeightIntervals(o)[inventoryTarget.num-1];
    const pts=span?[[-1,span.lo],[1,span.lo],[1,span.hi],[-1,span.hi]].map(([x,h])=>projectOverlayPoint(localPos(o,x*o.w*.5,h,-o.d*.5-.012))):[];
    if(pts.length&&pts.every(Boolean))placeStockActions({left:Math.min(...pts.map(p=>p.x)),right:Math.max(...pts.map(p=>p.x)),top:Math.min(...pts.map(p=>p.y)),bottom:Math.max(...pts.map(p=>p.y))});else placeStockActions();
    return;
  }
  if(o.id!==stockBox.object){showStockActions(false);return;}
  const b=boxGeometry(o,stockBox);
  const pt=(dx,dy)=>projectOverlayPoint(localPos(o,b.x+dx*b.w/2,b.y+dy*b.h,b.z-b.d/2-.005));
  const corners=[pt(-1,0),pt(1,0),pt(1,1),pt(-1,1)];
  if(corners.some(p=>!p)){showStockActions(false);return;}
  showStockActions(true);placeStockActions({left:Math.min(...corners.map(p=>p.x)),right:Math.max(...corners.map(p=>p.x)),top:Math.min(...corners.map(p=>p.y)),bottom:Math.max(...corners.map(p=>p.y))});
  const c=measureCtx;c.save();c.setTransform(overlayDpr,0,0,overlayDpr,0,0);
  c.beginPath();corners.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.closePath();
  c.fillStyle='#05edc538';c.fill();c.strokeStyle='#083e3c';c.lineWidth=6;c.stroke();c.strokeStyle='#66ffdb';c.lineWidth=3;c.stroke();
  const x=(corners[2].x+corners[3].x)/2,y=Math.max(35,Math.min(corners[2].y,corners[3].y)-6);
  c.fillStyle='#034d48';c.fillRect(x-58,y-23,116,24);c.font='bold 13px Segoe UI';c.textAlign='center';c.fillStyle='white';c.fillText(stockBox.id,x,y-6);c.restore();
};
window.labStock={open:openStock,locate:locateStock,viewState(){
  const s=captureStockView();
  return {camera:s.camera,viewMode:s.viewMode,zone:s.zone,selectedId:s.selectedId,selectedIds:s.selectedIds,
    inventoryTarget:s.inventoryTarget,boxId:s.boxId,place:s.place,walk:s.walk,walkCamera:s.walkCamera};
},center(id,part=''){
  id=canonicalStockPlace(id);
  const slot=stockMap.slots.find(b=>b.id===id),layer=stockMap.layers.find(l=>l.id===id),o=objects.find(x=>x.id===(slot?.object||layer?.object));
  if(!o)return null;
  if(slot){const b=boxGeometry(o,slot);return projectOverlayPoint(localPos(o,b.x,b.y+b.h*.5,b.z-b.d*.5));}
  const span=rackLayerHeightIntervals(o)[layer.num-1];
  return span?projectOverlayPoint(localPos(o,0,id==='R02-L04'&&part==='platform'?span.lo-.022:(span.lo+span.hi)/2,-o.d*.5)):null;
}};
document.addEventListener('DOMContentLoaded',()=>{
  const panel=document.getElementById('uiBrowsePanel');
  new MutationObserver(()=>{
    const id=window.labspaceUI.read().selected?.id;
    for(const row of panel.querySelectorAll('[data-ui-layer]')){
      const layer=stockMap.layers.find(l=>l.object===id&&l.num===+row.dataset.uiLayer);
      if(!layer||row.querySelector('[data-stock]'))continue;
      const line=document.createElement('div');line.dataset.stock='';line.style='display:flex;gap:4px;flex-wrap:wrap;margin-top:5px';
      for(const entry of [layer,...stockMap.slots.filter(s=>s.layer===layer.id)]){
        const el=document.createElement('button');el.type='button';el.className='btn';el.style='font-size:11px;padding:4px 6px;min-height:24px';
        el.textContent=entry===layer?(layer.id==='R02-L04'?'洞洞板 / 置物平台台账':'层台账'):entry.id.slice(-3);el.title=entry.name;
        el.onclick=()=>{if(entry===layer)openStock(entry.id);else locateStock(entry.id);};line.append(el);
      }
      row.lastElementChild.append(line);
    }
  }).observe(panel,{childList:true,subtree:true});
  const params=new URLSearchParams(location.search),id=params.get('place'),item=normalizeStockItem(params.get('item'));
  if(item&&params.get('book')!=='draft')openStock('',item);
  else if(params.get('inventory')==='1')openStock(id||'');
  else if(id)locateStock(id);
});

window.labspaceUI=Object.freeze({
  read:readLabUI,
  choose:revealUIObject,
  setEditing(editing){
    document.body.dataset.labUiMode=editing?"edit":"browse";
    uiMeasuredObjectId=null;
    if(!editing){pumpEditState=null;dragState=null;}
    updateSelectionUI();
  },
  toggleMeasurement(){
    if(labLayoutEditing())return false;
    const o=objects.find(item=>item.id===selectedId&&isObjectEffectivelyVisible(item));
    if(!o){showToast("先选中一个设备，再看它到墙边的净距");return false;}
    uiMeasuredObjectId=uiMeasuredObjectId===o.id?null:o.id;
    notifyLabUI();
    return uiMeasuredObjectId!==null;
  }
});
renderList();renderInspector();renderZoneFocusUI();updateHistoryControls();refreshCADStatus();render();
$("#uiBootRetry")?.addEventListener("click",()=>void startCADLoad());
// Yield an actual paint and allow user input before downloading either large deferred resource.
requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(startLazyAssets,0)));
window.labspaceStatus=()=>({objects:objects.length,
  steeringMeshes:cadModel?.drawables?.length||0,
  suspensionMeshes:suspensionCadModel?.drawables?.length||0,
  selected:Boolean(selectedId),walk:walkMode,roomPreset:'r14-original'});
})();
