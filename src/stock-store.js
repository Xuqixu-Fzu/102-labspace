// Only inventory records are serialized. Access tokens live in this frame until disconnect or reload.
const stockStore=(()=>{
  const key='labspace.102.inventory.v1',repo='https://api.github.com/repos/Xuqixu-Fzu/102-labspace-data';
  const {layers,slots}=window.inventoryMap;
  const initial=()=>({schema:1,version:0,boxes:[],items:[],balances:[],orders:[],events:[],users:[],requests:[]});
  let token='',sha='',cloud=null,seen=null;
  const check=(ok,msg)=>{if(!ok)throw Error(msg);};
  const date=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
  const lookup=(list,id)=>list.find(x=>x.id===id);
  const code=v=>{v=String(v||'').trim().toUpperCase();check(/^[A-Z0-9][A-Z0-9_.-]{0,31}$/.test(v),'编号限英文、数字、点、短横线和下划线');return v;};
  const text=(v,n=100)=>{v=String(v||'').trim();check(v.length&&v.length<=n,'请核对名称、使用人、用途或备注');return v;};
  function places(s){
    return [...layers.map(({id,name})=>({id,name,layer:id})),...slots.map(b=>({id:b.id,layer:b.layer,name:b.name,slot:b.id})),...s.boxes];
  }
  function verify(s){
    check(s?.schema===1&&Number.isSafeInteger(s.version)&&Object.keys(initial()).slice(2).every(k=>Array.isArray(s[k])),'台账格式错误');
    const ps=places(s);
    for(const b of s.boxes)check(code(b.id)===b.id&&lookup(layers,b.layer)&&(!b.slot||lookup(slots,b.slot)?.layer===b.layer),'箱号或位置无效');
    for(const i of s.items)check(code(i.code)===i.code&&['逐件借还','按量借还','消耗领用'].includes(i.mode),'物资编号或类型错误');
    for(const a of [ps.map(p=>p.id),s.items.map(i=>i.code),s.boxes.map(b=>b.slot).filter(Boolean),s.balances.map(b=>b.code+'|'+b.place)])check(new Set(a).size===a.length,'重复编号或库位');
    for(const x of s.balances)check(Number.isSafeInteger(x.ready)&&Number.isSafeInteger(x.hold)&&Number.isSafeInteger(x.rev),'库存数据有误');
    for(const b of [...s.balances,...s.orders]){
      check(s.items.some(i=>i.code===b.code)&&lookup(ps,b.place),'未知物资或库位');
      for(const n of ('leftQty' in b?[b.leftQty,b.qty]:[b.ready,b.hold]))check(Number.isSafeInteger(n)&&n>=0,'数量无效');
    }
    for(const o of s.orders)check(Number.isSafeInteger(o.id)&&/^(|\d{4}-\d\d-\d\d)$/.test(o.due)&&o.leftQty<=o.qty,'单据信息无效');
    for(const e of s.events)check((!e.code||code(e.code)===e.code)&&(!e.ref||Number.isSafeInteger(e.ref))&&Number.isSafeInteger(e.qty),'流水错误');
    for(const i of s.items.filter(i=>i.mode==='逐件借还')){
      const total=s.balances.filter(b=>b.code===i.code).reduce((n,b)=>n+b.ready+b.hold,0)+s.orders.filter(o=>o.code===i.code).reduce((n,o)=>n+o.leftQty,0);
      check(total<=1,'单件物资已在库或外借');
    }
    return s;
  }
  const local=()=>verify(JSON.parse(localStorage.getItem(key)||'null')||initial());
  async function github(path,secret,body){
    const r=await fetch(repo+path,{method:body?'PUT':'GET',cache:'no-store',redirect:'error',credentials:'omit',
      headers:{Authorization:'Bearer '+secret,Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    check(r.ok,[409,422].includes(r.status)?'共享台账已变化，请刷新重试':('GitHub '+r.status+'，请检查专用仓库授权与网络'));
    return r.json();
  }
  async function readCloud(secret){
    const info=await github('',secret);
    check(info.private===true&&info.full_name.toLowerCase()==='xuqixu-fzu/102-labspace-data','仓库非私有，停止同步');
    const f=await github('/contents/ledger.json?ref=main',secret);
    const data=verify(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(f.content),c=>c.charCodeAt(0)))));
    cloud=data;sha=f.sha;
  }
  const connect=async secret=>{
    if(!secret){token=sha='';cloud=null;return;}
    check(/^github_pat_[a-zA-Z0-9_]+$/.test(secret),'仅接受限定到数据仓库的细粒度令牌');
    await readCloud(secret);token=secret;
  };
  function apply(s,b){
    const a=b.action,ps=places(s),at=new Date().toISOString(),c=b.code?code(b.code):'';
    const record=(action,qty=0,source='',target='',ref=null,note=b.note||'')=>s.events.unshift({id:s.events.length+1,actor:0,action,code:c,qty,source,target,at,ref,note});
    if(a==='batch'){check(b.rows.length>0&&b.rows.length<=300,'每批限 300 行');for(const r of b.rows)apply(s,{...r,action:'create'});return;}
    if(a==='box'||a==='moveBox'){
      const id=code(b.box),slot=b.slot||'';
      check(lookup(layers,b.target),'请选择有效层位');
      if(slot)check(!s.balances.some(r=>r.place===slot),'该箱位有物资记录，请先核对');
      if(slot)check(lookup(slots,slot)?.layer===b.target&&!s.boxes.some(x=>x.slot===slot&&x.id!==id),'所选箱位已被占用或层位不符');
      if(a==='box'){
        check(!lookup(ps,id),'箱号已存在');s.boxes.push({id,name:text(b.name),layer:b.target,slot});
        record('建箱',0,id,slot||b.target);
      }else{
        const box=lookup(s.boxes,id);check(box,'模型固定箱请使用物资移位');record('整箱移位',0,box.slot||box.layer,slot||b.target,null,id);Object.assign(box,{layer:b.target,slot});
      }
      return;
    }
    const i=s.items.find(i=>i.code===c),p=b.place;
    if(b.place)check(!s.boxes.some(x=>x.slot===b.place||x.slot===b.target),'对应的模型箱位已经绑定，请直接选箱号');
    if(a==='edit'||a==='create'){
      const f={name:text(b.name,60),category:text(b.category,32),spec:b.spec||'',owner:b.owner||'',alias:b.alias||''};
      if(a==='edit'){check(i,'物资不存在');Object.assign(i,f);return record('修订档案');}
      check(!i&&c,'编号重复或为空');s.items.unshift({...f,code:c,unit:text(b.unit,8),mode:b.mode});
    }
    check(lookup(ps,p),'请选择库位');
    const n=Number(b.qty);
    check(Number.isSafeInteger(n)&&n<1e8&&n>=(['create','count'].includes(a)?0:1),'数量不正确');
    const row=id=>s.balances.find(r=>r.code===c&&r.place===id);
    const change=(id,d,h=0)=>{
      check(lookup(ps,id),'目标不存在');
      if(!row(id))s.balances.push({code:c,place:id,ready:0,hold:0,rev:0});
      const r=row(id);r.ready+=d;r.hold+=h;r.rev++;
      check(r.ready>=0&&r.hold>=0,'库存不足，请刷新核对');
    };
    if(a==='create'){check(b.mode!=='逐件借还'||n===1,'逐件物资初始数量为 1');change(p,n);return record('建档入库',n,'',p);}
    check(i&&row(p),'记录已变化，请刷新');
    if(a==='borrow'||a==='issue'){
      const name=text(b.borrower,32),purpose=text(b.purpose),due=a==='borrow'?b.due:'';
      check((a==='issue')===(i.mode==='消耗领用')&&(a==='issue'||due>=date()),'管理方式或归还日期错误');
      let u=s.users.find(u=>u.name===name);
      if(!u){u={id:s.users.length+1,name};s.users.push(u);}
      change(p,-n);const id=s.orders.length+1;
      s.orders.unshift({id,code:c,place:p,user:u.id,qty:n,leftQty:n,purpose,due,at});
      return record(due?'借出':'领用',n,p,name,id,purpose);
    }
    if(a==='return'){
      const o=lookup(s.orders,b.ref),bad=Number(b.bad||0);
      check(o&&o.code===c&&o.place===p&&o.leftQty>=n&&bad>=0&&bad<=n,'归还数量不正确');
      o.leftQty-=n;change(b.target,n-bad,bad);
      record(o.due?'归还':'退料',n,p,b.target,o.id,(bad?'待检 '+bad+' ':'')+(b.note||''));
    }else if(a==='move'){
      check(p!==b.target,'目标位置相同');change(p,-n);change(b.target,n);record('移位',n,p,b.target);
    }else if(a==='count'){
      check(b.rev===row(p).rev,'请重新盘点');const delta=n-row(p).ready;change(p,delta);record('盘点',delta,p,p);
    }else{
      const x={inspect:['送检',-n,n],release:['验收合格',n,-n],scrap:['报废',0,-n],add:['补货',n,0]}[a];
      check(x,'不支持此操作');change(p,x[1],x[2]);record(x[0],n,p);
    }
    if(i.mode==='逐件借还'&&['move','return'].includes(a)&&p!==b.target)s.balances=s.balances.filter(x=>x!==row(p));
  }
  function snapshot(s){
    const away=[];
    for(const o of s.orders.filter(o=>o.due&&o.leftQty)){
      const x=away.find(b=>b.code===o.code&&b.place===o.place);
      if(x)x.qty+=o.leftQty;else away.push({code:o.code,place:o.place,qty:o.leftQty});
    }
    const me={id:0,name:'现场登记',admin:1};
    return {...s,me,users:[me,...s.users],today:date(),layers,places:places(s),away,shared:!!token};
  }
  async function api(path,b){
    if(path==='/state'){
      if(token)await readCloud(token);
      const s=token?cloud:local();seen=s.version;return snapshot(s);
    }
    if(path==='/api/version')return {id:0,version:token?seen:local().version,today:date()};
    const update=async()=>{
      const s=structuredClone(token?cloud:local());
      if(s.requests.includes(b.request))return;
      check(seen===s.version,'台账已变化，请刷新再操作');
      apply(s,b);s.requests.unshift(b.request);s.requests.length=Math.min(200,s.requests.length);s.version++;
      const json=JSON.stringify(verify(s));
      if(token){
        const content=btoa(Array.from(new TextEncoder().encode(json),x=>String.fromCharCode(x)).join(''));
        check(content.length<1300000,'台账已接近 GitHub 单文件读取限制，请先归档');
        const info=await github('',token);check(info.private,'仓库非私有，已停止写入');
        const r=await github('/contents/ledger.json',token,{message:'Inventory update '+s.version,content,sha,branch:'main'});
        sha=r.content.sha;cloud=s;
      }else localStorage.setItem(key,json);
    };
    return navigator.locks? navigator.locks.request(key,update):update();
  }
  return {api,connect,backup:()=>JSON.stringify(token?cloud:local(),null,2),
    restore:json=>{check(!token,'请先退出共享台账');const s=verify(JSON.parse(json));check(!local().version,'仅可导入到空白浏览器台账');localStorage.setItem(key,JSON.stringify(s));}};
})();
