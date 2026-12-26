// Select a single transport before login or any mutation. A network-only
// failure of a safe GET may fall back to the same cloud service in its own
// origin. Never replay a POST, auth rejection, or already submitted operation.
'use strict';
const lab102CloudOrigin='https://lab102-inventory.twiggycat8.chatgpt.site';
const lab102Wire='lab102-register-v1';
const lab102Random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
let lab102Transport=null,lab102Selecting=null,lab102Bridge=null,lab102BridgeOpening=null,lab102Posted=false;
const lab102NetworkError=()=>Object.assign(Error('云端连接失败；当前网络下验证需要挂 VPN 后重试。'),{status:503,network:true});
async function lab102Direct(path,options,timeout=12000){
 const controller=typeof AbortController==='function'&&options.method==='GET'?new AbortController():null;
 let timer=0;
 try{
  const request=fetch(lab102CloudOrigin+path,{...options,mode:'cors',credentials:'omit',...(controller?{signal:controller.signal}:{})});
  if(options.method!=='GET')return await request;
  return await Promise.race([request,new Promise((_,reject)=>{timer=setTimeout(()=>{controller?.abort();reject(lab102NetworkError());},timeout);})]);
 }catch{throw lab102NetworkError();}
 finally{if(timer)clearTimeout(timer);}
}
function lab102OpenBridge(){
 if(lab102Bridge)return Promise.resolve(lab102Bridge);
 if(lab102BridgeOpening)return lab102BridgeOpening;
 lab102BridgeOpening=new Promise((resolve,reject)=>{
  const frame=document.createElement('iframe'),channel=lab102Random(),pending=new Map();
  frame.hidden=true;frame.title='102 云端连接';frame.setAttribute('aria-hidden','true');frame.setAttribute('sandbox','allow-scripts allow-same-origin');frame.referrerPolicy='no-referrer';
  let ready=false,dead=false;
  const send=d=>frame.contentWindow?.postMessage({wire:lab102Wire,channel,...d},lab102CloudOrigin);
  const cleanup=()=>{dead=true;clearInterval(pulse);clearTimeout(timer);window.removeEventListener('message',onMessage);for(const p of pending.values()){clearTimeout(p.timer);p.reject(lab102NetworkError());}pending.clear();frame.remove();lab102Bridge=null;lab102BridgeOpening=null;};
  const onMessage=e=>{
   if(e.origin!==lab102CloudOrigin||e.source!==frame.contentWindow||e.data?.wire!==lab102Wire||e.data.channel!==channel)return;
   if(e.data.type==='ready'&&!ready&&!dead){
    ready=true;clearInterval(pulse);clearTimeout(timer);
    lab102Bridge={request(path,options){
     return new Promise((done,fail)=>{
      const id=lab102Random(),headers=new Headers(options.headers||{}),d={type:'request',id,path,method:options.method};
      if(options.method==='POST'){try{d.body=JSON.parse(options.body||'{}');}catch{fail(Error('登记请求格式错误'));return;}}
      const session=headers.get('X-Edit-Session'),csrf=headers.get('X-Edit-CSRF');if(session)d.handle=session;if(csrf)d.csrfHandle=csrf;
      const timeout=options.method==='GET'?15000:75000;
      const t=setTimeout(()=>{pending.delete(id);fail(lab102NetworkError());},timeout);
      pending.set(id,{resolve:done,reject:fail,timer:t});
      send(d);
     });
    }};
    resolve(lab102Bridge);return;
   }
   if(!ready||e.data.type!=='response'||!pending.has(e.data.id))return;
   const p=pending.get(e.data.id);pending.delete(e.data.id);clearTimeout(p.timer);
   const status=e.data.status;
   if(!Number.isInteger(status)||status<200||status>599||!e.data.body||typeof e.data.body!=='object'){p.reject(lab102NetworkError());return;}
   try{p.resolve(new Response(JSON.stringify(e.data.body),{status,headers:{'Content-Type':'application/json'}}));}catch{p.reject(lab102NetworkError());}
  };
  window.addEventListener('message',onMessage);
  const pulse=setInterval(()=>send({type:'hello'}),400);
  const timer=setTimeout(()=>{cleanup();reject(lab102NetworkError());},15000);
  frame.onload=()=>send({type:'hello'});
  frame.src=lab102CloudOrigin+'/movement-bridge';
  document.body.appendChild(frame);
  send({type:'hello'});
 });
 return lab102BridgeOpening;
}
async function lab102Select(){
 if(lab102Transport)return lab102Transport;
 if(!lab102Selecting){
  lab102Selecting=(async()=>{
   try{const r=await lab102Direct('/api/dingtalk/config',{method:'GET',cache:'no-store'},7000);if(r.ok){const d=await r.json();if(typeof d?.configured!=='boolean')throw lab102NetworkError();}return lab102Transport='direct';}
   catch{await lab102OpenBridge();return lab102Transport='bridge';}
  })().finally(()=>{lab102Selecting=null;});
 }
 return lab102Selecting;
}
async function lab102CloudFetch(path,options){
 const mode=await lab102Select();
 if(options.method==='POST')lab102Posted=true;
 if(mode==='bridge')return lab102Bridge.request(path,options);
 try{return await lab102Direct(path,options);}
 catch(e){
  if(options.method!=='GET'||lab102Posted)throw e;
  await lab102OpenBridge();
  if(lab102Posted)throw e;
  lab102Transport='bridge';
  return lab102Bridge.request(path,options);
 }
}

'use strict';
const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const actions={in:'入库',out:'出库',borrow:'借取',return:'归还',inspect:'工具检查'};
const locationIds=window.LAB102_LOCATIONS||[],locSet=new Set(locationIds),retired=p=>/^R02-L04-B0[123]$/.test(String(p||'').toUpperCase());
const racks=Array.isArray(window.LAB102_RACKS)?window.LAB102_RACKS:[],rackById=new Map(racks.map(r=>[r.id,r])),layerById=new Map(racks.flatMap(r=>r.layers.map(l=>[l.id,l]))),boxParents=new Map(racks.flatMap(r=>r.layers.flatMap(l=>l.boxes.map(b=>[b,l.id]))));
const canonicalPlace=p=>retired(p)?'R02-L04':p;
let browse={rack:'',layer:'',place:'',group:''};
function modelPlace(raw){
 const v=String(raw||'').trim().toUpperCase(),canonical=canonicalPlace(v);
 if(locSet.has(canonical))return canonical;
 // Match the management ledger's existing legacy-location rules. Never guess
 // a location when a descriptive string contains conflicting physical IDs.
 const tokens=[...new Set((v.match(/(?:^|[^A-Z0-9-])((?:R01|R02|P01|P02)-L\d{2}(?:-B\d{2})?)(?=$|[^A-Z0-9-])/g)||[]).map(x=>x.match(/(?:R01|R02|P01|P02)-L\d{2}(?:-B\d{2})?$/)?.[0]).map(canonicalPlace).filter(x=>locSet.has(x)))];
 if(tokens.length===1)return tokens[0];
 const box=tokens.filter(x=>boxParents.has(x));
 return box.length===1&&tokens.every(x=>x===box[0]||x===boxParents.get(box[0]))?box[0]:'';
}
const atPlace=(item,place)=>item.positions.filter(p=>modelPlace(p.place)===place);
const activeItems=()=>state.items.filter(i=>!i.archivedAt&&(action!=='inspect'||ToolInspection.eligible(i)));
function itemsAt(places){const allowed=new Set(places);return activeItems().filter(i=>i.positions.some(p=>allowed.has(modelPlace(p.place))));}
const layerName=l=>l.id==='R02-L04'?'洞洞板 / 置物平台':'第 '+Number(l.id.slice(-2))+' 层';
const positionName=l=>l.id==='R02-L04'?'洞洞板 / 置物平台':'本层直接存放';
const countText=n=>state.initialized?n+' 项物资':'等待同步';
function navButton(kind,id,title,meta,count){
 return '<button type="button" class="browse-card" data-browse-'+kind+'="'+esc(id)+'"><span class="browse-card-title"><strong>'+esc(title)+'</strong><span aria-hidden="true">›</span></span><small>'+esc(meta)+'</small><span class="browse-card-count">'+esc(countText(count))+'</span></button>';
}
function renderBrowse(){
 const r=rackById.get(browse.rack),l=layerById.get(browse.layer);
 $('#locationBrowse').hidden=false;$('#browseBack').hidden=!r;
 $('#browseTitle').textContent=!r?'按货架查找':!l?r.name+' · '+r.id:!browse.place?layerName(l):browse.place==='R02-L04'?browse.group?(browse.group==='__other__'?'其他物资':ToolGroups.label(browse.group)):'洞洞板 / 工具分类':browse.place===l.id?positionName(l):'箱位 '+browse.place.slice(-3);
 $('#browsePath').textContent=!r?'选择货架后逐层查看物资。':r.id+' '+r.name+(l?' / '+l.id.slice(-3)+' '+layerName(l):'')+(browse.place&&browse.place!==l?.id?' / '+browse.place.slice(-3):'')+(browse.group?' / '+(browse.group==='__other__'?'其他物资':ToolGroups.label(browse.group)):'');
 const target=$('#browseNodes');
 let nodes='',kind='rack';
 if(!r)nodes=racks.map(x=>navButton('rack',x.id,x.name,x.id+' · '+x.layers.length+'层 / '+x.layers.reduce((n,y)=>n+y.boxes.length,0)+'箱',itemsAt(x.layers.flatMap(y=>[y.id,...y.boxes])).length)).join('');
 else if(!l){kind='layer';nodes=r.layers.slice().reverse().map(x=>navButton('layer',x.id,layerName(x),x.id+(x.boxes.length?' · '+x.boxes.length+'箱':' · 直接存放'),itemsAt([x.id,...x.boxes]).length)).join('');}
 else if(!browse.place){kind='position';nodes=navButton('place',l.id,positionName(l),l.id,itemsAt([l.id]).length)+l.boxes.map(x=>navButton('place',x,'箱位 '+x.slice(-3),x,itemsAt([x]).length)).join('');}
 if(browse.place==='R02-L04'&&!browse.group){kind='tool-group';const items=itemsAt([browse.place]),groups=ToolGroups.groups(items),other=items.filter(i=>i.category!=='工具');nodes=groups.map(x=>navButton('group',x.id,x.name,'洞洞板工具分类',x.items.length)).join('')+(other.length?navButton('group','__other__','其他物资','洞洞板',other.length):'');}
 target.className='browse-nodes browse-'+kind;target.innerHTML=nodes;target.hidden=!nodes;
}
function itemResult(i,place=''){
 const positions=place?atPlace(i,place):i.positions,ready=positions.reduce((n,p)=>n+Number(p.ready||0),0),hold=positions.reduce((n,p)=>n+Number(p.hold||0),0),away=positions.reduce((n,p)=>n+Number(p.away||0),0);
 const location=place?'':([...new Set(positions.map(p=>modelPlace(p.place)||String(p.place)))].filter(Boolean).join(' / ')||'未登记库位');
 const details=esc(i.spec||'无规格')+' · '+esc(i.mode)+(ToolGroups.key(i)?' · '+esc(ToolGroups.label(ToolGroups.key(i))):'')+(location?' · '+esc(location):'');
 return '<button type="button" class="search-result" data-code="'+esc(i.code)+'"'+(place?' data-scope="'+esc(place)+'"':'')+'><strong>'+esc(i.name)+' · '+esc(i.code)+'</strong><span class="subline">'+details+'</span><span class="subline result-balance">'+(place?'本位 ':'')+'可用 '+ready+' '+esc(i.unit)+' · 待检 '+hold+' · 外借 '+away+'</span>'+(ToolInspection.eligible(i)?ToolInspection.deadline(ToolInspection.get(state,i.code),state.inspectionToday,true):'')+'</button>';
}
function clearLookupSelection(){chosen='';$('#place').value='';$('#loan').value='';}
function resetLookup(){if(saving||pending||inspectionPending)return;clearLookupSelection();query.value='';renderSearch();updateFields();}

