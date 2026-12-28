// Tool type is metadata, not a physical location or a new stock identity.
const ToolGroups=(()=>{
 const labels=Object.freeze({BS:'扳手及附件',LS:'螺丝刀及批头',QZ:'钳类',CL:'量具',CZ:'锤类',JQ:'剪切工具',TT:'套筒及棘轮',NL:'内六角工具',DD:'电动及气动工具',XQ:'切削及修整工具',RH:'热加工及粘接工具',JC:'电气检测工具',QT:'其他工具',DC:'待确认'});
 const valid=k=>typeof k==='string'&&Object.hasOwn(labels,k);
 function classify(item){
  const name=String(item?.name||'').normalize('NFKC').trim();
  // Actual names that conflict ("十字/一字扳手") are ambiguous: do not
  // rewrite an item's identity or assume that it is a screwdriver.
  if(/扳手/.test(name)&&/一字|十字/.test(name))return 'DC';
  if(/热熔胶枪|热风枪|电烙铁|焊枪/.test(name))return 'RH';
  if(/电笔|验电笔|测电笔|万用表|兆欧表|钳形电流表/.test(name))return 'JC';
  if(/电动|气动|电钻|冲击钻|电磨/.test(name))return 'DD';
  if(/丝锥扳手|丝锥夹头|攻丝扳手/.test(name))return 'XQ';
  if(/螺丝刀|螺丝批|改锥|批头|起子/.test(name))return 'LS';
  if(/套筒|棘轮/.test(name)&&!/扳手延长器/.test(name))return 'TT';
  if(/内六角|六角匙/.test(name))return 'NL';
  if(/钳/.test(name))return 'QZ';
  if(/游标卡尺|卡尺|千分尺|百分表|千分表|卷尺|钢尺|直尺|量规|塞尺|角尺|水平尺|测量工具|量具/.test(name))return 'CL';
  if(/锤|榔头/.test(name))return 'CZ';
  if(/剪刀|剪切刀|割刀|裁刀/.test(name))return 'JQ';
  if(/扳手|扳杆|板手/.test(name))return 'BS';
  if(/锉刀|丝锥|钻头|锯条|砂轮|刮刀/.test(name))return 'XQ';
  return 'DC';
 }
 const key=i=>i?.category==='工具'?(valid(i.toolSubcategory)?i.toolSubcategory:classify(i)):'';
 const label=k=>labels[k]||'待确认';
 const groups=items=>Object.keys(labels).map(id=>({id,name:labels[id],items:items.filter(i=>key(i)===id)})).filter(x=>x.items.length);
 return Object.freeze({labels,valid,classify,key,label,groups});
})();
if(typeof window!=='undefined')window.ToolGroups=ToolGroups;
