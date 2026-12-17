/* LABSPACE runtime derived from the R14 V4.5.6.2 editor; public data and CAD payloads are separate. */
(() => {
"use strict";
let cadState="idle",cadJob=null;
let workspaceMode="view",objectMeasureVisible=false,activeRackLayer=null;
let sceneFrame=0,renderedCount=0,planProjection=null,cameraPreset="3d";
const pickingMeshes=new WeakMap();
let framePickBag=null;
function requestScene(){
  if(!sceneFrame&&!document.hidden)sceneFrame=requestAnimationFrame(render);
}
const SUSPENSION_CAD_SIZE=[2.1297629706082524,3.0003776379789153,1.321377637978925];
const SUSPENSION_CAD_CENTER=[0,0,0];
const SUSPENSION_CAD_REVISION = "R14-STEP-7CYL-88PARTS-20261112";


const $ = s => document.querySelector(s);
const canvas = $("#scene");
const measureOverlay = $("#measureOverlay");
const measureCtx = measureOverlay.getContext("2d");
let overlayDpr = 1;
let gl;
try{gl=canvas.getContext("webgl",{antialias:true,alpha:false});}catch{gl=null;}
if(!gl)document.body.dataset.renderer="plan";

const initialRoom = window.LABSPACE_LAYOUT.room;
const initialObjects = window.LABSPACE_LAYOUT.objects;
const RACK_LAYER_DEFAULTS = window.LABSPACE_LAYOUT.rackLayers;
const RACK_LAYER_DEFAULT_VERSION = 1;
const oldPublicRackPurposes = {"tool-rack-3":"通用收纳","tool-rack-2":"工具收纳","tool-rack-1":"防护用品"};

const ZONE_DEFINITIONS = [
  {id:"pump",name:"泵站区",description:"泵站及配套控制台"},
  {id:"test",name:"转悬试验区",description:"转向、悬架台架及操作设备"},
  {id:"storage",name:"置物区",description:"三个工具架"}
];
const DEFAULT_ZONE_BY_ID = {"pump-station":"pump","obj-1793671232771-462":"pump","steering-rig":"test","suspension-rig":"test","computer-desk":"test","operator-chair":"test","right-upper-box":"test","right-lower-box":"test","obj-1793600542683-951":"test","tool-rack-1":"storage","tool-rack-2":"storage","tool-rack-3":"storage","left-wall-fixed-column":"storage"};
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
// Saved x/z are plan X/Y in metres: origin at the front-right floor corner,
// X towards the back wall, Y towards the left wall. Keep the numeric fields unchanged.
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
let showRoomClearanceHighlights = false;
let showObjectDimensions = false;
let showRackLayerMarkers = false;
let viewMode = "3d";
let camera = {yaw:-1.00,pitch:.66,distance:18,target:[0,1.0,0]};

// First-person walkthrough state is isolated from the editor orbit camera.
const WALK_BODY_HEIGHT=1.70;
const WALK_EYE_HEIGHT=1.60;
const WALK_COLLISION_RADIUS=.21;
const WALK_MOVE_SPEED=2.25;
let walkMode=false;
let walkCamera={x:0,z:0,yaw:0,pitch:-.035};
let walkReturnCamera=null;
let walkKeys=new Set();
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
const meshProgram=gl?program(
`attribute vec3 aPosition; attribute vec3 aNormal; uniform mat4 uMVP; uniform mat4 uModel; varying vec3 vNormal; void main(){gl_Position=uMVP*vec4(aPosition,1.0);vNormal=mat3(uModel)*aNormal;}`,
`precision mediump float; uniform vec4 uColor; varying vec3 vNormal; void main(){vec3 n=normalize(vNormal);float l=max(dot(n,normalize(vec3(-.35,.85,.42))),0.0);float shade=.68+.32*l;gl_FragColor=vec4(uColor.rgb*shade,uColor.a);}`
):null;
const lineProgram=gl?program(
`attribute vec3 aPosition; uniform mat4 uMVP; void main(){gl_Position=uMVP*vec4(aPosition,1.0);}`,
`precision mediump float; uniform vec4 uColor; void main(){gl_FragColor=uColor;}`
):null;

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
  if(!gl){m.count=indices.length;return m;}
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
  if(!gl)return false;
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
  requestScene();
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
function getThreeCameraState(){
  if(walkMode){
    const cp=Math.cos(walkCamera.pitch),sp=Math.sin(walkCamera.pitch);
    const direction=[Math.cos(walkCamera.yaw)*cp,sp,Math.sin(walkCamera.yaw)*cp];
    const position=[walkCamera.x,WALK_EYE_HEIGHT,walkCamera.z];
    return {position,target:[position[0]+direction[0],position[1]+direction[1],position[2]+direction[2]],fov:75,near:.045,far:120};
  }
  const cp=Math.cos(camera.pitch),sp=Math.sin(camera.pitch),sy=Math.sin(camera.yaw),cy=Math.cos(camera.yaw);
  return {position:[camera.target[0]+camera.distance*cp*sy,camera.target[1]+camera.distance*sp,camera.target[2]+camera.distance*cp*cy],target:[...camera.target],fov:45,near:.1,far:100};
}
function updateCamera(){
  // First-person camera: world Y is vertical; yaw rotates on the X/Z floor plane.
  if(walkMode){
    const cp=Math.cos(walkCamera.pitch),sp=Math.sin(walkCamera.pitch);
    const direction=[Math.cos(walkCamera.yaw)*cp,sp,Math.sin(walkCamera.yaw)*cp];
    const eyeOld=[walkCamera.x,WALK_EYE_HEIGHT,walkCamera.z];
    const targetOld=[eyeOld[0]+direction[0],eyeOld[1]+direction[1],eyeOld[2]+direction[2]];
    const basis=rotX(Math.PI/2);
    const toNew=p=>{const q=transform4(basis,[p[0],p[1],p[2],1]);return [q[0],q[1],q[2]];};
    const eye=toNew(eyeOld),target=toNew(targetOld);
    const view=lookAt(eye,target,[0,0,1]);
    const proj=perspective(75*Math.PI/180,aspect,.045,120);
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
function drawMesh(mesh,model,color,roundBox=true,materialKey="unknown"){
  if(framePickBag)framePickBag.push({model,mesh});
  if(realisticRendering&&window.__LABSPACE_THREE_BRIDGE__){
    window.__LABSPACE_THREE_BRIDGE__.addMesh(mesh===cube&&roundBox?roundedCube:mesh,model,color,materialKey);return;
  }
  const p=gl.getAttribLocation(meshProgram,"aPosition"),n=gl.getAttribLocation(meshProgram,"aNormal");
  gl.useProgram(meshProgram);
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.pb);gl.enableVertexAttribArray(p);gl.vertexAttribPointer(p,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.nb);gl.enableVertexAttribArray(n);gl.vertexAttribPointer(n,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.ib);
  gl.uniformMatrix4fv(gl.getUniformLocation(meshProgram,"uModel"),false,model);
  gl.uniformMatrix4fv(gl.getUniformLocation(meshProgram,"uMVP"),false,mul(vp,model));
  gl.uniform4fv(gl.getUniformLocation(meshProgram,"uColor"),hexColor(color));
  gl.drawElements(gl.TRIANGLES,mesh.count,gl.UNSIGNED_SHORT,0);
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
// Project the rotated footprint onto the four room boundary reference lines.
// The doors lie on world X− / plan X=0. Plan Y increases from world Z+ to Z−.
// These orthogonal dimensions are not distances to a particular door opening.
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
    const dv=new DataView(binData.buffer,binData.byteOffset,binData.byteLength),out=new Float32Array(a.count*3);
    for(let i=0;i<a.count;i++)for(let k=0;k<3;k++)out[i*3+k]=dv.getFloat32(start+i*stride+k*4,true);
    return out;
  };
  const readIndices=index=>{
    const a=gltf.accessors[index],v=gltf.bufferViews[a.bufferView],bytes=a.componentType===5125?4:(a.componentType===5123?2:0);
    if(!bytes)throw new Error("Three.js CAD 索引格式不受支持");
    const stride=v.byteStride||bytes,start=(v.byteOffset||0)+(a.byteOffset||0);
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
    if(walkColliderIsUseful(box,p.name||""))result.push(box);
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
  }else{
    result={boxes:[{minX:-o.w/2,maxX:o.w/2,minY:0,maxY:o.h,minZ:-o.d/2,maxZ:o.d/2}],normalized:false};
  }
  // Do not cache a CAD fallback: its real component collision data may finish loading during this session.
  if(!((o.id==="steering-rig"&&!cadModel)||(o.id==="suspension-rig"&&!suspensionCadModel)))
    walkCollisionCache.set(o,result);
  return result;
}
function walkPointBlocked(x,z){
  const radius=WALK_COLLISION_RADIUS;
  const wallInset=.07+radius;
  if(x<-room.w/2+wallInset||x>room.w/2-wallInset||
     z<-room.d/2+wallInset||z>room.d/2-wallInset)return true;

  for(const o of objects){
    if(!isObjectEffectivelyVisible(o))continue;
    const collision=getWalkObjectCollision(o);
    if(!collision||!collision.boxes.length)continue;
    const [cx,cz]=roomToWorld(o.x,o.z);
    const dx=x-cx,dz=z-cz,c=Math.cos(o.yaw||0),s=Math.sin(o.yaw||0);
    // Inverse of localPos() rotation: transform the player into the model's local X/Z plane.
    const lx=dx*c-dz*s,lz=dx*s+dz*c;
    const sx=collision.normalized?o.w:1,sz=collision.normalized?o.d:1,sy=collision.normalized?o.h:1;
    for(const b of collision.boxes){
      const yMin=b.minY*sy,yMax=b.maxY*sy;
      if(yMax<.10||yMin>WALK_BODY_HEIGHT)continue;
      const minX=b.minX*sx,maxX=b.maxX*sx,minZ=b.minZ*sz,maxZ=b.maxZ*sz;
      const nearestX=Math.max(minX,Math.min(maxX,lx));
      const nearestZ=Math.max(minZ,Math.min(maxZ,lz));
      const qx=lx-nearestX,qz=lz-nearestZ;
      if(qx*qx+qz*qz<radius*radius)return true;
    }
  }
  return false;
}
function moveWalkCamera(dx,dz){
  const distance=Math.hypot(dx,dz);
  const steps=Math.max(1,Math.ceil(distance/.075));
  const sx=dx/steps,sz=dz/steps;
  for(let i=0;i<steps;i++){
    const nx=walkCamera.x+sx,nz=walkCamera.z+sz;
    if(!walkPointBlocked(nx,nz)){
      walkCamera.x=nx;walkCamera.z=nz;
      continue;
    }
    // Axis-separated fallback lets the player slide along walls and equipment.
    if(!walkPointBlocked(walkCamera.x+sx,walkCamera.z))walkCamera.x+=sx;
    if(!walkPointBlocked(walkCamera.x,walkCamera.z+sz))walkCamera.z+=sz;
  }
}
function updateWalkMovement(now){
  if(!walkMode)return;
  const dt=walkLastFrame?Math.min(.05,Math.max(0,(now-walkLastFrame)/1000)):0;
  walkLastFrame=now;
  if(!dt||!walkKeys.size)return;
  const forward=(walkKeys.has("w")||walkKeys.has("arrowup")?1:0)-(walkKeys.has("s")||walkKeys.has("arrowdown")?1:0);
  const right=(walkKeys.has("d")||walkKeys.has("arrowright")?1:0)-(walkKeys.has("a")||walkKeys.has("arrowleft")?1:0);
  if(!forward&&!right)return;
  const len=Math.hypot(forward,right)||1;
  const f=forward/len,r=right/len,yaw=walkCamera.yaw;
  const dx=(f*Math.cos(yaw)-r*Math.sin(yaw))*WALK_MOVE_SPEED*(walkKeys.has("shift")?1.55:1)*dt;
  const dz=(f*Math.sin(yaw)+r*Math.cos(yaw))*WALK_MOVE_SPEED*(walkKeys.has("shift")?1.55:1)*dt;
  moveWalkCamera(dx,dz);
}
function updateWalkLook(dx,dy){
  const sensitivity=.0022;
  walkCamera.yaw+=dx*sensitivity;
  walkCamera.pitch=Math.max(-1.20,Math.min(1.20,walkCamera.pitch-dy*sensitivity));
}
function updateWalkLockUI(){
  if(!walkMode)return;
  const locked=document.pointerLockElement===canvas;
  $("#walkResumeBtn").hidden=locked;
  $("#walkMouseState").textContent=locked?"鼠标已锁定 · 按 Esc 解锁":"鼠标已解锁 · 可重新锁定或退出";
}
function requestWalkPointerLock(){
  if(!canvas.requestPointerLock){showToast("当前浏览器不支持鼠标锁定，请按住鼠标左键拖动视角");return;}
  try{
    const result=canvas.requestPointerLock();
    if(result&&typeof result.catch==="function")result.catch(()=>updateWalkLockUI());
  }catch(err){updateWalkLockUI();showToast("鼠标锁定失败："+err.message);}
}
function startWalkthrough(){
  const selected=document.querySelector('input[name="walkDoor"]:checked');
  const doorIndex=selected?Number(selected.value):0;
  const doorCenters=originalLeftDoors().map(door=>door.c);
  const doorZ=doorCenters[Math.max(0,Math.min(1,doorIndex))];
  walkReturnCamera={...camera,target:[...camera.target]};
  walkCollisionCache=new WeakMap();
  walkCamera={x:-room.w/2+.58,z:doorZ,yaw:0,pitch:-.035};
  walkKeys.clear();walkLastFrame=0;walkDragLook=false;walkLastPointer=null;
  if(pumpEditState)exitPumpEditMode();
  walkMode=true;
  $(".app").classList.add("walk-mode");
  $("#walkIntro").hidden=true;
  $("#walkHud").hidden=false;
  updateWalkLockUI();
  requestWalkPointerLock();
}
function exitWalkthrough(){
  if(!walkMode)return;
  walkMode=false;walkKeys.clear();walkLastFrame=0;walkDragLook=false;walkLastPointer=null;
  if(document.pointerLockElement===canvas)document.exitPointerLock();
  $(".app").classList.remove("walk-mode");
  $("#walkHud").hidden=true;$("#walkIntro").hidden=true;
  if(walkReturnCamera)camera={...walkReturnCamera,target:[...walkReturnCamera.target]};
  walkReturnCamera=null;
  dragState=null;
}

function updateCADStatus(state){
  cadState=state;
  const status=$("#cadStatus"),button=$("#cadLoadBtn");
  const labels={idle:"轻量总览 · 点试验区载入精模",loading:"正在载入原台架模型…",ready:"台架原模型已就绪",error:"精模未载入 · 仍可查看布局"};
  if(status)status.textContent=labels[state];
  if(button){
    button.hidden=state==="ready"||!gl;
    button.disabled=state==="loading"||!gl;
    button.textContent=state==="loading"?"正在载入…":state==="error"?"重试载入台架":"载入台架细节";
  }
}
function fetchCADPayload(){
  if(window.LABSPACE_CAD?.steering&&window.LABSPACE_CAD?.suspension)return Promise.resolve();
  const marker=$("#cadPayloadLoader"),src=marker?.dataset.src;
  if(!src)return Promise.reject(new Error("未找到本地台架模型入口"));
  return new Promise((resolve,reject)=>{
    const tag=document.createElement("script");
    tag.src=src;tag.async=true;
    tag.onload=()=>{tag.remove(); if(window.LABSPACE_CAD?.steering&&window.LABSPACE_CAD?.suspension)resolve();else reject(new Error("台架模型文件不完整"));};
    tag.onerror=()=>{tag.remove();reject(new Error("未能读取台架模型文件"));};
    document.head.append(tag);
  });
}
function requestCAD(){
  if(!gl||cadState==="ready")return Promise.resolve(false);
  if(cadJob)return cadJob;
  updateCADStatus("loading");requestScene();
  cadJob=(async()=>{
    try{
      await fetchCADPayload();
      await Promise.all([cadModel?true:loadEmbeddedCAD(),suspensionCadModel?true:loadEmbeddedSuspensionCAD()]);
      if(!cadModel||!suspensionCadModel)throw new Error("有台架模型未就绪");
      updateCADStatus("ready");
      return true;
    }catch(error){
      console.warn("CAD detail unavailable:",error.message);
      updateCADStatus("error");
      return false;
    }finally{cadJob=null;requestScene();}
  })();
  return cadJob;
}
async function loadEmbeddedCAD(){
  const status=$("#cadStatus");
  try{
    if(typeof DecompressionStream!=="function")throw new Error("浏览器不支持 gzip 解压，请更新 Chrome 或 Edge。");
    const binary=atob(window.LABSPACE_CAD.steering);
    const compressed=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)compressed[i]=binary.charCodeAt(i);
    const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
    const glb=await new Response(stream).arrayBuffer();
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
      gl.bindBuffer(target,buffer);
      gl.bufferData(target,binData.subarray(start,end),gl.STATIC_DRAW);
      return {buffer,target,byteStride:view.byteStride||0};
    });

    const drawables=[];
    function visit(nodeIndex,parentMatrix){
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
      (node.children||[]).forEach(child=>visit(child,world));
    }
    const sceneIndex=gltf.scene||0;
    const roots=(gltf.scenes[sceneIndex]||{}).nodes||[];
    roots.forEach(root=>visit(root,identity()));
    if(!drawables.length)throw new Error("CAD 装配体没有可绘制网格");
    cadModel={viewBuffers,drawables,collisionParts:buildCADCollisionParts(drawables,CAD_SIZE,CAD_CENTER)};
    cadRenderChecked=false;
    console.info("SolidWorks CAD loaded:",drawables.length,"mesh instances");
  }catch(err){
    console.warn("Steering detail unavailable:",err.message);
    cadModel=null;
  }
}

