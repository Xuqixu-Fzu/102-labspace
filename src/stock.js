const $=s=>document.querySelector(s), root=$('#root'), modal=$('#modal');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons={
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  box:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  arrows:'M3 7h17l-5-5M21 17H4l5 5',history:'M3 12a9 9 0 1 0 2-6M3 3v5h5M12 7v6l4 2',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 6 0 1 1 16 0v2',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',plus:'M12 4v16M4 12h16',
  refresh:'M20 10a8 8 0 1 0-2 8M20 4v6h-6',scene:'M3 7l9-5 9 5v10l-9 5-9-5zM3 17l9-5 9 5M12 2v10',
  qr:'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zM21 15v6h-6',
  rack:'M4 22V2m16 20V2M4 4h16M4 12h16M4 20h16M8 12V8h5v4M11 20v-4h5v4',
  close:'M5 5l14 14M19 5L5 19',out:'M10 4H4v16h6M9 12h12l-5-5M21 12l-5 5',down:'M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5'
};
const ico=k=>`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[k]}"/></svg>`;
const brand=`<div class="brand"><i>${ico('box')}</i><div>LABSPACE<small>102 试验室</small></div></div>`;
const btn=(a,label,id='',cls='',icon='')=>`<button type="button" data-a="${a}" data-id="${esc(id)}" class="${cls}">${icon?ico(icon):''}${esc(label)}</button>`;
const link=id=>btn('locate',place(id)?.slot?'定位箱子':'三维定位',place(id)?.slot||place(id)?.layer||id,'','scene');
const api=stockStore.api;
const bound=id=>window.inventoryMap.retiredSlots?.[id]||S.boxes.find(b=>b.slot===id)?.id||id;
const available=()=>S.places.filter(p=>!p.retired&&bound(p.id)===p.id);
const pill=(s,c='')=>`<span class="pill ${c}">${esc(s)}</span>`;
const options=(arr,val)=>arr.map(x=>{const [v,t]=Array.isArray(x)?x:[x,x];return `<option value="${esc(v)}" ${v==val?'selected':''}>${esc(t)}</option>`;}).join('');
const field=(label,key,v='',attrs='required',type='text')=>`<label>${label}<input name="${key}" type="${type}" value="${esc(v)}" ${attrs}></label>`;
const select=(label,key,arr,v)=>`<label>${label}<select required name="${key}">${options(arr,v)}</select></label>`;
const modes=['逐件借还','按量借还','消耗领用'];
const categories=['液压元件','仪器与传感器','工具','接头与紧固件','密封件','电气电子','防护与清洁','其他'];
const names={grid:'库位总览',box:'物资台账',arrows:'借还与领用',history:'操作流水',user:'同步与备份'};
let S,tab='grid',q='',category='',mode='',filter='',position='',toastTimer;
const admin=()=>S.me.admin&&!S.archiveSource;
const labels=new Set(), archived=stockStore.domain.archived;
let qrNotice='', activeLabelCodes=[];
const sharedHref=code=>'https://xuqixu-fzu.github.io/102-labspace/'+(code?'?item='+encodeURIComponent(code):'?inventory=1');
const sharedLink=code=>'<a class="shared-entry" target="_blank" rel="noopener noreferrer" href="'+esc(sharedHref(code))+'">打开免令牌共享台账 ↗</a>';

