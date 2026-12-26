// Shared inventory rules. No credentials, storage or network access.
(function(root){
 root.createStockDomain=function(map){
  const {layers,slots}=map,retired=map.retiredSlots||{};
  const initial=()=>({schema:1,version:0,boxes:[],items:[],balances:[],orders:[],events:[],users:[],requests:[]});
  const check=(ok,msg)=>{if(!ok)throw Error(msg);};
  const exactQty=v=>typeof v==='number'?v:typeof v==='string'&&/^\d+$/.test(v.trim())?Number(v):NaN;
  const safeAdd=(a,b)=>{check(Number.isSafeInteger(a)&&a>=0&&Number.isSafeInteger(b)&&b>=0&&a<=Number.MAX_SAFE_INTEGER-b,'累计库存超出安全整数范围，请核对数量');return a+b;};

  const date=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
  const lookup=(list,id)=>list.find(x=>x.id===id);
  const code=v=>{v=String(v||'').trim().toUpperCase();check(/^[A-Z0-9][A-Z0-9_.-]{0,31}$/.test(v),'编号限英文、数字、点、短横线和下划线');return v;};
  const text=(v,n=100)=>{v=String(v||'').trim();check(v.length&&v.length<=n&&!/[\x00-\x1f]/.test(v),'请核对名称、使用人、用途或备注');return v;};
  const optional=(v,n=120)=>{v=String(v??'').trim();check(v.length<=n&&!/[\x00-\x1f]/.test(v),'备注或文字长度错误');return v;};
  const nextId=list=>list.reduce((n,v)=>Math.max(n,v.id||0),0)+1;
  const fields=(r,allowed)=>{check(r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).every(k=>allowed.includes(k)),'台账含不支持字段，为保护数据已停止操作');};
  const archived=i=>!!i?.archivedAt;
  function archiveInfo(s,c){
    const i=s.items.find(i=>i.code===c),balances=s.balances.filter(b=>b.code===c),history=s.events.filter(e=>e.code===c),orders=s.orders.filter(o=>o.code===c);
    const ready=balances.reduce((n,b)=>n+b.ready,0),hold=balances.reduce((n,b)=>n+b.hold,0),outstanding=orders.filter(o=>o.due&&o.leftQty).reduce((n,o)=>n+o.leftQty,0);
    const undo=!!i&&!archived(i)&&!hold&&!orders.length&&history.length===1&&history[0].action==='建档入库'&&history[0].qty===ready;
    return {ready,hold,outstanding,undo,canArchive:!!i&&!archived(i)&&!ready&&!hold&&!outstanding};
  }
  function places(s){
    const old=Object.entries(retired).filter(([id])=>s.balances.some(b=>b.place===id)||s.orders.some(o=>o.place===id)||s.boxes.some(b=>b.slot===id))
      .map(([id,layer])=>({id,layer,name:'历史库位（现为整层工作台）',retired:true}));
    return [...layers.map(({id,name})=>({id,name,layer:id})),...slots.map(b=>({id:b.id,layer:b.layer,name:b.name,slot:b.id})),...old,...s.boxes];
  }
  function verify(s){
    check(s?.schema===1&&Number.isSafeInteger(s.version)&&s.version>=0&&Object.keys(initial()).slice(2).every(k=>Array.isArray(s[k])),'台账格式错误');
    fields(s,Object.keys(initial()));
    for(const b of s.boxes)fields(b,['id','name','layer','slot']);
    for(const i of s.items)fields(i,['code','name','category','spec','unit','mode','owner','alias','archivedAt','archiveReason','archivedBy']);
    for(const b of s.balances)fields(b,['code','place','ready','hold','rev']);
    for(const o of s.orders)fields(o,['id','code','place','user','qty','leftQty','purpose','due','at']);
    for(const e of s.events)fields(e,['id','actor','action','code','qty','source','target','at','ref','note']);
    for(const u of s.users)fields(u,['id','name','admin','active']);
    check(s.requests.every(r=>typeof r==='string'&&r.length<=40),'请求记录错误');
    const ps=places(s);
    for(const b of s.boxes)check(code(b.id)===b.id&&lookup(layers,b.layer)&&(!b.slot||lookup(slots,b.slot)?.layer===b.layer||retired[b.slot]===b.layer),'箱号或位置无效');
    for(const i of s.items){
      check(code(i.code)===i.code&&['逐件借还','按量借还','消耗领用'].includes(i.mode),'物资编号或类型错误');
      text(i.name,60);text(i.category,32);text(i.unit,8);optional(i.spec,100);optional(i.owner,40);optional(i.alias,80);
      if(archived(i)){check(typeof i.archivedAt==='string'&&Number.isFinite(Date.parse(i.archivedAt)),'归档时间无效');text(i.archiveReason,120);
        const a=archiveInfo(s,i.code);check(!a.ready&&!a.hold&&!a.outstanding,'归档物资存在库存或未归还借单');}
    }
    for(const a of [ps.map(p=>p.id),s.items.map(i=>i.code),s.boxes.map(b=>b.slot).filter(Boolean),s.balances.map(b=>b.code+'|'+b.place),s.users.map(u=>u.id),s.orders.map(o=>o.id),s.events.map(e=>e.id),s.requests])check(new Set(a).size===a.length,'重复编号或库位');
    for(const x of s.balances)check(Number.isSafeInteger(x.ready)&&Number.isSafeInteger(x.hold)&&Number.isSafeInteger(x.rev)&&x.rev>=0,'库存数据有误');
    for(const b of [...s.balances,...s.orders]){
      check(s.items.some(i=>i.code===b.code)&&lookup(ps,b.place),'未知物资或库位');
      for(const n of ('leftQty' in b?[b.leftQty,b.qty]:[b.ready,b.hold]))check(Number.isSafeInteger(n)&&n>=0,'数量无效');
    }
    // The local draft keeps exact physical stock totals, just like the online ledger.
    let total=0;
    for(const b of s.balances)total=safeAdd(safeAdd(total,b.ready),b.hold);
    for(const o of s.orders.filter(o=>o.due))total=safeAdd(total,o.leftQty);
    for(const o of s.orders)check(Number.isSafeInteger(o.id)&&o.id>0&&/^(|\d{4}-\d\d-\d\d)$/.test(o.due)&&o.leftQty<=o.qty&&s.users.some(u=>u.id===o.user),'单据信息无效');
    for(const e of s.events)check((!e.code||code(e.code)===e.code)&&(!e.ref||Number.isSafeInteger(e.ref))&&Number.isSafeInteger(e.qty),'流水错误');
    for(const i of s.items.filter(i=>i.mode==='逐件借还')){
      const total=s.balances.filter(b=>b.code===i.code).reduce((n,b)=>n+b.ready+b.hold,0)+s.orders.filter(o=>o.code===i.code).reduce((n,o)=>n+o.leftQty,0);
      check(total<=1,'单件物资已在库或外借');
    }
    return s;
  }
  function apply(s,b){
    const a=b.action,ps=places(s),at=new Date().toISOString(),c=b.code?code(b.code):'';
    const record=(action,qty=0,source='',target='',ref=null,note=b.note||'')=>s.events.unshift({id:nextId(s.events),actor:0,action,code:c,qty,source,target,at,ref,note:optional(note,240)});
    if(a==='batch'){check(b.rows.length>0&&b.rows.length<=300,'每批限 300 行');for(const r of b.rows)apply(s,{...r,action:'create'});return;}
    if(a==='box'||a==='moveBox'){
      const id=code(b.box),slot=b.slot||'';
      check(lookup(layers,b.target),'请选择有效层位');
      if(slot)check(!s.balances.some(r=>r.place===slot),'该箱位有物资记录，请先核对');
      if(slot)check(lookup(slots,slot)?.layer===b.target&&!s.boxes.some(x=>x.slot===slot&&x.id!==id),'所选箱位已被占用或层位不符');
      if(a==='box'){
        check(!lookup(ps,id)&&!retired[id],'箱号已存在或属于历史库位');s.boxes.push({id,name:text(b.name),layer:b.target,slot});
        record('建箱',0,id,slot||b.target);
      }else{
        const box=lookup(s.boxes,id);check(box,'模型固定箱请使用物资移位');record('整箱移位',0,box.slot||box.layer,slot||b.target,null,id);Object.assign(box,{layer:b.target,slot});
      }
      return;
    }
    const i=s.items.find(i=>i.code===c),p=b.place;
    if(a==='archive'||a==='undoCreate'||a==='unarchive'){
      check(i,'物资不存在');const reason=text(b.note,120),info=archiveInfo(s,c);
      if(a==='unarchive'){
        check(archived(i),'物资未归档');delete i.archivedAt;delete i.archiveReason;delete i.archivedBy;
        return record('恢复物资',0,'','',null,reason);
      }
      check(!archived(i),'物资已归档');
      if(a==='undoCreate'){
        check(info.undo,'仅无后续业务的误建档允许撤销');
        for(const row of s.balances.filter(row=>row.code===c)){row.ready=0;row.hold=0;row.rev++;}
        record('撤销建档',-info.ready,'','',null,reason);
      }else check(info.canArchive,'仍有库存、待检或未归还借单，请先处理后再归档');
      Object.assign(i,{archivedAt:at,archivedBy:0,archiveReason:reason});
      return record('归档物资',0,'','',null,reason);
    }
    if(a!=='create')check(i&&!archived(i),i?'物资已归档，请先恢复档案':'物资不存在');
    if(b.place)check(!s.boxes.some(x=>x.slot===b.place||x.slot===b.target),'对应的模型箱位已经绑定，请直接选箱号');
    if(a==='edit'||a==='create'){
      const f={name:text(b.name,60),category:text(b.category,32),spec:optional(b.spec,100),owner:optional(b.owner,40),alias:optional(b.alias,80)};
      if(a==='edit'){check(i,'物资不存在');Object.assign(i,f);return record('修订档案');}
      check(!i&&c,'物资编号已使用（含归档），不可重复建档');check(!retired[p],'洞洞板及置物平台请使用 R02-L04');check(['逐件借还','按量借还','消耗领用'].includes(b.mode),'请选择管理方式');s.items.unshift({...f,code:c,unit:text(b.unit,8),mode:b.mode});
    }
    check(lookup(ps,p),'请选择库位');if(b.expectedLayer)check(lookup(ps,p).layer===b.expectedLayer,'库位已变化，请刷新核对');
    const n=exactQty(b.qty);
    check(Number.isSafeInteger(n)&&n>=(['create','count'].includes(a)?0:1),'数量须为有效整数且在安全精度范围内');
    const row=id=>s.balances.find(r=>r.code===c&&r.place===id);
    const change=(id,d,h=0)=>{
      check(lookup(ps,id),'目标不存在');
      if(!row(id))s.balances.push({code:c,place:id,ready:0,hold:0,rev:0});
      const r=row(id);r.ready=d>=0?safeAdd(r.ready,d):r.ready+d;r.hold=h>=0?safeAdd(r.hold,h):r.hold+h;r.rev++;
      check(Number.isSafeInteger(r.ready)&&Number.isSafeInteger(r.hold)&&r.ready>=0&&r.hold>=0,'库存不足或超出安全整数范围，请刷新核对');
    };
    if(a==='create'){check(b.mode!=='逐件借还'||n===1,'逐件借还是一件一码；同编号多件请使用按量借还');change(p,n);return record('建档入库',n,'',p);}
    check(i&&row(p),'记录已变化，请刷新');
    if(a==='borrow'||a==='issue'){
      const name=text(b.borrower,32),purpose=text(b.purpose),due=a==='borrow'?b.due:'';
      check((a==='issue')===(i.mode==='消耗领用')&&(a==='issue'||due>=date()),'管理方式或归还日期错误');
      let u=s.users.find(u=>u.name===name);
      if(!u){u={id:nextId(s.users),name};s.users.push(u);}
      if(due)check(/^\d{4}-\d{2}-\d{2}$/.test(due)&&Number.isFinite(Date.parse(due))&&new Date(due).toISOString().startsWith(due),'请填写有效归还日期');
      change(p,-n);const id=nextId(s.orders);
      s.orders.unshift({id,code:c,place:p,user:u.id,qty:n,leftQty:n,purpose,due,at});
      return record(due?'借出':'领用',n,p,name,id,purpose);
    }
    if(b.targetLayer&&b.target)check(lookup(ps,b.target)?.layer===b.targetLayer,'目标库位已变化，请刷新核对');
    if(a==='return'){
      const o=lookup(s.orders,Number(b.ref)),bad=exactQty(b.bad||0);
      check(o&&o.code===c&&o.place===p&&o.leftQty>=n&&Number.isSafeInteger(bad)&&bad>=0&&bad<=n&&(!(!o.due&&bad)),'归还数量不正确');
      if(b.target!==p||bad)text(b.note,120);o.leftQty-=n;change(b.target,n-bad,bad);
      record(o.due?'归还':'退料',n,p,b.target,o.id,(bad?'待检 '+bad+' ':'')+(b.note||''));
    }else if(a==='move'){
      check(p!==b.target,'目标位置相同');change(p,-n);change(b.target,n);record('移位',n,p,b.target);
    }else if(a==='count'){
      check(Number(b.rev)===row(p).rev,'请重新盘点');text(b.note,120);const delta=n-row(p).ready;change(p,delta);record('盘点',delta,p,p);
    }else{
      const x={inspect:['送检',-n,n],release:['验收合格',n,-n],scrap:['报废',0,-n],add:['补货',n,0]}[a];
      check(x,'不支持此操作');change(p,x[1],x[2]);record(x[0],n,p);
    }
    if(i.mode==='逐件借还'&&['move','return'].includes(a)&&p!==b.target)s.balances=s.balances.filter(x=>x!==row(p));
  }
  function snapshot(s,shared=false){
    const away=[];
    for(const o of s.orders.filter(o=>o.due&&o.leftQty)){
      const x=away.find(b=>b.code===o.code&&b.place===o.place);
      if(x)x.qty+=o.leftQty;else away.push({code:o.code,place:o.place,qty:o.leftQty});
    }
    const me={id:0,name:'现场登记',admin:1};
    return {...s,me,users:[me,...s.users],today:date(),layers,places:places(s),away,shared};
  }
  function change(s,b){
    verify(s);
    check(b&&typeof b==='object'&&!Array.isArray(b)&&/^[a-f0-9]{32,40}$/i.test(b.request),'缺少请求编号');
    if(s.requests.includes(b.request))return {data:s,changed:false};
    const next=JSON.parse(JSON.stringify(s));apply(next,b);next.requests.unshift(b.request);
    next.requests.length=Math.min(200,next.requests.length);next.version++;
    return {data:verify(next),changed:true};
  }
  return Object.freeze({initial,verify,apply,change,snapshot,archiveInfo,archived,date});
 };
})(window);
