/* R02-L04 physical arrangement guide, traced as a vector illustration from
 * the user's supplied organized-board photograph. This is not inventory data.
 * Do not derive counts, item identities or new locations from this drawing. */
const PegboardUI=(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
 const types=Object.freeze([
  {id:'BS',short:'扳手',color:'#b8e9ff',areas:[
    {d:'M274 78 H791 V198 H274 Z',tag:[297,91]},
    {d:'M769 197 H890 V555 H769 Z',tag:[780,207]},
    {d:'M1024 86 H1121 L1137 534 H1013 Z',tag:[1033,97]},
    {d:'M287 874 H738 V1046 H287 Z',tag:[302,881]}]},
  {id:'QZ',short:'钳类',color:'#f0d2ff',areas:[
    {d:'M282 541 H744 V851 H282 Z',tag:[295,548]},
    {d:'M1400 98 H1727 V228 H1400 Z',tag:[1413,110]}]},
  {id:'JQ',short:'剪切',color:'#ffec9d',areas:[{d:'M414 195 H586 V533 H414 Z',tag:[420,206]}]},
  {id:'CL',short:'量具',color:'#d3f8bd',areas:[
    {d:'M604 419 H693 V526 H604 Z',tag:[607,422]},
    {d:'M1128 86 H1395 V270 H1128 Z',tag:[1140,97]}]},
  {id:'CZ',short:'锤类',color:'#ffd7b0',areas:[
    {d:'M883 105 H1020 V626 H883 Z',tag:[887,110]},
    {d:'M748 618 L811 593 L1153 901 L1117 949 L746 732 Z',tag:[761,622]}]},
  {id:'LS',short:'螺丝刀',color:'#d6ddff',areas:[{d:'M1131 488 H1718 V1044 H1131 Z',tag:[1146,499]}]}
 ]);
 const zoneIds=new Set(types.map(x=>x.id));
 const valid=k=>zoneIds.has(k);
 function defs(p){
  return '<defs><linearGradient id="'+p+'steel" x1="0" x2=".85" y1="0" y2="1"><stop stop-color="#fbfdfe"/><stop offset=".24" stop-color="#a6b3ba"/><stop offset=".48" stop-color="#e3e9eb"/><stop offset=".74" stop-color="#738188"/><stop offset="1" stop-color="#d7e1e3"/></linearGradient><linearGradient id="'+p+'black" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#56606a"/><stop offset=".38" stop-color="#252f36"/><stop offset="1" stop-color="#151c22"/></linearGradient><linearGradient id="'+p+'orange" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#a7461d"/><stop offset=".35" stop-color="#d96526"/><stop offset=".68" stop-color="#e9772d"/><stop offset="1" stop-color="#b64a1b"/></linearGradient><linearGradient id="'+p+'yellow" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#ffdc46"/><stop offset=".35" stop-color="#e8b315"/><stop offset="1" stop-color="#b37d04"/></linearGradient><linearGradient id="'+p+'wood" x1="0" x2="1"><stop stop-color="#b87d4b"/><stop offset=".45" stop-color="#ebc88b"/><stop offset="1" stop-color="#995f34"/></linearGradient><linearGradient id="'+p+'brass" x1="0" x2=".7" y1="0" y2="1"><stop stop-color="#d9c186"/><stop offset=".4" stop-color="#9b7334"/><stop offset=".7" stop-color="#c9ab65"/><stop offset="1" stop-color="#65522f"/></linearGradient><pattern id="'+p+'holes" width="53" height="49" patternUnits="userSpaceOnUse" x="275" y="94"><rect x="0" y="0" width="13" height="13" rx="1.4" fill="#3c302a"/><path d="M1 12 V1 H12" fill="none" stroke="#7d381c" stroke-width="2"/><path d="M13 1 V13 H1" fill="none" stroke="#f4a262" opacity=".7" stroke-width="1.7"/></pattern><filter id="'+p+'shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="3" dy="5" stdDeviation="4" flood-color="#231717" flood-opacity=".48"/></filter><clipPath id="'+p+'clip"><rect x="267" y="72" width="1485" height="1047" rx="4"/></clipPath></defs>';
 }
 function art(p){
  const grad=k=>'url(#'+p+k+')',steel=grad('steel'),dark=grad('black'),yellow=grad('yellow'),wood=grad('wood'),brass=grad('brass');
  const rect=(x,y,w,h,fill,rx=0,extra='')=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+rx+'" fill="'+fill+'" '+extra+'/>';
  const line=(x1,y1,x2,y2,stroke,width,extra='')=>'<path d="M'+x1+' '+y1+' L'+x2+' '+y2+'" fill="none" stroke="'+stroke+'" stroke-width="'+width+'" stroke-linecap="round" '+extra+'/>';
  const circle=(x,y,r,fill,extra='')=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+fill+'" '+extra+'/>';
  const path=(d,fill,stroke='#4c4e4d',sw=2,extra='')=>'<path d="'+d+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+sw+'" stroke-linejoin="round" '+extra+'/>';
  const group=(m,inner)=>'<g transform="'+m+'">'+inner+'</g>';
  const hook=(x,y)=>group('translate('+x+' '+y+')',rect(-16,0,32,49,steel,5,'stroke="#4b555b" stroke-width="2"')+rect(-7,32,14,9,'#5a6266',2)+path('M-8 17 Q0 4 8 -8 Q13 -11 13 -1 L10 11 L3 20','none','#d7e1e3',5));
  const wrench=(x,y,len,ang,fill=steel,scaleY=1)=>group('translate('+x+' '+y+') rotate('+ang+') scale('+len/300+' '+scaleY+')',
   path('M0 -23 Q25 -43 57 -29 L79 -13 H222 L245 -30 Q271 -42 300 -22 L278 -10 L278 10 L300 22 Q272 42 245 30 L222 13 H79 L57 29 Q25 43 0 23 L21 11 L21 -11 Z',fill,'#545b60',2.1)+
   path('M78 -9 H223 L237 -14 L230 -3 H78 Z','#e7edef','none',0,'opacity=".38"')+line(91,8,211,8,'#525f65',2.4,'opacity=".62"'));
  const combination=(x,y,len,ang)=>group('translate('+x+' '+y+') rotate('+ang+') scale('+len/300+' 1)',
   path('M0 -24 A23 23 0 0 1 35 -20 L58 -9 H228 L247 -22 Q269 -37 300 -20 L281 -8 V8 L300 20 Q268 37 247 22 L228 9 H58 L35 20 A23 23 0 0 1 0 -24 Z',steel,'#4d585e',2.1)+circle(18,0,11,'#38444a')+line(70,5,219,5,'#f2f6f8',2.4));
  const adjust=(x,y,len)=>group('translate('+x+' '+y+') scale('+len/392+')',
   path('M-15 10 Q0 -8 15 10 Q21 23 20 43 L18 262 L29 290 L49 301 L57 322 L39 334 L18 320 L1 338 L15 366 L43 358 L56 339 Q67 378 38 392 Q3 403 -28 377 L-46 348 L-35 328 L-19 315 L-18 261 L-20 44 Q-20 23 -15 10 Z',steel,'#505f67',3)+
   circle(0,23,8,'#38454b')+rect(-12,62,24,193,'#ecf0f2',11,'opacity=".35" stroke="#78868e" stroke-width="2"')+
   path('M-33 321 L17 306 L33 325 L-18 345 Z','#dce3e5','#56616a',3)+rect(-4,298,26,23,'#353e43',3)+Array.from({length:6},(_,i)=>line(-2+i*4,300,-2+i*4,319,'#adb7ba',2)).join(''));
  const plier=(x,y,len,grip,ang=0,needle=false)=>group('translate('+x+' '+y+') rotate('+ang+') scale('+len/220+')',
   path(needle?'M-9 0 L-3 46 -16 82 -5 109 8 83 5 35 5 0 Z':'M-22 0 L-16 37 -31 57 -17 87 -2 92 7 69 2 40 13 7 0 1 Z',steel,'#404b50',2)+
   path('M13 4 L25 28 22 53 10 83 -6 105 -15 81 -2 48 2 11 Z',steel,'#404b50',2)+circle(-1,83,11,steel,'stroke="#4e555a" stroke-width="2"')+circle(-1,83,4,'#333d42')+
   path('M-11 93 Q-26 117 -39 182 Q-44 209 -31 219 Q-17 222 -13 193 L4 119 Z',grip,'#1f2830',3)+
   path('M9 95 Q23 121 40 183 Q46 207 32 219 Q19 221 14 190 L-4 120 Z',grip,'#1f2830',3)+
   line(-29,145,-36,183,'#e7eeee',2.2,'opacity=".38"')+line(26,147,35,183,'#eef3f4',2.2,'opacity=".32"'));
  const shears=(x,y,angle,grip)=>group('translate('+x+' '+y+') rotate('+angle+')',
   '<ellipse cx="-24" cy="41" rx="28" ry="46" fill="none" stroke="'+grip+'" stroke-width="15"/><ellipse cx="33" cy="41" rx="28" ry="46" fill="none" stroke="'+grip+'" stroke-width="15"/>'+
   path('M-24 83 L-7 116 30 284 42 152 14 101 Z',steel,'#51595e',2.5)+path('M32 86 L7 120 -36 284 -31 153 -11 104 Z',steel,'#51595e',2.5)+circle(4,118,12,steel,'stroke="#465157" stroke-width="3"')+circle(4,118,5,'#55626a'));
  const screwdriver=(x,y,handle,shaft,color,w=30)=>group('translate('+x+' '+y+')',
   rect(-w*.34,handle-5,w*.68,27,steel,4,'stroke="#586368" stroke-width="1.5"')+
   rect(-4,handle+20,8,shaft,steel,2)+path('M-4 '+(handle+shaft+14)+' H4 L2 '+(handle+shaft+35)+' H-2 Z',steel,'#69767c',1)+
   rect(-w/2,0,w,handle,color,9,'stroke="#263139" stroke-width="2.5"')+
   rect(-w*.31,9,w*.20,Math.max(12,handle-22),'#f6f9f9',5,'opacity=".16"')+Array.from({length:4},(_,i)=>line(-w*.31,handle-30+i*6,w*.31,handle-30+i*6,'#232d34',1.5,'opacity=".42"')).join(''));
  let board=rect(235,15,1542,1159,'#202b30',11)+rect(267,71,1486,1048,grad('orange'),4)+rect(267,71,1486,1048,grad('holes'),4,'opacity=".88"')+
   rect(604,330,545,278,'#444b44',6,'stroke="#6d7770" stroke-width="8"')+rect(625,393,504,175,'#182d28',4)+rect(625,569,504,39,'#b2b9b5',2)+rect(610,334,532,55,'#707065',3)+
   rect(235,5,1542,64,yellow,5,'stroke="#915f07" stroke-width="4"')+rect(245,15,1520,11,'#fff09c',2,'opacity=".55"')+rect(245,51,1520,9,'#a8770b',2)+
   rect(230,70,36,1060,dark,4)+rect(1752,70,36,1060,dark,4);
  for(const x of [247,1765])for(let i=0;i<17;i++)board+=rect(x,92+i*59,10,18,'#69757b',3,'opacity=".7"');
  // Mounting hardware is shown, but no unverified labels or model/serial details.
  let mounts='';
  for(const [x,y] of [[304,98],[741,99],[480,209],[559,212],[642,215],[706,214],[803,219],[862,216],[918,223],[1003,222],[1077,99],[1188,196],[1372,195],[1606,194],[1225,313],[1300,266],[1418,266],[1550,336],[1670,335],[806,698],[1027,872],[1078,948],[1120,948],[826,964],[928,964]])mounts+=hook(x,y);
  let tools='';
  tools+=wrench(280,153,500,-1,brass,1.55);
  tools+=shears(478,229,-5,'#d8b624')+shears(554,234,10,'#a93d37');
  // Narrow accessory silhouettes and scraper. Their identity is deliberately not assigned.
  tools+=group('translate(612 218)',rect(-12,0,24,117,dark,7)+rect(-11,105,22,65,steel,4)+rect(-6,168,12,30,steel,2))+
   group('translate(699 209)',rect(-22,0,44,148,dark,10)+path('M-20 140 H18 L31 260 Q30 270 19 270 H-30 Z',steel,'#525d62',2));
  tools+=group('translate(648 482)',circle(0,0,41,yellow,'stroke="#94620d" stroke-width="3"')+rect(-27,-29,44,62,dark,13)+rect(17,-12,18,28,'#a77912',3)+circle(-8,-2,15,'#c39823'));
  tools+=adjust(812,219,307)+combination(861,224,298,90)+adjust(1076,104,456);
  // Rubber mallet and metal hammer: position/orientation from the photograph.
  tools+=group('translate(962 126)',rect(-74,0,148,109,'#deca87',25,'stroke="#92844e" stroke-width="3"')+path('M-61 25 Q-30 9 65 22','none','#f8e9ae',4)+rect(-16,99,39,217,'#d5c69a',13,'stroke="#a1926a" stroke-width="2"')+rect(-18,305,44,184,yellow,13,'stroke="#b0810b" stroke-width="3"')+circle(4,466,9,'#505058','stroke="#f5edb1" stroke-width="3"'));
  // Caliper, with an analogue dial rather than any invented measurement.
  tools+=group('translate(1134 132)',path('M0 -20 H15 V80 L-3 129 H-17 V16 H0 Z',steel,'#5e686c',2.6)+rect(14,10,258,28,steel,3,'stroke="#69757c" stroke-width="2"')+rect(197,8,136,32,'#536069',4)+path('M216 39 H236 V88 H222 L211 62 Z',steel,'#626c72',2)+circle(67,14,36,'#e4e2d3','stroke="#697477" stroke-width="5"')+circle(67,14,24,'#f2efe1','stroke="#777c75" stroke-width="1.5"')+Array.from({length:12},(_,i)=>{const a=i*Math.PI/6;return line(67+Math.cos(a)*23,14+Math.sin(a)*23,67+Math.cos(a)*18,14+Math.sin(a)*18,'#596267',1.4)}).join('')+line(67,14,78,1,'#474e51',2.5)+circle(67,14,3,'#39454b'));
  // Blue pipe wrench (the ledger's pliers/钳 class), above the right-side rows.
  tools+=group('translate(1418 150) rotate(-2)',path('M0 -12 H206 L236 -26 L257 -20 L259 4 L226 29 L205 24 L0 18 Z','#266b94','#193b4c',3)+path('M207 -24 L251 -31 L281 -19 L277 -2 L242 -3 L233 -15 Z',steel,'#586369',2)+rect(116,-20,92,31,dark,5)+Array.from({length:11},(_,i)=>line(120+i*7,-17,119+i*7,9,'#9da6aa',2)).join('')+line(18,-4,96,-4,'#68a8ce',5));
  // Horizontal machining-tool silhouette: not clickable because its exact category is uncertain.
  tools+=group('translate(1197 344)',rect(0,-7,535,14,steel,3,'stroke="#626a70" stroke-width="1.5"')+rect(177,-26,168,52,steel,9,'stroke="#626a70" stroke-width="2"')+rect(222,-15,78,30,'#3c464c',4)+rect(22,-16,32,32,brass,5)+rect(499,-16,30,32,brass,5))+
   group('translate(1251 290)',rect(0,-5,177,10,steel,2)+rect(29,-9,12,18,steel,2)+rect(148,-9,12,18,steel,2));
  // Pliers and snips suspended from the left tray.
  tools+=rect(297,678,447,74,dark,6,'stroke="#20272c" stroke-width="4"');
  tools+=plier(326,575,254,'#d4bc29',-3)+plier(372,577,271,'#232e36',13)+plier(434,564,249,'#b74046',-2)+plier(509,572,229,'#303b41',-13,true)+plier(560,582,228,'#2c373e',9,true)+plier(625,555,231,'#29668a',9)+plier(705,565,250,'#a5475c',-5,true);
  tools+=rect(301,700,440,29,'#273138',4,'opacity=".78"')+line(309,705,734,705,'#778188',3,'opacity=".4"');
  tools+=group('translate(808 677) rotate(-55)',path('M-26 -37 Q0 -65 26 -38 L34 -28 V28 Q0 46 -34 26 Z',steel,'#525e64',3)+rect(-20,-65,40,27,steel,8,'stroke="#515d64" stroke-width="2"')+rect(-18,20,36,357,wood,16,'stroke="#996d42" stroke-width="2"')+line(-5,61,-5,352,'#f4d59e',3,'opacity=".6"'));
  // The overlapping collection of open-ended and combination wrenches.
  [ [318,909,420,-2], [310,930,395,-1], [319,950,365,0], [335,970,330,-1], [348,988,276,0], [372,1008,213,1] ].forEach((v,j)=>{tools+=wrench(v[0],v[1],v[2],v[3],j%2?steel:grad('steel'),Math.max(.45,1-j*.09));});
  // Red horizontal handheld tool and the closed tool case are shown without
  // declaring identity, contents, category or a quantity.
  tools+=group('translate(745 964)',path('M-23 -4 H3 L22 -14 H195 L217 -4 211 9 20 14 3 4 H-23 Z','#b73e43','#63262b',2)+line(29,-5,196,-5,'#ef8c87',3)+line(-35,0,-22,0,steel,7));
  // Screwdriver rack. Different handle lengths/colors reproduce the arrangement,
  // not an inventory count. The graph never exposes the illustration's number.
  tools+=rect(1129,701,580,64,dark,7,'stroke="#1f262c" stroke-width="4"');
  const drivers=[
   [1158,661,74,100,'#86c63b',23],[1189,588,119,132,'#7e3c3b',29],[1219,591,116,117,'#a45a4b',29],[1252,588,118,126,'#8c3c35',30],
   [1292,556,151,178,'#a53e3d',29],[1324,536,169,308,'#303631',39],[1353,557,147,175,'#2a706c',39],
   [1390,580,124,130,'#243e77',24],[1416,580,123,125,'#294477',26],[1443,581,123,143,'#233e72',27],
   [1475,593,111,126,'#604b5a',27],[1500,592,112,178,'#253d69',26],[1533,537,166,181,'#ad4b48',34],
   [1572,574,130,179,'#9c4c43',31],[1616,518,185,244,'#ac4b40',34],[1657,498,204,329,'#ae4f43',37],[1690,496,205,340,'#813a36',36]
  ];
  for(const d of drivers)tools+=screwdriver(...d);
  tools+=rect(1130,704,578,52,'#20282c',4,'opacity=".78"')+line(1138,711,1699,711,'#747b7d',3,'opacity=".46"');
  tools+=rect(576,1054,744,102,dark,16,'stroke="#1b2226" stroke-width="4"')+rect(584,1065,729,37,'#465158',12,'opacity=".65"')+line(589,1107,1307,1107,'#141b1f',6)+rect(684,1105,60,22,'#222b30',3)+rect(1135,1105,63,22,'#222b30',3);
  tools+=path('M1357 974 H1420 Q1467 1075 1537 1065 Q1572 1051 1592 985 H1620 V1112 H1357 Z',brass,'#77705a',3);
  const counter=path('M241 1134 H1777 L1811 1190 L205 1190 Z',yellow,'#986807',4)+rect(203,1190,1610,30,yellow,3,'stroke="#91610c" stroke-width="3"')+line(231,1151,1786,1151,'#fff0a2',5,'opacity=".7"');
  return board+'<g filter="url(#'+p+'shadow)">'+mounts+tools+'</g>'+counter;
 }
 function svg(selected,p){
  const areas=types.map(t=>t.areas.map((a,index)=>{
   const active=selected===t.id, label=ToolGroups.label(t.id), tag=a.tag;
   const w=t.short.length*25+24;
   return '<g class="pegboard-hotspot'+(active?' is-selected':'')+'" data-board-group="'+t.id+'" role="button" tabindex="0" aria-label="'+esc(label)+'分区 '+(index+1)+'" aria-pressed="'+active+'"><title>'+esc(label)+'：查看此库位的台账物资</title><path class="pegboard-region" d="'+a.d+'" fill="'+t.color+'" stroke="'+t.color+'"/><g class="pegboard-tag" pointer-events="none"><rect x="'+tag[0]+'" y="'+tag[1]+'" width="'+w+'" height="32" rx="8" fill="#38213f" stroke="'+t.color+'" stroke-width="2"/><text x="'+(tag[0]+w/2)+'" y="'+(tag[1]+22)+'" text-anchor="middle" fill="#fff" font-size="23" font-weight="700">'+t.short+'</text></g></g>';
  }).join('')).join('');
  return '<svg class="pegboard-svg" viewBox="220 0 1588 1230" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="根据现场整理照片绘制的R02-L04洞洞板正视分区效果图">'+defs(p)+'<g aria-hidden="true" pointer-events="none">'+art(p)+'</g>'+areas+'</svg>';
 }
 function render(items,selected='',prefix='board'){
  const p=prefix+'-',counts=Object.fromEntries(types.map(t=>[t.id,items.filter(i=>ToolGroups.key(i)===t.id).length]));
  const cards=types.map(t=>'<button type="button" class="pegboard-legend-button" data-board-group="'+t.id+'" aria-pressed="'+(selected===t.id)+'"><span class="pegboard-dot" aria-hidden="true">'+t.short.slice(0,1)+'</span><span><strong>'+esc(ToolGroups.label(t.id))+'</strong><small>'+counts[t.id]+' 项台账物资</small></span></button>').join('');
  return '<section class="pegboard-guide" aria-label="洞洞板分区导览"><div class="pegboard-guide-head"><div><span class="pegboard-eyebrow">R02 · L04 / 分类导览</span><h3>洞洞板正视效果图</h3><p>根据整理后的现场照片绘制。点击图中分区或下方分类，查看本库位实际物资。</p></div><button type="button" class="pegboard-all" data-board-group="" aria-pressed="'+(!selected)+'">全部分类</button></div><div class="pegboard-stage">'+svg(selected,p)+'</div><div class="pegboard-legend">'+cards+'</div><p class="pegboard-note">分区只用于浏览：同类工具可能分布在多个区域；图示不代表实时在位数量。未图示的类别仍可在物资分类中查询。</p></section>';
 }
 function thumbnail(prefix,x,y,w,h){return '<svg x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" viewBox="220 0 1588 1230" preserveAspectRatio="none" pointer-events="none" aria-hidden="true">'+defs(prefix)+art(prefix)+'</svg>';}
 return Object.freeze({render,thumbnail,valid,ids:Object.freeze(types.map(t=>t.id))});
})();
if(typeof window!=='undefined')window.PegboardUI=PegboardUI;