let state={version:0,items:[],initialized:false,editAccess:{}},privateData={loans:[],legacy:[],receipts:[]},action='in',chosen='',newMode=true,session=null,pending=null,saving=false,expiryTimer=0,scanStream=null,scanTimer=0;
const query=$('#query'),form=$('#movementForm'),unlock=$('#unlock'),scanDialog=$('#scanDialog');
let pageView='movement',stockBrowse={rack:'',zoom:'',place:'',category:'',group:''};
function renderPageView(){
 const readOnly=pageView==='query';
 form.hidden=readOnly;$('#inventoryQuery').hidden=!readOnly;
 $('#actions').querySelectorAll('[data-action]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.action===(readOnly?'query':action))));
 if(readOnly)renderInventoryQuery();
}
function showInventoryQuery(){
 if(pickerBusy())return;
 pageView='query';renderPageView();syncLock();
}
let pinAttempt=0,pinBusy=false,inspectionPending=null,toolViewKey='',toolDueOpen=false;
function isEditor(){return !!session&&session.expires>Date.now()/1000&&session.generation===state.editAccess.generation;}
function auth(){return session?{'X-Edit-Session':session.session,'X-Edit-CSRF':session.csrf}:{};}
async function api(path,body,extra={}){
 const r=await lab102CloudFetch(path,{method:body===undefined?'GET':'POST',cache:'no-store',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}).catch(e=>{if(e?.network||(!(e instanceof TypeError)&&e?.name!=='AbortError'))throw e;throw Object.assign(Error('云端连接失败；当前网络下验证需要挂 VPN 后重试。'),{status:503,network:true});});
 let data;try{data=await r.json();}catch{throw Object.assign(Error('云端响应中断，请重新核对'),{status:r.status||503});}
 if(!r.ok)throw Object.assign(Error(data.error||'操作失败'),{status:r.status});
 return data;
}
function note(msg,error=false){const n=$('#result');n.hidden=false;n.textContent=msg;n.classList.toggle('error',error);}
const canonicalCode=code=>Object.hasOwn(state.codeAliases||{},code)?state.codeAliases[code]:code;
const oldCodes=code=>Object.keys(state.codeAliases||{}).filter(old=>state.codeAliases[old]===code);
const get=code=>state.items.find(x=>x.code===canonicalCode(code)&&!x.archivedAt);
const sum=(i,key)=>i.positions.reduce((s,p)=>s+Number(p[key]||0),0);
function parseCode(raw){
 const str=String(raw||'').trim();if(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(str))return str.toUpperCase();
 try{
  const u=new URL(str),good=u.protocol==='https:'&&((u.hostname==='xuqixu-fzu.github.io'&&['/102-labspace/','/102-labspace/index.html','/102-labspace/inventory.html'].includes(u.pathname))||(u.hostname==='lab102-inventory.twiggycat8.chatgpt.site'&&u.pathname==='/'));
  if(!good||u.username||u.password||u.port||u.searchParams.get('book')==='draft')return '';
  const code=u.searchParams.get('item')||'';return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(code)?code.toUpperCase():'';
 }catch{return '';}
}
function setOptions(elem,opts,value='',hint='请选择'){
 elem.innerHTML='<option value="">'+esc(hint)+'</option>'+opts.map(o=>'<option value="'+esc(o[0])+'">'+esc(o[1])+'</option>').join('');
 if(opts.some(o=>o[0]===value))elem.value=value;else if(opts.length===1)elem.value=opts[0][0];
}
function syncLock(){
 const yes=isEditor();
 $('#editBadge').textContent=yes?(session.issuer==='dingtalk'?'钉钉已验证':'已解锁'):'只读';
 if(typeof refreshDingButton==='function')refreshDingButton();
 $('#access').textContent=yes?'退出登记':'密码解锁';
 $('#access').disabled=saving;
 $('#privatePanel').hidden=!yes||pageView==='query';
 const tool=action==='inspect'?ToolInspection.get(state,chosen):null;
 $('#submit').hidden=action==='inspect'&&(!tool?.enabled||!tool.quantity);
 $('#submit').disabled=!state.initialized||saving||!!pending||!!inspectionPending||(action==='inspect'&&(!tool?.enabled||!tool.quantity));
 $('#retry').hidden=!pending&&!inspectionPending;$('#retry').textContent=inspectionPending?'核对／重试同一检查':'核对／重试同一单';
 $('#retry').disabled=saving;
}
function clearPrivate(){$('#toolHistory').replaceChildren();privateData={loans:[],legacy:[],receipts:[]};$('#receipts').replaceChildren();$('#loan').replaceChildren();$('#loanTip').textContent='';}
function clearSession(){if(session?.issuer==='dingtalk'){$('#person').value='';$('#person').readOnly=false;}session=null;$('#toolConfirmed').checked=false;clearTimeout(expiryTimer);clearPrivate();syncLock();updateFields();}
async function loadPrivate(){
 if(!isEditor())return;
 try{const current=session,info=await api('/api/movement/private',{},auth());if(session!==current||!isEditor())return;privateData=info;renderReceipts();updateFields();}
 catch(e){if(e.status===403)clearSession();else note(e.message,true);}
}
async function loadState(){
 const next=await api('/api/state');
 state=next;if(chosen&&canonicalCode(chosen)!==chosen){chosen=canonicalCode(chosen);query.value=chosen;}syncNewCategories();
 if(session&&!isEditor())clearSession();
 $('#connection').textContent=state.initialized?'云端已同步':'台账正在初始化';$('#version').textContent='云端版本 '+state.version;
 if(chosen&&(!get(chosen)||(action==='inspect'&&!ToolInspection.eligible(get(chosen))))){chosen='';query.value='';}
 renderSearch();updateFields();syncLock();if(pageView==='query')renderInventoryQuery();
}
function renderSearch(){
 const q=query.value.trim().normalize('NFKC').toLowerCase(),code=parseCode(query.value),matches=$('#matches'),head=$('#matchHead');
 matches.replaceChildren();matches.hidden=true;head.hidden=true;$('#clearQuery').hidden=true;
 if(chosen&&query.value===chosen){$('#locationBrowse').hidden=true;return;}
 if(q){
  $('#locationBrowse').hidden=true;head.hidden=false;matches.hidden=false;$('#clearQuery').hidden=false;
  const list=activeItems().filter(i=>i.code===canonicalCode(code)||[i.code,...oldCodes(i.code),i.name,i.spec,i.category,ToolGroups.key(i)?ToolGroups.label(ToolGroups.key(i)):'',...i.positions.flatMap(p=>[p.place,modelPlace(p.place)])].join(' ').normalize('NFKC').toLowerCase().includes(q));
  $('#matchTitle').textContent=state.initialized?'搜索结果 · '+list.length+' 项'+(list.length>30?'（前30项，请细化搜索）':''):'正在等待云端同步';
  matches.innerHTML=list.length?list.slice(0,30).map(i=>itemResult(i)).join(''):'<p class="browse-empty">'+(state.initialized?'未找到匹配物资，请核对编号、名称或库位。':'云端数据尚未同步，请稍后重试。')+'</p>';return;
 }
 renderBrowse();
 if(!browse.place||browse.place==='R02-L04'&&!browse.group)return;
 const list=itemsAt([browse.place]).filter(i=>!browse.group||(browse.group==='__other__'?i.category!=='工具':ToolGroups.key(i)===browse.group));head.hidden=false;matches.hidden=false;
 $('#matchTitle').textContent=state.initialized?'本库位物资 · '+list.length+' 项':'正在等待云端同步';
 matches.innerHTML=list.length?list.map(i=>itemResult(i,browse.place)).join(''):'<p class="browse-empty">'+(state.initialized?'此库位暂无物资。':'云端数据尚未同步，请稍后重试。')+'</p>';
}
function selectItem(code,scope=''){const i=get(code);if(!i){note('未找到此物资编号：'+code,true);return false;}if(action==='inspect'&&!ToolInspection.eligible(i)){note('此物资不属于工具类，不能进行周期检查。',true);return false;}
 const place=locSet.has(scope)?scope:'';
 clearLookupSelection();chosen=i.code;newMode=false;query.value=i.code;
 let preferred='';
 if(place){
  if(action==='in'||action==='return')preferred=place;
  else {const sources=atPlace(i,place).filter(p=>p.ready>0);if(sources.length===1)preferred=sources[0].place;}
 }
 renderSearch();updateFields(preferred);
 // A historical alias or a zero-ready location must never silently debit
 // a different physical source. Keep the source dropdown available.
 if(place&&!preferred&&(action==='out'||action==='borrow')){$('#place').value='';$('#quantity').max='1';}
 return true;
}
function renderReceipts(){
 if(!isEditor())return;
 const r=privateData.receipts;
 $('#receipts').innerHTML=r.length?r.map(x=>'<article class="receipt"><strong>'+esc(actions[x.action]||x.action)+' · '+esc(x.code)+' · '+esc(x.quantity)+'</strong><small>M-'+String(x.version).padStart(6,'0')+' · '+esc(new Date(x.at).toLocaleString('zh-CN'))+'</small><small>'+esc(x.person)+' · '+esc(x.place)+(x.note?' · '+esc(x.note):'')+(x.borrower&&x.borrower!==x.person?' · 原借用人 '+esc(x.borrower):'')+(x.due?' · 应还 '+esc(x.due):'')+'</small></article>').join(''):'<p class="tip">暂无登记记录。</p>';
}
function loanChoices(code){
 const loans=privateData.loans.filter(l=>l.code===code).map(l=>({id:l.id,source:l.source,outstanding:l.outstanding,label:l.person+' · '+l.source+' · 未还 '+l.outstanding+' · '+l.due}));
 const legacy=privateData.legacy.filter(l=>l.code===code).map(l=>({id:'legacy:'+l.source,source:l.source,outstanding:l.outstanding,label:'期初待核 · '+l.source+' · 未还 '+l.outstanding}));
 return [...loans,...legacy];
}
const identityKey=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const newIdentity=()=>({name:$('#newName').value.trim(),category:$('#newCategory').value==='__new_category__'?$('#newCustomCategory').value.trim():$('#newCategory').value,spec:$('#newSpec').value.trim(),unit:$('#newUnit').value.trim(),mode:$('#newMode').value,...((($('#newCategory').value==='__new_category__'?$('#newCustomCategory').value.trim():$('#newCategory').value)==='工具')?{toolSubcategory:$('#newToolGroup').value}: {})});
const matchingNew=i=>i.name&&i.category&&i.unit?state.items.filter(x=>!x.archivedAt&&['name','category','spec','unit','mode'].every(k=>identityKey(x[k])===identityKey(i[k]))):[];
function syncNewCategories(){
 const select=$('#newCategory'),old=select.value,entries=[...new Set(['液压元件','仪器与传感器','工具','接头与紧固件','密封件','电气电子','防护与清洁','其他',...state.items.map(i=>i.category).filter(Boolean)])];
 setOptions(select,[...entries.map(x=>[x,x]),['__new_category__','自定义分类…']],old,'请选择');
}
function refreshNewIdentity(){
 const active=action==='in'&&newMode,custom=active&&$('#newCategory').value==='__new_category__';
 $('#newCustomCategoryLabel').hidden=!custom;$('#newCustomCategory').disabled=!custom;$('#newCustomCategory').required=custom;
 const box=$('#newIdentityMatches');if(!active){box.hidden=true;return;}
 const i=newIdentity(),tool=active&&i.category==='工具';$('#newToolGroupLabel').hidden=!tool;$('#newToolGroup').disabled=!tool;
 const group=tool?(ToolGroups.valid(i.toolSubcategory)?i.toolSubcategory:ToolGroups.classify(i)):'',matches=matchingNew(i),preview=tool?(state.nextToolCodes?.[group]||''):(state.nextCodes&&Object.hasOwn(state.nextCodes,i.category)?state.nextCodes[i.category]:'');
 $('#newCodePreview').textContent=matches.length?'发现相同物资。请选择已有编号补入，保留同一个二维码。':i.category?(preview?'预计新编号：'+preview+(tool?' · '+ToolGroups.label(group):'')+'（保存时由云端确认）':'保存时自动分配该分类的编号'):'先选择物资分类，自动分配分类编号';
 box.hidden=!matches.length;const matchMarkup=matches.length?'<p class="tip">已有同分类、名称、规格、单位和管理方式的档案：</p>'+matches.map(x=>'<button type="button" data-existing-code="'+esc(x.code)+'" class="search-result"><strong>'+esc(x.code)+' · '+esc(x.name)+'</strong><small>在册 '+(sum(x,'ready')+sum(x,'hold')+sum(x,'away'))+' '+esc(x.unit)+' · 使用该编号入库</small></button>').join(''):'';if(box._matchMarkup!==matchMarkup){box._matchMarkup=matchMarkup;box.innerHTML=matchMarkup;}
}
$('#newIdentityMatches').onclick=e=>{const b=e.target.closest('[data-existing-code]');if(b&&!saving&&!pending&&!inspectionPending){const selected=$('#place').value;selectItem(b.dataset.existingCode,selected);note('已选择原编号，入库将增加数量，不另建二维码。');}};
$('#newToolGroup').innerHTML='<option value="auto">按名称自动识别</option>'+Object.entries(ToolGroups.labels).map(([id,name])=>'<option value="'+id+'">'+esc(name)+'</option>').join('');
for(const id of ['newName','newSpec','newUnit','newCategory','newCustomCategory','newMode','newToolGroup']){$('#'+id).addEventListener('input',refreshNewIdentity);$('#'+id).addEventListener('change',refreshNewIdentity);}

// Exact physical destination selector. The display never changes the stored
// source; a retired alias with multiple rows requires a deliberate choice.
const frontById=new Map((window.LAB102_FRONTS||[]).map(r=>[r.id,r]));
let picker={rack:'',zoom:'',lastValue:'',ambiguous:''};
const pickerBusy=()=>saving||!!pending||!!inspectionPending;
const pickerOptions=()=>[...$('#place').options].filter(o=>!!o.value&&!o.disabled);
function optionsForPhysical(id){
 const matches=pickerOptions().filter(o=>modelPlace(o.value)===id);
 if(action==='in'||action==='return'){const exact=matches.find(o=>o.value===id);if(exact)return [exact];}
 return matches;
}
const pickerLayerName=(rack,l)=>rack.id==='P01'?l.name:l.id==='R02-L04'?'洞洞板 / 置物平台':'第 '+Number(l.id.slice(-2))+' 层';
function selectPhysical(id){
 if(pickerBusy()||!locSet.has(id))return;
 const options=optionsForPhysical(id);
 if(options.length===1){chooseExactPlace(options[0].value);return;}
 if(options.length>1){picker.ambiguous=id;renderPlacePicker();}
}
function chooseExactPlace(place){
 if(pickerBusy()||!pickerOptions().some(o=>o.value===place))return;
 picker.ambiguous='';$('#place').value=place;updateFields(place);
}
function rackSvg(r,view=null){
 const W=r.w,H=r.h,layer=r.layers.find(l=>l.id===(view?view.zoom:picker.zoom)),selected=view?view.place:modelPlace($('#place').value),pattern=view?'query-front-holes':'front-holes';
 const layers=layer?[layer]:r.layers,boxes=r.boxes.filter(b=>!layer||b.layer===layer.id);
 const y=layer?H-layer.hi-30:-28,hh=layer?layer.hi-layer.lo+60:H+56;
 const V=[-80,y,W+160,hh].join(' ');
 const text=(x,y,size,caption,fill='#332239',more='')=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+fill+'" text-anchor="middle" dominant-baseline="middle" pointer-events="none" '+more+'>'+esc(caption)+'</text>';
 const group=(id,caption,inner,kind)=>{const selectable=view?locSet.has(id):optionsForPhysical(id).length>0,sel=id===selected;return '<g data-pick-place="'+esc(id)+'" class="front-hit '+kind+(sel?' selected':'')+(!selectable?' unavailable':'')+'" role="button" aria-label="'+esc(id+' '+caption+(selectable?'':'（不可选）'))+'" aria-pressed="'+sel+'" aria-disabled="'+!selectable+'" tabindex="'+(selectable?'0':'-1')+'"><title>'+esc(id+' · '+caption)+'</title>'+inner+'</g>';};
 const bands=layers.map(l=>{
  const top=H-l.hi,h=l.hi-l.lo,mid=top+h/2,peg=l.id==='R02-L04';
  let b='<rect class="hit-shape layer-shape" x="'+r.post+'" y="'+top+'" width="'+(W-r.post*2)+'" height="'+h+'" rx="5" fill="'+(peg?'#f8c7a8':'#f2edf4')+'" stroke="#d1c2d6" stroke-width="6"/>';
  if(peg){
   const boardY=H-1795,boardH=760;
   b+='<rect x="'+(r.post+15)+'" y="'+boardY+'" width="'+(W-r.post*2-30)+'" height="'+boardH+'" rx="8" fill="#d35c30" pointer-events="none"/><rect x="'+(r.post+15)+'" y="'+boardY+'" width="'+(W-r.post*2-30)+'" height="'+boardH+'" fill="url(#'+pattern+')" pointer-events="none"/>';
   b+=text(W/2,boardY+boardH/2,75,'洞洞板','#fff','font-weight="700"')+text(W/2,top+h-50,52,'置物平台','#5a2d23');
  }else if(r.id==='P01'){
   const beamY=H-r.beams[r.layers.indexOf(l)];
   for(const x of [W*.14,W*.38,W*.62,W*.86]){
    const bottom=Math.min(top+h-30,beamY+275);
    b+='<path d="M '+x+' '+beamY+' C '+(x-95)+' '+(beamY+80)+' '+(x-110)+' '+(bottom-20)+' '+x+' '+bottom+' C '+(x+110)+' '+(bottom-20)+' '+(x+95)+' '+(beamY+80)+' '+x+' '+beamY+'" stroke="#25343d" stroke-width="19" fill="none" pointer-events="none"/>';
   }
   b+=text(W/2,top+45,70,pickerLayerName(r,l),'#153d65','font-weight="700"');
  }else if(!r.boxes.some(b=>b.layer===l.id))b+=text(W/2,mid,Math.min(65,h*.34),'整层库位','#4b1055','font-weight="700"');
  b+=text(-36,mid,48,'L'+l.id.slice(-2),'#4b1055','font-weight="700"');
  return group(l.id,pickerLayerName(r,l),b,'layer-hit');
 }).join('');
 const frame='<rect x="0" y="0" width="'+r.post+'" height="'+H+'" fill="'+r.frame+'"/><rect x="'+(W-r.post)+'" y="0" width="'+r.post+'" height="'+H+'" fill="'+r.frame+'"/>'+r.beams.map(b=>'<rect x="'+r.post+'" y="'+(H-b-25)+'" width="'+(W-r.post*2)+'" height="50" rx="3" fill="'+r.beam+'"/>').join('');
 const boxMarkup=boxes.map(b=>{
  const dark=['#eac315','#f0c51b','#e8bf11','#f1c921','#edc321','#f1c619','#e0b915','#a6bec2'].includes(b.color);
  const inner='<rect class="hit-shape box-shape" x="'+b.x+'" y="'+b.y+'" width="'+b.w+'" height="'+b.h+'" rx="10" fill="'+b.color+'" stroke="#26313a" stroke-width="8" '+(b.behind?'stroke-dasharray="22 15"':'')+'/><path d="M '+(b.x+8)+' '+(b.y+23)+' H '+(b.x+b.w-8)+'" stroke="#fff" opacity=".4" stroke-width="8" pointer-events="none"/>'+text(b.x+b.w/2,b.y+b.h/2,Math.min(82,b.h*.42,b.w*.25),b.id.slice(-3),dark?'#382909':'#fff','font-weight="700"')+(b.behind?text(b.x+b.w/2,b.y+b.h*.80,33,'后方工具箱','#fff'):'');
  return group(b.id,b.name,inner,'box-hit');
 }).join('');
 return '<svg class="front-svg" viewBox="'+V+'" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="'+esc(r.id+'货架正视图')+'"><defs><pattern id="'+pattern+'" patternUnits="userSpaceOnUse" width="86" height="64"><circle cx="43" cy="32" r="12" fill="#813b29"/></pattern></defs>'+bands+'<g pointer-events="none">'+frame+'</g>'+boxMarkup+'</svg>';
}
function renderPlacePicker(){
 const elem=$('#place'),current=elem.value,canonical=modelPlace(current);
 if(current!==picker.lastValue){picker.lastValue=current;if(canonical&&frontById.has(canonical.slice(0,3))){const next=canonical.slice(0,3);if(picker.rack!==next){picker.rack=next;picker.zoom='';}}}
 $('#chosenPlaceLabel').textContent=current?'当前库位：'+(canonical&&current!==canonical?canonical+'（原 '+current+'）':current):'尚未选择库位';
 const root=$('#pickerRacks'),front=$('#pickerFront'),r=frontById.get(picker.rack);
 root.hidden=!!r;front.hidden=!r;$('#pickerBack').hidden=!r;
 if(!r){root.innerHTML=racks.map(x=>{const count=x.layers.flatMap(l=>[l.id,...l.boxes]).filter(p=>optionsForPhysical(p).length>0).length;return '<button type="button" class="picker-card" data-picker-rack="'+esc(x.id)+'"><b>'+esc(x.name)+'</b><small>'+esc(x.id)+' · '+x.layers.length+'层</small><span>'+count+'个可选库位 ›</span></button>';}).join('');return;}
 $('#pickerRackTitle').textContent=(rackById.get(r.id)?.name||r.id)+' · '+r.id+'　'+r.w+'×'+r.h+' mm（正面）';
 $('#rackDiagram').innerHTML=rackSvg(r);
 $('#pickerHint').textContent=picker.ambiguous?'该区域有多个历史库存位置，请在下方选准确来源。':'点击真实箱体或层内空白区域选择库位。小箱可先放大所在层；灰色位置不可选。';
 $('#pickerZoom').innerHTML='<button type="button" data-picker-zoom="" aria-pressed="'+(!picker.zoom)+'">整架</button>' +r.layers.slice().reverse().map(l=>'<button type="button" data-picker-zoom="'+esc(l.id)+'" aria-pressed="'+(picker.zoom===l.id)+'">'+esc(r.id==='P01'?l.name:'L'+l.id.slice(-2))+'</button>').join('');
 const chosenLayer=r.layers.find(l=>l.id===picker.zoom),amb=picker.ambiguous;
 let choices='';
 if(amb){choices='<p class="tip">请选择准确的历史来源：</p>'+optionsForPhysical(amb).map(o=>'<button type="button" data-exact-place="'+esc(o.value)+'">'+esc(o.textContent)+'</button>').join('');}
 else if(chosenLayer){const ids=[chosenLayer.id,...r.boxes.filter(b=>b.layer===chosenLayer.id).map(b=>b.id)];choices=ids.map(p=>'<button type="button" data-pick-place="'+esc(p)+'" '+(optionsForPhysical(p).length?'':'disabled')+' aria-pressed="'+(canonical===p)+'">'+esc(p===chosenLayer.id?'本层 / 台面':p.slice(-3))+'</button>').join('');}
 $('#pickerChoices').innerHTML=choices;
}
$('#pickerRacks').onclick=e=>{const b=e.target.closest('[data-picker-rack]');if(b&&frontById.has(b.dataset.pickerRack)&&!pickerBusy()){picker.rack=b.dataset.pickerRack;picker.zoom='';picker.ambiguous='';renderPlacePicker();}};
$('#pickerBack').onclick=()=>{if(!pickerBusy()){picker.rack='';picker.zoom='';picker.ambiguous='';renderPlacePicker();}};
$('#rackDiagram').onclick=e=>{const hit=e.target.closest('[data-pick-place]');if(hit)selectPhysical(hit.dataset.pickPlace);};
$('#rackDiagram').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){const hit=e.target.closest('[data-pick-place]');if(hit){e.preventDefault();selectPhysical(hit.dataset.pickPlace);}}};
$('#pickerZoom').onclick=e=>{const b=e.target.closest('[data-picker-zoom]');if(b&&!pickerBusy()){picker.zoom=b.dataset.pickerZoom;picker.ambiguous='';renderPlacePicker();}};
$('#pickerChoices').onclick=e=>{const b=e.target.closest('button');if(b){if(b.dataset.exactPlace)chooseExactPlace(b.dataset.exactPlace);else if(b.dataset.pickPlace)selectPhysical(b.dataset.pickPlace);}};