async function loadEmbeddedSuspensionCAD(){
  try{
    if(typeof DecompressionStream!=="function")throw new Error("浏览器不支持 gzip 解压，请更新 Chrome 或 Edge。");
    const binary=atob(window.LABSPACE_CAD.suspension);
    const compressed=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)compressed[i]=binary.charCodeAt(i);
    const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
    const glb=await new Response(stream).arrayBuffer();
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
      gl.bindBuffer(target,buffer);
      gl.bufferData(target,binData.subarray(start,end),gl.STATIC_DRAW);
      return {buffer,target,byteStride:view.byteStride||0};
    });
    const drawables=[];
    function visit(nodeIndex,parentMatrix){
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
      (node.children||[]).forEach(child=>visit(child,world));
    }
    const sceneIndex=gltf.scene||0;
    const roots=(gltf.scenes[sceneIndex]||{}).nodes||[];
    roots.forEach(root=>visit(root,identity()));
    if(!drawables.length)throw new Error("悬架 STEP 装配体没有可绘制网格");
    if(drawables.length!==88)throw new Error("悬架 STEP 模型版本不正确：预期88个零件网格，实际"+drawables.length+"个");
    suspensionCadModel={viewBuffers,drawables,collisionParts:buildCADCollisionParts(drawables,SUSPENSION_CAD_SIZE,SUSPENSION_CAD_CENTER)};
    suspensionCadRenderChecked=false;
    console.info("Suspension STEP CAD loaded:",drawables.length,"part meshes; hydraulic cylinders: 7; mechanical connectors: 12; revision:",SUSPENSION_CAD_REVISION);
  }catch(err){
    console.warn("Suspension detail unavailable:",err.message);
    suspensionCadModel=null;
  }
}

