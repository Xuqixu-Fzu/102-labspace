// Shared, public inspection presentation. Actor information is rendered only
// from an authenticated history response, never from the public state.
(function(root){
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const eligible=i=>!!i&&!i.archivedAt&&i.category==='工具';
 const get=(state,code)=>state.inspections?.find(x=>x.code===(Object.hasOwn(state.codeAliases||{},code)?state.codeAliases[code]:code))||null;
 const labels={'unconfigured':'未设置检查周期','disabled':'已停用','no-stock':'无在册实物','not-yet':'待首次检查','ok':'未到期','due':'今日到期 · 待检','overdue':'已逾期 · 待检','quantity-changed':'新增实物 · 待检','issue':'异常待处理'};
 const status=s=>!s?'周期检查信息未同步':s.status==='overdue'?'逾期 '+s.overdueDays+' 天':labels[s.status]||'待核对';
 const tag=s=>'<span class="inspection-tag'+(s?.pending?' is-pending':'')+'" data-status="'+esc(s?.status||'unavailable')+'">'+esc(status(s))+'</span>';
 const date=t=>t?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(t)):'尚无合格记录';
 // Use server-generated Beijing calendar dates, never the device clock.
 function countdown(s,today){
  if(!s)return {text:'周期检查信息未同步',tone:'muted',sub:''};
  if(!s.enabled)return {text:s.status==='disabled'?'已停用':'未设置周期',tone:'muted',sub:''};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(today||'')||!/^\d{4}-\d{2}-\d{2}$/.test(s.nextDueDate||''))return {text:'日期待同步',tone:'muted',sub:''};
  const n=(Date.parse(s.nextDueDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000;
  if(!Number.isSafeInteger(n))return {text:'日期待同步',tone:'muted',sub:''};
  const text=n>0?'剩余 '+n+' 天':n===0?'今日到期':'逾期 '+(-n)+' 天';
  const sub=s.status==='issue'?'异常待处理':s.status==='quantity-changed'?'新增实物待检':s.status==='no-stock'?'无在册实物':!s.lastCheckedAt?'待首次检查':'';
  return {text,tone:s.pending?(n<0||s.status==='issue'?'overdue':'due'):n<=7?'due':'normal',sub};
 }
 function deadline(s,today,compact=false){
  if(!s)return ''; // Missing metadata is not an inventory/inspection verdict.
  const c=countdown(s,today),due=s?.enabled?s.nextDueDate:'';
  return '<span class="inspection-deadline" data-tone="'+esc(c.tone)+'"'+(due?' title="北京时间截止 '+esc(due)+'"':'')+'><b>'+esc(c.text)+'</b>'+(c.sub?'<small class="inspection-substate">'+esc(c.sub)+'</small>':'')+(!compact&&due?'<small class="inspection-due-date">截止 '+esc(due)+'</small>':'')+'</span>';
 }
 function summary(s,today){
  if(!s)return '<div class="inspection-summary">'+tag(s)+'<p>请刷新云端后再进行周期检查。</p></div>';
  return '<div class="inspection-summary"><div class="inspection-summary-head"><strong>工具周期检查</strong>'+tag(s)+'</div><div class="inspection-summary-countdown">'+deadline(s,today,true)+'</div><div class="inspection-dates"><div><small>检查周期</small><b>'+esc(s.intervalDays)+' 天</b></div><div><small>最近合格检查</small><b>'+esc(date(s.lastCheckedAt))+'</b></div><div><small>下次检查截止</small><b>'+esc(s.nextDueDate||'未设置')+'</b></div></div><p>本编号在册 '+esc(s.quantity)+' '+esc(s.unit||'件')+(s.away?'（含外借 '+esc(s.away)+' '+esc(s.unit||'件')+'）':'')+'。周期待检独立于库存待检、借还数量及位置。</p></div>';
 }
 const active=(state,kind='pending')=>(state.inspections||[]).filter(s=>kind==='all'||(kind==='unset'?!s.enabled:s.pending)).sort((a,b)=>Number(b.pending)-Number(a.pending)||b.overdueDays-a.overdueDays||(a.nextDueDate||'9999').localeCompare(b.nextDueDate||'9999')||a.code.localeCompare(b.code));
 function history(records){
  return records?.length?'<div class="inspection-history-list">'+records.map(r=>'<article><strong>'+esc(({enable:'设置检查周期',disable:'停用周期检查',pass:'检查合格',issue:'发现异常'})[r.result]||'定检记录')+' · '+esc(date(r.at))+'</strong><small>'+esc(r.identity==='dingtalk'?'钉钉身份':r.identity==='system'?'批量设置':'密码授权')+' · '+esc(r.person)+' · '+esc(r.intervalDays)+'天周期'+(r.result==='pass'?' · 确认 '+esc(r.quantity)+' 件':'')+'</small>'+(r.note?'<small>'+esc(r.note)+'</small>':'')+'</article>').join('')+'</div>':'<p class="inspection-empty">暂无授权范围内的检查记录。</p>';
 }
 root.ToolInspection=Object.freeze({eligible,get,status,tag,date,countdown,deadline,summary,active,history});
})(window);