const user=id=>S.users.find(x=>x.id===id)?.name||'—';
const place=id=>S.places.find(x=>x.id===id);
const layer=id=>S.layers.find(l=>l.id===place(id)?.layer);
const item=code=>S.items.find(x=>x.code===code);
const away=b=>S.away.find(x=>x.code===b.code&&x.place===b.place)?.qty||0;
const full=id=>place(id)?.slot===id||place(id)?.layer===id?id:(place(id)?.slot||place(id)?.layer)+' / '+id;
const where=id=>full(id)+' · '+(place(id)?.layer===id?layer(id)?.rack:place(id)?.name);
const balance=(c,p)=>S.balances.find(x=>x.code===c&&x.place===p);
const rowsAt=(id,all=false)=>S.balances.filter(x=>(all||!archived(item(x.code)))&&(x.place===id||place(x.place).layer===id));
const when=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const norm=s=>String(s).normalize('NFKC').toLowerCase().replace(/o型圈/g,'o形圈').replace(/\s/g,'');
const request=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
function notify(s){
  $('#toast').textContent=s;$('#toast').hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('#toast').hidden=true,3200);
}
function reset(next){
  tab=next;q=category=mode=filter=position='';

}
async function load(deep=false){
  S=await api('/state');
  for(const code of labels)if(!item(code)||archived(item(code)))labels.delete(code);
  if(position&&place(position))position=bound(position);
  let qrItem=null;
  if(deep){
    const params=new URLSearchParams(location.search), c=params.get('item'),book=params.get('book');
    if(c&&/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(c)){
      if(book==='shared'&&!S.shared)qrNotice='共享物资编号 '+esc(c)+' · 请在授权电脑上打开共享台账查询。 '+sharedLink(c);
      else if(book==='draft'&&S.shared)qrNotice='此标签属于本地草稿，请在原设备查看。';
      else if(item(c)){qrItem=item(c);tab='box';q=c;if(archived(qrItem))filter='archived';}
      else qrNotice='当前台账未找到此物资编号 '+esc(c);
    }else if(place(params.get('place'))){tab='box';position=bound(params.get('place'));}
  }
  render();
  if(qrItem)detail(qrItem.code);
}
const empty=s=>`<div class="empty">${esc(s)}</div>`;
const openLoans=()=>S.orders.filter(x=>x.due&&x.leftQty);
const overdue=()=>openLoans().filter(x=>x.due<S.today);
function render(){
  root.innerHTML=`<div id="modeBar"><span>${S.archiveSource?'旧私有台账历史 · 只读':S.shared?'GitHub 私有共享台账 · 本机授权':'当前设备本地草稿 · 未同步'}</span><div class="tools">${S.archiveSource?'<a class="shared-entry" target="_blank" rel="noopener noreferrer" href="https://xuqixu-fzu.github.io/102-labspace/?inventory=1">打开新版在线台账</a>':S.shared?'':sharedLink('')}${btn("back","返回三维","","chosen","close")}</div></div><div class="shell"><nav>${brand}<div class="tabs">${Object.entries(names).filter(([k])=>admin()||['grid','box'].includes(k)).map(([k,v])=>btn('tab',v,k,tab===k?'selected':'',k)).join('')}</div>
    ${btn('back','返回三维总平台','','scene','scene')}</nav>
    <main><header><div><div class="eyebrow">102 试验室　/　物资管理</div><h1>${names[tab]}</h1></div>
    <div class="tools">${btn('refresh','刷新','','','refresh')}${admin()?btn('create','新增物资','','primary','plus'):''}</div></header>
    <section id="content"></section></main></div>`;
  $('#content').innerHTML=(qrNotice?'<article class="qr-notice">'+qrNotice+'</article>':'')+({grid:overview,box:stock,arrows:orders,history:events,user:accounts})[tab]();
}
function overview(){
  const stats=admin()?[['物资档案',S.items.filter(i=>!archived(i)).length,'all'],[admin()?'未结借单':'我的借单',openLoans().length,'open'],['已逾期',overdue().length,'late'],['待检库位记录',S.balances.filter(x=>x.hold).length,'hold']]:[['物资档案',S.items.filter(i=>!archived(i)).length,'all'],['层位',S.layers.length,'all']];
  return `<div class="stats">${stats.map(([label,value,key])=>`<button data-a="stat" data-id="${key}"><span>${label}</span><b>${value}</b>${ico(({all:'box',open:'arrows',late:'history',hold:'rack'})[key])}</button>`).join('')}</div>
    <div class="sectiontitle"><div><h2>置物区与泵站区</h2><small>选择层位查看台账 · 层号自下而上</small></div>
    <form id="quick" class="search">${ico('search')}<input type="search" name="q" placeholder="名称、规格、编号或箱号" aria-label="全局搜索"><button class="primary">查找</button></form></div>
    <div class="racks">${[...new Set(S.layers.map(l=>l.object))].map(object=>{
      const list=S.layers.filter(l=>l.object===object).reverse();
      return `<article><div class="line"><div><span class="mono">${list[0].id.slice(0,3)} · ${list[0].zone==='pump'?'泵站区':'置物区'}</span><h3>${esc(list[0].rack)}</h3></div>${link(list.at(-1).id)}</div>
        <div class="levels">${list.map(l=>{
          const count=new Set(rowsAt(l.id).map(b=>b.code)).size;
          return `<button data-a="at" data-id="${l.id}" title="${esc(l.purpose)}"><b>L0${l.num}</b><span>${esc(l.purpose)}</span>${count?pill(count+' 项'):pill('待建档','gray')}</button>`;
        }).join('')}</div></article>`;
    }).join('')}</div><p class="hint">层位名称来自三维布局。实际库存以盘点记录为准，未建档层位不计为零库存。</p>
    ${admin()?`<div class="sectiontitle"><h2>最近操作</h2>${btn('tab','全部流水 →','history','plain')}</div>${eventList(S.events.slice(0,5))}`:''}`;
}
function searchbar(extra=''){
  return `<div class="filters"><div class="search">${ico('search')}<input id="search" type="search" placeholder="名称、规格、编号、库位…" aria-label="筛选" value="${esc(q)}"></div>${extra}${btn('clear','重置','','plain')}</div>`;
}
const placeOpts=()=>available().map(p=>[p.id,where(p.id)]);
const selectFilter=(id,label,opts,value)=>`<select id="${id}" aria-label="${label}">${options([['',label],...opts],value)}</select>`;
function stock(){
  const l=layer(position);
  const boxes=l?available().filter(p=>p.layer===l.id&&p.id!==l.id):[];
  return `${l?`<article class="location"><div class="line"><h3>${l.id}　${l.rack} · ${l.name}</h3>${link(position)}</div><p>${position!==l.id?esc(where(position))+"　·　":""}规划用途　${esc(l.purpose)}</p>
    <div class="tools">${[place(l.id),...boxes].map(p=>btn('at',p===place(l.id)?'本层全部':p.id+' '+p.name,p.id,p.id===position?'chosen':'')).join('')}
    ${admin()?btn('box','建箱','','','plus')+(S.boxes.some(b=>b.id===position)?btn('moveBox','整箱移位'):''):''}</div></article>`:''}
    <div class="line"><h3>库存明细</h3><div class="tools">${admin()?btn('batch','批量建档')+btn('export','导出 CSV','stock','','down'):''}</div></div>
    ${searchbar(selectFilter('position','全部库位',placeOpts(),position)+selectFilter('category','全部分类',[...new Set(S.items.map(i=>i.category))],category)+selectFilter('mode','管理方式',modes,mode)+selectFilter('filter','全部状态',[['ready','可用'],['away','借出'],['hold','待检'],['archived','已归档']],filter))}
    <div id="results">${stockList()}</div>`;
}
function stockRows(){
  return (position?rowsAt(position,true):S.balances).filter(b=>{
    const i=item(b.code);
    return (filter==='archived'?archived(i):!archived(i))&&(!category||i.category===category)&&(!mode||i.mode===mode)&&
      (!filter||filter==='archived'||(filter==='away'?away(b):b[filter])>0)&&norm([...Object.values(i),where(b.place),layer(b.place).rack].join(' ')).includes(norm(q));
  });
}
const table=(headers,rows)=>`<div class="table"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((s,j)=>`<td data-label="${headers[j]}">${s}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
function labelTools(){
  return `<div class="stock-label-tools"><span id="labelCount">已选 ${labels.size} 个物资</span><div class="tools">${btn('selectFiltered','选择当前结果')}${btn('clearLabels','清空选择')}${btn('labels','批量 PDF 标签','','primary','qr')}</div></div>`;
}
function stockList(){
  const list=stockRows();
  if(!list.length)return labelTools()+empty('没有符合条件的物资');
  return labelTools()+table(['选择','名称 / 编号','规格与分类','库位','可用','借出','待检','操作'],list.map(b=>{
    const i=item(b.code),id=i.code+'|'+b.place,old=archived(i);
    return [old?'—':`<input type="checkbox" aria-label="选择 ${esc(i.code)}" data-label-code="${esc(i.code)}" ${labels.has(i.code)?'checked':''}>`,btn('detail',i.name,id,'text')+`<small>${esc(i.code)} · ${esc(i.mode)}${old?' · 已归档':''}</small>`,esc(i.spec||'—')+`<small>${esc(i.category)}</small>`,
      btn('at',full(b.place),b.place,'text')+'<br>'+link(b.place),pill(b.ready+' '+i.unit,b.ready?'':'gray'),away(b),b.hold?pill(b.hold,'warn'):0,
      `<div class="tools">${!old&&admin()&&b.ready?btn(i.mode===modes[2]?'issue':'borrow',i.mode===modes[2]?'领用':'借出',id,'chosen'):''}${btn('detail','详情',id)}${!old?btn('label','二维码',i.code,'','qr'):''}${admin()?(old?btn('unarchive','恢复',i.code):btn(stockStore.domain.archiveInfo(S,i.code).undo?'undoCreate':'archive','删除',i.code,'danger')):''}</div>`];
  }));
}
function labelRecords(){return activeLabelCodes.map(item).filter(i=>i&&!archived(i)).map(i=>StockLabels.record(i,S.shared?'shared':'draft'));}
function labelModal(codes){
  activeLabelCodes=[...new Set(codes)].filter(c=>item(c)&&!archived(item(c)));
  if(!activeLabelCodes.length)throw Error('请选择有效物资');
  const records=labelRecords();
  show('批量 PDF 标签',`<p>A4 · 每页18张 · 固定物资编号 · 扫码进入对应台账</p><label>每个物资份数 <input id="labelCopies" type="number" min="1" max="20" value="1"></label><div class="tools">${btn('printLabels','打印 / 另存为 PDF','','primary','qr')}</div><div id="labelPreview" class="stock-label-preview">${StockLabels.sheets(records)}</div>`);
}