function drawCADObject(o,modelOverride=null){
  const isSuspension=!!modelOverride;
  const activeModel=modelOverride||cadModel;
  if(!activeModel){
    if(!isSuspension)drawSteeringRigFallback(o);
    return;
  }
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
        if(isSuspension){
          suspensionCadModel=null;
          showToast("悬架 STEP 模型绘制失败（WebGL 0x"+firstError.toString(16)+"），已停止旧模型回退");
        }else cadModel=null;
        if(!isSuspension){
          if($("#cadStatus"))$("#cadStatus").textContent="CAD 绘制异常 0x"+firstError.toString(16)+"，显示结构示意";
          drawSteeringRigFallback(o);
        }
      }else if(!isSuspension&&$("#cadStatus")){
        $("#cadStatus").textContent="SolidWorks 模型显示正常 · "+activeModel.drawables.length+" 个网格";
      }
    }
  }catch(err){
    console.error(isSuspension?"Suspension CAD draw failed:":"Steering CAD draw failed:",err);
    if(isSuspension){
      suspensionCadModel=null;
      showToast("悬架 STEP 模型绘制失败："+err.message);
    }else cadModel=null;
    if($("#cadStatus"))$("#cadStatus").textContent=isSuspension?"悬架 STEP 绘制失败":"CAD 绘制失败，当前显示结构示意";
    if(!isSuspension)drawSteeringRigFallback(o);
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
function pumpMaterialKey(name){
  if(/橡胶减振脚|黑色软管(左|右)/.test(name))return "rubber";
  if(/白色液压油箱主体|油箱(顶部盖板|正面加强面板|正面.*压边|.*加强筋)|平台蓝色|过滤器 .*主体/.test(name))return "painted-steel";
  if(/阀块(主体|外壳)|油位计金属边框/.test(name))return "valve-metal";
  if(/螺栓|法兰外圈|联轴器.*轴/.test(name))return "machined-steel";
  return "unknown";
}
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
      drawMesh(getTubeMesh(p),mul(objectMatrix,groupMatrix),p.color||o.color,true,pumpMaterialKey(p.name||""));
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
    drawMesh(p.shape==="cylinder"?cylinder:cube,finalMatrix,p.color||o.color,true,pumpMaterialKey(p.name||""));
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
function renderObject(o){
  const c=o.color||"#87949a",dark="#3b4a55",metal="#78868b",top="#c0c4bc";
  if(o.type==="shelf"){
    const heavyRack=o.id==="tool-rack-3"||o.id==="tool-rack-2";
    const rackH=o.h, post=heavyRack?.066:.048, beamT=heavyRack?.050:.038;
    const xL=-o.w/2+post/2, xR=o.w/2-post/2;
    const zB=-o.d/2+post/2, zF=o.d/2-post/2;
    const innerW=o.w-post, innerD=o.d-post;
    const frame=heavyRack?"#f1f2ee":"#30363b", frameHi=heavyRack?"#fafbf8":"#454d53", deck=heavyRack?"#f4f5f1":"#9da7ac", deckEdge=heavyRack?"#dfe3df":"#c1c8cb", foot=heavyRack?"#cfd5d2":"#1e2327";
    const slotColor=heavyRack?"#b9c0bd":"#171e22";
    const braceColor=heavyRack?"#ecefe9":"#69737a";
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
    const addCase=(x,y,z,w,h,d,color,tag)=>{
      const lid=color==="#343a40"?"#555e64":(color==="#4b5d70"?"#71849a":"#747d78");
      part(o,x,y,z,w,h,d,color);
      part(o,x,y+h/2+.010,z,w*(heavyRack?1.015:1.025),heavyRack?.020:.024,d*(heavyRack?1.015:1.025),lid);
      const front=z-d/2-(heavyRack?.003:.009);
      if(heavyRack){
        // Cleaner molded storage box details for the upper shelves.
        part(o,x,y-h/2-.004,z,w*.97,.008,d*.94,"#cad0cc");
        part(o,x,y+h/2-.006,z,w*.93,.004,d*.88,"#d8dcd8");
        part(o,x,y+.016,front-.001,Math.min(.19,w*.60),.052,.010,"#d3dad9");
        part(o,x,y+.016,front-.006,Math.min(.12,w*.38),.028,.006,tag);
        part(o,x,y-.024,front-.008,Math.min(.10,w*.28),.026,.012,"#252d31");
        part(o,x,y-.024,front-.014,Math.min(.060,w*.18),.010,.006,"#bac3c4");
        for(const side of [-1,1]){
          part(o,x+side*(w*.41),y+.004,front-.008,.014,.056,.010,"#bcc5c7");
          part(o,x+side*(w*.34),y+.010,z,.008,h*.72,d*.72,"#6c777d");
        }
      }else{
        // Front label, recessed pull and two metal latches on the storage case.
        part(o,x,y+.018,front,Math.min(.18,w*.42),.040,.012,tag);
        part(o,x,y-.035,front-.009,Math.min(.085,w*.24),.022,.014,"#20262a");
        part(o,x,y-.035,front-.018,Math.min(.052,w*.15),.010,.010,"#aeb7bb");
        for(const side of [-1,1])
          part(o,x+side*(w*.40),y+.005,front-.010,.018,.052,.012,"#9da8aa");
      }
    };

    if(o.id==="tool-rack-3"){
      // 1号架：200 × 50 × 250 cm，六层。图纸分层高度按外形总高250 cm等比例落位。
      const shelfYs=[.451,.902,1.354,1.880,2.181];
      addFrame([.10,.451,.902,1.354,1.880,2.181]);
      shelfYs.forEach(addDeck);

      const addHorizontalCylinder=(x,y,length,radius,bodyColor,rodColor)=>{
        part(o,x,y,0,radius,length,radius,bodyColor,Math.PI/2,0,"cylinder",Math.PI/2);
        part(o,x-length*.39,y,0,radius*.48,length*.22,radius*.48,rodColor,Math.PI/2,0,"cylinder",Math.PI/2);
        part(o,x+length*.43,y,0,radius*1.18,.045,radius*1.18,"#89969b",Math.PI/2,0,"cylinder",Math.PI/2);
        part(o,x-length*.48,y,0,radius*1.12,.045,radius*1.12,"#59666d",Math.PI/2,0,"cylinder",Math.PI/2);
      };
      addHorizontalCylinder(-.48,.205,.78,.075,"#6d7d84","#c2c9c9");
      addHorizontalCylinder(.42,.205,.62,.060,"#71858b","#b9c2c4");
      // Valve block and a small manifold with visible ports.
      part(o,.80,.205,0,.30,.22,.40,"#68777d");
      for(let i=0;i<4;i++){
        const px=.69+i*.073;
        part(o,px,.326,-.08,.034,.035,.034,"#c0a66b",0,0,"cylinder");
        part(o,px,.326,.08,.034,.035,.034,"#c0a66b",0,0,"cylinder");
      }

      const addLabeledCase=(x,baseY,w,h,d,color,label)=>{
        const tagColor=label.includes("收纳箱")?"#c3ad78":(label.includes("预留")?"#8d9ca0":"#a8b5b8");
        const bodyH=Math.max(.08,h-.024); // lid is included in the specified outside height
        addCase(x,baseY+bodyH/2,0,w,bodyH,d,color,tagColor);
      };

      [-.75,-.25,.25,.75].forEach((x,i)=>
        addLabeledCase(x,.507,.42,.33,.46,
          ["#53636b","#596c72","#485a62","#626e72"][i],
          ["配件 A","配件 B","配件 C","配件 D"][i]));

      [-.75,-.25,.25,.75].forEach((x,i)=>
        addLabeledCase(x,.959,.42,.33,.46,
          ["#59665f","#52616b","#69715f","#4d5e68"][i],
          ["收纳箱1","收纳箱2","收纳箱3","收纳箱4"][i]));

      addLabeledCase(-.78,1.410,.38,.29,.46,"#c0a66b","收纳箱5");
      addLabeledCase(-.37,1.410,.38,.29,.46,"#758b8d","电子元件");
      const addGridBox=(x,baseY)=>{
        part(o,x,baseY+.08,0,.34,.16,.46,"#647176");
        part(o,x,baseY+.166,-.01,.35,.014,.47,"#879398");
        const front=-.46/2-.012;
        for(let ix=0;ix<5;ix++)part(o,x-.135+ix*.067,baseY+.08,front,.006,.125,.008,"#aeb8b8");
        for(let iy=0;iy<3;iy++)part(o,x,baseY+.035+iy*.043,front,.31,.006,.008,"#aeb8b8");
        part(o,x,baseY+.08,front-.006,.10,.025,.008,"#d1d8d7");
      };
      addGridBox(.02,1.410);
      addGridBox(.02,1.570);
      // Combined 600 × 500 × 405 mm equipment footprint: oscilloscope and DC supply.
      part(o,.59,1.410+.032+.2025,0,.60,.405,.46,"#56636a");
      part(o,.43,1.410+.032+.2025,-.46/2-.012,.27,.20,.014,"#29343a");
      part(o,.43,1.410+.032+.2025,-.46/2-.021,.23,.15,.008,"#6e8a9b");
      for(let i=0;i<4;i++)part(o,.53+i*.035,1.410+.032+.2025,-.46/2-.026,.012,.012,.012,"#c5a45c",0,0,"cylinder");
      part(o,.72,1.410+.032+.2025,-.46/2-.012,.27,.20,.014,"#3d4a50");
      part(o,.72,1.410+.032+.2025,-.46/2-.022,.20,.12,.008,"#7b8588");
      for(let i=0;i<3;i++)part(o,.64+i*.065,1.410+.032+.2025+.075,-.46/2-.028,.018,.018,.014,"#c6a45f",0,0,"cylinder");

      [-.75,-.25,.25,.75].forEach((x,i)=>
        addLabeledCase(x,1.936,.385,.23,.46,
          ["#59646a","#6b756f","#4e6069","#68726b"][i],"预留箱"+(i+1)));

      [-.78,-.40,-.02].forEach((x,i)=>
        addLabeledCase(x,2.238,.335,.21,.45,
          ["#5a666b","#68746e","#4e5e67"][i],"顶部预留"+(i+1)));
      // Three compact rope coils approximate the 645 × 460 × 225 mm hanging-rope bundle.
      [2.282,2.352,2.422].forEach(y=>
        part(o,.58,y,0,.645,.070,.46,"#8a795f",0,0,"ropeCoil"));

      // Rear X-bracing is kept behind the storage boxes, with no central divider.
      part(o,0,1.27,zF-.012,innerW*.94,.018,.018,"#69737a",0,0,.16);
      part(o,0,1.27,zF-.012,innerW*.94,.018,.018,"#69737a",0,0,-.16);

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
      const addOpenBin=(x,baseY,w,h,d,body,label)=>{
        const y=baseY+h/2;
        const frontWallZ=-d/2+.006;
        // One-piece-looking molded tray: bottom, rear wall, side walls and a low front retaining lip.
        part(o,x,baseY+.010,0,w-.008,.020,d-.008,body);
        part(o,x,y,d/2-.008,w-.008,h-.008,.016,"#4d575d");
        part(o,x-w/2+.008,y,0,.016,h-.008,d-.028,"#68737a");
        part(o,x+w/2-.008,y,0,.016,h-.008,d-.028,"#68737a");
        part(o,x,baseY+.044,frontWallZ,w-.008,.076,.012,"#59666d");
        // Front identification plate and recessed pull slot.
        part(o,x,baseY+.046,frontWallZ-.008,w*.50,.026,.006,label);
        part(o,x,baseY+.046,frontWallZ-.012,w*.19,.008,.004,"#303a40");
        // Small representative metal fittings, kept inside the revised tray depth.
        for(let k=0;k<4;k++)
          part(o,x-w*.30+k*w*.20,baseY+.044,-d*.12+(k%2)*d*.24,.014,.030,.014,
            ["#b7bec1","#858f95","#c0a66b","#9da8ad"][k],0,0,"cylinder");
      };
      const binWidth=.234, binGap=(innerW-4*binWidth)/5, binPitch=binWidth+binGap;
      const binXs=[-1.5*binPitch,-.5*binPitch,.5*binPitch,1.5*binPitch];
      // Three lower rows: 4 × 234 × 500 × 140 mm boxes per level.
      const binRows=[
        {base:.030,label:["常用螺栓","其他螺栓","直接/转接头","三通/变径"]},
        {base:.310,label:["螺母","弯头接头","垫片/销钉","快速接头"]},
        {base:.685,label:["常用O形圈","密封圈","预留盒1","预留盒2"]}
      ];
      binRows.forEach((row,ri)=>binXs.forEach((x,i)=>
        addOpenBin(x,row.base,binWidth,.14,binDepth,
          ["#515d64","#5b666d","#46545b","#59646b"][i],
          ["#c1a66b","#9eabb0","#b6bdc0","#9da8ad"][i])));

      // 120 × 80 cm perforated tool board.
      const boardBottom=1.035,boardTop=1.795,boardY=(boardBottom+boardTop)/2,boardH=boardTop-boardBottom;
      const boardZ=zF-.025;
      part(o,0,boardY,boardZ,innerW-.045,boardH,.026,"#41494f");
      for(let ix=0;ix<12;ix++)for(let iy=0;iy<9;iy++){
        const px=-innerW*.44+ix*(innerW*.88/11),py=boardBottom+.035+iy*(boardH-.07)/8;
        part(o,px,py,boardZ-.017,.010,.010,.008,"#171c20");
      }
      part(o,0,boardTop+.015,boardZ-.002,innerW-.025,.020,.022,"#576169");
      for(const x of [-innerW*.47,innerW*.47])
        part(o,x,boardY,boardZ-.003,.018,boardH+.02,.018,"#576169");

      const toolFront=boardZ-.060;
      const addHook=(x,y,span=.050)=>{
        part(o,x,y,boardZ-.013,.012,.024,.010,"#adb6ba");
        part(o,x-span*.22,y-.028,toolFront+.010,.012,.052,.012,"#adb6ba");
        part(o,x+span*.22,y-.028,toolFront+.010,.012,.052,.012,"#adb6ba");
      };
      const addScrewdriver=(x,y,handleColor)=>{
        addHook(x,y+.13,.040);
        // Rounded insulated grip, collar, steel shank and a distinct driver tip.
        part(o,x,y+.056,toolFront,.022,.108,.022,handleColor,0,0,"cylinder");
        part(o,x,y+.010,toolFront,.022,.018,.022,"#263238",0,0,"sphere");
        part(o,x,y+.111,toolFront,.016,.014,.016,"#aeb8bb",0,0,"cylinder");
        part(o,x,y+.205,toolFront,.0065,.176,.0065,"#c7d0d2",0,0,"cylinder");
        part(o,x,y+.300,toolFront,.0045,.020,.0045,"#626e73",0,0,"cylinder");
        // Two shallow grip bands make the handle read as molded rubber rather than a cuboid.
        part(o,x,y+.036,toolFront,.0225,.005,.0225,"#45525a",0,0,"cylinder");
        part(o,x,y+.077,toolFront,.0225,.005,.0225,"#45525a",0,0,"cylinder");
      };
      const addWrench=(x,y)=>{
        addHook(x,y+.12,.060);
        // Slim forged handle with a recognisable open jaw at its upper end.
        part(o,x,y+.145,toolFront,.010,.250,.010,"#c5ced0",0,0,"cylinder");
        part(o,x-.016,y+.294,toolFront,.012,.060,.014,"#c5ced0",0,.30,"box");
        part(o,x+.016,y+.294,toolFront,.012,.060,.014,"#c5ced0",0,-.30,"box");
        part(o,x,y+.265,toolFront,.040,.012,.014,"#c5ced0");
        // Small lower ring end and its dark opening.
        part(o,x,y+.026,toolFront,.040,.026,.014,"#c5ced0");
        part(o,x,y+.026,toolFront-.009,.020,.012,.006,"#343e43");
      };
      const addHammer=(x,y)=>{
        addHook(x,y+.14,.060);
        part(o,x,y+.105,toolFront,.013,.190,.013,"#9b704e",0,0,"cylinder");
        part(o,x,y+.025,toolFront,.017,.030,.017,"#39464b",0,0,"cylinder");
        part(o,x,y+.222,toolFront,.126,.044,.040,"#aeb9bc");
        part(o,x-.069,y+.222,toolFront,.030,.034,.036,"#9ca8ac");
        part(o,x+.069,y+.222,toolFront,.026,.030,.034,"#9ca8ac");
        part(o,x,y+.190,toolFront,.026,.018,.026,"#7e8b90");
      };
      const addPliers=(x,y,handleColor)=>{
        addHook(x,y+.13,.060);
        // Two separated rubber grips, steel jaws and a visible pivot rivet.
        part(o,x-.023,y+.073,toolFront,.022,.150,.020,handleColor,0,.20,"box");
        part(o,x+.023,y+.073,toolFront,.022,.150,.020,handleColor,0,-.20,"box");
        part(o,x-.010,y+.205,toolFront,.014,.118,.014,"#c4cdcf",0,-.12,"box");
        part(o,x+.010,y+.205,toolFront,.014,.118,.014,"#c4cdcf",0,.12,"box");
        part(o,x,y+.164,toolFront-.014,.019,.014,.012,"#aeb8bb",0,0,"cylinder");
        part(o,x,y+.164,toolFront-.022,.008,.006,.006,"#465158",0,0,"cylinder");
      };
      const addDrill=(x,y)=>{
        addHook(x,y+.10,.060);
        // Compact cordless drill: motor housing, pistol grip, battery, chuck and bit.
        part(o,x,y+.205,toolFront,.132,.076,.070,"#5c806c");
        part(o,x-.052,y+.205,toolFront,.052,.070,.066,"#4b6d5b",0,0,"sphere");
        part(o,x-.018,y+.125,toolFront,.044,.116,.046,"#52745f",0,-.16,"box");
        part(o,x-.012,y+.058,toolFront,.082,.040,.052,"#242d32");
        part(o,x+.072,y+.205,toolFront-.004,.018,.050,.018,"#303a40",0,Math.PI/2,"cylinder");
        part(o,x+.120,y+.205,toolFront-.004,.0035,.090,.0035,"#c5ced0",0,Math.PI/2,"cylinder");
        part(o,x+.015,y+.248,toolFront-.038,.030,.012,.008,"#d4b15f");
        part(o,x-.010,y+.095,toolFront-.027,.020,.010,.008,"#252e33");
      };

      // Clearly separated hand-tool silhouettes on the pegboard.
      addScrewdriver(-.47,1.10,"#c4773c");
      addScrewdriver(-.33,1.10,"#4e7ca8");
      addScrewdriver(-.19,1.10,"#d08740");
      addScrewdriver(-.05,1.10,"#5b8962");
      addWrench(.13,1.10);
      addHammer(.29,1.08);
      addPliers(.43,1.08,"#4f8a68");
      addDrill(-.40,1.02);

      // Level 5 and 6: three storage cases per row. Overall depth is limited by the 434 mm clear rack depth.
      const topCaseDepth=Math.min(.414,innerD-.020);
      const addTopCase=(x,baseY,label,color,overallH)=>{
        const bodyH=overallH-.024; // lid thickness is included in the specified outside height
        const centerY=baseY+bodyH/2;
        addCase(x,centerY,0,.30,bodyH,topCaseDepth,color,"#8d999c");
        const front=-topCaseDepth/2-.004;
        part(o,x,centerY+.020,front,.16,.022,.006,"#edf1ef");
        part(o,x,centerY-.020,front-.010,.070,.014,.006,"#1f262b");
      };
      // The boxes sit directly on the deck; their outside heights include the lid and clear the next beam.
      [-.40,0,.40].forEach((x,i)=>
        addTopCase(x,1.825,["收纳箱6","收纳箱7","收纳箱8"][i],
          ["#59615c","#343a40","#4b5d70"][i],.28));
      [-.40,0,.40].forEach((x,i)=>
        addTopCase(x,2.200,["低频箱1","低频箱2","预留箱"][i],
          ["#343a40","#4b5d70","#59615c"][i],.23));

    }else if(o.id==="tool-rack-1"){
      // 3号架：100 × 50 × 200 cm，五层；50 cm沿墙，100 cm向室内，正面朝向室内。
      const ppeDecks=[.40,.80,1.20,1.60];
      addFrame([.10,.40,.80,1.20,1.60,1.96]);
      ppeDecks.forEach(addDeck);

      // Industrial hard hat with a clear domed shell, projecting visor, side pivots and chin strap.
      const addHelmet=(x,z,baseY,color="#2878c7",yawOffset=0)=>{
        const shellDark="#205d88",brimColor="#236eaf",strap="#26343d",hardware="#b3bec1";
        part(o,x,baseY+.083,z,.232,.172,.232,color,0,0,"helmetShell",yawOffset);
        part(o,x,baseY+.020,z,.242,.020,.242,brimColor,0,0,"helmetBrim",yawOffset);
        // Reinforced crown ridge.
        part(o,x,baseY+.164,z+.004,.026,.012,.125,shellDark,0,0,"box",yawOffset);
        // Front reflective identification plate and visor lip.
        part(o,x,baseY+.065,z-.145,.064,.024,.010,"#e4e9e6",0,0,"box",yawOffset);
        part(o,x,baseY+.044,z-.158,.132,.010,.018,shellDark,0,0,"box",yawOffset);
        // Suspension ring, side pivots and chin strap.
        part(o,x,baseY+.034,z,.214,.010,.214,strap,0,0,"box",yawOffset);
        part(o,x-.108,baseY+.055,z,.020,.040,.035,hardware,0,0,"box",yawOffset);
        part(o,x+.108,baseY+.055,z,.020,.040,.035,hardware,0,0,"box",yawOffset);
        part(o,x-.090,baseY-.005,z-.015,.012,.070,.012,strap,0,0,"box",yawOffset);
        part(o,x+.090,baseY-.005,z-.015,.012,.070,.012,strap,0,0,"box",yawOffset);
        part(o,x,baseY-.035,z-.085,.172,.012,.012,strap,0,0,"box",yawOffset);
        part(o,x,baseY+.030,z+.115,.042,.028,.022,"#59666d",0,0,"cylinder",yawOffset);
      };

      const paperBase=.416;
      part(o,-.105,paperBase+.010,0,.245,.020,.70,"#e8e9e4");
      part(o,-.105,paperBase+.023,0,.245,.006,.70,"#d7ddd9");
      part(o,-.105,paperBase+.030,0,.245,.006,.70,"#f0f1ec");
      part(o,-.105,paperBase+.037,0,.245,.006,.70,"#d7ddd9");

      const addPPEPackage=(x,z,baseY,w,h,d,body,lid,label)=>{
        part(o,x,baseY+h/2,z,w,h,d,body);
        part(o,x,baseY+h-.012,z,w*1.02,.020,d*1.02,lid);
        const front=z-d/2-.012;
        part(o,x,baseY+h*.58,front,w*.72,.052,.012,label);
        part(o,x,baseY+h*.58,front-.008,w*.48,.010,.008,"#39444a");
      };
      addPPEPackage(-.115,-.235,.82,.225,.22,.38,"#dfe5e4","#c7d0d1","#7099a7");
      addPPEPackage(.115,-.235,.82,.225,.22,.38,"#d6c49c","#b8a77c","#718b70");
      // Several folded bag bundles, not a single black sphere.
      part(o,0,.865,.245,.34,.105,.31,"#222a2e",0,0,"sphere");
      part(o,-.065,.900,.205,.20,.075,.19,"#30393d",0,0,"sphere");
      part(o,.075,.895,.285,.18,.070,.17,"#1d2428",0,0,"sphere");
      part(o,0,.940,.315,.080,.025,.065,"#566167",0,0,"sphere");

      [-.125,.125].forEach((x,i)=>[-.16,.16].forEach((z,j)=>
        addHelmet(x,z,1.20+.018,["#2878c7","#2e79c2","#3183ce","#236eaf"][i*2+j])));

      [-.125,.125].forEach((x,i)=>[-.30,0,.30].forEach((z,j)=>
        addHelmet(x,z,1.60+.018,["#2878c7","#2e79c2","#3183ce","#236eaf","#2b78ba","#2e80c5"][i*3+j])));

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
  drawMesh(cube,modelMatrix(x,y,z,w,h,d,yaw,rx,rz),color,false);
}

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

function drawRoom(){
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
  drawLines(pts,realisticRendering?"#7f8b8d":"#b5c1c8",1);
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
    if(o.id==="tool-rack-1"){
      drawOverallPlanDimension(lengthA,lengthB,lengthBaseA,lengthBaseB,
        '总宽 Y  '+o.w.toFixed(2)+' m','#f0bd65');
      drawOverallPlanDimension(widthA,widthB,widthBaseA,widthBaseB,
        '总长 X  '+o.d.toFixed(2)+' m','#54d8c2');
    }else{
      drawOverallPlanDimension(lengthA,lengthB,lengthBaseA,lengthBaseB,
        '总长 X  '+o.w.toFixed(2)+' m','#54d8c2');
      drawOverallPlanDimension(widthA,widthB,widthBaseA,widthBaseB,
        '总宽 Y  '+o.d.toFixed(2)+' m','#f0bd65');
    }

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
  const activeRack=objects.find(x=>x.id===selectedId);
  if(rackOverflow && (!activeRack || !isObjectEffectivelyVisible(activeRack) || activeRack.type!=="shelf" || !showRackLayerMarkers))rackOverflow.hidden=true;

  const ctx=measureCtx;
  ctx.save();ctx.lineCap="round";ctx.lineJoin="round";
  const selectedObjects=(workspaceMode==="view"&&!objectMeasureVisible?[]:selectedIds)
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
    if(o.type==="shelf"){
      if(workspaceMode==="edit"&&(showRackLayerMarkers||showObjectDimensions))
        drawRackScreenAnnotations(ctx,o,r,drawArrow,true);
    }else if(showObjectDimensions){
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
    if((workspaceMode==="view"&&objectMeasureVisible)||(workspaceMode==="edit"&&o.clearanceVisible!==false&&showRoomClearanceHighlights)){
      const clear=getRoomClearances(o);
      const clearanceLabel=(name,item)=>item.distance>=0
        ? name+"净距  "+item.distance.toFixed(2)+" m"
        : name+"越界  "+Math.abs(item.distance).toFixed(2)+" m";
      const clearanceColor=(item,fallback)=>item.distance>=0?fallback:"#ff7777";
      const edges=[["左墙",clear.left,"#e3a86d",-25-lane],["右墙",clear.right,"#f0bd65",25+lane],
        ["前侧",clear.doorway,"#65d8c4",-25-lane],["后墙",clear.rear,"#70b7ff",25+lane]];
      const visibleEdges=workspaceMode==="view"?[edges.reduce((a,b)=>a[1].distance<b[1].distance?a:b)]:edges;
      for(const [name,edge,color,offset] of visibleEdges)
        drawDim(edge.a,edge.b,clearanceLabel(name,edge),clearanceColor(edge,color),offset);
    }
  });

  if(workspaceMode==="view"&&activeRack&&activeRack.type==="shelf"&&activeRackLayer!==null){
    const layer=ensureRackLayerFunctions(activeRack)[activeRackLayer];
    if(layer){
      const a=projectOverlayPoint(localPos(activeRack,0,layer.y,activeRack.d/2+.046));
      if(a)drawPill("第 "+(activeRackLayer+1)+" 层",Math.max(42,Math.min(r.width-42,a.x)),Math.max(18,Math.min(r.height-18,a.y)),"#77dec5");
    }
  }
  if(workspaceMode==="view"){ctx.restore();return;}
  // Origin and right-handed XYZ triad: X/Y lie on the floor; Z is vertical.
  const O=[-room.w/2,.035,room.d/2],X=[-room.w/2+1.15,.035,room.d/2],Y=[-room.w/2,.035,room.d/2-1.15],Z=[-room.w/2,1.15,room.d/2];
  const po=projectOverlayPoint(O),px=projectOverlayPoint(X),py=projectOverlayPoint(Y),pz=projectOverlayPoint(Z);
  if(po){ctx.beginPath();ctx.arc(po.x,po.y,5,0,Math.PI*2);ctx.fillStyle="#f2c76d";ctx.fill();drawPill("O  (0, 0, 0)",po.x+56,po.y+18,"#f2c76d");}
  if(px)drawPill("X+",px.x+14,px.y-10,"#e0786f");
  if(py)drawPill("Y+",py.x+14,py.y-10,"#62c3a6");
  if(pz)drawPill("Z+",pz.x+14,pz.y-10,"#a9a0ff");
  ctx.restore();
}
function fitCameraDistance(target,yaw,pitch,points){
  const rect=canvas.getBoundingClientRect(), ar=Math.max(.35,rect.width/Math.max(1,rect.height));
  const out=[Math.cos(pitch)*Math.sin(yaw),Math.sin(pitch),Math.cos(pitch)*Math.cos(yaw)];
  const right=normalize(cross(out,[0,1,0]));
  const up=normalize(cross(right,out));
  const tan=Math.tan(Math.PI/8);
  let distance=3.4;
  for(const p of points){
    const q=p.map((v,i)=>v-target[i]);
    const z=dot(out,q);
    distance=Math.max(distance,z+Math.abs(dot(right,q))/(tan*ar*.86),z+Math.abs(dot(up,q))/(tan*.78));
  }
  return distance;
}
function roomFitPoints(){
  return [-room.w/2,room.w/2].flatMap(x=>[-room.d/2,room.d/2].flatMap(z=>
    [0,Math.min(room.h,3.2)].map(y=>[x,y,z])));
}
function applyViewPreset(mode){
  const modes={"3d":[-1.02,.68,1.1],door:[-Math.PI/2,.40,1],top:[0,1.55,.05],front:[0,.12,1.5]};
  if(!modes[mode])mode="3d";
  const [yaw,pitch,height]=modes[mode];
  viewMode=mode;cameraPreset=mode;
  const target=[0,height,0];
  camera={yaw,pitch,target,distance:fitCameraDistance(target,yaw,pitch,roomFitPoints())};
  document.querySelectorAll("[data-view]").forEach(b=>{
    const active=b.dataset.view===mode;
    b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));
  });
  requestScene();
}
function softZoom(factor){
  cameraPreset=null;
  camera.distance=Math.max(2.5,Math.min(65,camera.distance*factor));
  requestScene();
}
function resize(){
  const r=canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);
  const w=Math.max(1,Math.floor(r.width*dpr)),h=Math.max(1,Math.floor(r.height*dpr));
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  if(measureOverlay.width!==w||measureOverlay.height!==h){measureOverlay.width=w;measureOverlay.height=h;}
  overlayDpr=dpr;measureCtx.setTransform(dpr,0,0,dpr,0,0);
  gl?.viewport(0,0,w,h);aspect=w/h;
}
function drawSceneFrame(){
  try{
    resize();updateCamera();
    gl.clearColor(.91,.935,.955,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
    drawRoom();if(!walkMode)drawGrid();drawStorageWallFixtures();
    objects.forEach(o=>{
      if(!isObjectEffectivelyVisible(o))return;
      if(o.type==="shelf")framePickBag=[];
      try{renderObject(o)}catch(e){
        console.error("Object render failed:",o.id,e);
        if(o.type==="rig")drawSteeringRigFallback(o);
      }finally{
        if(framePickBag){pickingMeshes.set(o,framePickBag);framePickBag=null;}
      }
      if(!walkMode){
        try{drawFrontMarker(o);if(selectedIds.includes(o.id)){if(o.type==="shelf"&&workspaceMode==="edit"&&showRackLayerMarkers)drawRackLayerGuides(o);drawSelection(o)}}catch(e){console.error("Object overlay failed:",o.id,e)}
      }
    });
    if(!walkMode)drawDimensionOverlay();
  }catch(e){console.error("Scene render failed:",e)}
}
function renderPlan(){
  resize();
  const r=canvas.getBoundingClientRect(),ctx=measureCtx,w=r.width,h=r.height;
  const scale=Math.max(.01,Math.min((w-78)/room.d,(h-92)/room.w));
  const ox=(w-room.d*scale)/2,oy=(h-room.w*scale)/2;
  planProjection={ox,oy,scale};
  const screen=(x,y)=>[ox+y*scale,oy+x*scale];
  ctx.clearRect(0,0,w,h);ctx.fillStyle="#e7ecec";ctx.fillRect(0,0,w,h);
  ctx.fillStyle="#f7f8f7";ctx.fillRect(ox,oy,room.d*scale,room.w*scale);
  ctx.strokeStyle="#769194";ctx.lineWidth=1.5;ctx.strokeRect(ox,oy,room.d*scale,room.w*scale);
  for(const door of originalLeftDoors()){
    const at=room.d/2-door.c;
    const a=screen(0,at-door.w/2),b=screen(0,at+door.w/2);
    ctx.strokeStyle="#278577";ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();
  }
  for(const o of objects){
    if(!isObjectEffectivelyVisible(o))continue;
    const polygon=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>{
      const q=localPos(o,x*o.w/2,0,z*o.d/2);return screen(...worldToRoom(q[0],q[2]));
    });
    const active=selectedIds.includes(o.id);
    ctx.beginPath();polygon.forEach((q,i)=>i?ctx.lineTo(...q):ctx.moveTo(...q));ctx.closePath();
    ctx.fillStyle=active?"#b7e1d8":String(o.color||"#a8b7b5");ctx.fill();
    ctx.strokeStyle=active?"#126658":"#5b7378";ctx.lineWidth=active?2:1;ctx.stroke();
    const [x,y]=screen(o.x,o.z);
    const name=String(o.name||"");
    if(active||Math.min(o.w,o.d)*scale>23){
      ctx.font=(active?"700 ":"500 ")+"11px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillStyle="#16353b";ctx.fillText(name,x,y,Math.max(34,Math.max(o.w,o.d)*scale-3));
    }
  }
  ctx.font="600 13px sans-serif";ctx.textAlign="left";ctx.textBaseline="alphabetic";ctx.fillStyle="#29595a";
  ctx.fillText("二维平面 · 设备占地包络",Math.max(12,ox),Math.max(23,oy-15));
}
function render(now=0){
  sceneFrame=0;
  if(document.hidden)return;
  renderedCount++;
  if(!gl){renderPlan();return;}
  if(walkMode){if(walkKeys.size)updateWalkMovement(now);else walkLastFrame=0;}
  const bridge=window.__LABSPACE_THREE_BRIDGE__;
  if(realisticRendering&&bridge){
    try{
      bridge.beginFrame();
      drawSceneFrame();
      bridge.renderFrame(getThreeCameraState());
    }catch(error){
      console.warn("LABSPACE PBR stopped; using the engineering renderer:",error);
      window.__LABSPACE_USE_ENGINEERING__("写实渲染中断");
      drawSceneFrame();
    }
  }else drawSceneFrame();
  if(walkMode&&walkKeys.size)requestScene();
}

