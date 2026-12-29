// Select a single transport before login or any mutation. A network-only
// failure of a safe GET may fall back to the same cloud service in its own
// origin. Never replay a POST, auth rejection, or already submitted operation.
'use strict';
const lab102CloudOrigin=window.LAB102_DEPLOYMENT.inventoryOrigin;
const lab102Wire='lab102-register-v1';
const lab102Random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
let lab102Transport=null,lab102Selecting=null,lab102Bridge=null,lab102BridgeOpening=null,lab102Posted=false;
const lab102NetworkError=()=>Object.assign(Error('云端连接失败；当前网络下验证需要挂 VPN 后重试。'),{status:503,network:true});
async function lab102Direct(path,options,timeout=12000){
 const controller=typeof AbortController==='function'&&options.method==='GET'?new AbortController():null;
 let timer=0;
 try{
  const request=fetch(lab102CloudOrigin+path,{...options,mode:'cors',credentials:'omit',...(controller?{signal:controller.signal}:{})});
  const limit=options.method==='GET'?timeout:75000;
  return await Promise.race([request,new Promise((_,reject)=>{timer=setTimeout(()=>{controller?.abort();reject(lab102NetworkError());},limit);})]);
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
function itemResult(i,place=''){
 const positions=place?atPlace(i,place):i.positions,ready=positions.reduce((n,p)=>n+Number(p.ready||0),0),hold=positions.reduce((n,p)=>n+Number(p.hold||0),0),away=positions.reduce((n,p)=>n+Number(p.away||0),0);
 const location=place?'':([...new Set(positions.map(p=>modelPlace(p.place)||String(p.place)))].filter(Boolean).join(' / ')||'未登记库位');
 const details=esc(i.spec||'无规格')+' · '+esc(i.mode)+(ToolGroups.key(i)?' · '+esc(ToolGroups.label(ToolGroups.key(i))):'')+(location?' · '+esc(location):'');
 return '<button type="button" class="search-result" data-code="'+esc(i.code)+'"'+(place?' data-scope="'+esc(place)+'"':'')+'><strong>'+esc(i.name)+' · '+esc(i.code)+'</strong><span class="subline">'+details+'</span><span class="subline result-balance">'+(place?'本位 ':'')+'可用 '+ready+' '+esc(i.unit)+' · 待检 '+hold+' · 外借 '+away+'</span>'+inspectionBadge(i)+'</button>';
}
function clearLookupSelection(){chosen='';$('#place').value='';$('#loan').value='';}
function resetLookup(){if(saving||pending||inspectionPending)return;lastReceipt=null;$('#receiptNext').hidden=true;clearLookupSelection();query.value='';renderSearch();updateFields();}

let state={version:0,items:[],initialized:false,editAccess:{}},stateOwner=null,privateData={loans:[],legacy:[],receipts:[]},action='in',chosen='',newMode=true,session=null,pending=null,saving=false,expiryTimer=0,scanStream=null,scanTimer=0;
const query=$('#query'),form=$('#movementForm'),unlock=$('#unlock'),scanDialog=$('#scanDialog');
let photoJob=null,photoBusy=false,photoOwner='',photoNotice='';
const photoPicker=MaterialPhotos.picker($('#photoPicker'),{onChange:()=>{updatePhotoPanel();syncLock();}});
function updatePhotoPanel(){
 const active=pageView==='movement'&&action==='in',item=get(chosen),owner=newMode?'new':item?.code||'';
 $('#materialPhotoPanel').hidden=!active;
 if(!active)return;
 if(photoOwner!==owner&&!photoJob){photoOwner=owner;if(photoPicker.blob)photoPicker.clear();}
 const current=MaterialPhotos.ref(state,item?.code),old=$('#photoExisting'),signature=JSON.stringify([item?.code,current.photoId]);
 if(old.dataset.signature!==signature){old.dataset.signature=signature;old.innerHTML=item?'<div class="photo-item-heading">'+MaterialPhotos.thumb(current,item.name)+'<div><b>'+esc(item.code)+'</b><small> 同规格物资共用主照片</small></div></div>':'';}
 $('#photoStatus').textContent=photoJob?'待处理照片 · '+photoJob.code+'。'+photoNotice:photoNotice;
 $('#photoOnly').hidden=!item||!photoPicker.blob||!!photoJob;
 $('#photoDelete').hidden=!item||!current.photoId||!!photoJob;
 $('#photoRetry').hidden=!photoJob;
 photoPicker.disable(photoBusy||saving||!!pending||!!photoJob);for(const k of ['#photoOnly','#photoDelete','#photoRetry'])$(k).disabled=photoBusy||saving||photoPicker.busy;
}
async function runPhotoJob(){
 if(photoBusy||!photoJob)return false;
 if(!isEditor()){openUnlock();return false;}
 const job=photoJob;photoBusy=true;photoNotice='正在保存照片…';updatePhotoPanel();syncLock();
 try{
  const r=await api('/api/photo',await MaterialPhotos.payload(job),auth());
  if(photoJob!==job)return false;
  state.photoRefs={...(state.photoRefs||{}),[r.code]:r.photo};
  photoJob=null;photoNotice=job.action==='delete'?'照片已删除。':'照片已保存，可在查询中查看。';photoOwner=chosen;photoPicker.clear();
  try{await loadState();}catch{}
  return true;
 }catch(e){
  if(e.status===403)clearSession();
  if([400,404,409,413,415].includes(e.status)){photoJob=null;photoNotice=e.message+'。可重新选择照片；不要重复登记库存。';try{await loadState();}catch{}}
  else photoNotice='暂未确认照片保存结果，请核对／重试照片，不要重复入库。'+(e.message?' '+e.message:'');
  return false;
 }finally{photoBusy=false;updatePhotoPanel();syncLock();}
}
$('#photoOnly').onclick=()=>{if(photoJob||photoBusy||!get(chosen)||!photoPicker.blob)return;if(!isEditor()){requestEditor();return;}photoJob=MaterialPhotos.makeJob(chosen,MaterialPhotos.ref(state,chosen).version,photoPicker.blob);runPhotoJob();};
$('#photoDelete').onclick=()=>{if(photoJob||photoBusy||!get(chosen))return;if(!isEditor()){requestEditor();return;}if(!confirm('删除该物资的主照片？库存和二维码不变。'))return;photoJob=MaterialPhotos.makeJob(chosen,MaterialPhotos.ref(state,chosen).version,null);runPhotoJob();};
$('#photoRetry').onclick=()=>runPhotoJob();

const emptyBrowse=()=>({rack:'',place:'',category:'',group:'',exactCode:'',outKind:'consumable'});
let pageView='movement',stockBrowse=emptyBrowse(),borrowScope='',outScope='',selectedReturn=null,returnPickerExpanded=false,privateReady=false,privateLoading=false,privateEpoch=0;
const browseMemory={query:{state:emptyBrowse(),q:''},'borrow-picker':{state:emptyBrowse(),q:''},'out-picker':{state:emptyBrowse(),q:''}};
const isBrowsePage=()=>pageView==='query'||pageView==='borrow-picker'||pageView==='out-picker';
const isBorrowPicker=()=>pageView==='borrow-picker';
const isOutPicker=()=>pageView==='out-picker';
const selectedSourceScope=()=>action==='borrow'?borrowScope:action==='out'?outScope:'';
const outwardKindMatches=i=>stockBrowse.outKind==='transfer'?i.mode!=='消耗领用':i.mode==='消耗领用';
function rememberBrowse(){if(isBrowsePage())browseMemory[pageView]={state:{...stockBrowse},q:$('#stockQuery').value};}
function openBrowse(kind){
 lastReceipt=null;rememberBrowse();pageView=kind;
 stockBrowse={...browseMemory[kind].state};$('#stockQuery').value=browseMemory[kind].q;
 if(kind==='borrow-picker')action='borrow';else if(kind==='out-picker')action='out';
 $('#queryNotice').textContent='';renderPageView();syncLock();
}
function openReturnList(refresh=true){
 if(pickerBusy())return;lastReceipt=null;
 rememberBrowse();pageView='return-list';action='return';newMode=false;$('#returnStatus').textContent='';
 renderPageView();syncLock();
 if(refresh&&isEditor())loadPrivate();
}
function renderPageView(){
 const browser=isBrowsePage(),returns=pageView==='return-list',readOnly=pageView!=='movement';
 form.hidden=readOnly;$('#inventoryQuery').hidden=!browser;$('#returnListPanel').hidden=!returns;
 $('#actions').querySelectorAll('[data-action]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.action===(pageView==='query'?'query':pageView==='borrow-picker'?'borrow':pageView==='out-picker'?'out':returns?'return':action))));
 if(browser)renderInventoryQuery();if(returns)renderReturnList();
}
function showInventoryQuery(){if(!pickerBusy())openBrowse('query');}
let lastReceipt=null,lastMovementSync=0,scanContext="itemOrPlace";let pinAttempt=0,pinBusy=false,inspectionPending=null,toolViewKey='',toolDueOpen=false,stateReadEpoch=0,stateAppliedEpoch=0,stateFresh=false,syncBusy=false,scanEpoch=0;
function isEditor(){return !!session&&session.expires>Date.now()/1000&&session.generation===state.editAccess.generation;}
const registrationStateReady=()=>isEditor()&&stateOwner===session&&state.view==='registration'&&stateFresh;
 const inspectionStateReady=()=>registrationStateReady()&&state.inspectionAvailable===true&&Array.isArray(state.inspections);
 function inspectionRecord(i){return inspectionStateReady()&&ToolInspection.eligible(i)?ToolInspection.get(state,i.code):null;}
 function inspectionBadge(i){const s=inspectionRecord(i);return s?'<span class="query-inspection-line"><small>周期检查</small>'+ToolInspection.deadline(s,state.inspectionToday,true)+'</span>':'';}
 function auth(){return session?{'X-Edit-Session':session.session,'X-Edit-CSRF':session.csrf}:{};}
async function api(path,body,extra={}){
 const r=await lab102CloudFetch(path,{method:body===undefined?'GET':'POST',cache:'no-store',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}).catch(e=>{if(e?.network||(!(e instanceof TypeError)&&e?.name!=='AbortError'))throw e;throw Object.assign(Error('云端连接失败；当前网络下验证需要挂 VPN 后重试。'),{status:503,network:true});});
 let data;try{data=await r.json();}catch{throw Object.assign(Error('云端响应中断，请重新核对'),{status:r.status||503});}
 if(!r.ok)throw Object.assign(Error(data.error||'操作失败'),{status:r.status});
 return data;
}
function note(msg,error=false){const n=pageView==='return-list'?$('#returnStatus'):isBrowsePage()?$('#queryNotice'):$('#result');n.hidden=false;n.textContent=msg;n.classList.toggle('error',error===true);n.classList.toggle('warning',error==='warning');}
function showSyncState(message){$('#connection').textContent=message;if(message==='云端已同步')lastMovementSync=Date.now();$('#movementSyncTime').textContent=lastMovementSync?'最后同步 '+new Date(lastMovementSync).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'';$('#retrySync').hidden=stateFresh;$('#retrySync').disabled=syncBusy||saving||!!pending||!!inspectionPending;}
function markStateStale(){stateFresh=false;showSyncState(state.initialized?'云端未完全同步 · 请刷新':'云端连接失败');syncLock();renderSearch();if(isBrowsePage())renderInventoryQuery();if(action==='inspect')renderToolPanel(get(chosen));}
const canonicalCode=code=>Object.hasOwn(state.codeAliases||{},code)?state.codeAliases[code]:code;
const oldCodes=code=>Object.keys(state.codeAliases||{}).filter(old=>state.codeAliases[old]===code);
const get=code=>state.items.find(x=>x.code===canonicalCode(code)&&!x.archivedAt);
const isClearedArchive=code=>(state.clearedArchiveCodes||[]).includes(canonicalCode(code));
const sum=(i,key)=>i.positions.reduce((s,p)=>s+Number(p[key]||0),0);
function parseLabel(raw){
 const str=String(raw||'').trim(),id=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
 function place(value){const p=canonicalPlace(String(value||'').trim().toUpperCase());return locSet.has(p)?p:'';}
 if(id.test(str)){const p=place(str);if(p)return {kind:'place',code:p};if(/^(?:R01|R02|P01|P02)-L\d{2}(?:-B\d{2})?$/i.test(str))return null;return {kind:'item',code:str.toUpperCase()};}
 try{
  const u=new URL(str),good=u.protocol==='https:'&&((u.hostname==='xuqixu-fzu.github.io'&&['/102-labspace/','/102-labspace/index.html','/102-labspace/inventory.html'].includes(u.pathname))||((u.origin==='https://lab102-inventory.twiggycat8.chatgpt.site'||u.origin===window.LAB102_DEPLOYMENT.inventoryOrigin)&&u.pathname==='/'));
  if(!good||u.username||u.password||u.port||u.searchParams.get('book')==='draft')return null;
  const items=u.searchParams.getAll('item'),places=u.searchParams.getAll('place');if(items.length+places.length!==1)return null;
  if(places.length){const p=place(places[0]);return p?{kind:'place',code:p}:null;}
  const code=items[0];if(!id.test(code)||place(code)||/^(?:R01|R02|P01|P02)-L\d{2}(?:-B\d{2})?$/i.test(code))return null;return {kind:'item',code:code.toUpperCase()};
 }catch{return null;}
}
function parseCode(raw){const r=parseLabel(raw);return r?.kind==='item'?r.code:'';}
function setOptions(elem,opts,value='',hint='请选择'){
 elem.innerHTML='<option value="">'+esc(hint)+'</option>'+opts.map(o=>'<option value="'+esc(o[0])+'">'+esc(o[1])+'</option>').join('');
 if(opts.some(o=>o[0]===value))elem.value=value;else if(opts.length===1)elem.value=opts[0][0];
}
function syncLock(){
 const yes=isEditor();
 $('#editBadge').textContent=yes?(session.issuer==='dingtalk'?'钉钉已验证':'已解锁'):'只读';
 if(typeof refreshDingButton==='function')refreshDingButton();
 $('#access').textContent=yes?'退出登记':'密码解锁';
 $('#access').disabled=saving;$('#receiptNext').hidden=!lastReceipt||pageView!=='movement';$('#continueReceipt').disabled=saving||!!pending||!!inspectionPending||!!photoJob||!stateFresh;$('#receiptBack').disabled=saving||!!pending||!!inspectionPending||!!photoJob;
 $('#privatePanel').hidden=!yes||pageView!=='movement'||action==='borrow'||action==='return';
 const tool=action==='inspect'?inspectionRecord(get(chosen)):null;
 $('#submit').hidden=action==='inspect'&&(!tool?.enabled||!tool.quantity);
 $('#submit').disabled=!!lastReceipt||photoBusy||photoPicker.busy||!stateFresh||!state.initialized||saving||!!pending||!!inspectionPending||(action==='inspect'&&(!tool?.enabled||!tool.quantity))||(action==='return'&&(!isEditor()||!selectedReturnChoice()))||(action==='borrow'&&(!get(chosen)||get(chosen).mode==='消耗领用'||!$('#place').value||!pickerOptions().length))||(action==='out'&&(!get(chosen)||!$('#place').value||!pickerOptions().some(o=>o.value===$('#place').value)));
 $('#retry').hidden=!pending&&!inspectionPending;$('#retry').textContent=inspectionPending?'核对／重试同一检查':'核对／重试同一单';
 updatePhotoPanel();$('#retry').disabled=saving;$('#retrySync').disabled=syncBusy||saving||!!pending||!!inspectionPending;
}
function clearPrivate(){$('#toolHistory').replaceChildren();privateData={loans:[],legacy:[],receipts:[]};privateReady=false;privateLoading=false;privateEpoch++;$('#receipts').replaceChildren();$('#loan').replaceChildren();$('#loanTip').textContent='';$('#returnRows').replaceChildren();$('#returnLoanSummary').replaceChildren();$('#returnQuery').value='';$('#returnStatus').textContent='';if(pageView==='return-list')renderReturnList();}
function clearSession(){if(session?.issuer==='dingtalk'){$('#person').value='';$('#person').readOnly=false;}session=null;stateOwner=null;stateAppliedEpoch=++stateReadEpoch;for(const k of ['view','inspectionAvailable','inspectionToday','inspections','nextCode','nextCodes','nextToolCodes'])delete state[k];toolDueOpen=false;$('#dueToolList').replaceChildren();if(action==='borrow'||action==='return'){$('#person').value='';$('#note').value='';}$('#toolConfirmed').checked=false;clearTimeout(expiryTimer);clearPrivate();syncLock();renderSearch();updateFields();if(isBrowsePage())renderInventoryQuery();}
async function loadPrivate(){
 if(!isEditor())return false;
 const current=session,epoch=++privateEpoch;privateLoading=true;privateReady=false;
 if(pageView==='return-list')renderReturnList();syncLock();
 try{const info=await api('/api/movement/private',{},auth());if(session!==current||!isEditor()||epoch!==privateEpoch)return false;
  privateData=info;privateReady=true;renderReceipts();if(pageView==='return-list')note('未还借单已同步。');return true;}
 catch(e){if(session!==current||epoch!==privateEpoch)return false;if(e.status===403)clearSession();else{privateData={loans:[],legacy:[],receipts:[]};$('#receipts').textContent='暂未同步最近操作记录，请刷新。';$('#toolHistory').replaceChildren();note(e.message,true);}return false;}
 finally{if(session===current&&epoch===privateEpoch){privateLoading=false;updateFields();if(pageView==='return-list')renderReturnList();syncLock();}}
}
async function loadState(retried=false){
 const epoch=++stateReadEpoch,current=isEditor()?session:null;
 try{
  const next=current?await api('/api/state/private',{view:'registration'},auth()):await api('/api/state');
  if((current&&(session!==current||!isEditor()))||(!current&&isEditor()))return false;
  // A slower old response must not replace newly confirmed stock or identity.
  if(epoch<stateAppliedEpoch)return current?registrationStateReady():stateFresh;
  if(Number(next.version)<Number(state.version)||Number(next.editAccess?.generation||0)<Number(state.editAccess?.generation||0)){
   if(current&&!retried&&session===current)return loadState(true);
   return current?registrationStateReady():stateFresh;
  }
  if(current&&next.view!=='registration')throw Error('登记台账状态尚未同步，请重新刷新');
  stateAppliedEpoch=epoch;state=next;stateOwner=current;stateFresh=!!state.initialized;
  if(chosen&&canonicalCode(chosen)!==chosen){chosen=canonicalCode(chosen);query.value=chosen;}if(selectedReturn)selectedReturn.code=canonicalCode(selectedReturn.code);syncNewCategories();
  if(session&&!isEditor())clearSession();
  showSyncState(state.initialized?'云端已同步':'台账正在初始化');$('#version').textContent='云端版本 '+state.version;
  if(chosen&&(!get(chosen)||(action==='inspect'&&!ToolInspection.eligible(get(chosen))))){chosen='';query.value='';}
  renderSearch();updateFields();syncLock();if(isBrowsePage())renderInventoryQuery();if(pageView==='return-list')renderReturnList();return current?registrationStateReady():stateFresh;
 }catch(e){if(current&&session===current&&e.status===403)clearSession();if(epoch>=stateAppliedEpoch){stateAppliedEpoch=epoch;markStateStale();}throw e;}
}
let deepLinkPending=true;
function restoreInitialLink(){if(!deepLinkPending||!stateFresh)return;deepLinkPending=false;const q=new URLSearchParams(location.search),p=canonicalPlace(String(q.get('place')||'').toUpperCase());if(q.get('action')==='query'||locSet.has(p)){openBrowse('query');if(locSet.has(p)){stockBrowse={...emptyBrowse(),rack:p.slice(0,3),place:p};$('#stockQuery').value='';renderInventoryQuery();}return;}const code=parseCode(q.get('item'));if(code&&get(code)&&pageView==='movement'&&action==='in'&&newMode&&!$('#newName').value.trim())selectItem(code);}
$('#retrySync').onclick=async()=>{if(syncBusy||pickerBusy())return;syncBusy=true;showSyncState('正在重新连接云端…');try{await loadState();restoreInitialLink();const ok=await loadPrivate();if(!isEditor()||ok)note('已重新同步最新台账。');}catch(e){note(e.message,true);}finally{syncBusy=false;syncLock();}};
function renderSearch(){
 const q=query.value.trim().normalize('NFKC').toLowerCase(),code=parseCode(query.value),matches=$('#matches'),head=$('#matchHead');
 matches.replaceChildren();matches.hidden=true;head.hidden=true;$('#clearQuery').hidden=true;
 if(chosen&&query.value===chosen)return;
 if(!q)return;
 head.hidden=false;matches.hidden=false;$('#clearQuery').hidden=false;
 const list=activeItems().filter(i=>i.code===canonicalCode(code)||[i.code,...oldCodes(i.code),i.name,i.spec,i.category,ToolGroups.key(i)?ToolGroups.label(ToolGroups.key(i)):'',...i.positions.flatMap(p=>[p.place,modelPlace(p.place)])].join(' ').normalize('NFKC').toLowerCase().includes(q));
 $('#matchTitle').textContent=state.initialized?'搜索结果 · '+list.length+' 项'+(list.length>30?'（前30项，请细化搜索）':''):'正在等待云端同步';
 matches.innerHTML=list.length?list.slice(0,30).map(i=>itemResult(i)).join(''):'<p class="browse-empty">'+(state.initialized?'未找到匹配物资，请核对编号、名称或库位。':'云端数据尚未同步，请稍后重试。')+'</p>';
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
 const loans=privateData.loans.filter(l=>l.code===code&&l.outstanding>0).map(l=>({...l,legacy:false,label:l.person+' · '+l.source+' · 未还 '+l.outstanding+' · '+l.due}));
 const legacy=privateData.legacy.filter(l=>l.code===code&&l.outstanding>0).map(l=>({...l,id:'legacy:'+l.source,legacy:true,label:'期初待核 · '+l.source+' · 未还 '+l.outstanding}));
 return [...loans,...legacy];
}
function selectedReturnChoice(){return selectedReturn&&isEditor()&&privateReady?loanChoices(selectedReturn.code).find(x=>x.id===selectedReturn.id):null;}
const displaySource=p=>modelPlace(p)||p;
const safeDate=t=>typeof t==='string'&&t?esc(t.slice(0,10)):'—';
function returnLoanMarkup(l,i){
 if(!l)return '<p class="tip">'+(isEditor()&&!privateReady?'未还记录暂未同步，请返回列表刷新。':'此借单已结清或当前身份不可查看，请返回未还列表。')+'</p>';
 return '<div class="txn-summary-title"><strong>'+esc(i?.name||l.code)+' · '+esc(l.code)+'</strong><span class="txn-status">未还 '+esc(l.outstanding)+' '+esc(i?.unit||'件')+'</span></div><dl class="txn-metadata"><div><dt>借单</dt><dd>'+esc(l.legacy?'期初外借待核':l.id)+'</dd></div><div><dt>原借用人</dt><dd>'+esc(l.legacy?'待核对':l.person||'—')+'</dd></div><div><dt>来源库位</dt><dd>'+esc(displaySource(l.source))+'</dd></div><div><dt>借出 / 应还日期</dt><dd>'+safeDate(l.at)+' / '+safeDate(l.due)+'</dd></div></dl>';
}
function renderReturnList(){
 const yes=isEditor(),root=$('#returnRows');$('#returnAccess').hidden=yes;$('#returnFilter').hidden=!yes;$('#returnRefresh').disabled=!yes||privateLoading||pickerBusy();
 $('#returnListHint').textContent=!yes?'请先验证身份。未归还记录不对未授权设备公开。':session?.issuer==='dingtalk'?'显示当前钉钉账号的未归还借单；仅可归还授权记录。':'显示原密码授权范围内的全部未结借单及期初外借待核。';
 if(!yes){root.replaceChildren();return;}
 if(!privateReady){root.innerHTML='<p class="browse-empty">'+(privateLoading?'正在读取未归还记录…':'暂未同步未归还记录，请刷新。')+'</p>';return;}
 const q=$('#returnQuery').value.trim().normalize('NFKC').toLowerCase(),today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),code=parseCode($('#returnQuery').value);
 const list=[...privateData.loans.filter(l=>l.outstanding>0).map(l=>({...l,legacy:false})),...privateData.legacy.filter(l=>l.outstanding>0).map(l=>({...l,id:'legacy:'+l.source,legacy:true}))];
 list.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||String(a.id).localeCompare(String(b.id)));
 const rows=list.filter(l=>{const i=get(l.code);return !q||canonicalCode(code)===l.code||[l.id,l.code,i?.name,i?.spec,l.person,l.source,displaySource(l.source)].join(' ').normalize('NFKC').toLowerCase().includes(q)});
 root.innerHTML='<div class="return-list-count">未结借单 <strong>'+rows.length+'</strong> 项'+(q?' / 共 '+list.length+' 项':'')+'</div>'+(rows.length?rows.map(l=>{
  const i=get(l.code),overdue=!l.legacy&&l.due&&l.due<today;
  return '<article class="txn-list-row"><div class="txn-row-main"><div class="txn-row-title"><strong>'+esc(i?.name||l.code)+'</strong><span class="txn-badge '+(overdue?'overdue':'')+'">'+esc(l.legacy?'期初待核':overdue?'已逾期':'未归还')+'</span></div><small>'+esc(l.code)+' · '+esc(i?.spec||'—')+'</small><div class="txn-row-meta"><span>未还 <b>'+esc(l.outstanding)+' '+esc(i?.unit||'件')+'</b></span><span>原库位 '+esc(displaySource(l.source))+'</span><span>借用人 '+esc(l.legacy?'待核对':l.person||'—')+'</span><span>应还 '+safeDate(l.due)+'</span></div><small>借单 '+esc(l.legacy?'期初外借待核':l.id)+' · 借出 '+safeDate(l.at)+'</small></div><button type="button" class="primary txn-row-action" data-return-code="'+esc(l.code)+'" data-return-loan="'+esc(l.id)+'" '+(i&&!privateLoading?'':'disabled')+'>归还</button></article>';
 }).join(''):'<p class="browse-empty">'+(q?'没有匹配的未归还记录。':'当前没有未归还的物资。')+'</p>');
}
const dueDialog=$('#dueDialog');
let dueCalendarYear=0,dueCalendarMonth=0;
const dueToday=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const dueISO=(year,month,day)=>String(year).padStart(4,'0')+'-'+String(month+1).padStart(2,'0')+'-'+String(day).padStart(2,'0');
function validDueDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value&&value>=dueToday();}
function syncDueDisplay(){const value=$('#due').value;$('#dueVisual').textContent=value||'请选择日期';$('#dueControl').classList.toggle('date-empty',!value);$('#dueControl').setAttribute('aria-label','预计归还日期（必填）：'+(value||'请选择日期'));}
function renderDueCalendar(){
 const today=dueToday(),year=dueCalendarYear,month=dueCalendarMonth,selected=$('#due').value;
 const first=new Date(Date.UTC(year,month,1)),leading=(first.getUTCDay()+6)%7,days=new Date(Date.UTC(year,month+1,0)).getUTCDate();
 $('#dueMonthTitle').textContent=year+'年'+(month+1)+'月';$('#duePrev').disabled=dueISO(year,month,1).slice(0,7)<=today.slice(0,7);$('#dueNext').disabled=year===9999&&month===11;
 let html='<span class="calendar-blank" aria-hidden="true"></span>'.repeat(leading);
 for(let day=1;day<=days;day++){const date=dueISO(year,month,day);html+='<button type="button" class="calendar-day'+(date===today?' today':'')+'" data-due-date="'+date+'" aria-label="'+date+(date===today?' 今天':'')+'" aria-pressed="'+(date===selected)+'" '+(date<today?'disabled':'')+'>'+day+'</button>';}
 $('#dueDays').innerHTML=html;
}
function openDueCalendar(){if(pageView!=='movement'||action!=='borrow'||pickerBusy()||dueDialog.open)return;
 const reference=validDueDate($('#due').value)?$('#due').value:dueToday();dueCalendarYear=Number(reference.slice(0,4));dueCalendarMonth=Number(reference.slice(5,7))-1;renderDueCalendar();dueDialog.showModal();$('#dueControl').setAttribute('aria-expanded','true');
 const focus=$('#dueDays [aria-pressed="true"]:not(:disabled)')||$('#dueDays button:not(:disabled)');focus?.focus();
}
function shiftDueCalendar(delta){const next=new Date(Date.UTC(dueCalendarYear,dueCalendarMonth+delta,1));if(next.getUTCFullYear()>9999||dueISO(next.getUTCFullYear(),next.getUTCMonth(),1).slice(0,7)<dueToday().slice(0,7))return;dueCalendarYear=next.getUTCFullYear();dueCalendarMonth=next.getUTCMonth();renderDueCalendar();}
function closeDueCalendar(){$('#dueControl').setAttribute('aria-expanded','false');if(dueDialog.open)dueDialog.close();}
$('#dueControl').onclick=openDueCalendar;
$('#dueClose').onclick=closeDueCalendar;$('#duePrev').onclick=()=>shiftDueCalendar(-1);$('#dueNext').onclick=()=>shiftDueCalendar(1);
$('#dueDays').onclick=e=>{const button=e.target.closest('[data-due-date]');if(!button||button.disabled||!validDueDate(button.dataset.dueDate))return;$('#due').value=button.dataset.dueDate;syncDueDisplay();closeDueCalendar();};
dueDialog.addEventListener('close',()=>{if(dueDialog.open)return;$('#dueControl').setAttribute('aria-expanded','false');if(pageView==='movement'&&action==='borrow')$('#dueControl').focus();});
function resetTxnFields(){ $('#quantity').value='1';$('#note').value='';$('#condition').value='完好';$('#due').value=new Date(Date.now()+7*86400000+8*3600000).toISOString().slice(0,10);syncDueDisplay();if(!isEditor()||session?.issuer!=='dingtalk')$('#person').value='';$('#result').hidden=true;}
function openBorrowForm(code,scope=''){
 if(pickerBusy())return;
 const i=get(code);if(!i||i.mode==='消耗领用'||!(scope?atPlace(i,scope):i.positions).some(p=>p.ready>0))return;
 lastReceipt=null;rememberBrowse();pageView='movement';action='borrow';newMode=false;borrowScope=locSet.has(scope)?scope:'';outScope='';selectedReturn=null;clearLookupSelection();resetTxnFields();query.value='';
 renderPageView();selectItem(i.code,borrowScope);syncLock();form.scrollIntoView({block:'start',behavior:'smooth'});
}
function openOutForm(code,scope=''){
 if(pickerBusy()||!isOutPicker())return;
 const i=get(code);if(!i||!outwardKindMatches(i)||!(scope?atPlace(i,scope):i.positions).some(p=>p.ready>0))return;
 lastReceipt=null;rememberBrowse();pageView='movement';action='out';newMode=false;outScope=locSet.has(scope)?scope:'';borrowScope='';selectedReturn=null;clearLookupSelection();resetTxnFields();query.value='';
 // Selected physical source constrains the actual debit. Global search/QR
 // can choose from the real ready source positions in the form.
 renderPageView();selectItem(i.code,outScope);syncLock();form.scrollIntoView({block:'start',behavior:'smooth'});
}
function openReturnForm(code,id){
 if(pickerBusy()||privateLoading||!privateReady||!isEditor())return;
 const i=get(code),l=loanChoices(code).find(x=>x.id===id);if(!i||!l)return;
 lastReceipt=null;pageView='movement';action='return';newMode=false;borrowScope='';outScope='';selectedReturn={code:i.code,id:l.id};returnPickerExpanded=false;
 clearLookupSelection();resetTxnFields();chosen=i.code;query.value=i.code;
 renderPageView();renderSearch();updateFields(modelPlace(l.source)||l.source);syncLock();form.scrollIntoView({block:'start',behavior:'smooth'});
}
$('#returnRows').onclick=e=>{const b=e.target.closest('[data-return-loan]');if(b)openReturnForm(b.dataset.returnCode,b.dataset.returnLoan);};
$('#returnQuery').oninput=()=>renderReturnList();
$('#returnClear').onclick=()=>{$('#returnQuery').value='';renderReturnList();};
$('#returnRefresh').onclick=async()=>{if(!isEditor()||privateLoading||pickerBusy())return;$('#returnStatus').textContent='正在刷新…';try{await loadState();await loadPrivate();}catch(e){$('#returnStatus').textContent=e.message;}};
$('#returnUnlock').onclick=()=>{if(typeof requestEditor==='function')requestEditor();else openUnlock();};
$('#backTxnList').onclick=()=>{if(pickerBusy())return;if(action==='borrow')openBrowse('borrow-picker');else if(action==='out')openBrowse('out-picker');else if(action==='return')openReturnList();};
$('#toggleReturnPlace').onclick=()=>{if(pickerBusy())return;returnPickerExpanded=!returnPickerExpanded;$('#placePicker').hidden=!returnPickerExpanded;$('#toggleReturnPlace').textContent=returnPickerExpanded?'收起图形化库位':'图形化选择归还库位';};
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
let lastNewCategory='',autoToolMode=false,previousMode='按量借还';
function defaultToolMode(){
 const category=$('#newCategory').value==='__new_category__'?$('#newCustomCategory').value.trim():$('#newCategory').value;
 if(action==='in'&&newMode&&category==='工具'&&lastNewCategory!=='工具'){previousMode=$('#newMode').value;$('#newMode').value='逐件借还';autoToolMode=true;}
 else if(category!=='工具'&&lastNewCategory==='工具'&&autoToolMode){$('#newMode').value=previousMode;autoToolMode=false;}
 lastNewCategory=category;
}
$('#newMode').addEventListener('input',()=>{autoToolMode=false;});$('#newMode').addEventListener('change',()=>{autoToolMode=false;});
for(const id of ['newCategory','newCustomCategory']){$('#'+id).addEventListener('input',defaultToolMode);$('#'+id).addEventListener('change',defaultToolMode);}
for(const id of ['newName','newSpec','newUnit','newCategory','newCustomCategory','newMode','newToolGroup']){$('#'+id).addEventListener('input',refreshNewIdentity);$('#'+id).addEventListener('change',refreshNewIdentity);}