function updateFields(preferredPlace=''){
 const i=get(chosen),isNew=action==='in'&&newMode,oldPlace=preferredPlace||$('#place').value,oldLoan=$('#loan').value;
 $('#formTitle').textContent=isNew?'新增物资建档':action==='in'?'补充已有库存':'物资'+actions[action];$('#newToggle').hidden=action!=='in';$('#newToggle').textContent=isNew?'补充已有库存 / 扫码':'新增物资建档';
 $('#newBlock').hidden=!isNew;$('#searchArea').hidden=isNew;refreshNewIdentity();
 $('#itemSummary').hidden=!i||isNew;
 if(i&&!isNew)$('#itemSummary').innerHTML='<div class="selected-item-head"><strong>'+esc(i.name)+' · '+esc(i.code)+'</strong><button type="button" class="browse-return" data-change-item>更换物资</button></div><p class="subline">'+esc(i.spec||'—')+' · '+esc(i.mode)+(ToolGroups.key(i)?' · '+esc(ToolGroups.label(ToolGroups.key(i))):'')+'</p><div class="balance"><span>合计可用 '+sum(i,'ready')+'</span><span>待检 '+sum(i,'hold')+'</span><span>外借 '+sum(i,'away')+'</span></div>'+(ToolInspection.eligible(i)&&action!=='inspect'?'<div class="inspection-item-link">'+ToolInspection.deadline(ToolInspection.get(state,i.code),state.inspectionToday,true)+'<button type="button" class="browse-return" data-inspect-item>工具检查</button></div>':'');
 const isReturn=action==='return',isBorrow=action==='borrow',isInspect=action==='inspect';
 $('#stockMovementFields').hidden=isInspect;$('#place').required=!isInspect;$('#quantity').required=!isInspect;
 $('#personLabel').hidden=isInspect&&!i;$('#noteLabel').hidden=isInspect&&!i;$('#person').required=!isInspect||!!i;
 $('#toolInspectionPanel').hidden=!isInspect;
 $('#loanBlock').hidden=!isReturn;$('#conditionBlock').hidden=!isReturn;$('#dueBlock').hidden=!isBorrow;
 $('#due').required=isBorrow;$('#personLabel').childNodes[0].textContent=(isBorrow?'借用人':'登记人')+(isEditor()&&session.issuer==='dingtalk'&&session.person?'（钉钉账号）':'（手动填写）');
 $('#noteLabel').childNodes[0].textContent=isInspect?'检查备注':'用途 / 备注';
 $('#submit').textContent=isInspect?'确认检查结果':'确认'+actions[action];$('#placeLabel').childNodes[0].textContent=isReturn?'实际归还库位（列表选择）':'存放库位（列表选择）';$('#placePicker h3').textContent=isReturn?'图形化选择归还库位':action==='out'||action==='borrow'?'图形化选择来源库位':'图形化选择存放库位';
 $('#toolPendingText').textContent=state.inspectionAvailable===false?'检查状态暂不可用':'扫码确认 / '+ToolInspection.active(state).length+' 项周期待检';
 if(isInspect){
  $('#personLabel').childNodes[0].textContent=isEditor()&&session?.issuer==='dingtalk'&&session.person?'检查人（钉钉账号）':'检查人（手动填写）';
  $('#note').required=$('#toolResult').value==='issue';$('#note').placeholder=$('#note').required?'异常须填写说明':'可选';
  renderToolPanel(i);syncLock();return;
 }
 $('#toolConfirmed').checked=false;toolViewKey='';$('#toolHistory').replaceChildren();$('#toolInterval').disabled=true;
 const choices=isReturn&&isEditor()?loanChoices(chosen):[];
 setOptions($('#loan'),choices.map(x=>[x.id,x.label]),oldLoan,isEditor()?'请选择借单':'先解锁编辑');
 const loan=choices.find(c=>c.id===$('#loan').value);
 $('#loanTip').textContent=isReturn?(isEditor()?(loan?'最多可还 '+loan.outstanding+' '+(i?.unit||''):'请选择未结借单'):'解锁后查看借单及期初外借'):'';
 let opts=[];
 if(isNew||action==='in'||isReturn){
  const existing=i?.positions.map(p=>p.place).filter(p=>!retired(p))||[];
  opts=[...new Set([...existing,...locationIds])].map(p=>[p,p]);
  setOptions($('#place'),opts,oldPlace||loan?.source,'请选择库位');
 }else if(i){
  opts=i.positions.filter(p=>p.ready>0).map(p=>[p.place,p.place+' · 可用 '+p.ready+' '+i.unit]);
  setOptions($('#place'),opts,oldPlace,'请选择有库存的库位');
 }else setOptions($('#place'),[],oldPlace,'先选择物资');
 let max=null;
 if(i){
  if(isReturn&&loan)max=loan.outstanding;
  else if(action==='out'||action==='borrow')max=i.positions.find(p=>p.place===$('#place').value)?.ready||1;
 }
 if(max===null)$('#quantity').removeAttribute('max');else $('#quantity').max=String(Math.max(1,max));
 $('#quantityHint').textContent=action==='in'?'同规格多件共用一个二维码，填写实际入库件数。':isReturn?'按实际归还件数登记，不得超过借单未还数量。':'按实际件数登记，不得超过所选库位可用数量。';
 $('#note').required=(isReturn&&!!loan?.id.startsWith('legacy:'))||(action==='out'&&i?.mode!=='消耗领用');
 $('#note').placeholder=$('#note').required?'请填写原因或核对说明':'选填';
 renderPlacePicker();
}
function changeAction(a){if(saving||pending||inspectionPending)return;if(a==='query'){showInventoryQuery();return;}if(!Object.hasOwn(actions,a))return;const was=action;pageView='movement';action=a;newMode=a==='in';
 if(newMode){clearLookupSelection();query.value='';browse={rack:'',layer:'',place:'',group:''};}
 if(a==='inspect'&&!ToolInspection.eligible(get(chosen))&&chosen){clearLookupSelection();query.value='';}
 if(was!==a){toolViewKey='';toolDueOpen=false;$('#toolConfirmed').checked=false;$('#toolHistory').replaceChildren();if(was==='inspect'||a==='inspect')$('#note').value='';}
 renderPageView();renderSearch();updateFields();syncLock();}