function getRay(clientX,clientY){
  const r=canvas.getBoundingClientRect();
  if(!gl&&planProjection){
    const p=planProjection;
    const [x,z]=roomToWorld((clientY-r.top-p.oy)/p.scale,(clientX-r.left-p.ox)/p.scale);
    return {origin:[x,50,z],dir:[0,-1,0]};
  }
  const x=(clientX-r.left)/r.width*2-1,y=1-(clientY-r.top)/r.height*2;
  const a=transform4(invVP,[x,y,-1,1]),b=transform4(invVP,[x,y,1,1]);
  const near=[a[0]/a[3],a[1]/a[3],a[2]/a[3]],far=[b[0]/b[3],b[1]/b[3],b[2]/b[3]];
  return {origin:near,dir:normalize([far[0]-near[0],far[1]-near[1],far[2]-near[2]])};
}
function intersectGround(ray){
  if(Math.abs(ray.dir[1])<1e-6)return null;
  const t=-ray.origin[1]/ray.dir[1];if(t<0)return null;
  return [ray.origin[0]+ray.dir[0]*t,0,ray.origin[2]+ray.dir[2]*t];
}
const pickCubeMin=[-.5,-.5,-.5],pickCubeMax=[.5,.5,.5];
function rayBounds(ro,rd,mn,mx){
  let min=-Infinity,max=Infinity;
  for(let i=0;i<3;i++){
    if(Math.abs(rd[i])<1e-8){if(ro[i]<mn[i]||ro[i]>mx[i])return null;continue;}
    const a=(mn[i]-ro[i])/rd[i],b=(mx[i]-ro[i])/rd[i];
    min=Math.max(min,Math.min(a,b));max=Math.min(max,Math.max(a,b));
    if(min>max)return null;
  }
  return min>0?min:max>0?max:null;
}
function shelfGeometryRay(ray,o){
  const items=pickingMeshes.get(o);
  if(!items?.length)return rayObject(ray,o);
  let hit=null;
  for(const entry of items){
    const m=entry.inverse||(entry.inverse=invert(entry.model));
    if(!m)continue;
    const localOrigin=transform4(m,[...ray.origin,1]);
    const localDirection=transform4(m,[...ray.dir,0]);
    const max=entry.mesh===cylinder?[1,.5,1]:pickCubeMax;
    const min=entry.mesh===cylinder?[-1,-.5,-1]:pickCubeMin;
    const t=rayBounds(localOrigin,localDirection,min,max);
    if(t!==null&&(hit===null||t<hit))hit=t;
  }
  return hit;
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
  for(const o of objects){
    if(!isObjectEffectivelyVisible(o))continue;
    const coarse=rayObject(ray,o);
    if(coarse===null)continue;
    const t=gl&&o.type==="shelf"?shelfGeometryRay(ray,o):coarse;
    if(t!==null&&t<bestT){best=o;bestT=t;}
  }
  return best;
}
function setDetailsOpen(open,focus=false){
  const b=$("#mobileDetailsToggle"),inspector=$("#workspaceInspector");
  if(!b||!inspector)return;
  b.setAttribute("aria-expanded",String(open));
  if(focus){
    if(open)$("#mobileDetailsClose")?.focus();
    else b.focus();
  }
}
function setWorkspaceMode(mode){
  workspaceMode=mode==="edit"?"edit":"view";
  document.body.dataset.workspaceMode=workspaceMode;
  const editing=workspaceMode==="edit",b=$("#modeToggle");
  if(b){b.setAttribute("aria-pressed",String(editing));b.textContent=editing?"返回浏览":"编辑布局";}
  if($("#modeBadge"))$("#modeBadge").textContent=editing?"布局编辑":"浏览模式";
  if(!editing){
    pumpEditState=null;
    selectedIds=selectedId?[selectedId]:[];
  }
  objectMeasureVisible=false;dragState=null;
  updateSelectionUI();requestScene();
}
function selectForBrowse(id,focus=false){
  if(selectedId!==id){activeRackLayer=null;objectMeasureVisible=false;}
  selectObject(id);
  if(!id){setDetailsOpen(false);return;}
  const o=objects.find(x=>x.id===id);
  if(o?.id==="steering-rig"||o?.id==="suspension-rig")requestCAD();
  if(o&&focus)focusObject(o);
  setDetailsOpen(true);
}
function updateSelectionUI(){
  const primary=objects.find(o=>o.id===selectedId&&isObjectEffectivelyVisible(o));
  const count=selectedIds.length;
  $("#selectionChip").textContent=pumpEditState&&primary
    ? primary.name+" · 建模编辑"
    : count>1
      ? "已高亮 "+count+" 个 · "+(primary?primary.name:"")
      : (primary?primary.name:"未选择对象");
  renderList();renderInspector();renderZoneFocusUI();requestScene();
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
    b.disabled=zoneHidden;
    b.className="object-row"+(selectedIds.includes(o.id)?" active":"");
    b.innerHTML=`<span class="object-icon">${typeIcons[o.type]||"□"}</span><span class="object-info"><span class="object-name">${escapeHtml(o.name)}</span><span class="object-meta">${typeNames[o.type]||o.type} · ${o.fixed?"固定":"可移动"}${o.visible===false?" · 已隐藏":zoneHidden?" · 分区外暂时隐藏":""}</span></span><span class="lock">${o.fixed?"▣":""}</span>`;
    b.addEventListener("click",()=>{
      if(workspaceMode==="view"){selectForBrowse(o.id,true);return;}
      if(toggleObjectSelection(o.id))focusObject(o);
    });
    if(o.type==="pump")b.addEventListener("dblclick",()=>{if(workspaceMode==="edit")enterPumpEditMode(o);});
    const toggle=document.createElement("label");
    toggle.className="model-visibility-switch";
    toggle.title=(o.visible===false?"显示":"隐藏")+"该模型";
    const input=document.createElement("input");
    input.type="checkbox";input.checked=o.visible!==false;input.disabled=zoneHidden||workspaceMode==="view";
    input.setAttribute("aria-label",(o.visible===false?"显示":"隐藏")+o.name);
    input.addEventListener("change",e=>setObjectVisibility(o,e.target.checked));
    const slider=document.createElement("span");slider.className="slider";
    toggle.append(input,slider);
    wrap.append(b,toggle);
    list.appendChild(wrap);
  });
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function ensureRackLayerFunctions(o){
  const defs=RACK_LAYER_DEFAULTS[o?.id];
  if(!defs)return [];
  const previous=Array.isArray(o.layerFunctions)?o.layerFunctions:[];
  const oldPublic=Number(o.rackLayerCatalogVersion)<RACK_LAYER_DEFAULT_VERSION
    || !Number.isFinite(Number(o.rackLayerCatalogVersion));
  o.layerFunctions=defs.map((d,i)=>{
    const current=previous[i]||{};
    const legacyName="第"+(i+1)+"层";
    const name=(typeof current.name==="string" && (!oldPublic || current.name!==legacyName))?current.name:d.name;
    const purpose=(typeof current.purpose==="string" && (!oldPublic || current.purpose!==oldPublicRackPurposes[o.id]))?current.purpose:d.purpose;
    return {name,purpose,y:d.y};
  });
  o.rackLayerCatalogVersion=RACK_LAYER_DEFAULT_VERSION;
  return o.layerFunctions;
}
function rackLayerBoundaryYs(o){
  if(o.id==="tool-rack-3")return [.451,.902,1.354,1.880,2.181,2.50];
  if(o.id==="tool-rack-2")return [.226,.602,.977,1.805,2.180,2.50];
  if(o.id==="tool-rack-1")return [.40,.80,1.20,1.60,2.00];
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
  if(o.id==="tool-rack-1")return [
    {name:"第1层",lo:0,hi:.40},
    {name:"第2层",lo:.40,hi:.80},
    {name:"第3层",lo:.80,hi:1.20},
    {name:"第4层",lo:1.20,hi:1.60},
    {name:"第5层",lo:1.60,hi:2.00}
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

function renderBrowseInspector(o){
  const host=$("#browseInspector");
  if(!host)return;
  if(!o){
    host.innerHTML='<div class="inspector-empty">选中设备后查看尺寸、用途和房间边界净距。货架逐层用途也在这里。</div>';
    return;
  }
  const layers=o.type==="shelf"?ensureRackLayerFunctions(o):[];
  const clear=getRoomClearances(o);
  const boundaries=[["前侧（门洞墙）",clear.doorway],["后墙",clear.rear],["右墙",clear.right],["左墙",clear.left]];
  const min=boundaries.reduce((a,b)=>a[1].distance<b[1].distance?a:b);
  const fmt=n=>Number.isFinite(n)?n.toFixed(2):"—";
  const source=o.id==="steering-rig"||o.id==="suspension-rig"?"公开 CAD 派生模型":o.type==="pump"?"按既有尺寸搭建的设备模型":"R14 布置模型";
  host.innerHTML=`
    <div class="browse-title"><span>${source}</span><strong>${escapeHtml(o.name)}</strong></div>
    <div class="browse-facts"><div><span>布置模型尺寸</span><b>${fmt(o.w)} × ${fmt(o.d)} × ${fmt(o.h)} m</b></div><div><span>最近房间边界</span><b>${min[0]} · ${min[1].distance>=0?fmt(min[1].distance):"越界 "+fmt(-min[1].distance)} m</b></div></div>
    ${o.desc?`<p class="browse-desc">${escapeHtml(o.desc)}</p>`:""}
    <div class="browse-actions"><button type="button" class="btn" id="objectMeasureBtn" aria-pressed="${objectMeasureVisible}">${objectMeasureVisible?"收起边界标注":"图上标注净距"}</button><button type="button" class="btn" id="objectFocusBtn">聚焦设备</button></div>
    ${objectMeasureVisible?`<div class="browse-distance"><span>按占地包络到墙面计算，不是门洞或通道宽度</span>${boundaries.map(([name,x])=>`<div>${name}<b>${x.distance>=0?fmt(x.distance):"越界 "+fmt(-x.distance)} m</b></div>`).join("")}</div>`:""}
    ${layers.length?`<div class="browse-shelves"><h4>货架层位用途</h4>${layers.map((a,i)=>`<button type="button" data-browse-layer="${i}" aria-pressed="${activeRackLayer===i}"><span>${i+1}</span><div><strong>${escapeHtml(a.name)}</strong><small>${escapeHtml(a.purpose)}</small></div></button>`).join("")}</div>`:""}`;
  host.querySelector("#objectMeasureBtn")?.addEventListener("click",()=>{
    objectMeasureVisible=!objectMeasureVisible;renderBrowseInspector(o);
    host.querySelector("#objectMeasureBtn")?.focus();requestScene();
  });
  host.querySelector("#objectFocusBtn")?.addEventListener("click",()=>focusObject(o));
  host.querySelectorAll("[data-browse-layer]").forEach(b=>b.addEventListener("click",()=>{
    const i=Number(b.dataset.browseLayer);activeRackLayer=activeRackLayer===i?null:i;
    renderBrowseInspector(o);host.querySelector('[data-browse-layer="'+i+'"]')?.focus();requestScene();
  }));
}
function renderInspector(){
  const host=$("#inspector"),o=objects.find(x=>x.id===selectedId&&isObjectEffectivelyVisible(x));
  if(workspaceMode==="view"){renderBrowseInspector(o);return;}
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
      <div class="field"><label>${o.type==="rig"?"房间X向占地宽度":"X 向宽度 W"}</label><div class="unit"><input data-prop="w" type="number" min=".1" step=".05" value="${(o.physicalW??o.w).toFixed(2)}"><em>m</em></div></div>
      <div class="field"><label>${o.type==="rig"?"房间Y向占地长度":"Y 向进深 D"}</label><div class="unit"><input data-prop="d" type="number" min=".1" step=".05" value="${(o.physicalD??o.d).toFixed(2)}"><em>m</em></div></div>
      <div class="field"><label>高度 Z</label><div class="unit"><input data-prop="h" type="number" min=".1" step=".05" value="${o.h.toFixed(2)}"><em>m</em></div></div>
      <div class="field"><label>对象颜色</label><input data-prop="color" type="color" value="${o.color||"#87949a"}" style="height:34px;padding:3px"></div>
    </div>
    ${o.type==="shelf"?rackLayerEditorMarkup(o):""}
    <div class="section-head" style="margin-top:14px"><div class="section-title">房间四边净距 / ROOM CLEARANCES</div></div>
    <div class="toggle-row"><span>显示该模型四边净距高亮</span><input class="toggle" id="objectClearanceToggle" type="checkbox" ${o.clearanceVisible!==false?"checked":""}></div>
    <div class="inspector-note" style="margin-top:8px">X 方向：前侧 <strong>${clearanceText(roomClearances.doorway)}</strong>　后墙 <strong>${clearanceText(roomClearances.rear)}</strong><br>Y 方向：右墙 <strong>${clearanceText(roomClearances.right)}</strong>　左墙 <strong>${clearanceText(roomClearances.left)}</strong><br><span style="color:#8b9bad">可移动和固定模型均可独立显示；依据旋转后的实际占地轮廓计算，越界时以红色标注。顶部「四边净距」开关仍可统一控制所有模型的高亮显示。</span></div>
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
  cameraPreset=null;
  const points=[-o.w/2,o.w/2].flatMap(x=>[-o.d/2,o.d/2].flatMap(z=>[0,o.h].map(y=>localPos(o,x,y,z))));
  camera.distance=fitCameraDistance(camera.target,camera.yaw,camera.pitch,points);
  requestScene();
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
  cameraPreset=null;
  camera.distance=fitCameraDistance(camera.target,camera.yaw,camera.pitch,points);
  requestScene();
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
  objectMeasureVisible=false;activeRackLayer=null;setDetailsOpen(false);
  if(zoneId==="test")requestCAD();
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

const activeTouches=new Map();
let pinchState=null,ignoreSingleTouch=false;
function touchGeometry(){
  const [a,b]=[...activeTouches.values()];
  return b?{distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),x:(a.x+b.x)/2,y:(a.y+b.y)/2}:null;
}
canvas.addEventListener("contextmenu",e=>e.preventDefault());
canvas.addEventListener("auxclick",e=>{if(e.button===1)e.preventDefault();});
canvas.addEventListener("dblclick",e=>{
  if(walkMode||workspaceMode!=="edit")return;
  const hit=pickObject(getRay(e.clientX,e.clientY));
  if(hit&&hit.type==="pump"){e.preventDefault();enterPumpEditMode(hit);requestScene();}
});
canvas.addEventListener("pointerdown",e=>{
  if(walkMode){
    if(!document.pointerLockElement&&e.button===0){
      walkDragLook=true;walkLastPointer={x:e.clientX,y:e.clientY};
      canvas.setPointerCapture(e.pointerId);
    }
    return;
  }
  if(!renderedCount)return;
  if(e.pointerType==="touch"){
    activeTouches.set(e.pointerId,{x:e.clientX,y:e.clientY});
    canvas.setPointerCapture(e.pointerId);
    if(activeTouches.size>=2){
      pinchState=touchGeometry();ignoreSingleTouch=true;dragState=null;
      return;
    }
  }
  const ray=getRay(e.clientX,e.clientY);
  if(e.button===0){
    const o=pickObject(ray);
    const movable=workspaceMode==="edit"&&o&&!o.fixed&&!(pumpEditState&&pumpEditState.pumpId===o.id)
      &&(e.pointerType!=="touch"||selectedId===o.id);
    const hit=movable?intersectGround(ray):null;
    const rp=hit?worldToRoom(hit[0],hit[2]):null;
    dragState={
      kind:movable&&rp?"pending-object":"pending-select",
      id:e.pointerId,obj:o,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,
      offsetX:rp?o.x-rp[0]:0,offsetZ:rp?o.z-rp[1]:0
    };
    canvas.setPointerCapture(e.pointerId);
  }else if((e.button===1||e.button===2)&&gl){
    e.preventDefault();
    dragState={kind:"pan",id:e.pointerId,x:e.clientX,y:e.clientY};
    canvas.setPointerCapture(e.pointerId);
  }
});
canvas.addEventListener("pointermove",e=>{
  if(walkMode){
    if(walkDragLook&&walkLastPointer){
      const dx=e.clientX-walkLastPointer.x,dy=e.clientY-walkLastPointer.y;
      updateWalkLook(dx,dy);walkLastPointer={x:e.clientX,y:e.clientY};requestScene();
    }
    return;
  }
  if(activeTouches.has(e.pointerId)){
    activeTouches.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(activeTouches.size>=2){
      const now=touchGeometry();
      if(gl&&pinchState&&now){
        softZoom(pinchState.distance/now.distance);
        panCameraScreen(now.x-pinchState.x,now.y-pinchState.y);
      }
      pinchState=now;
      return;
    }
    if(ignoreSingleTouch)return;
  }
  if(!dragState||e.pointerId!==dragState.id)return;
  if(dragState.kind==="pending-object"||dragState.kind==="pending-select"){
    const distance=Math.hypot(e.clientX-dragState.startX,e.clientY-dragState.startY);
    if(distance<=(e.pointerType==="touch"?7:4))return;
    if(dragState.kind==="pending-object"&&workspaceMode==="edit"){
      addObjectToSelection(dragState.obj.id);
      dragState.kind="object";
      dragState.historyRecorded=false;
    }else{
      dragState.kind="orbit";
    }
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
      syncInspectorPosition();
    }
  }else if(dragState.kind==="orbit"&&gl){
    const dx=e.clientX-dragState.x,dy=e.clientY-dragState.y;
    cameraPreset=null;
    camera.yaw-=dx*.008;camera.pitch=Math.max(.08,Math.min(1.54,camera.pitch+dy*.006));
    dragState.x=e.clientX;dragState.y=e.clientY;
  }else if(dragState.kind==="pan"&&gl){
    const dx=e.clientX-dragState.x,dy=e.clientY-dragState.y;
    cameraPreset=null;
    panCameraScreen(dx,dy);
    dragState.x=e.clientX;dragState.y=e.clientY;
  }
  requestScene();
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
  if(walkMode){
    const key=e.key.toLowerCase();
    if(key==="escape"){
      e.preventDefault();
      if(document.pointerLockElement===canvas)document.exitPointerLock();
      else updateWalkLockUI();
      return;
    }
    if(["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright","shift"].includes(key)){
      e.preventDefault();walkKeys.add(key);requestScene();
    }
    return;
  }
  const modifier=e.ctrlKey||e.metaKey;
  if(workspaceMode==="edit"&&modifier&&!e.altKey&&!e.target?.closest?.("input,textarea,select,[contenteditable=true]")){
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
  if(e.key==="Escape"){
    if($("#mobileDetailsToggle")?.getAttribute("aria-expanded")==="true")setDetailsOpen(false,true);
    else if(pumpEditState)exitPumpEditMode();
    else if(selectedId)selectObject(null);
  }
  requestScene();
});
document.addEventListener("keyup",e=>{walkKeys.delete(e.key.toLowerCase());if(!walkKeys.size)walkLastFrame=0;requestScene();});
window.addEventListener("blur",()=>walkKeys.clear());
document.addEventListener("mousemove",e=>{
  if(walkMode&&document.pointerLockElement===canvas){updateWalkLook(e.movementX||0,e.movementY||0);requestScene();}
});
document.addEventListener("pointerlockchange",()=>{
  if(walkMode){
    if(document.pointerLockElement!==canvas)walkKeys.clear();
    updateWalkLockUI();
  }
});
document.addEventListener("pointerlockerror",()=>{
  if(walkMode){updateWalkLockUI();showToast("无法锁定鼠标，可按住鼠标左键拖动视角");}
});
function clearTouch(e){
  if(!activeTouches.has(e.pointerId))return false;
  const wasMultiple=ignoreSingleTouch;
  activeTouches.delete(e.pointerId);
  if(activeTouches.size===0){pinchState=null;ignoreSingleTouch=false;}
  else if(activeTouches.size<2)pinchState=null;
  else pinchState=touchGeometry();
  return wasMultiple;
}
function finishPointerInteraction(e){
  if(walkMode){walkDragLook=false;walkLastPointer=null;return;}
  if(clearTouch(e)){dragState=null;requestScene();return;}
  if(!dragState||e.pointerId!==dragState.id)return;
  if(dragState.kind==="pending-select"||dragState.kind==="pending-object"){
    if(workspaceMode==="view")selectForBrowse(dragState.obj?.id||null);
    else if(dragState.obj)toggleObjectSelection(dragState.obj.id);
  }else if(dragState.kind==="object")renderInspector();
  dragState=null;requestScene();
}
function cancelPointerInteraction(e){
  clearTouch(e);
  if(walkMode){walkDragLook=false;walkLastPointer=null;return;}
  if(dragState?.id===e.pointerId)dragState=null;
  requestScene();
}
canvas.addEventListener("pointerup",finishPointerInteraction);
canvas.addEventListener("pointercancel",cancelPointerInteraction);
canvas.addEventListener("wheel",e=>{
  if(!gl)return;
  e.preventDefault();
  if(!walkMode)softZoom(Math.exp(Math.sign(e.deltaY)*Math.min(140,Math.abs(e.deltaY))*.0011));
},{passive:false});
function syncInspectorPosition(){
  if(!selectedId)return;
  const o=objects.find(x=>x.id===selectedId);if(!o)return;
  const x=$('#inspector [data-prop="x"]'),z=$('#inspector [data-prop="z"]');
  if(x)x.value=o.x.toFixed(2);if(z)z.value=o.z.toFixed(2);
}

$("#walkthroughBtn").addEventListener("click",()=>{if(gl)$("#walkIntro").hidden=false;});
$("#walkCancelBtn").addEventListener("click",()=>{$("#walkIntro").hidden=true;});
$("#walkStartBtn").addEventListener("click",()=>{if(gl){startWalkthrough();requestScene();}});
$("#walkResumeBtn").addEventListener("click",requestWalkPointerLock);
$("#walkExitBtn").addEventListener("click",()=>{exitWalkthrough();requestScene();});

$("#modeToggle")?.addEventListener("click",()=>setWorkspaceMode(workspaceMode==="edit"?"view":"edit"));
$("#mobileDetailsToggle")?.addEventListener("click",e=>setDetailsOpen(e.currentTarget.getAttribute("aria-expanded")!=="true",true));
$("#mobileDetailsClose")?.addEventListener("click",()=>setDetailsOpen(false,true));
$("#viewHomeBtn")?.addEventListener("click",()=>{clearZoneFocus(false,false);selectObject(null);activeRackLayer=null;objectMeasureVisible=false;setDetailsOpen(false);applyViewPreset("3d");});
$("#zoomInBtn")?.addEventListener("click",()=>{if(gl)softZoom(.82);});
$("#zoomOutBtn")?.addEventListener("click",()=>{if(gl)softZoom(1.22);});
$("#cadLoadBtn")?.addEventListener("click",requestCAD);
document.querySelectorAll("[data-add]").forEach(b=>b.addEventListener("click",()=>{if(workspaceMode==="edit")addObject(b.dataset.add);}));
document.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>applyViewPreset(b.dataset.view)));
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
  applyViewPreset("3d");showToast("已恢复原始布局");
});
function snapshot(){return {app:"LABSPACE",version:"public-v2",coordinateSystem:"lower-left-floor-corner",coordinateDescription:"Origin at the front-right floor corner. Plan X increases from the doorway wall towards the rear wall, plan Y from the right wall towards the left wall, and Z points up. Object fields x and z store plan X and Y in metres; no numeric axis conversion is required.",savedAt:new Date().toISOString(),room,objects,selectedId,selectedIds};}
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
  "tool-rack-1": {
    "x": 0.5,
    "z": 6.5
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
  const obsoleteIds=new Set(["left-long-shelf"]);
  return rawObjects.filter(raw=>!obsoleteIds.has(raw.id)).map(raw=>{
    const item={...raw};
    if(legacy){
      item.x=Number(item.x||0)+roomInfo.w/2;
      item.z=roomInfo.d/2-Number(item.z||0);
    }
    const base=initialObjects.find(d=>d.id===item.id);
    if(base?.id==="pump-station"&&(!Array.isArray(item.pumpModel?.groups)||!Array.isArray(item.pumpModel?.parts))){
      item.pumpModel=structuredClone(base.pumpModel);
    }
    const merged=base?{...base,...item,type:base.type}:item;
    merged.visible=merged.visible!==false;
    return normalizeObjectModelVariant(merged);
  });
}
function readLayoutData(raw){
  const isRecord=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  if(!isRecord(raw)||!isRecord(raw.room)||!Array.isArray(raw.objects)||!raw.objects.every(isRecord)){
    throw new Error("不是有效的布局文件");
  }
  if(typeof raw.version==="string"&&raw.version.startsWith("public-")&&!["public-v1","public-v2"].includes(raw.version)){
    throw new Error("布局文件版本不受支持");
  }
  const isCurrent=raw.version==="public-v2";
  if(isCurrent&&raw.coordinateSystem!=="lower-left-floor-corner"){
    throw new Error("布局坐标标识不正确");
  }
  const data=migratePublicV1(raw);
  const nextRoom={...initialRoom,...data.room};
  for(const key of ["w","d","h","grid","doorHeight"]){
    if(!Number.isFinite(nextRoom[key])||nextRoom[key]<=0)throw new Error("空间参数无效："+key);
  }
  // A current file is a complete snapshot. Never fill deleted defaults, rename IDs or migrate pump components.
  const nextObjects=isCurrent?data.objects:normalizeLayoutObjects(data.objects,nextRoom,data.coordinateSystem);
  const seen=new Set();
  for(const item of nextObjects){
    if(typeof item.id!=="string"||!item.id||seen.has(item.id))throw new Error("对象标识无效或重复");
    seen.add(item.id);
    if(typeof item.type!=="string"||!item.type||!["x","z","w","d","h"].every(key=>Number.isFinite(item[key]))||
       ["w","d","h"].some(key=>item[key]<=0)||!Number.isFinite(item.yaw??0)){
      throw new Error("对象位置或尺寸无效："+item.id);
    }
  }
  const isStandaloneLegacy=!isCurrent&&raw.version!=="public-v1";
  const missingDefaults=isStandaloneLegacy?initialObjects.filter(o=>!seen.has(o.id)):[];
  return {room:nextRoom,objects:nextObjects,missingDefaults};
}
function downloadJSON(){
  const blob=new Blob([JSON.stringify(snapshot(),null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="labspace-layout-"+new Date().toISOString().slice(0,10)+".json";a.click();URL.revokeObjectURL(url);showToast("布局 JSON 已导出");
}
$("#exportBtn").addEventListener("click",downloadJSON);
$("#importBtn").addEventListener("click",()=>$("#fileInput").click());
$("#fileInput").addEventListener("change",e=>{
  const f=e.target.files[0];if(!f)return;
  const reader=new FileReader();reader.onload=()=>{
    try{
      const layout=readLayoutData(JSON.parse(reader.result));
      if(layout.missingDefaults.length&&confirm("这是旧格式布局，缺少 "+layout.missingDefaults.length+" 个默认对象。补入这些对象？选择取消则只恢复文件中已有的对象。")){
        layout.objects.push(...layout.missingDefaults.map(o=>normalizeObjectModelVariant(structuredClone({...o,visible:true}))));
      }
      clearZoneFocus(true,false);
      pushUndoState();
      room=layout.room;
      objects=layout.objects;selectObject(null);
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
      const data=readLayoutData(raw);
      room=data.room;
      objects=data.objects;
    }
  }
}catch(e){}
$("#roomW").value=room.w;$("#roomD").value=room.d;$("#roomH").value=room.h;$("#gridStep").value=room.grid;
$("#roomSizeChip").textContent=room.w.toFixed(2)+" m × "+room.d.toFixed(2)+" m";
renderList();renderInspector();renderZoneFocusUI();updateHistoryControls();
applyViewPreset("3d");updateCADStatus("idle");
if(!gl){
  if($("#cadStatus"))$("#cadStatus").textContent="二维平面 · 当前设备不支持三维";
  for(const id of ["#walkthroughBtn","#realisticToggle","#zoomInBtn","#zoomOutBtn"]){const b=$(id);if(b){b.disabled=true;b.title="此设备当前使用二维平面";}}
}
document.addEventListener("click",requestScene,true);
document.addEventListener("change",requestScene,true);
document.addEventListener("visibilitychange",()=>{
  if(document.hidden&&sceneFrame){cancelAnimationFrame(sceneFrame);sceneFrame=0;}
  else requestScene();
});
let oldSize="";
const respondToViewport=()=>{
  const r=canvas.getBoundingClientRect();
  const size=Math.round(r.width)+"×"+Math.round(r.height);
  if(size===oldSize)return;
  oldSize=size;
  if(cameraPreset&&!walkMode)applyViewPreset(cameraPreset);
  else requestScene();
};
window.addEventListener("resize",respondToViewport);
if(typeof ResizeObserver==="function")new ResizeObserver(respondToViewport).observe(canvas);
if(gl&&location.protocol==="file:"){
  requestAnimationFrame(()=>requestAnimationFrame(()=>requestCAD()));
}
window.labspaceStatus=()=>{
  const o=objects.find(x=>x.id===selectedId);
  const c=o?getRoomClearances(o):null;
  return {objects:objects.length,steeringMeshes:cadModel?.drawables?.length||0,
    suspensionMeshes:suspensionCadModel?.drawables?.length||0,
    selected:Boolean(selectedId),walk:walkMode,roomPreset:"r14-original",
    mode:workspaceMode,rendered:renderedCount,cadState,cameraDistance:camera.distance,
    renderer:!gl?"plan":realisticRendering?"pbr":"engineering",
    clearances:c?Object.fromEntries(Object.entries(c).map(([key,value])=>[key,value.distance])):null};
};
})();
