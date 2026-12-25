/* Local SVG labels; browser printing uses an A4 physical-size grid. */
window.StockLabels=(()=>{
  const publicEntry='https://xuqixu-fzu.github.io/102-labspace/';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const link=(code,kind='shared')=>kind==='shared'?publicEntry+'?item='+encodeURIComponent(code):publicEntry+'inventory.html?book='+encodeURIComponent(kind)+'&item='+encodeURIComponent(code);
  function record(i,kind='shared',base=null){
    const code=String(i.code||'').toUpperCase();
    if(!/^[A-Z0-9][A-Z0-9_.-]{0,31}$/.test(code))throw Error('物资编号无效');
    const url=base?new URL('?item='+encodeURIComponent(code),base).href:link(code,kind);
    return {code,name:String(i.name||code),spec:String(i.spec||''),url,book:kind};
  }
  function card(i){
    return '<article class="stock-label"><div class="stock-label-qr">'+StockQr.svg(i.url)+'</div><div class="stock-label-text"><small>102 实验室 · '+(i.book==='draft'?'本地草稿':i.book==='local'?'本机台账':'物资标签')+'</small><b class="stock-label-code">'+esc(i.code)+'</b><strong class="stock-label-name">'+esc(i.name)+'</strong>'+(i.spec?'<span class="stock-label-spec">'+esc(i.spec)+'</span>':'')+'</div></article>';
  }
  function sheets(records,copies=1){
    if(!Number.isSafeInteger(copies)||copies<1||copies>20||!records.length||records.length*copies>600)throw Error('每批 1–600 张标签，每个物资最多 20 份');
    const all=records.flatMap(r=>Array.from({length:copies},()=>card(r))),pages=[];
    for(let i=0;i<all.length;i+=18)pages.push('<section class="stock-label-page">'+all.slice(i,i+18).join('')+'</section>');
    return pages.join('');
  }
  async function print(records,copies=1){
    let old=document.querySelector('#stockLabelPrint');if(old)old.remove();
    const root=document.createElement('div');root.id='stockLabelPrint';root.innerHTML=sheets(records,copies);document.body.append(root);
    const cleanup=()=>{root.remove();document.body.classList.remove('printing-stock-labels');};
    window.addEventListener('afterprint',cleanup,{once:true});
    if(document.fonts?.ready)await document.fonts.ready;
    document.body.classList.add('printing-stock-labels');
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    try{window.print();}catch(e){cleanup();throw e;}
  }
  return Object.freeze({record,link,card,sheets,print});
})();