// Exact physical destination selector. The display never changes the stored
// source; a retired alias with multiple rows requires a deliberate choice.
const frontById=new Map((window.LAB102_FRONTS||[]).map(r=>[r.id,r]));
let picker={rack:'',lastValue:'',ambiguous:''};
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
 if(options.length>1){picker.ambiguous=id;renderPlacePicker();return;}
 if(!options.length&&(action==='out'||action==='borrow'))$('#pickerHint').textContent='此库位没有当前物资的可用库存，请点选有库存的来源。';
}
function chooseExactPlace(place){
 if(pickerBusy()||!pickerOptions().some(o=>o.value===place))return;
 picker.ambiguous='';$('#place').value=place;updateFields(place);
}
function rackSvg(r,view=null){
 return RackFrontUI.render(r,{place:view?view.place:modelPlace($('#place').value),prefix:(view?'query-':'picker-')+r.id,available:view?id=>locSet.has(id):id=>optionsForPhysical(id).length>0});
}
function renderPlacePicker(){
 const elem=$('#place'),current=elem.value,canonical=modelPlace(current);
 if(current!==picker.lastValue){picker.lastValue=current;if(canonical&&frontById.has(canonical.slice(0,3))){const next=canonical.slice(0,3);if(picker.rack!==next){picker.rack=next;picker.ambiguous='';}}}
 $('#chosenPlaceLabel').textContent=current?'当前库位：'+(canonical&&current!==canonical?canonical+'（原 '+current+'）':current):'尚未选择库位';
 const root=$('#pickerRacks'),front=$('#pickerFront'),r=frontById.get(picker.rack);
 root.hidden=!!r;front.hidden=!r;$('#pickerBack').hidden=!r;
 if(!r){root.innerHTML=racks.map(x=>{const count=x.layers.flatMap(l=>[l.id,...l.boxes]).filter(p=>optionsForPhysical(p).length>0).length;return '<button type="button" class="picker-card" data-picker-rack="'+esc(x.id)+'"><b>'+esc(x.name)+'</b><small>'+esc(x.id)+' · '+x.layers.length+'层</small><span>'+count+'个可选库位 ›</span></button>';}).join('');return;}
 $('#pickerRackTitle').textContent=(rackById.get(r.id)?.name||r.id)+' · '+r.id+'　'+r.w+'×'+r.h+' mm（正面）';
 $('#rackDiagram').innerHTML=rackSvg(r);
 if(picker.ambiguous&&!optionsForPhysical(picker.ambiguous).length)picker.ambiguous='';
 $('#pickerHint').textContent=picker.ambiguous?'该区域有多个历史库存来源，请在下方选准确来源。':'直接点击图中的箱体、层标签或洞洞板。灰色位置无可选来源。';
 const amb=picker.ambiguous;
 let choices='';
 if(amb){choices='<p class="tip">请选择准确的历史来源：</p>'+optionsForPhysical(amb).map(o=>'<button type="button" data-exact-place="'+esc(o.value)+'">'+esc(o.textContent)+'</button>').join('');}
 $('#pickerChoices').innerHTML=choices;$('#pickerChoices').hidden=!choices;
}
$('#pickerRacks').onclick=e=>{const b=e.target.closest('[data-picker-rack]');if(b&&frontById.has(b.dataset.pickerRack)&&!pickerBusy()){picker.rack=b.dataset.pickerRack;picker.ambiguous='';renderPlacePicker();}};
$('#pickerBack').onclick=()=>{if(!pickerBusy()){picker.rack='';picker.ambiguous='';renderPlacePicker();}};
$('#rackDiagram').onclick=e=>{const hit=e.target.closest('[data-pick-place]');if(hit)selectPhysical(hit.dataset.pickPlace);};
$('#rackDiagram').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){const hit=e.target.closest('[data-pick-place]');if(hit){e.preventDefault();selectPhysical(hit.dataset.pickPlace);}}};
$('#pickerChoices').onclick=e=>{const b=e.target.closest('button');if(b){if(b.dataset.exactPlace)chooseExactPlace(b.dataset.exactPlace);else if(b.dataset.pickPlace)selectPhysical(b.dataset.pickPlace);}};