function orders(){
  return `<div class="line"><h3>${admin()?'全员记录':'我的记录'}</h3>${admin()?btn('export','导出 CSV','orders','','down'):''}</div>${searchbar(selectFilter('filter','全部单据',[['open','未归还'],['late','逾期'],['issued','消耗领用'],['closed','已结清']],filter))}<div id="results">${orderList()}</div>`;
}
function filteredOrders(){
  return S.orders.filter(o=>(!filter||({open:o.due&&o.leftQty,late:o.due&&o.leftQty&&o.due<S.today,issued:!o.due,closed:!o.leftQty})[filter])&&norm([o.code,item(o.code).name,item(o.code).spec,user(o.user),o.purpose,full(o.place)].join(' ')).includes(norm(q)));
}
function orderList(list=filteredOrders()){
  return !list.length?empty('暂无对应单据'):table(['物资 / 单号','成员及用途','借领时间','应还库位','数量','状态','操作'],list.map(o=>{
    const i=item(o.code),late=o.due&&o.leftQty&&o.due<S.today;
    return [esc(i.name)+`<small>#${o.id} · ${i.code}</small>`,esc(user(o.user))+`<small>${esc(o.purpose)}</small>`,when(o.at),full(o.place),
      o.qty+' '+esc(i.unit)+`<small>${o.due?'未还':'可退'} ${o.leftQty}</small>`,
      pill(!o.leftQty?'已结清':!o.due?'已领用':late?'逾期':'借用中',late?'warn':'')+`<small>${o.due}</small>`,
      o.leftQty&&!archived(i)?btn('return',o.due?'归还':'退料',o.id,'chosen'):'—'];
  }));
}
function events(){
  return `<div class="line"><h3>${admin()?'全部操作':'我的操作'}</h3>${admin()?btn('export','导出 CSV','events','','down'):''}</div>${searchbar()}<div id="results">${eventList(filteredEvents())}</div>`;
}
const filteredEvents=()=>S.events.filter(e=>norm([item(e.code)?.name,user(e.actor),...Object.values(e)].join(' ')).includes(norm(q)));
function eventList(list){
  return list.length?table(['时间','操作','物资','数量','来源 → 目标','经办人','备注'],list.map(e=>[when(e.at),pill(e.action),esc(item(e.code)?.name)+`<small>${esc(e.code)} ${e.ref?'#'+e.ref:''}</small>`,e.code?e.qty:'—',esc([e.source,e.target].filter(Boolean).join(' → ')),esc(user(e.actor)),esc(e.note)])):empty('暂无操作流水');
}
function accounts(){
  return '<article><h3>台账与备份</h3><p>'+(S.shared?'本机授权服务直接同步 GitHub 私有台账，提交保留版本历史。':'此页面的草稿仅保存在当前浏览器。共享编辑请从已配置服务的授权电脑进入，无需输入任何令牌。')+'</p><div class="tools">'+(S.shared?'':sharedLink(''))+btn('backup','导出 JSON 备份')+(!S.shared?'<label>恢复到空白浏览器台账<input id="restore" type="file" accept=".json"></label>':'')+'</div></article>';
}