/* One exact front renderer, used by both registration/queries and the cloud ledger.
 * Physical locations and dimensions are the original generated projection. */
const RackFrontUI=(()=>{
 const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const layerName=(rack,l)=>rack.id==='P01'?l.name:l.id==='R02-L04'?'洞洞板 / 置物平台':'第 '+Number(l.id.slice(-2))+' 层';
function render(r,view={}){
 const W=r.w,H=r.h,layer=r.layers.find(l=>l.id===view.zoom),selected=view.place||'',prefix=(view.prefix||r.id)+'-',pattern=prefix+'holes';
 const layers=layer?[layer]:r.layers,boxes=r.boxes.filter(b=>!layer||b.layer===layer.id);
 const y=layer?H-layer.hi-30:-28,hh=layer?layer.hi-layer.lo+60:H+56;
 const V=[-172,y,W+222,hh].join(' ');
 const text=(x,y,size,caption,fill='#332239',more='')=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+fill+'" text-anchor="middle" dominant-baseline="middle" pointer-events="none" '+more+'>'+esc(caption)+'</text>';
 const group=(id,caption,inner,kind)=>{const selectable=view.available?view.available(id):true,sel=id===selected;return '<g '+(view.ledger?'data-action="focusPlace" data-code="'+esc(id)+'" ':'')+'data-pick-place="'+esc(id)+'" class="front-hit '+kind+(sel?' selected':'')+(!selectable?' unavailable':'')+'" role="button" aria-label="'+esc(id+' '+caption+(selectable?'':'（不可选）'))+'" aria-pressed="'+sel+'" aria-disabled="'+!selectable+'" tabindex="'+(selectable?'0':'-1')+'"><title>'+esc(id+' · '+caption)+'</title>'+inner+'</g>';};
 const bands=layers.map(l=>{
  const top=H-l.hi,h=l.hi-l.lo,mid=top+h/2,peg=l.id==='R02-L04';
  let b='<rect class="hit-shape layer-shape" x="'+r.post+'" y="'+top+'" width="'+(W-r.post*2)+'" height="'+h+'" rx="5" fill="'+(peg?'#f8c7a8':'#f2edf4')+'" stroke="#d1c2d6" stroke-width="6"/>';
  if(peg){
   const boardY=H-1795,boardH=760;
   b+='<rect x="'+(r.post+15)+'" y="'+boardY+'" width="'+(W-r.post*2-30)+'" height="'+boardH+'" rx="8" fill="#d35c30" pointer-events="none"/><rect x="'+(r.post+15)+'" y="'+boardY+'" width="'+(W-r.post*2-30)+'" height="'+boardH+'" fill="url(#'+pattern+')" pointer-events="none"/>';
   b+=PegboardUI.thumbnail(prefix+'mini-',r.post+15,boardY,W-r.post*2-30,boardH);
    b+=text(W/2,top+h-41,64,'洞洞板 / 台面','#5a2d23','font-weight="700"');
  }else if(r.id==='P01'){
   const beamY=H-r.beams[r.layers.indexOf(l)];
   for(const x of [W*.14,W*.38,W*.62,W*.86]){
    const bottom=Math.min(top+h-30,beamY+275);
    b+='<path d="M '+x+' '+beamY+' C '+(x-95)+' '+(beamY+80)+' '+(x-110)+' '+(bottom-20)+' '+x+' '+bottom+' C '+(x+110)+' '+(bottom-20)+' '+(x+95)+' '+(beamY+80)+' '+x+' '+beamY+'" stroke="#25343d" stroke-width="19" fill="none" pointer-events="none"/>';
   }
   b+=text(W/2,top+45,70,layerName(r,l),'#153d65','font-weight="700"');
  }else if(!r.boxes.some(b=>b.layer===l.id))b+=text(W/2,mid,Math.min(65,h*.34),'整层库位','#4b1055','font-weight="700"');
  const labelH=Math.min(120,h*.74);
   b+='<rect class="layer-label-shape" x="-160" y="'+(mid-labelH/2)+'" width="148" height="'+labelH+'" rx="18" fill="#fff7fc" stroke="#c9a8d1" stroke-width="6"/>';
   b+=text(-86,mid,Math.min(86,labelH*.66),'L'+l.id.slice(-2),'#4b1055','font-weight="800"');
  return group(l.id,layerName(r,l),b,'layer-hit rackLayer');
 }).join('');
 const frame='<rect x="0" y="0" width="'+r.post+'" height="'+H+'" fill="'+r.frame+'"/><rect x="'+(W-r.post)+'" y="0" width="'+r.post+'" height="'+H+'" fill="'+r.frame+'"/>'+r.beams.map(b=>'<rect x="'+r.post+'" y="'+(H-b-25)+'" width="'+(W-r.post*2)+'" height="50" rx="3" fill="'+r.beam+'"/>').join('');
 const boxMarkup=boxes.map(b=>{
  const dark=['#eac315','#f0c51b','#e8bf11','#f1c921','#edc321','#f1c619','#e0b915','#a6bec2'].includes(b.color);
  const inner='<rect class="hit-shape box-shape" x="'+b.x+'" y="'+b.y+'" width="'+b.w+'" height="'+b.h+'" rx="10" fill="'+b.color+'" stroke="#26313a" stroke-width="8" '+(b.behind?'stroke-dasharray="22 15"':'')+'/><path d="M '+(b.x+8)+' '+(b.y+23)+' H '+(b.x+b.w-8)+'" stroke="#fff" opacity=".4" stroke-width="8" pointer-events="none"/>'+text(b.x+b.w/2,b.y+b.h/2,Math.min(116,b.h*.48,b.w*.36),b.id.slice(-3),dark?'#382909':'#fff','font-weight="700"')+(b.behind?text(b.x+b.w/2,b.y+b.h*.80,33,'后方工具箱','#fff'):'');
  return group(b.id,b.name,inner,'box-hit rackBox');
 }).join('');
 return '<svg class="front-svg" viewBox="'+V+'" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="'+esc(r.id+'货架正视图')+'"><defs><pattern id="'+pattern+'" patternUnits="userSpaceOnUse" width="86" height="64"><circle cx="43" cy="32" r="12" fill="#813b29"/></pattern></defs>'+bands+'<g pointer-events="none">'+frame+'</g>'+boxMarkup+'</svg>';
}

 return Object.freeze({render});
})();
if(typeof window!=='undefined')window.RackFrontUI=RackFrontUI;