function updateFields(preferredPlace=''){
 const i=get(chosen),isNew=action==='in'&&newMode,oldPlace=preferredPlace||$('#place').value,oldLoan=$('#loan').value;
 $('#formTitle').textContent=isNew?'新增物资建档':action==='in'?'补充已有库存':'物资'+actions[action];$('#newToggle').hidden=action!=='in';$('#newToggle').textContent=isNew?'补充已有库存 / 扫码':'新增物资建档';
 $('#newBlock').hidden=!isNew;$('#searchArea').hidden=isNew||action==='borrow'||action==='return'||action==='out';$('#backTxnList').hidden=!['borrow','return','out'].includes(action);$('#backTxnList').textContent=action==='return'?'返回未还列表':action==='out'?'返回出库物资':'返回可借物资';refreshNewIdentity();
 $('#itemSummary').hidden=!i||isNew;
 if(i&&!isNew)$('#itemSummary').innerHTML='<div class="selected-item-head"><strong>'+esc(i.name)+' · '+esc(i.code)+'</strong><button type="button" class="browse-return" data-change-item>更换物资</button></div><p class="subline">'+esc(i.spec||'—')+' · '+esc(i.mode)+(ToolGroups.key(i)?' · '+esc(ToolGroups.label(ToolGroups.key(i))):'')+'</p><div class="balance"><span>合计可用 '+sum(i,'ready')+'</span><span>待检 '+sum(i,'hold')+'</span><span>外借 '+sum(i,'away')+'</span></div>'+(ToolInspection.eligible(i)&&action!=='inspect'?'<div class="inspection-item-link">'+inspectionBadge(i)+'<button type="button" class="browse-return" data-inspect-item>工具检查</button></div>':'');
 const isReturn=action==='return',isBorrow=action==='borrow',isOut=action==='out',isInspect=action==='inspect';
 $('#movementForm').classList.toggle('transaction-detail',isReturn||isBorrow||isOut);
 if(isReturn||isBorrow||isOut){const change=$('#itemSummary [data-change-item]');if(change)change.hidden=true;const inspect=$('#itemSummary .inspection-item-link');if(inspect)inspect.hidden=true;}
 $('#itemSummary').hidden=isReturn||!i||isNew;
 if((isBorrow||isOut)&&i){
  const scope=selectedSourceScope(),scoped=!!(scope||oldPlace),rows=scope?atPlace(i,scope):oldPlace?i.positions.filter(p=>p.place===oldPlace):i.positions;
  const amount=k=>rows.reduce((n,p)=>n+Number(p[k]||0),0);
  $('#itemSummary').innerHTML='<div class="selected-item-head"><strong>'+esc(i.name)+' · '+esc(i.code)+'</strong></div><p class="subline">'+esc(i.spec||'—')+' · '+esc(i.mode)+(scope?' · '+esc(scope):'')+'</p><div class="balance"><span>'+(scoped?'本位':'合计')+(isOut?'可出 ':'可借 ')+amount('ready')+' '+esc(i.unit)+'</span><span>待检 '+amount('hold')+'</span><span>外借 '+amount('away')+'</span></div>';
 }
 $('#formTitle').textContent=isBorrow?'借取登记':isReturn?'归还登记':isOut?'出库登记':$('#formTitle').textContent;
 $('#stockMovementFields').hidden=isInspect;$('#place').required=!isInspect;$('#quantity').required=!isInspect;$('#place').disabled=isInspect;$('#quantity').disabled=isInspect;$('#loan').disabled=!isReturn;$('#condition').disabled=!isReturn;$('#dueControl').disabled=!isBorrow;
 $('#personLabel').hidden=isInspect&&!i;$('#noteLabel').hidden=isInspect&&!i;$('#person').required=!isInspect||!!i;
 $('#toolInspectionPanel').hidden=!isInspect;
 $('#loanBlock').hidden=!isReturn;$('#conditionBlock').hidden=!isReturn;$('#dueBlock').hidden=!isBorrow;$('#loanSelectLabel').hidden=isReturn;$('#returnLoanSummary').hidden=!isReturn;$('#toggleReturnPlace').hidden=!isReturn;$('#placePicker').hidden=isBorrow||(isOut&&!!outScope)||(isReturn&&!returnPickerExpanded);$('#scanPlace').hidden=action!=='in';$('#quantityLabel').childNodes[0].textContent=isReturn?'本次归还数量':isBorrow?'借取数量':isOut?'出库数量':'数量';
 $('#movementQuantityFields').classList.toggle('borrow-fields',isBorrow);$('#movementQuantityFields').classList.toggle('return-fields',isReturn);if(isBorrow)syncDueDisplay();$('#personLabel').childNodes[0].textContent=(isBorrow?'借用人':'登记人')+(isEditor()&&session.issuer==='dingtalk'&&session.person?'（钉钉账号）':'（手动填写）');
 $('#noteLabel').childNodes[0].textContent=isInspect?'检查备注':isReturn?'归还说明':isBorrow?'借取用途 / 使用台架':isOut?'领用用途 / 去向说明':'用途 / 备注';if(isReturn)$('#personLabel').childNodes[0].textContent=isEditor()&&session?.issuer==='dingtalk'&&session.person?'归还人（钉钉账号）':'归还人（手动填写）';
 $('#submit').textContent=isInspect?'确认检查结果':'确认'+actions[action];$('#placeLabel').childNodes[0].textContent=isReturn?'实际归还库位':isBorrow?'借取来源库位':isOut?'出库来源库位':'存放库位（列表选择）';$('#placePicker h3').textContent=isReturn?'图形化选择归还库位':action==='out'||action==='borrow'?'图形化选择来源库位':'图形化选择存放库位';
 $('#toolPendingText').textContent=!isEditor()?'验证登记身份后查看':!inspectionStateReady()?'周期检查信息未同步':'扫码确认 / '+ToolInspection.active(state).length+' 项周期待检';
 if(isInspect){
  $('#personLabel').childNodes[0].textContent=isEditor()&&session?.issuer==='dingtalk'&&session.person?'检查人（钉钉账号）':'检查人（手动填写）';
  $('#note').required=$('#toolResult').value==='issue';$('#note').placeholder=$('#note').required?'异常须填写说明':'可选';
  renderToolPanel(i);syncLock();return;
 }
 $('#toolConfirmed').checked=false;toolViewKey='';$('#toolHistory').replaceChildren();$('#toolInterval').disabled=true;
 const chosenLoan=isReturn?selectedReturnChoice():null;const choices=chosenLoan?[chosenLoan]:[];
 setOptions($('#loan'),choices.map(x=>[x.id,x.label]),chosenLoan?.id||oldLoan,isEditor()?'请选择借单':'先解锁编辑');
 const loan=choices.find(c=>c.id===$('#loan').value);if(isReturn){$('#returnLoanSummary').innerHTML=returnLoanMarkup(loan,i);$('#returnLoanSummary').hidden=false;}
 $('#loanTip').textContent=isReturn?(isEditor()?(loan?'最多可还 '+loan.outstanding+' '+(i?.unit||''):'请选择未结借单'):'解锁后查看借单及期初外借'):'';
 let opts=[];
 if(isNew||action==='in'||isReturn){
  const existing=i?.positions.map(p=>p.place).filter(p=>!retired(p))||[];
  opts=[...new Set([...existing,...locationIds])].map(p=>[p,p]);
  setOptions($('#place'),opts,oldPlace||modelPlace(loan?.source)||loan?.source,'请选择库位');
 }else if(i){
  const scope=selectedSourceScope();opts=i.positions.filter(p=>p.ready>0&&(!scope||modelPlace(p.place)===scope)).map(p=>[p.place,p.place+' · 可用 '+p.ready+' '+i.unit]);
  setOptions($('#place'),opts,oldPlace,'请选择有库存的库位');
 }else setOptions($('#place'),[],oldPlace,'先选择物资');
 let max=null;
 if(i){
  if(isReturn&&loan)max=loan.outstanding;
  else if(action==='out'||action==='borrow')max=i.positions.find(p=>p.place===$('#place').value)?.ready||1;
 }
 if(max===null)$('#quantity').removeAttribute('max');else $('#quantity').max=String(Math.max(1,max));
 $('#quantityHint').textContent=action==='in'?'同规格多件共用一个二维码，填写实际入库件数。':isReturn?'按实际归还件数登记，不得超过借单未还数量。':'按实际件数登记，不得超过所选库位可用数量。';
 $('#note').required=isBorrow||(isReturn&&!!loan&&(loan.legacy||$('#condition').value==='待检'||(!!$('#place').value&&(modelPlace($('#place').value)||$('#place').value)!==(modelPlace(loan.source)||loan.source))))||(action==='out'&&i?.mode!=='消耗领用');
 $('#note').placeholder=isBorrow?'填写使用用途或台架':isReturn?($('#note').required?'请说明异常、异位或期初外借核对原因':'选填；完好原位归还可不填'):$('#note').required?'请填写原因或核对说明':'选填';
 renderPlacePicker();syncLock();
}
function changeAction(a){
 if(pickerBusy())return;lastReceipt=null;$('#receiptNext').hidden=true;$('#result').hidden=true;if(a==='query'){showInventoryQuery();return;}
 if(a==='borrow'){openBrowse('borrow-picker');return;}
 if(a==='out'){openBrowse('out-picker');return;}
 if(a==='return'){openReturnList();return;}
 if(!Object.hasOwn(actions,a))return;
 rememberBrowse();const was=action;pageView='movement';action=a;newMode=a==='in';borrowScope='';outScope='';selectedReturn=null;returnPickerExpanded=false;
 if(newMode){clearLookupSelection();query.value='';}
 if(a==='inspect'&&!ToolInspection.eligible(get(chosen))&&chosen){clearLookupSelection();query.value='';}
 if(was!==a){toolViewKey='';toolDueOpen=false;$('#toolConfirmed').checked=false;$('#toolHistory').replaceChildren();if(was==='inspect'||a==='inspect')$('#note').value='';}
 renderPageView();renderSearch();updateFields();syncLock();
}
function renderToolPanel(i){
 const s=i?inspectionRecord(i):null,key=i?i.code+'|'+(s?.revision??'-')+'|'+(s?.quantity??'-'):'';
 if(key!==toolViewKey){toolViewKey=key;$('#toolConfirmed').checked=false;$('#toolResult').value='pass';$('#toolInterval').value=String(s?.intervalDays||30);$('#toolHistory').replaceChildren();}
 $('#toolInspectIntro').hidden=!!i;$('#showDueTools').textContent=!isEditor()?'验证后查看周期待检工具':inspectionStateReady()?'查看周期待检工具（'+ToolInspection.active(state).length+'）':'周期检查信息未同步';$('#dueToolList').hidden=!isEditor()||!toolDueOpen||!!i;
 if(isEditor()&&toolDueOpen&&!i){const rows=(inspectionStateReady()?ToolInspection.active(state):[]).map(x=>({s:x,i:get(x.code)})).filter(x=>x.i);
  $('#dueToolList').innerHTML=rows.length?rows.map(({s,i})=>'<button type="button" class="search-result" data-due-tool="'+esc(i.code)+'"><strong>'+esc(i.name)+' · '+esc(i.code)+'</strong><span class="subline">'+esc(i.positions.map(p=>p.place).join(' / '))+'</span><span>'+ToolInspection.deadline(s,state.inspectionToday,true)+' <small>截止 '+esc(s.nextDueDate||'未设置')+'</small></span></button>').join(''):'<p class="inspection-empty">'+(!inspectionStateReady()?'周期检查信息未同步，请重新同步云端。':'当前没有周期待检工具。')+'</p>';
 }
 $('#toolInspectSummary').innerHTML=i?(s?ToolInspection.summary(s,state.inspectionToday):'<p class="tip">'+(isEditor()?'周期检查信息未同步，请重新同步云端。':'请先验证登记身份后查看检查详情。')+'</p>'):'<p class="tip">扫描工具原二维码或查找档案，完成实际检查后再确认。</p>';
 $('#toolInspectConfig').hidden=!s;$('#toolInspectConfirm').hidden=!(s?.enabled&&s.quantity>0);
 const pin=isEditor()&&session?.issuer!=='dingtalk',ding=isEditor()&&session?.issuer==='dingtalk';
 $('#toolInterval').disabled=!pin||saving||!!inspectionPending||!s||!stateFresh;$('#toolSetPolicy').disabled=ding||saving||!!inspectionPending||!s||!stateFresh;
 $('#toolSetPolicy').textContent=pin?(s?.enabled?'保存周期':'启用检查周期'):'密码解锁后设置';
 $('#toolDisablePolicy').hidden=!(pin&&s?.enabled);$('#toolDisablePolicy').disabled=saving||!!inspectionPending||!stateFresh;
 $('#toolPolicyHint').textContent=ding?'钉钉成员可确认检查；设置周期请先退出登记，再用原编辑密码。':'默认30天，按北京时间日期计算；修改周期不视为已检查。';
 $('#toolHistoryBtn').hidden=!(i&&isEditor());
 updateToolConfirmation(s);
}
function updateToolConfirmation(s=inspectionRecord(get(chosen))){
 const issue=$('#toolResult').value==='issue';
 $('#toolConfirmText').textContent=issue?'我已实际发现异常并如实记录，本次不续期。':'我已实际逐件检查本编号全部 '+(s?.quantity||0)+' '+(s?.unit||'件')+'工具'+(s?.away?'（含外借 '+s.away+' '+(s.unit||'件')+'）':'')+'，确认合格。';
 if(action==='inspect'){$('#note').required=issue;$('#note').placeholder=issue?'异常须填写说明':'可选';}
}
function makeInspectionRequest(s,actionName,extra){
 return {action:actionName,code:s.code,version:state.version,revision:s.revision,request:crypto.randomUUID().replaceAll('-',''),person:$('#person').value.trim(),note:actionName==='check'?$('#note').value.trim():'',...extra};
}
function startInspectionPolicy(enabled){
 if(saving||pending||inspectionPending)return;if(!stateFresh)return note('请先重新同步云端台账。',true);
 const s=inspectionRecord(get(chosen));if(!s)return note('周期检查信息未同步，请刷新。',true);
 if(!isEditor()) { openUnlock();return; }
 if(session?.issuer==='dingtalk')return note('检查周期须由编辑密码授权设置。',true);
 const days=Number($('#toolInterval').value);if(!Number.isSafeInteger(days)||days<1||days>3650)return note('检查周期须为1–3650天。',true);
 if(!enabled&&!window.confirm('停用后本工具不再进入周期待检清单，既有检查记录仍保留。确定停用？'))return;
 inspectionPending=makeInspectionRequest(s,'policy',{enabled,intervalDays:days});sendInspectionPending();
}
function beginInspectionCheck(){
 const s=inspectionRecord(get(chosen));if(!s?.enabled||!s.quantity)return note('请先选择并启用有实际在册数量的工具。',true);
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
  try{await loadState();if(inspectionRecord(get(b.code))?.revision!==r.revision)throw Error('检查列表尚未同步');
   note(({pass:'检查合格已记录，已刷新截止日期。',issue:'异常已记录，未刷新合格时间。',enable:'检查周期已保存。',disable:'检查周期已停用，历史保留。'})[r.result]||'检查操作已同步。');
  }catch(e){markStateStale();note('检查操作已记录；列表刷新失败，请点击重新同步，不要重复检查。','warning');}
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
 catch(e){if(session!==cur)return;if(e.status===403)clearSession();else if(action==='inspect'&&chosen===code)note(e.message,true);}
}
$('#showDueTools').onclick=()=>{if(!isEditor()){requestEditor();return;}if(!saving&&!inspectionPending){toolDueOpen=!toolDueOpen;renderToolPanel(get(chosen));}};
$('#dueToolList').onclick=e=>{const b=e.target.closest('[data-due-tool]');if(b&&!saving&&!pending&&!inspectionPending)selectItem(b.dataset.dueTool);};
$('#toolSetPolicy').onclick=()=>startInspectionPolicy(true);
$('#toolDisablePolicy').onclick=()=>startInspectionPolicy(false);
$('#toolResult').onchange=()=>{$('#toolConfirmed').checked=false;updateToolConfirmation();};
$('#toolHistoryBtn').onclick=showToolHistory;
async function useSession(s){session=s;state.editAccess.generation=s.generation;clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>{clearSession();note('登记会话已到期，请重新验证。',true)},Math.max(0,(s.expires-Date.now()/1000)*1000));if(s.issuer==='dingtalk'&&s.person){$('#person').value=s.person;$('#person').readOnly=true;}syncLock();const stockOk=await loadState(),privateOk=await loadPrivate();if(!stockOk||!privateOk){markStateStale();throw Error('台账尚未同步');}}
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
  unlock.close();syncLock();try{await loadState();const privateOk=await loadPrivate();if(privateOk&&isEditor())note(pending?'已解锁，请核对／重试同一单':'已解锁，可以登记物资。');}catch(err){note('密码已验证，但云端刷新失败。'+(err?.network?err.message:'请刷新后重试。'),true);}
 }catch(err){if(current())$('#unlockError').textContent=err.message;}finally{pw='';if(attempt===pinAttempt)$('#password').value='';pinBusy=false;button.disabled=false;if(typeof refreshDingButton==='function')refreshDingButton();}
};
function payload(){
 const isNew=action==='in'&&newMode,i=get(chosen);
 if(!isNew&&!i)throw Error('请先扫描或选择物资');
 const p={action,code:isNew?'':chosen,place:$('#place').value,quantity:/^\d+$/.test($('#quantity').value)?Number($('#quantity').value):NaN,person:$('#person').value.trim(),note:$('#note').value.trim(),version:state.version,request:crypto.randomUUID().replaceAll('-','')};
 if(!Number.isSafeInteger(p.quantity)||p.quantity<1)throw Error('数量须为正整数且在安全精度范围内');if(!p.place||!p.person)throw Error('请核对库位和登记人');
 if(isNew){p.newItem=newIdentity();if(!p.newItem.name||!p.newItem.category||!p.newItem.unit)throw Error('请填写新物资名称、分类和计量单位');if(matchingNew(p.newItem).length)throw Error('已有相同物资，请点击匹配档案并使用原编号入库');}
 if(action==='borrow'){if(i.mode==='消耗领用')throw Error('消耗品请选择出库');p.due=$('#due').value;if(!validDueDate(p.due))throw Error('请选择今天或之后的预计归还日期');if(!p.note)throw Error('请填写借取用途');const source=i.positions.find(x=>x.place===p.place);if(!source||p.quantity>source.ready||(borrowScope&&modelPlace(source.place)!==borrowScope))throw Error('请核对所选库位和可借数量');}
 if(action==='out'){
  const source=i.positions.find(x=>x.place===p.place);if(!source||p.quantity>source.ready||(outScope&&modelPlace(source.place)!==outScope))throw Error('请核对所选出库来源及可用数量');
  if(i.mode!=='消耗领用'&&!p.note)throw Error('非消耗品永久出库须填写去向或原因；临时使用请选择借取');
 }
 if(action==='return'){
  const l=selectedReturnChoice();if(!l||l.code!==chosen||l.id!==$('#loan').value)throw Error('请返回列表选择有效的未结借单');if(p.quantity>l.outstanding)throw Error('归还数量超过未还余额');p.loanId=l.legacy?'':l.id;p.source=l.source;p.condition=$('#condition').value;if((l.legacy||p.condition==='待检'||(modelPlace(p.place)||p.place)!==(modelPlace(l.source)||l.source))&&!p.note)throw Error('请填写异常、异位或期初外借核对说明');
 }
 return p;
}
async function sendPending(){
 if(saving||!pending)return;
 if(!isEditor()){requestEditor();return;}
 const committed={action:pending.action,place:pending.place,quantity:pending.quantity};const attachPhoto=pending.action==='in'&&!photoJob?photoPicker.blob:null;
 saving=true;syncLock();
 try{
  let r;
  try{r=await api('/api/movement',pending,auth());}
  catch(e){
   if(e.status===403){clearSession();note('编辑已锁定；重新解锁后核对／重试同一单。',true);}
   else if([400,409,413,415].includes(e.status)){pending=null;note(e.message+'。请核对后重新提交。',true);try{await loadState();await loadPrivate();}catch{}}
   else note('暂时无法确认登记结果。请点击“核对／重试同一单”，不要新建重复登记。'+(e.status===429?' 请稍后重试。':''),true);
   return;
  }
  // The response proves the mutation committed. A failed read afterwards must
  // never be described as an unknown write or encourage another registration.
  pending=null;lastReceipt={...committed,code:r.code,receipt:r.receipt};$('#receiptNext').hidden=false;$('#continueReceipt').textContent=committed.action==='in'?'继续同一库位下一件':committed.action==='return'?'返回未归还列表':committed.action==='borrow'?'返回可借物资':'返回出库物资';$('#quantity').value='1';$('#note').value='';$('#newToolGroup').value='auto';chosen=r.code;newMode=false;query.value=r.code;
  const receipt='登记成功 · '+r.receipt+'\n'+r.code+' · 可用 '+r.ready+' / 待检 '+r.hold+' / 外借 '+r.away+(r.outstanding!==null&&r.outstanding!==undefined?' · 本借单未还 '+r.outstanding:'');
  note(receipt);
  if(attachPhoto&&!photoJob){photoJob=MaterialPhotos.makeJob(r.code,MaterialPhotos.ref(state,r.code).version,attachPhoto);await runPhotoJob();}
  try{const stockOk=await loadState(),privateOk=await loadPrivate();if(!stockOk||!privateOk)throw Error('列表尚未同步');note(receipt);}
  catch{markStateStale();note(receipt+'\n此单已经登记成功；列表刷新失败，请点击重新同步，不要重复登记。','warning');}
 }finally{saving=false;syncLock();}
}
form.onsubmit=e=>{
 e.preventDefault();if(pageView!=='movement'||lastReceipt||saving||pending||inspectionPending||photoBusy||photoPicker.busy)return;
 if(!stateFresh){note('请先重新同步云端台账。',true);return;}
 if(!isEditor()){requestEditor();return;}
 if(action==='inspect'){beginInspectionCheck();return;}
 try{pending=payload();sendPending();}catch(err){pending=null;note(err.message,true);}
};
function finishReceipt(next){if(!lastReceipt||pickerBusy()||!stateFresh&&next)return;const r=lastReceipt;lastReceipt=null;$('#receiptNext').hidden=true;$('#result').hidden=true;
 if(r.action==='in'&&next){const p=modelPlace(r.place);changeAction('in');resetTxnFields();$('#newName').value='';$('#newSpec').value='';$('#newCustomCategory').value='';clearLookupSelection();query.value='';newMode=true;renderPageView();updateFields(p);if(p)chooseExactPlace(p);$('#newName').focus();return;}
 if(r.action==='borrow')openBrowse('borrow-picker');else if(r.action==='out')openBrowse('out-picker');else if(r.action==='return')openReturnList();else showInventoryQuery();
}
$('#continueReceipt').onclick=()=>finishReceipt(true);$('#receiptBack').onclick=()=>finishReceipt(false);
$('#retry').onclick=()=>inspectionPending?sendInspectionPending():sendPending();
$('#actions').onclick=e=>{const b=e.target.closest('[data-action]');if(b)changeAction(b.dataset.action);};
$('#newToggle').onclick=()=>{if(saving||pending||inspectionPending)return;lastReceipt=null;$('#receiptNext').hidden=true;$('#result').hidden=true;newMode=!newMode;if(newMode){clearLookupSelection();query.value='';}renderSearch();updateFields();};
$('#matches').onclick=e=>{const b=e.target.closest('[data-code]');if(b&&!pending&&!inspectionPending&&!saving)selectItem(b.dataset.code,b.dataset.scope||'');};
$('#clearQuery').onclick=resetLookup;
$('#itemSummary').onclick=e=>{if(e.target.closest('[data-change-item]'))resetLookup();if(e.target.closest('[data-inspect-item]'))changeAction('inspect');};
query.oninput=()=>{
 if(pending||saving||inspectionPending)return;
 if(chosen)clearLookupSelection();
 const code=parseCode(query.value);if(code&&get(code))selectItem(code);else{renderSearch();updateFields();}
};
query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const code=parseCode(query.value);if(code&&get(code))selectItem(code);}};
for(const s of ['#place','#loan','#newMode','#condition'])$(s).onchange=()=>updateFields();
$('#refreshPrivate').onclick=async()=>{try{await loadState();await loadPrivate();}catch(e){note(e.message,true);}};
function stopCamera(){clearInterval(scanTimer);scanTimer=0;if(scanStream){scanStream.getTracks().forEach(t=>t.stop());scanStream=null;}$('#camera').srcObject=null;$('#camera').hidden=true;}
function decodeImage(source,w,h){
 const scale=Math.min(1,1100/Math.max(w,h));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0,canvas.width,canvas.height);
 const pix=ctx.getImageData(0,0,canvas.width,canvas.height);return window.jsQR?.(pix.data,pix.width,pix.height,{inversionAttempts:'attemptBoth'})?.data||'';
}
function scanActive(epoch){return scanDialog.open&&epoch===scanEpoch;}
function closeScan(){scanEpoch++;stopCamera();if(scanDialog.open)scanDialog.close();}
function acceptScan(text,epoch=scanEpoch){
 if(!scanActive(epoch))return false;const label=parseLabel(text);
 if(!label){$('#scanHint').textContent='不是本实验室有效的物资或库位标签，请重新扫描。';return false;}
 const c=label.code;
 if(label.kind==='place'){
  if(isBrowsePage()){const outKind=stockBrowse.outKind;stockBrowse={...emptyBrowse(),rack:c.slice(0,3),place:c,outKind};$('#stockQuery').value='';renderInventoryQuery();closeScan();$('#queryResults').scrollIntoView({block:'nearest',behavior:'smooth'});note('已定位 '+c+'，请继续选择物资。');return true;}
  if(pageView==='movement'&&action==='in'&&stateFresh){updateFields(c);if(!pickerOptions().some(o=>o.value===c)){$('#scanHint').textContent='当前库位不可选，请核对。';return false;}chooseExactPlace(c);closeScan();note('已选择存放库位 '+c+'，请核对物资及数量后提交。');return true;}
  $('#scanHint').textContent='本操作需扫描物资标签，库位标签只用于查询或入库选位。';return false;
 }
 if(scanContext==='place'){$('#scanHint').textContent='请选择库位标签，不是物资标签。';return false;}
 if(!get(c)){$('#scanHint').textContent=isClearedArchive(c)?'该编号的归档已清除，不能再登记。':'台账未找到编号 '+c+'，请核对标签。';return false;}
 if(isBrowsePage()){const outKind=stockBrowse.outKind;stockBrowse={...emptyBrowse(),outKind};stockBrowse.exactCode=canonicalCode(c);$('#stockQuery').value=stockBrowse.exactCode;renderInventoryQuery();closeScan();$('#queryResults').scrollIntoView({block:'nearest',behavior:'smooth'});return true;}
 if(pageView==='return-list')return false;if(!selectItem(c)){$('#scanHint').textContent='此物资不属于本次操作范围。';return false;}closeScan();note('已识别物资 '+canonicalCode(c)+(canonicalCode(c)!==c?'（原 '+c+'）':'')+'，请核对后提交。');return true;
}
for(const id of ['scan','stockScan','scanPlace'])$('#'+id).onclick=()=>{if(!pickerBusy()&&!scanDialog.open){scanContext=id==='scanPlace'?'place':'itemOrPlace';scanEpoch++;scanDialog.showModal();$('#scanHint').textContent=scanContext==='place'?'请选择库位标签扫码，或拍照识别。':'请选择摄像头扫描物资或库位标签，或拍照识别。';}};
$('#closeScan').onclick=closeScan;scanDialog.addEventListener('close',()=>{if(!scanDialog.open){scanEpoch++;stopCamera();}});
$('#startCamera').onclick=async()=>{
 const epoch=++scanEpoch;stopCamera();try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('当前浏览器不支持直接摄像头扫描');
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});if(!scanActive(epoch)){stream.getTracks().forEach(t=>t.stop());return;}scanStream=stream;
  const video=$('#camera');video.srcObject=stream;video.hidden=false;await video.play();if(!scanActive(epoch))return;$('#scanHint').textContent='将'+(scanContext==='place'?'库位':'物资或库位')+'二维码放入画面，保持稳定。';
  scanTimer=setInterval(()=>{if(!video.videoWidth||!scanActive(epoch))return;try{const text=decodeImage(video,video.videoWidth,video.videoHeight);if(text)acceptScan(text,epoch);}catch{}},300);
 }catch{if(scanActive(epoch)){stopCamera();$('#scanHint').textContent='无法开启相机，请拍照或选择二维码图片，也可手动搜索。';}}
};
function loadScanPicture(src){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=src;});}
function imageDataURL(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=reject;r.readAsDataURL(file);});}
$('#scanImage').onchange=async e=>{
 const f=e.target.files?.[0];e.target.value='';if(!f||!scanDialog.open)return;
 const epoch=++scanEpoch;stopCamera();if(f.size>20*1024*1024){$('#scanHint').textContent='图片太大，请选择小于20MB的图片。';return;}
 $('#scanHint').textContent='正在识别二维码图片…';
 let u='';try{let img;try{u=URL.createObjectURL(f);img=await loadScanPicture(u);}catch{if(!scanActive(epoch))return;img=await loadScanPicture(await imageDataURL(f));}
  if(!scanActive(epoch))return;const text=decodeImage(img,img.naturalWidth,img.naturalHeight);if(text)acceptScan(text,epoch);else $('#scanHint').textContent='未识别到二维码，请拍清楚标签并重试。';
 }catch{if(scanActive(epoch))$('#scanHint').textContent='图片无法读取，请重试或手动搜索编号。';}finally{if(u)URL.revokeObjectURL(u);}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden){scanEpoch++;stopCamera();}else if(!saving&&!pending&&!inspectionPending)loadState().then(loadPrivate).catch(()=>{});});
