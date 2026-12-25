// Browser draft or explicitly authenticated-by-local-machine shared service.
// The public page never receives or stores GitHub credentials or private data.
const stockStore=(()=>{
  const key='labspace.102.inventory.v1';
  const domain=window.createStockDomain(window.inventoryMap);
  const serverMode=document.documentElement.dataset.ledgerBackend==='github';
  let seen=null,head='',serial=Promise.resolve();
  const local=()=>domain.verify(JSON.parse(localStorage.getItem(key)||'null')||domain.initial());
  async function remote(path,b){
    const r=await fetch('/shared-api/'+path,{method:b?'POST':'GET',cache:'no-store',credentials:'same-origin',
      headers:b?{'Content-Type':'application/json'}:{},body:b?JSON.stringify(b):undefined});
    let v;try{v=await r.json()}catch{throw Error('共享后台未就绪，请启动本机共享台账服务')}
    if(!r.ok)throw Error(v.error||'共享台账请求失败，请刷新重试');
    return v;
  }
  async function api(path,b){
    if(path==='/state'){
      if(serverMode){const s=await remote('state');seen=s.version;head=s.head;return s;}
      const s=local();seen=s.version;return domain.snapshot(s,false);
    }
    if(path==='/api/version')return serverMode?remote('version'):{id:0,version:local().version,today:domain.date()};
    if(path!=='/api/change')throw Error('不支持的操作');
    if(serverMode)return remote('change',{...b,expectedVersion:seen,expectedHead:head});
    const update=()=>{
      const s=local();
      if(s.requests.includes(b.request))return;
      if(seen!==s.version)throw Error('本地草稿已变化，请刷新再操作');
      const changed=domain.change(s,b);
      if(changed.changed)localStorage.setItem(key,JSON.stringify(changed.data));
    };
    if(navigator.locks)return navigator.locks.request(key,update);
    const task=serial.then(update);serial=task.catch(()=>{});return task;
  }
  return Object.freeze({
    api,domain,serverMode,
    backup:async()=>JSON.stringify(serverMode?await remote('backup'):local(),null,2),
    restore:json=>{
      if(serverMode)throw Error('共享台账不接受浏览器草稿直接覆盖');
      const s=domain.verify(JSON.parse(json));
      if(local().version)throw Error('只可导入到空白本地草稿');
      localStorage.setItem(key,JSON.stringify(s));
    }
  });
})();