function renderToolPanel(i){
 const s=i?ToolInspection.get(state,i.code):null,key=i?i.code+'|'+(s?.revision??'-')+'|'+(s?.quantity??'-'):'';
 if(key!==toolViewKey){toolViewKey=key;$('#toolConfirmed').checked=false;$('#toolResult').value='pass';$('#toolInterval').value=String(s?.intervalDays||30);$('#toolHistory').replaceChildren();}
 $('#toolInspectIntro').hidden=!!i;$('#showDueTools').textContent='查看周期待检工具（'+ToolInspection.active(state).length+'）';$('#dueToolList').hidden=!toolDueOpen||!!i;
 if(toolDueOpen&&!i){const rows=ToolInspection.active(state).map(x=>({s:x,i:get(x.code)})).filter(x=>x.i);
  $('#dueToolList').innerHTML=rows.length?rows.map(({s,i})=>'<button type="button" class="search-result" data-due-tool="'+esc(i.code)+'"><strong>'+esc(i.name)+' · '+esc(i.code)+'</strong><span class="subline">'+esc(i.positions.map(p=>p.place).join(' / '))+'</span><span>'+ToolInspection.deadline(s,state.inspectionToday,true)+' <small>截止 '+esc(s.nextDueDate||'未设置')+'</small></span></button>').join(''):'<p class="inspection-empty">'+(state.inspectionAvailable===false?'检查服务暂不可用。':'当前没有周期待检工具。')+'</p>';
 }
 $('#toolInspectSummary').innerHTML=i?ToolInspection.summary(s,state.inspectionToday):'<p class="tip">扫描工具原二维码或查找档案，完成实际检查后再确认。</p>';
 $('#toolInspectConfig').hidden=!s;$('#toolInspectConfirm').hidden=!(s?.enabled&&s.quantity>0);
 const pin=isEditor()&&session?.issuer!=='dingtalk',ding=isEditor()&&session?.issuer==='dingtalk';
 $('#toolInterval').disabled=!pin||saving||!!inspectionPending||!s;$('#toolSetPolicy').disabled=ding||saving||!!inspectionPending||!s;
 $('#toolSetPolicy').textContent=pin?(s?.enabled?'保存周期':'启用检查周期'):'密码解锁后设置';
 $('#toolDisablePolicy').hidden=!(pin&&s?.enabled);$('#toolDisablePolicy').disabled=saving||!!inspectionPending;
 $('#toolPolicyHint').textContent=ding?'钉钉成员可确认检查；设置周期请先退出登记，再用原编辑密码。':'默认30天，按北京时间日期计算；修改周期不视为已检查。';
 $('#toolHistoryBtn').hidden=!(i&&isEditor());
 updateToolConfirmation(s);
}
function updateToolConfirmation(s=ToolInspection.get(state,chosen)){
 const issue=$('#toolResult').value==='issue';
 $('#toolConfirmText').textContent=issue?'我已实际发现异常并如实记录，本次不续期。':'我已实际逐件检查本编号全部 '+(s?.quantity||0)+' '+(s?.unit||'件')+'工具'+(s?.away?'（含外借 '+s.away+' '+(s.unit||'件')+'）':'')+'，确认合格。';
 if(action==='inspect'){$('#note').required=issue;$('#note').placeholder=issue?'异常须填写说明':'可选';}
}
function makeInspectionRequest(s,actionName,extra){
 return {action:actionName,code:s.code,version:state.version,revision:s.revision,request:crypto.randomUUID().replaceAll('-',''),person:$('#person').value.trim(),note:actionName==='check'?$('#note').value.trim():'',...extra};
}
function startInspectionPolicy(enabled){
 if(saving||pending||inspectionPending)return;
 const s=ToolInspection.get(state,chosen);if(!s)return note('检查状态暂不可用，请刷新。',true);
 if(!isEditor()) { openUnlock();return; }
 if(session?.issuer==='dingtalk')return note('检查周期须由编辑密码授权设置。',true);
 const days=Number($('#toolInterval').value);if(!Number.isSafeInteger(days)||days<1||days>3650)return note('检查周期须为1–3650天。',true);
 if(!enabled&&!window.confirm('停用后本工具不再进入周期待检清单，既有检查记录仍保留。确定停用？'))return;
 inspectionPending=makeInspectionRequest(s,'policy',{enabled,intervalDays:days});sendInspectionPending();
}
function beginInspectionCheck(){
 const s=ToolInspection.get(state,chosen);if(!s?.enabled||!s.quantity)return note('请先选择并启用有实际在册数量的工具。',true);
 if(!$('#toolConfirmed').checked)return note('请实际检查后勾选确认。',true);
 const result=$('#toolResult').value;if(result==='issue'&&!$('#note').value.trim())return note('发现异常须填写说明。',true);
 if(!$('#person').value.trim()&&!(session?.issuer==='dingtalk'&&session.person))return note('请填写实际检查人。',true);
 inspectionPending=makeInspectionRequest(s,'check',{confirmed:true,quantity:s.quantity,result});sendInspectionPending();
}
async function sendInspectionPending(){
 if(saving||!inspectionPending)return;
 if(!isEditor()) { openUnlock();return; }
 const b=inspectionPending;saving=true;syncLock();renderToolPanel(get(chosen));
 try{const r=await api('/api/inspection',b,auth());inspectionPending=null;$('#toolConfirmed').checked=false;toolViewKey='';$('#note').value='';
  try{await loadState();if(ToolInspection.get(state,b.code)?.revision!==r.revision)throw Error('检查列表尚未同步');
   note(({pass:'检查合格已记录，已刷新截止日期。',issue:'异常已记录，未刷新合格时间。',enable:'检查周期已保存。',disable:'检查周期已停用，历史保留。'})[r.result]||'检查操作已同步。');
  }catch(e){note('检查操作已记录；列表刷新失败，请稍后刷新。',true);}
 }catch(e){
  if(e.status===403){clearSession();note('检查授权已锁定；重新解锁后核对／重试同一检查。',true);}
  else if([400,409,413,415].includes(e.status)){inspectionPending=null;$('#toolConfirmed').checked=false;toolViewKey='';note(e.message+'。请刷新后核对。',true);try{await loadState();}catch{}}
  else note('尚无法确认检查操作，请核对／重试同一检查，不要重复登记。',true);
 }finally{saving=false;syncLock();renderToolPanel(get(chosen));}
}
async function showToolHistory(){
 if(!chosen)return;if(!isEditor()){requestEditor();return;}
 const code=chosen,cur=session;
 try{const r=await api('/api/inspection/history',{code},auth());if(session===cur&&isEditor()&&chosen===code&&action==='inspect')$('#toolHistory').innerHTML=ToolInspection.history(r.records);}
 catch(e){if(e.status===403)clearSession();else note(e.message,true);}
}
$('#showDueTools').onclick=()=>{if(!saving&&!inspectionPending){toolDueOpen=!toolDueOpen;renderToolPanel(get(chosen));}};
$('#dueToolList').onclick=e=>{const b=e.target.closest('[data-due-tool]');if(b&&!saving&&!pending&&!inspectionPending)selectItem(b.dataset.dueTool);};
$('#toolSetPolicy').onclick=()=>startInspectionPolicy(true);
$('#toolDisablePolicy').onclick=()=>startInspectionPolicy(false);
$('#toolResult').onchange=()=>{$('#toolConfirmed').checked=false;updateToolConfirmation();};
$('#toolHistoryBtn').onclick=showToolHistory;
async function useSession(s){session=s;state.editAccess.generation=s.generation;clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>{clearSession();note('登记会话已到期，请重新验证。',true)},Math.max(0,(s.expires-Date.now()/1000)*1000));if(s.issuer==='dingtalk'&&s.person){$('#person').value=s.person;$('#person').readOnly=true;}syncLock();await loadState();await loadPrivate();}
function requestEditor(){if(typeof dingCfg!=='undefined'&&dingCfg?.configured&&!dingManualPassword&&(dingEntry!==null||/DingTalk/i.test(navigator.userAgent)))verifyDingtalk();else openUnlock();}
function openUnlock(){if(typeof cancelDingAttempt==='function')cancelDingAttempt();if(!unlock.open)unlock.showModal();if(typeof refreshDingButton==='function')refreshDingButton();$('#password').focus();}
$('#access').onclick=async()=>{if(!isEditor()){openUnlock();return;}const h=auth();clearSession();if(typeof showDingStatus==='function')showDingStatus('当前已退出登记，请重新验证。');try{await api('/api/logout',{},h);}catch{}note('编辑已锁定。');};
$('#cancelUnlock').onclick=()=>unlock.close();
unlock.addEventListener('close',()=>{pinAttempt++;$('#password').value='';$('#unlockError').textContent='';if(typeof refreshDingButton==='function')refreshDingButton();});
$('#unlockForm').onsubmit=async e=>{
 e.preventDefault();const button=$('#unlockSubmit');if(button.disabled||pinBusy||isEditor())return;const attempt=++pinAttempt;
 pinBusy=true;button.disabled=true;$('#unlockError').textContent='';if(typeof refreshDingButton==='function')refreshDingButton();
 const current=()=>attempt===pinAttempt&&unlock.open&&!isEditor();
 let pw=$('#password').value;
 try{
  const c=await api('/api/edit-access');if(!current())return;if(!c.configured)throw Error('管理员尚未设置密码');
  const proof=await StockEditCrypto.derive(pw,c.salt,c.iterations);pw='';if(!current())return;$('#password').value='';
  const s=await api('/api/session',{salt:c.salt,proof,generation:c.generation});
  if(!current()){try{await api('/api/logout',{}, {'X-Edit-Session':s.session,'X-Edit-CSRF':s.csrf});}catch{}return;}
  session=s;state.editAccess=c;clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>{clearSession();note('编辑会话已到期，请重新解锁。',true)},Math.max(0,(s.expires-Date.now()/1000)*1000));
  unlock.close();syncLock();try{await loadState();await loadPrivate();note(pending?'已解锁，请核对／重试同一单':'已解锁，可以登记物资。');}catch(err){note('密码已验证，但云端刷新失败。'+(err?.network?err.message:'请刷新后重试。'),true);}
 }catch(err){if(current())$('#unlockError').textContent=err.message;}finally{pw='';if(attempt===pinAttempt)$('#password').value='';pinBusy=false;button.disabled=false;if(typeof refreshDingButton==='function')refreshDingButton();}
};
function payload(){
 const isNew=action==='in'&&newMode,i=get(chosen);
 if(!isNew&&!i)throw Error('请先扫描或选择物资');
 const p={action,code:isNew?'':chosen,place:$('#place').value,quantity:/^\d+$/.test($('#quantity').value)?Number($('#quantity').value):NaN,person:$('#person').value.trim(),note:$('#note').value.trim(),version:state.version,request:crypto.randomUUID().replaceAll('-','')};
 if(!Number.isSafeInteger(p.quantity)||p.quantity<1)throw Error('数量须为正整数且在安全精度范围内');if(!p.place||!p.person)throw Error('请核对库位和登记人');
 if(isNew){p.newItem=newIdentity();if(!p.newItem.name||!p.newItem.category||!p.newItem.unit)throw Error('请填写新物资名称、分类和计量单位');if(matchingNew(p.newItem).length)throw Error('已有相同物资，请点击匹配档案并使用原编号入库');}
 if(action==='borrow'){if(i.mode==='消耗领用')throw Error('消耗品请选择出库');p.due=$('#due').value;if(!p.due)throw Error('请选择预计归还日期');}
 if(action==='return'){
  const l=loanChoices(chosen).find(x=>x.id===$('#loan').value);if(!l)throw Error('请选择未结借单');if(p.quantity>l.outstanding)throw Error('归还数量超过未还余额');p.loanId=l.id.startsWith('legacy:')?'':l.id;p.source=l.source;p.condition=$('#condition').value;
 }
 return p;
}
async function sendPending(){
 if(saving||!pending)return;
 if(!isEditor()){requestEditor();return;}
 saving=true;syncLock();
 try{
  const r=await api('/api/movement',pending,auth());
  pending=null;$('#quantity').value='1';$('#note').value='';$('#newToolGroup').value='auto';chosen=r.code;newMode=false;query.value=r.code;
  note('登记成功 · '+r.receipt+'\n'+r.code+' · 可用 '+r.ready+' / 待检 '+r.hold+' / 外借 '+r.away+(r.outstanding!==null&&r.outstanding!==undefined?' · 本借单未还 '+r.outstanding:''));
  await loadState();await loadPrivate();
 }catch(e){
  if(e.status===403){clearSession();note('编辑已锁定；重新解锁后核对／重试同一单。',true);}
  else if([400,409,413,415].includes(e.status)){pending=null;note(e.message+'。请核对后重新提交。',true);try{await loadState();await loadPrivate();}catch{}}
  else note('暂时无法确认登记结果。请点击“核对／重试同一单”，不要新建重复登记。'+(e.status===429?' 请稍后重试。':''),true);
 }finally{saving=false;syncLock();}
}
form.onsubmit=e=>{
 e.preventDefault();if(pageView==='query'||saving||pending||inspectionPending)return;
 if(!isEditor()){requestEditor();return;}
 if(action==='inspect'){beginInspectionCheck();return;}
 try{pending=payload();sendPending();}catch(err){pending=null;note(err.message,true);}
};
$('#retry').onclick=()=>inspectionPending?sendInspectionPending():sendPending();
$('#actions').onclick=e=>{const b=e.target.closest('[data-action]');if(b)changeAction(b.dataset.action);};
$('#newToggle').onclick=()=>{if(saving||pending||inspectionPending)return;newMode=!newMode;if(newMode){clearLookupSelection();query.value='';}renderSearch();updateFields();};
$('#matches').onclick=e=>{const b=e.target.closest('[data-code]');if(b&&!pending&&!inspectionPending&&!saving)selectItem(b.dataset.code,b.dataset.scope||'');};
$('#clearQuery').onclick=resetLookup;
$('#itemSummary').onclick=e=>{if(e.target.closest('[data-change-item]'))resetLookup();if(e.target.closest('[data-inspect-item]'))changeAction('inspect');};
$('#browseNodes').onclick=e=>{
 if(saving||pending||inspectionPending)return;
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.browseRack&&rackById.has(b.dataset.browseRack)){browse={rack:b.dataset.browseRack,layer:'',place:'',group:''};}
 else if(b.dataset.browseLayer){const r=rackById.get(browse.rack),l=r?.layers.find(x=>x.id===b.dataset.browseLayer);if(!l)return;browse={rack:r.id,layer:l.id,place:l.boxes.length?'':l.id,group:''};}
 else if(b.dataset.browsePlace){const l=layerById.get(browse.layer),place=b.dataset.browsePlace;if(!l||!(place===l.id||l.boxes.includes(place)))return;browse.place=place;browse.group='';}
 else if(b.dataset.browseGroup&&browse.place==='R02-L04'&&(ToolGroups.valid(b.dataset.browseGroup)||b.dataset.browseGroup==='__other__'))browse.group=b.dataset.browseGroup;
 else return;query.value='';renderSearch();
};
$('#browseBack').onclick=()=>{
 if(saving||pending||inspectionPending)return;
 const l=layerById.get(browse.layer);
 if(browse.group)browse.group='';
 else if(browse.place&&l?.boxes.length)browse.place='';
 else if(browse.layer){browse.layer='';browse.place='';browse.group='';}
 else browse={rack:'',layer:'',place:'',group:''};
 renderSearch();
};
query.oninput=()=>{
 if(pending||saving||inspectionPending)return;
 if(chosen)clearLookupSelection();
 const code=parseCode(query.value);if(code&&get(code))selectItem(code);else{renderSearch();updateFields();}
};
query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const code=parseCode(query.value);if(code&&get(code))selectItem(code);}};
for(const s of ['#place','#loan','#newMode'])$(s).onchange=()=>updateFields();
$('#refreshPrivate').onclick=async()=>{try{await loadState();await loadPrivate();}catch(e){note(e.message,true);}};
function stopCamera(){clearInterval(scanTimer);scanTimer=0;if(scanStream){scanStream.getTracks().forEach(t=>t.stop());scanStream=null;}$('#camera').srcObject=null;$('#camera').hidden=true;}
function decodeImage(source,w,h){
 const scale=Math.min(1,1100/Math.max(w,h));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0,canvas.width,canvas.height);
 const pix=ctx.getImageData(0,0,canvas.width,canvas.height);return window.jsQR?.(pix.data,pix.width,pix.height,{inversionAttempts:'attemptBoth'})?.data||'';
}
function acceptScan(text){const c=parseCode(text);if(!c){$('#scanHint').textContent='不是本实验室有效物资标签，请重新扫描。';return false;}if(!get(c)){$('#scanHint').textContent='台账未找到编号 '+c+'，请核对标签。';return false;}
 if(!selectItem(c)){ $('#scanHint').textContent='此物资不属于本次操作范围。';return false;}stopCamera();scanDialog.close();note('已识别物资 '+canonicalCode(c)+(canonicalCode(c)!==c?'（原 '+c+'）':'')+'，请核对后提交。');return true;}