window.addEventListener('pagehide',()=>{scanEpoch++;stopCamera();});
setInterval(async()=>{if(document.hidden||!session)return;const current=session;try{const cfg=await api('/api/edit-access');if(session===current&&current.generation!==cfg.generation){state.editAccess=cfg;clearSession();note('编辑权限已更新，请重新解锁',true);}}catch{}},30000);
$('#due').value=new Date(Date.now()+7*86400000+8*3600000).toISOString().slice(0,10);syncDueDisplay();
renderPageView();renderSearch();updateFields();syncLock();loadState().then(restoreInitialLink).catch(e=>{note(e?.network?e.message:'无法连接云端，请点击重新同步。',true);});

/* This is a separate, read-only view. Its physical selection and filters are
 * never used by the transaction form unless the visitor explicitly chooses
 * an existing item to replenish. It shares the exact same rack projection. */
function queryPhysical(id){
 if(pickerBusy()||!locSet.has(id))return;
 stockBrowse.place=id;stockBrowse.category='';stockBrowse.group='';
 renderInventoryQuery();$('#queryResults').scrollIntoView({block:'nearest',behavior:'smooth'});
}
function queryRows(){
 const place=stockBrowse.place,q=$('#stockQuery').value.trim().normalize('NFKC').toLowerCase(),code=parseCode($('#stockQuery').value);
 if(!place&&!q)return [];
 return state.items.filter(i=>!i.archivedAt&&(!(isBorrowPicker()||isOutPicker())||$('#showUnavailable').checked||(place?atPlace(i,place):i.positions).some(p=>p.ready>0))&&(!isBorrowPicker()||i.mode!=='消耗领用')&&(!isOutPicker()||outwardKindMatches(i))&&(!place||atPlace(i,place).length>0)&&(!stockBrowse.exactCode||i.code===canonicalCode(stockBrowse.exactCode))&&(!q||i.code===canonicalCode(code)||[i.code,...oldCodes(i.code),i.name,i.spec,i.category,ToolGroups.key(i)?ToolGroups.label(ToolGroups.key(i)):'',...i.positions.flatMap(p=>[p.place,modelPlace(p.place)])].join(' ').normalize('NFKC').toLowerCase().includes(q)));
}
function queryBalance(i){
 const positions=stockBrowse.place?atPlace(i,stockBrowse.place):i.positions;
 return ['ready','hold','away'].map(key=>positions.reduce((n,p)=>n+Number(p[key]||0),0));
}
function queryFilterButton(kind,key,label,n,selected){
 return '<button type="button" class="query-chip" data-query-'+kind+'="'+esc(key)+'" aria-pressed="'+selected+'"><strong>'+esc(label)+'</strong><small>'+n+' 项</small></button>';
}
function queryInspectionNotice(){
 let el=$('#queryInspectionNotice');if(!el){el=document.createElement('p');el.id='queryInspectionNotice';el.className='tip query-inspection-notice';el.setAttribute('role','status');el.hidden=true;$('#queryItems').before(el);}return el;
}
function renderInventoryQuery(){
 const notice=queryInspectionNotice(),r=frontById.get(stockBrowse.rack),q=$('#stockQuery').value.trim(),place=stockBrowse.place,hasScope=!!(q||place),borrowing=isBorrowPicker(),outward=isOutPicker();
 $('#inventoryQueryTitle').textContent=borrowing?'选择借取物资':outward?'选择出库物资':'物资查询';$('#queryIntro').textContent=borrowing?'选择货架、点击箱位或洞洞板，按分类挑选可借物资，再点击右侧借取按钮。':outward?'先点选货架中的实际库位，再选择有可用库存的物资出库。工具临时使用请选择借取。':'点选货架正面图中的箱位、洞洞板或层位，查看此处物资及分类。查询不改变库存。';
 $('#showUnavailableRow').hidden=!(borrowing||outward);$('#outMode').hidden=!outward;$('#outMode').querySelectorAll('[data-out-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.outKind===stockBrowse.outKind)));
 $('#outModeHint').textContent=stockBrowse.outKind==='transfer'?'永久转出其他物资必须填写原因；临时使用请选择借取。':'仅显示采用消耗领用方式的物资，待检或外借数量不可出库。';
 $('#queryRacks').hidden=!!r;$('#queryFront').hidden=!r;$('#queryRackBack').hidden=!r;
 $('#queryPlaceLabel').textContent=place?'当前库位：'+place+(place==='R02-L04'?' · 洞洞板 / 置物平台':''):r?'请选择箱位、洞洞板或层位':'选择一个货架';
 if(!r)$('#queryRacks').innerHTML=racks.map(x=>'<button type="button" class="picker-card" data-query-rack="'+esc(x.id)+'"><b>'+esc(x.name)+'</b><small>'+esc(x.id)+' · '+x.layers.length+'层</small><span>查看正面图 ›</span></button>').join('');
 else{
  $('#queryRackTitle').textContent=(rackById.get(r.id)?.name||r.id)+' · '+r.id+'　'+r.w+'×'+r.h+' mm（正面）';
  $('#queryDiagram').innerHTML=rackSvg(r,stockBrowse);
 }
 $('#queryResults').hidden=!hasScope;$('#queryAllPlaces').hidden=!place;
 if(!hasScope){$('#queryPegboard').hidden=true;$('#queryPegboard').replaceChildren();notice.hidden=true;notice.textContent='';return;}
 const rows=queryRows(),cats=[...new Set(rows.map(i=>i.category))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
 const board=place==='R02-L04';
 if(stockBrowse.category&&!cats.includes(stockBrowse.category)&&!(board&&stockBrowse.category==='工具'&&PegboardUI.valid(stockBrowse.group))){stockBrowse.category='';stockBrowse.group='';}
 const groupRows=rows.filter(i=>i.category==='工具'),groups=ToolGroups.groups(groupRows);
 if(stockBrowse.category!=='工具'||(!groups.some(g=>g.id===stockBrowse.group)&&!(board&&PegboardUI.valid(stockBrowse.group))))stockBrowse.group='';
 const host=$('#queryPegboard');host.hidden=!board;
 if(board)host.innerHTML=PegboardUI.render(rows,stockBrowse.group,'query-board');else host.replaceChildren();
 let chips=queryFilterButton('category','','全部分类',rows.length,!stockBrowse.category);
 chips+=cats.map(c=>queryFilterButton('category',c,c,rows.filter(i=>i.category===c).length,stockBrowse.category===c)).join('');
 if(stockBrowse.category==='工具'){
  chips+='<div class="query-subcats"><span>工具子类</span>'+queryFilterButton('group','','全部工具',groupRows.length,!stockBrowse.group)+groups.map(g=>queryFilterButton('group',g.id,g.name,g.items.length,stockBrowse.group===g.id)).join('')+'</div>';
 }
 $('#queryCategories').hidden=!rows.length;$('#queryCategories').innerHTML=chips;
 const filtered=rows.filter(i=>(!stockBrowse.category||i.category===stockBrowse.category)&&(!stockBrowse.group||ToolGroups.key(i)===stockBrowse.group));
 const missing=pageView==='query'&&isEditor()&&filtered.some(i=>ToolInspection.eligible(i)&&!inspectionRecord(i));
 notice.hidden=!missing;notice.textContent=missing?'周期检查信息暂未同步，请点击刷新。物资可用数量不受此提示影响。':'';
 $('#queryResultTitle').textContent=(place?place+' · 本库位': '全库搜索')+' · '+(state.initialized?filtered.length+' 项':'等待同步');
 $('#queryItems').innerHTML=filtered.length?filtered.map(i=>{
  const [ready,hold,away]=queryBalance(i),group=ToolGroups.key(i),locations=place?'':[...new Set(i.positions.map(p=>modelPlace(p.place)||p.place))].join(' / ');
  if(borrowing||outward)return '<article class="txn-list-row"><div class="txn-row-main"><div class="txn-row-title"><strong>'+esc(i.name)+'</strong><span class="txn-badge">'+esc(i.category)+(group?' / '+esc(ToolGroups.label(group)):'')+'</span></div><small>'+esc(i.code)+' · '+esc(i.spec||'无规格')+' · '+esc(i.mode)+'</small><div class="txn-row-meta"><span>'+(outward?'可出':'可借')+' <b>'+ready+' '+esc(i.unit)+'</b></span><span>待检 '+hold+'</span><span>外借 '+away+'</span></div><small>'+esc(place||locations||'未登记库位')+'</small></div><button type="button" class="primary txn-row-action" data-'+(outward?'out':'borrow')+'-code="'+esc(i.code)+'" '+(ready?'':'disabled')+'>'+(outward?(ready?'出库':'无可出'):(ready?'借取':away>0&&!hold?'已借完':'无可借'))+'</button></article>';
  return '<article class="query-item"><div class="photo-item-heading">'+MaterialPhotos.thumb(MaterialPhotos.ref(state,i.code),i.name)+'<div><div class="query-item-heading"><strong>'+esc(i.name)+'</strong><span>'+esc(i.category)+(group?' / '+esc(ToolGroups.label(group)):'')+'</span></div></div></div><p class="subline">'+esc(i.code)+' · '+esc(i.spec||'无规格')+' · '+esc(i.mode)+(locations?' · '+esc(locations):'')+'</p><div class="query-item-balances"><span>可用 <b>'+ready+'</b></span><span>待检 <b>'+hold+'</b></span><span>外借 <b>'+away+'</b></span><span>总计 <b>'+(ready+hold+away)+'</b> '+esc(i.unit)+'</span></div>'+inspectionBadge(i)+'<div class="query-photo-actions"><button type="button" class="primary query-photo" data-query-photo="'+esc(i.code)+'">'+MaterialPhotos.actionLabel(MaterialPhotos.ref(state,i.code))+'</button><button type="button" class="browse-return query-replenish" data-query-replenish="'+esc(i.code)+'">补充此物资库存</button></div></article>';
 }).join(''):'<p class="browse-empty">'+(!state.initialized?'云端数据尚未同步，请稍后刷新。':q?(outward?'未找到符合当前出库类型的物资；可切换出库类型或核对编号。':'未找到匹配物资。'):place?(outward?'此库位暂无符合当前出库类型的物资。':stockBrowse.category||stockBrowse.group?'本分类在此库位暂无物资。':'此库位暂无物资。'):'未找到物资。')+'</p>';
}
$('#queryRacks').onclick=e=>{const x=e.target.closest('[data-query-rack]');if(x&&frontById.has(x.dataset.queryRack)&&!pickerBusy()){stockBrowse={...emptyBrowse(),rack:x.dataset.queryRack,exactCode:stockBrowse.exactCode||'',outKind:stockBrowse.outKind};renderInventoryQuery();}};
$('#queryRackBack').onclick=()=>{if(!pickerBusy()){stockBrowse={...emptyBrowse(),exactCode:stockBrowse.exactCode||'',outKind:stockBrowse.outKind};renderInventoryQuery();}};
$('#queryDiagram').onclick=e=>{const x=e.target.closest('[data-pick-place]');if(x)queryPhysical(x.dataset.pickPlace);};
$('#queryDiagram').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){const x=e.target.closest('[data-pick-place]');if(x){e.preventDefault();queryPhysical(x.dataset.pickPlace);}}};
$('#queryAllPlaces').onclick=()=>{stockBrowse.place='';stockBrowse.category='';stockBrowse.group='';renderInventoryQuery();};
function selectQueryBoardGroup(id){
 if(stockBrowse.place!=='R02-L04'||!(id===''||PegboardUI.valid(id)))return;
 stockBrowse.category=id?'工具':'';stockBrowse.group=id;renderInventoryQuery();
}
$('#queryPegboard').onclick=e=>{const zone=e.target.closest('[data-board-group]');if(zone)selectQueryBoardGroup(zone.dataset.boardGroup);};
$('#queryPegboard').onkeydown=e=>{const zone=e.target.closest('svg [data-board-group]');if(zone&&(e.key==='Enter'||e.key===' ')){e.preventDefault();selectQueryBoardGroup(zone.dataset.boardGroup);}};
$('#showUnavailable').onchange=()=>renderInventoryQuery();
$('#queryCategories').onclick=e=>{
 const c=e.target.closest('[data-query-category]'),g=e.target.closest('[data-query-group]');
 if(c){stockBrowse.category=c.dataset.queryCategory;stockBrowse.group='';}
 else if(g)stockBrowse.group=g.dataset.queryGroup;else return;
 renderInventoryQuery();
};
$('#stockQuery').oninput=()=>{stockBrowse.exactCode='';stockBrowse.category='';stockBrowse.group='';renderInventoryQuery();};
$('#stockQueryClear').onclick=()=>{$('#stockQuery').value='';stockBrowse.exactCode='';stockBrowse.category='';stockBrowse.group='';renderInventoryQuery();};
$('#queryRefresh').onclick=async()=>{const b=$('#queryRefresh');if(b.disabled)return;b.disabled=true;$('#queryNotice').textContent='正在同步…';try{await loadState();$('#queryNotice').textContent='已同步最新物资。';}catch(e){$('#queryNotice').textContent=e.message;}finally{b.disabled=false;}};
$('#outMode').onclick=e=>{const b=e.target.closest('[data-out-kind]');if(!b||!isOutPicker()||pickerBusy()||!['consumable','transfer'].includes(b.dataset.outKind))return;stockBrowse.outKind=b.dataset.outKind;stockBrowse.category='';stockBrowse.group='';renderInventoryQuery();};
$('#queryItems').onclick=e=>{if(pickerBusy())return;const out=e.target.closest('[data-out-code]');if(out&&isOutPicker()&&!out.disabled){openOutForm(out.dataset.outCode,stockBrowse.place);return;}const borrow=e.target.closest('[data-borrow-code]');if(borrow&&isBorrowPicker()&&!borrow.disabled){openBorrowForm(borrow.dataset.borrowCode,stockBrowse.place);return;}const photo=e.target.closest('[data-query-photo]');if(photo&&pageView==='query'){openQueryPhoto(photo.dataset.queryPhoto);return;}const b=e.target.closest('[data-query-replenish]');if(!b||pageView!=='query')return;const i=get(b.dataset.queryReplenish),place=stockBrowse.place;if(!i)return;changeAction('in');if(selectItem(i.code,place))note('已选择原编号，请核对库位及数量后确认入库。');};

function openQueryPhoto(code){
 const i=get(code);if(!i||pageView!=='query'||pickerBusy())return;
 MaterialPhotos.edit({code:i.code,name:i.name,initial:MaterialPhotos.ref(state,i.code),canEdit:isEditor,
  requestAccess:()=>{if(typeof requestEditor==='function')requestEditor();else openUnlock();},
  send:async job=>api('/api/photo',await MaterialPhotos.payload(job),auth()),
  onUnauthorized:()=>clearSession(),
  onConflict:async()=>{await loadState();return get(i.code)?MaterialPhotos.ref(state,canonicalCode(i.code)):null;},
  onSaved:async r=>{state.photoRefs={...(state.photoRefs||{}),[r.code]:r.photo};renderInventoryQuery();note(r.photo?.photoId?'照片已保存，库存未修改。':'照片已删除，库存未修改。');try{await loadState();}catch{}}
 });
}