let pending;
function show(title,body,action='',base={},label='确认提交'){
  pending={...base,action,request:request()};
  modal.innerHTML=`<div class="line"><h2>${esc(title)}</h2>${btn('close','关闭','','plain','close')}</div>${action?`<form id="change"><div class="fields">${body}</div><div class="err" role="alert"></div><footer>${btn('close','取消')}<button class="primary">${label}</button></footer></form>`:body}`;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
function detail(id){
  const [code,p]=id.split('|'),i=item(code);if(!i)throw Error('物资不存在');const old=archived(i),info=stockStore.domain.archiveInfo(S,code);
  const entries=S.balances.filter(b=>b.code===code).sort((a,b)=>(b.place===p)-(a.place===p));
  show(i.name,`<div class="line"><span class="mono">${code}</span>${pill(i.mode)}</div>
    <p>${esc(i.category)}　/　${esc(i.spec||'未填规格')}<br>归属　${esc(i.owner||'未填写')}　　别名　${esc(i.alias||'—')}</p>
    <div class="tools">${admin()?(old?btn('unarchive','恢复物资',code,'chosen'):btn('edit','编辑档案',code)+btn(info.undo?'undoCreate':'archive','删除 / 归档',code,'danger')):''}</div>${old?'<p>已归档：'+esc(i.archiveReason)+'</p>':`<div class="item-qr-inline">${StockQr.svg(StockLabels.record(i,S.shared?'shared':'draft').url)}<div>${btn('label','打印此标签',code,'','qr')}${btn('selectLabel','加入批量打印',code)}</div></div>`}<div class="tools"></div>
    ${entries.map(b=>{
      const key=i.code+'|'+b.place;
      const acts=admin()&&!old&&b.ready?(i.mode===modes[2]?['issue']:['borrow']):[];
      if(admin()&&!old)acts.push(...(i.mode!==modes[0]?['add']:[]),'count',...(b.ready?['move','inspect']:[]),...(b.hold?['release','scrap']:[]));
      return `<section class="part"><div class="line"><b>${esc(where(b.place))}</b>${link(b.place)}</div>
        <p>可用 ${b.ready} ${esc(i.unit)}　 /　借出 ${away(b)}　 /　待检 ${b.hold}</p>
        <div class="tools">${acts.map(a=>btn(a,actions[a],key,['issue','borrow'].includes(a)?'primary':'')).join('')}</div></section>`;
    }).join('')}
    ${S.orders.filter(o=>o.code===code&&o.leftQty&&!old).map(o=>`<div class="line part"><div>${esc(user(o.user))} · ${esc(o.purpose)}<small>#${o.id}　${o.due?'到期 '+o.due:'领用'}　剩余 ${o.leftQty}</small></div>${btn('return',o.due?'归还':'退料',o.id)}</div>`).join('')}`);
}
const actions={add:'补货',issue:'领用',borrow:'借出',move:'移位',inspect:'送检',release:'验收合格',scrap:'报废',count:'盘点',return:'归还'};
const quantity=(v=1,min=1,max=null,label='数量')=>field(label,'qty',v,'required min="'+min+'" '+(max===null?'':'max="'+max+'"')+' step="1" inputmode="numeric"','number');
const note=(label='原因或备注',required=true)=>field(label,'note','',(required?'required ':'')+'maxlength="120"');
const layers=()=>S.layers.map(l=>[l.id,where(l.id)]);
function edit(a,id){
  if(['archive','undoCreate','unarchive'].includes(a)){
    const i=item(id),info=stockStore.domain.archiveInfo(S,id);
    if(a==='archive'&&!info.canArchive)throw Error('请先处理库存 '+info.ready+'、待检 '+info.hold+'、未归还 '+info.outstanding+' 后再删除/归档');
    if(a==='undoCreate'&&!info.undo)throw Error('此物资已经有后续记录，请按库存处理后归档');
    const title=a==='unarchive'?'恢复物资':a==='undoCreate'?'删除误建物资':'删除 / 归档';
    const msg=a==='unarchive'?'恢复档案，库存按现有记录保留。':a==='undoCreate'?'撤销初始录入库存 '+info.ready+'，归档编号，保留操作流水。':'归档该档案并保留历史编号和业务流水。';
    show(title,'<p class="wide">'+esc(i.name)+' · '+esc(id)+'<br>'+esc(msg)+'</p>'+note('操作原因（必填）'),a,{code:id},title);
    return;
  }
  if(a==='box'||a==='moveBox'){
    const target=layer(position).id;
    const opts=slotsFor(target);
    if(a==='moveBox'&&place(position).slot)opts.unshift([place(position).slot,'当前箱位 '+place(position).slot]);
    show(a==='box'?'新建收纳箱':'整箱移位 · '+position,
      (a==='box'?field('唯一箱号','box','','required maxlength="32" placeholder="例如 BX-01"')+field('箱名','name'):'')+
      select('货架层位','target',layers(),target)+select('对应三维箱位','slot',opts,place(position).slot)+
      '<p class="wide">绑定后，点击模型箱体即可打开这个箱号。仅可绑定未占用的模型箱位，无对应模型时只定位到层。</p>',
      a,a==='box'?{}:{box:position});
    return;
  }
  if(a==='create'||a==='edit'){
    const i=item(id)||{},newItem=a==='create';
    const cats=[...new Set([...categories,...S.items.map(i=>i.category)])];
    show(newItem?'新增物资':'编辑档案',
      (newItem?field('唯一编号','code','','required maxlength="32" placeholder="例如 PS-001"'):`<p>${i.code} · ${i.mode}</p>`)+
      field('物资名称','name',i.name,'required maxlength="60"')+
      field('分类','category',i.category,'required list="cat" maxlength="32" placeholder="选择或输入分类"')+`<datalist id="cat">${options(cats)}</datalist>`+
      field('规格 / 型号（含单位）','spec',i.spec,'maxlength="100"')+field('归属','owner',i.owner,'maxlength="40"')+field('搜索别名','alias',i.alias,'maxlength="80"')+
      (newItem?select('管理方式','mode',modes,modes[1])+field('基本单位','unit','件','required maxlength="8"')+select('存放位置','place',placeOpts(),position)+quantity(1,0,null,'初始在库数量')+'<p class="wide">按量入库不设固定数量上限；逐件借还是一件一码，同编号多件请选择按量借还。</p>'+note('建档备注',false):''),a,{code:i.code});
    return;
  }
  if(a==='batch'){
    show('批量建档',`<p class="wide">从 Excel 复制数据行，不含标题，每行 8 列。管理方式请用逐件借还、按量借还或消耗领用。单件每行数量为 1。</p>
    <b class="wide">编号　名称　分类　规格　单位　管理方式　库位码　数量</b>
    <textarea id="tsv" required class="wide" rows="6" placeholder="粘贴以制表符分隔的数据"></textarea><div class="wide" id="preview"></div>`,a,{},'预检');
    return;
  }
  const o=a==='return'?S.orders.find(o=>o.id==id):null;
  const [code,p]=o?[o.code,o.place]:id.split('|'),i=item(code),b=balance(code,p);
  const base={code,place:p,rev:b.rev,ref:o?.id};
  const desc=`<p class="wide">${esc(i.name)}　${esc(i.spec)}　/　${code}<br>${esc(where(p))}　·　可用 ${b.ready} ${esc(i.unit)}，待检 ${b.hold}</p>`;
  let inputs='';
  if(o){
    inputs=quantity(o.leftQty,1,o.leftQty,o.due?'本次归还数量':'本次退料数量')+(o.due?field('其中待检数量','bad',0,`required min="0" max="${o.leftQty}"`,'number'):'')+
      select('实际入库位置','target',placeOpts(),p)+note('异位或损坏时必填原因',false);
  }else if(a==='borrow'||a==='issue'){
    inputs=quantity(1,1,b.ready)+field('使用人姓名','borrower','','required maxlength="32" list="people" placeholder="填写或选择姓名"')+'<datalist id="people">'+options(S.users.filter(u=>!u.admin).map(u=>u.name))+'</datalist>'+
      field('用途 / 使用台架','purpose','','required maxlength="100"')+(a==='borrow'?field('预计归还日期','due','',`required min="${S.today}"`,'date'):'');
  }else if(a==='count'){
    inputs=quantity(b.ready,0,i.mode===modes[0]?1:null,'实盘可用量（不含待检、外借）')+note('盘点说明（必填）');
  }else if(a==='move'){
    inputs=quantity(1,1,b.ready)+select('目标库位','target',placeOpts().filter(([x])=>x!==p))+note('移位备注',false);
  }else{
    inputs=quantity(1,1,a==='add'?null:a==='inspect'?b.ready:b.hold)+note(a==='add'?'入库说明':'处理原因（必填）',a!=='add');
  }
  show(o&&!o.due?'退料':actions[a],desc+inputs,a,base);
}
function preview(){
  const rows=$('#tsv').value.trimEnd().split(/\r?\n/).map(s=>s.split('\t').map(v=>v.trim()));
  const seen=new Set(S.items.map(i=>i.code));
  const result=rows.map((r,i)=>{
    const [raw,name,category,spec,unit,mode,placeId,qty]=r,code=raw.toUpperCase();
    if(r.length!==8||!name||!category||!unit||!/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(code)||seen.has(code)||!modes.includes(mode)||!place(placeId)||bound(placeId)!==placeId||!/^\d+$/.test(qty)||!Number.isSafeInteger(Number(qty))||(mode===modes[0]&&Number(qty)!==1))throw Error('第 '+(i+1)+' 行有空值、重复编号或无效的列值');
    seen.add(code);
    return {code,name,category,spec,unit,mode,place:placeId,qty,expectedLayer:layer(placeId).id};
  });
  pending.rows=result;
  $('#preview').innerHTML=table(['编号','名称','库位','数量'],result.map(r=>[r.code,esc(r.name),r.place,r.qty]));
  $('#change footer .primary').textContent='确认导入 '+result.length+' 行';
}
function slotsFor(id){
  const choices=S.places.filter(p=>p.id===p.slot&&p.layer===id&&!rowsAt(p.id,true).length&&bound(p.id)===p.id);
  return [...choices.map(p=>[p.id,p.id+' '+p.name]),['none','只登记层位（无对应箱体）']];
}
function back(locate){
  if(modal.open)modal.close();
  if(parent===window)location.href='./index.html'+(locate?'?place='+encodeURIComponent(locate):'');
  else parent.postMessage({closeStock:true,locate},location.origin==='null'?'*':location.origin);
}
window.addEventListener('message',e=>{
  if(e.source!==parent||e.origin!==location.origin||typeof e.data?.openStock!=='string'||!S)return;
  modal.close();const p=e.data.openStock;
  reset(p?'box':'grid');position=bound(p);
  render();window.scrollTo(0,0);
  load().catch(e=>notify(e.message));
});
function download(type){
  let data;
  if(type==='stock')data=[['编号','名称','分类','规格','单位','管理方式','库位码','可用','借出','待检','层位','归属'],...stockRows().map(b=>{
    const i=item(b.code);return [i.code,i.name,i.category,i.spec,i.unit,i.mode,b.place,b.ready,away(b),b.hold,layer(b.place).id,i.owner];
  })];
  if(type==='events')data=[['时间','经办人','操作','编号','来源','目标','数量','单号','备注'],...filteredEvents().map(e=>[when(e.at),user(e.actor),e.action,e.code,e.source,e.target,e.qty,e.ref,e.note])];
  if(type==='orders')data=[['单号','编号','库位','使用人','时间','用途','数量','剩余','归还日期'],...filteredOrders().map(o=>[o.id,o.code,o.place,user(o.user),when(o.at),o.purpose,o.qty,o.leftQty,o.due])];
  const csv=data.map(r=>r.map(v=>'"'+(typeof v==='string'&&/^\s*[=+@-]/.test(v)?"'":'')+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv'}));a.download='102-'+names[tab]+'-'+S.today+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500);
}
document.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target,d=Object.fromEntries(new FormData(f));
  if(f.id==='quick'){reset('box');q=d.q;render();return;}
  const err=f.querySelector('.err'),button=f.querySelector('button.primary');
  if(button.disabled)return;
  button.disabled=true;err.textContent='';
  try{
    if(pending.action==='batch'&&!pending.rows){preview();return;}
    const data={...pending,...d};
    if(data.slot==='none')data.slot='';
    data.expectedLayer=place(data.place)?.layer;
    data.targetLayer=place(data.target)?.layer;
    if(data.action==='return'&&(Number(data.bad)>0||data.place!==data.target)&&!data.note.trim())throw Error('请填写异位或损坏原因');
    await api('/api/change',data);modal.close();if(['archive','undoCreate','unarchive'].includes(data.action)){labels.delete(data.code);reset('box');if(data.action!=='unarchive')filter='archived';q=data.code;}
    if(['create','batch','box','moveBox','move','edit'].includes(data.action)){
      reset('box');position=data.box?.trim().toUpperCase()||data.target||data.place||'';if(data.action==='edit')q=data.code;
    }
    await load();notify('已保存到台账');
  }catch(e){if(err.isConnected)err.textContent=e.message;else notify(e.message);}
  finally{button.disabled=false;}
});
document.addEventListener('input',e=>{
  if(e.target.id==='search'){
    q=e.target.value;$('#results').innerHTML=tab==='box'?stockList():tab==='arrows'?orderList():eventList(filteredEvents());
  }
  if(e.target.id==='tsv'){delete pending.rows;$('#preview').replaceChildren();$('#change footer .primary').textContent='预检';}
});
document.addEventListener('change',async e=>{
  const el=e.target;
  if(el.dataset.labelCode){
    if(el.checked)labels.add(el.dataset.labelCode);else labels.delete(el.dataset.labelCode);
    document.querySelectorAll('[data-label-code]').forEach(x=>{if(x.dataset.labelCode===el.dataset.labelCode)x.checked=el.checked;});
    if($('#labelCount'))$('#labelCount').textContent='已选 '+labels.size+' 个物资';return;
  }
  if(el.id==='labelCopies'){try{$('#labelPreview').innerHTML=StockLabels.sheets(labelRecords(),Number(el.value));}catch(e){notify(e.message);}return;}
  if(el.id==='restore'&&el.files.length){try{stockStore.restore(await el.files[0].text());await load();notify('恢复完成');}catch(e){notify(e.message);}return;}
  if(el.name==='target'&&$('#change [name=slot]'))$('#change [name=slot]').innerHTML=options(slotsFor(el.value));
  if(el.name==='mode'&&pending?.action==='create'){
    const input=$('#change [name=qty]');if(el.value===modes[0])input.max=1;else input.removeAttribute('max');
    if(el.value===modes[0])input.value=1;
  }
  if(!el.closest('.filters')||el.tagName!=='SELECT')return;
  if(el.id==='position')position=el.value;
  if(el.id==='mode')mode=el.value;
  if(el.id==='category')category=el.value;
  if(el.id==='filter')filter=el.value;
  render();
});
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-a]');if(!el)return;
  const {a,id}=el.dataset;
  try{
    if(a==='close')return modal.close();
    if(a==='refresh'){await load();notify('已刷新');return;}
    if(a==='back')return back();
    if(a==='locate')return back(id);
    if(a==='selectFiltered'){stockRows().forEach(b=>{if(!archived(item(b.code)))labels.add(b.code);});render();return;}
    if(a==='clearLabels'){labels.clear();render();return;}
    if(a==='selectLabel'){labels.add(id);notify('已加入批量打印');return;}
    if(a==='labels')return labelModal([...labels]);
    if(a==='label')return labelModal([id]);
    if(a==='printLabels')return await StockLabels.print(labelRecords(),Number($('#labelCopies').value));
    if(a==='backup'){
      const x=document.createElement('a');x.href=URL.createObjectURL(new Blob([await stockStore.backup()],{type:'application/json'}));
      x.download='102-ledger-'+S.today+'.json';x.click();setTimeout(()=>URL.revokeObjectURL(x.href),500);return;
    }
    if(a==='export')return download(id);
    if(a==='detail')return detail(id);
    if(a==='print')return window.print();

    if(a==='tab')reset(id);
    else if(a==='clear')reset(tab);
    else if(a==='stat'){reset(['open','late'].includes(id)?'arrows':'box');filter=id==='all'?'':id;}
    else if(a==='at'){reset('box');position=id;}
    else return edit(a,id);
    render();window.scrollTo(0,0);
  }catch(e){notify(e.message);}
});
modal.addEventListener('close',()=>{const key=modal.querySelector('[name=key]');if(key)key.value='';});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
async function sync(){
  if(!S?.me||modal.open||document.hidden||$('input:focus,select:focus'))return;
  try{
    const v=await api('/api/version');
    if(!modal.open&&(v.id!==S.me?.id||v.version!==S.version||v.today!==S.today||v.head!==S.head))await load();
  }catch(e){notify(e.message);}
}
const newInventory='https://xuqixu-fzu.github.io/102-labspace/';
function onlineUrl(placeId=''){
  const current=new URLSearchParams(location.search),u=new URL(newInventory);
  const item=String(current.get('item')||'').trim().toUpperCase(),book=current.get('book');
  if(/^[A-Z0-9][A-Z0-9_.-]{0,31}$/.test(item)&&book!=='draft')u.searchParams.set('item',item);
  else {u.searchParams.set('inventory','1');const place=String(placeId||current.get('place')||'').trim().toUpperCase();if(/^(?:R01|R02|P01|P02)-L\d{2}(?:-B\d{2})?$/.test(place))u.searchParams.set('place',place);}
  return u.href;
}
function onlineBridge(){
 const p=new URLSearchParams(location.search),isDraft=p.get('book')==='draft',embedded=parent!==window;
 if(!embedded&&!isDraft&&!p.has('legacyDraft')){location.replace(onlineUrl());return;}
 let placeId=p.get('place')||'';
 const draw=()=>{
   root.innerHTML='<div class="shell"><main style="max-width:780px;margin:0 auto"><header><div><div class="eyebrow">102 实验室 · 在线共享</div><h1>物资台账已迁移至云端</h1></div></header><article><p>新台账支持任何设备直接查看、编辑、同步及打印二维码标签，无需登录或令牌。'+(placeId?' 当前库位：'+esc(placeId):'')+'</p><div class="tools"><a class="shared-entry" target="_blank" rel="noopener noreferrer" href="'+esc(onlineUrl(placeId))+'">打开在线物资台账</a><button id="exportLegacy">导出本机旧草稿</button>'+(embedded?'<button id="return3d">返回三维</button>':'')+'</div><p class="hint">旧草稿仅保留在原浏览器，不自动合并；此前的私有台账作为历史档案。</p>'+(isDraft?'<p class="hint">这是旧草稿标签。请核对新云端台账并重新打印标签。</p>':'')+'</article></main></div>';
   $('#exportLegacy').onclick=async()=>{try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([await stockStore.backup()],{type:'application/json'}));a.download='102-旧本机草稿.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500);}catch(e){notify(e.message)}};
   if($('#return3d'))$('#return3d').onclick=()=>back();
 };
 draw();
 if(embedded)window.addEventListener('message',e=>{if(e.source===parent&&e.origin===location.origin&&typeof e.data?.openStock==='string'){placeId=e.data.openStock;draw();}});
}
if(!stockStore.serverMode&&!['127.0.0.1','localhost'].includes(location.hostname))onlineBridge();
else{
 setInterval(sync,15000);
 window.addEventListener('focus',sync);
 load(true).catch(e=>{root.textContent=e.message;root.append(document.createElement('br'));const b=document.createElement('button');b.textContent='返回三维';b.onclick=()=>back();root.append(b)});
}