$('#scan').onclick=()=>{if(!pending&&!inspectionPending&&!saving){scanDialog.showModal();$('#scanHint').textContent='请选择摄像头扫描，或拍照识别。';}};
$('#closeScan').onclick=()=>scanDialog.close();scanDialog.addEventListener('close',stopCamera);
$('#startCamera').onclick=async()=>{
 stopCamera();try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('当前浏览器不支持直接摄像头扫描');
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});if(!scanDialog.open){stream.getTracks().forEach(t=>t.stop());return;}scanStream=stream;
  const video=$('#camera');video.srcObject=stream;video.hidden=false;await video.play();$('#scanHint').textContent='将物资二维码放入画面，保持稳定。';
  scanTimer=setInterval(()=>{if(!video.videoWidth||!scanDialog.open)return;try{const text=decodeImage(video,video.videoWidth,video.videoHeight);if(text)acceptScan(text);}catch{}},300);
 }catch{stopCamera();$('#scanHint').textContent='无法开启相机，请拍照或选择二维码图片，也可手动搜索。';}
};
$('#scanImage').onchange=async e=>{
 const f=e.target.files?.[0];e.target.value='';if(!f)return;
 if(f.size>20*1024*1024){$('#scanHint').textContent='图片太大，请选择小于20MB的图片。';return;}
 const u=URL.createObjectURL(f);
 try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=u;});const text=decodeImage(img,img.naturalWidth,img.naturalHeight);if(text)acceptScan(text);else $('#scanHint').textContent='未识别到二维码，请拍清楚标签并重试。';}
 catch{$('#scanHint').textContent='图片无法读取，请重试。';}finally{URL.revokeObjectURL(u);}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopCamera();else if(!saving&&!pending&&!inspectionPending)loadState().then(loadPrivate).catch(()=>{});});
window.addEventListener('pagehide',()=>stopCamera());
setInterval(async()=>{if(document.hidden||!session)return;try{const cfg=await api('/api/edit-access');if(session&&session.generation!==cfg.generation){state.editAccess=cfg;clearSession();note('编辑权限已更新，请重新解锁',true);}}catch{}},30000);
$('#due').min=new Date(Date.now()+8*3600000).toISOString().slice(0,10);$('#due').value=new Date(Date.now()+7*86400000+8*3600000).toISOString().slice(0,10);
renderPageView();renderSearch();updateFields();syncLock();loadState().then(()=>{const code=parseCode(new URLSearchParams(location.search).get('item'));if(code&&get(code))selectItem(code);}).catch(e=>{$('#connection').textContent='云端连接失败';note(e?.network?e.message:'无法连接云端，刷新后重试。',true);});

/* This is a separate, read-only view. Its physical selection and filters are
 * never used by the transaction form unless the visitor explicitly chooses
 * an existing item to replenish. It shares the exact same rack projection. */
function queryPhysical(id){
 if(pickerBusy()||!locSet.has(id))return;
 stockBrowse.place=id;stockBrowse.category='';stockBrowse.group='';
 renderInventoryQuery();
}
function queryRows(){
 const place=stockBrowse.place,q=$('#stockQuery').value.trim().normalize('NFKC').toLowerCase(),code=parseCode($('#stockQuery').value);
 if(!place&&!q)return [];
 return state.items.filter(i=>!i.archivedAt&&(!place||atPlace(i,place).length>0)&&(!q||i.code===canonicalCode(code)||[i.code,...oldCodes(i.code),i.name,i.spec,i.category,ToolGroups.key(i)?ToolGroups.label(ToolGroups.key(i)):'',...i.positions.flatMap(p=>[p.place,modelPlace(p.place)])].join(' ').normalize('NFKC').toLowerCase().includes(q)));
}
function queryBalance(i){
 const positions=stockBrowse.place?atPlace(i,stockBrowse.place):i.positions;
 return ['ready','hold','away'].map(key=>positions.reduce((n,p)=>n+Number(p[key]||0),0));
}
function queryFilterButton(kind,key,label,n,selected){
 return '<button type="button" class="query-chip" data-query-'+kind+'="'+esc(key)+'" aria-pressed="'+selected+'"><strong>'+esc(label)+'</strong><small>'+n+' 项</small></button>';
}
function renderInventoryQuery(){
 const r=frontById.get(stockBrowse.rack),q=$('#stockQuery').value.trim(),place=stockBrowse.place,hasScope=!!(q||place);
 $('#queryRacks').hidden=!!r;$('#queryFront').hidden=!r;$('#queryRackBack').hidden=!r;
 $('#queryPlaceLabel').textContent=place?'当前库位：'+place+(place==='R02-L04'?' · 洞洞板 / 置物平台':''):r?'请选择箱位、洞洞板或层位':'选择一个货架';
 if(!r)$('#queryRacks').innerHTML=racks.map(x=>'<button type="button" class="picker-card" data-query-rack="'+esc(x.id)+'"><b>'+esc(x.name)+'</b><small>'+esc(x.id)+' · '+x.layers.length+'层</small><span>查看正面图 ›</span></button>').join('');
 else{
  $('#queryRackTitle').textContent=(rackById.get(r.id)?.name||r.id)+' · '+r.id+'　'+r.w+'×'+r.h+' mm（正面）';
  $('#queryDiagram').innerHTML=rackSvg(r,stockBrowse);
  $('#queryZoom').innerHTML='<button type="button" data-query-zoom="" aria-pressed="'+(!stockBrowse.zoom)+'">整架</button>'+r.layers.slice().reverse().map(l=>'<button type="button" data-query-zoom="'+esc(l.id)+'" aria-pressed="'+(stockBrowse.zoom===l.id)+'">'+esc(r.id==='P01'?l.name:l.id.slice(-3))+'</button>').join('');
  const layer=r.layers.find(l=>l.id===stockBrowse.zoom);
  // An explicit 44px control remains available for every region in a zoomed layer.
  $('#queryChoices').innerHTML=layer?[layer.id,...r.boxes.filter(b=>b.layer===layer.id).map(b=>b.id)].map(id=>'<button type="button" data-query-place="'+esc(id)+'" aria-pressed="'+(place===id)+'">'+esc(id===layer.id?(id==='R02-L04'?'洞洞板 / 置物平台':'本层直接存放'):id.slice(-3))+'</button>').join(''):'';
 }
 $('#queryResults').hidden=!hasScope;$('#queryAllPlaces').hidden=!place;
 if(!hasScope)return;
 const rows=queryRows(),cats=[...new Set(rows.map(i=>i.category))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
 if(stockBrowse.category&&!cats.includes(stockBrowse.category)){stockBrowse.category='';stockBrowse.group='';}
 const groupRows=rows.filter(i=>i.category==='工具'),groups=ToolGroups.groups(groupRows);
 if(stockBrowse.category!=='工具'||!groups.some(g=>g.id===stockBrowse.group))stockBrowse.group='';
 let chips=queryFilterButton('category','','全部分类',rows.length,!stockBrowse.category);
 chips+=cats.map(c=>queryFilterButton('category',c,c,rows.filter(i=>i.category===c).length,stockBrowse.category===c)).join('');
 if(stockBrowse.category==='工具'){
  chips+='<div class="query-subcats"><span>工具子类</span>'+queryFilterButton('group','','全部工具',groupRows.length,!stockBrowse.group)+groups.map(g=>queryFilterButton('group',g.id,g.name,g.items.length,stockBrowse.group===g.id)).join('')+'</div>';
 }
 $('#queryCategories').hidden=!rows.length;$('#queryCategories').innerHTML=chips;
 const filtered=rows.filter(i=>(!stockBrowse.category||i.category===stockBrowse.category)&&(!stockBrowse.group||ToolGroups.key(i)===stockBrowse.group));
 $('#queryResultTitle').textContent=(place?place+' · 本库位': '全库搜索')+' · '+(state.initialized?filtered.length+' 项':'等待同步');
 $('#queryItems').innerHTML=filtered.length?filtered.map(i=>{
  const [ready,hold,away]=queryBalance(i),group=ToolGroups.key(i),locations=place?'':[...new Set(i.positions.map(p=>modelPlace(p.place)||p.place))].join(' / ');
  return '<article class="query-item"><div class="query-item-heading"><strong>'+esc(i.name)+'</strong><span>'+esc(i.category)+(group?' / '+esc(ToolGroups.label(group)):'')+'</span></div><p class="subline">'+esc(i.code)+' · '+esc(i.spec||'无规格')+' · '+esc(i.mode)+(locations?' · '+esc(locations):'')+'</p><div class="query-item-balances"><span>可用 <b>'+ready+'</b></span><span>待检 <b>'+hold+'</b></span><span>外借 <b>'+away+'</b></span><span>总计 <b>'+(ready+hold+away)+'</b> '+esc(i.unit)+'</span></div>'+(ToolInspection.eligible(i)?ToolInspection.deadline(ToolInspection.get(state,i.code),state.inspectionToday,true):'')+'<button type="button" class="browse-return query-replenish" data-query-replenish="'+esc(i.code)+'">补充此物资库存</button></article>';
 }).join(''):'<p class="browse-empty">'+(!state.initialized?'云端数据尚未同步，请稍后刷新。':q?'未找到匹配物资。':place?'此库位暂无物资。':'未找到物资。')+'</p>';
}
$('#queryRacks').onclick=e=>{const x=e.target.closest('[data-query-rack]');if(x&&frontById.has(x.dataset.queryRack)&&!pickerBusy()){stockBrowse={rack:x.dataset.queryRack,zoom:'',place:'',category:'',group:''};renderInventoryQuery();}};
$('#queryRackBack').onclick=()=>{if(!pickerBusy()){stockBrowse={rack:'',zoom:'',place:'',category:'',group:''};renderInventoryQuery();}};
$('#queryDiagram').onclick=e=>{const x=e.target.closest('[data-pick-place]');if(x)queryPhysical(x.dataset.pickPlace);};
$('#queryDiagram').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){const x=e.target.closest('[data-pick-place]');if(x){e.preventDefault();queryPhysical(x.dataset.pickPlace);}}};
$('#queryChoices').onclick=e=>{const x=e.target.closest('[data-query-place]');if(x)queryPhysical(x.dataset.queryPlace);};
$('#queryZoom').onclick=e=>{const x=e.target.closest('[data-query-zoom]');if(x&&!pickerBusy()){stockBrowse.zoom=x.dataset.queryZoom;renderInventoryQuery();}};
$('#queryAllPlaces').onclick=()=>{stockBrowse.place='';stockBrowse.category='';stockBrowse.group='';renderInventoryQuery();};
$('#queryCategories').onclick=e=>{
 const c=e.target.closest('[data-query-category]'),g=e.target.closest('[data-query-group]');
 if(c){stockBrowse.category=c.dataset.queryCategory;stockBrowse.group='';}
 else if(g)stockBrowse.group=g.dataset.queryGroup;else return;
 renderInventoryQuery();
};
$('#stockQuery').oninput=()=>{stockBrowse.category='';stockBrowse.group='';renderInventoryQuery();};
$('#stockQueryClear').onclick=()=>{$('#stockQuery').value='';stockBrowse.category='';stockBrowse.group='';renderInventoryQuery();};
$('#queryRefresh').onclick=async()=>{const b=$('#queryRefresh');if(b.disabled)return;b.disabled=true;$('#queryNotice').textContent='正在同步…';try{await loadState();$('#queryNotice').textContent='已同步最新物资。';}catch(e){$('#queryNotice').textContent=e.message;}finally{b.disabled=false;}};
$('#queryItems').onclick=e=>{const b=e.target.closest('[data-query-replenish]');if(!b||pickerBusy())return;const i=get(b.dataset.queryReplenish),place=stockBrowse.place;if(!i)return;changeAction('in');if(selectItem(i.code,place))note('已选择原编号，请核对库位及数量后确认入库。');};
