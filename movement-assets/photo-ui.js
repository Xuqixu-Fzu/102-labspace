'use strict';
window.MaterialPhotos=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const origin=()=>location.hostname==='xuqixu-fzu.github.io'?window.LAB102_DEPLOYMENT.inventoryOrigin:location.origin;
 const idValid=id=>typeof id==='string'&&/^[a-f0-9]{32,64}$/.test(id);
 const src=id=>origin()+'/api/photos/image/'+id;
 const ref=(state,code)=>state?.photoRefs?.[code]||{version:0,photoId:null};
 const thumb=(r,name,cls='')=>idValid(r?.photoId)?'<button type="button" class="material-photo '+esc(cls)+'" data-material-photo="'+esc(r.photoId)+'" data-material-name="'+esc(name)+'" aria-label="查看 '+esc(name)+' 照片"><img src="'+esc(src(r.photoId))+'" alt="'+esc(name)+' 实物照片" loading="lazy" decoding="async" referrerpolicy="no-referrer"><span class="photo-fallback" hidden>照片暂不可用</span></button>':'<span class="material-photo photo-empty '+esc(cls)+'" aria-label="暂无物资照片">暂无照片</span>';
 let viewer=null;
 function open(id,name){
  if(!idValid(id))return;
  if(!viewer){viewer=document.createElement('dialog');viewer.className='material-photo-dialog';viewer.innerHTML='<div class="photo-dialog-header"><h2></h2><button type="button" aria-label="关闭照片">关闭</button></div><img alt=""><p hidden>照片暂不可用，请稍后刷新。</p>';document.body.append(viewer);viewer.querySelector('button').onclick=()=>viewer.close();viewer.addEventListener('close',()=>{viewer.querySelector('img').removeAttribute('src');});viewer.querySelector('img').onerror=()=>{viewer.querySelector('p').hidden=false;};}
  const image=viewer.querySelector('img');viewer.querySelector('h2').textContent=name;viewer.querySelector('p').hidden=true;image.alt=name+' 实物照片';image.src=src(id);if(!viewer.open)viewer.showModal();
 }
 document.addEventListener('click',e=>{const b=e.target.closest('[data-material-photo]');if(b){e.preventDefault();open(b.dataset.materialPhoto,b.dataset.materialName);}});
 document.addEventListener('error',e=>{const i=e.target;if(i instanceof HTMLImageElement&&i.parentElement?.classList.contains('material-photo')){i.hidden=true;const alt=i.nextElementSibling;if(alt)alt.hidden=false;}},true);
 function stripJpeg(blobBytes){
  // Remove all application segments except standard JFIF and all comments
  // before the first scan. This excludes EXIF/GPS and ICC/XMP metadata.
  const u=new Uint8Array(blobBytes),out=[u.slice(0,2)];if(u[0]!==255||u[1]!==216)throw Error('此设备无法生成JPEG');
  let p=2;
  while(p<u.length){const start=p;if(u[p++]!==255)throw Error('JPEG压缩失败');while(u[p]===255)p++;const m=u[p++];if(m===218){out.push(u.slice(start));return new Blob(out,{type:'image/jpeg'});}if(p+1>=u.length)throw Error('JPEG压缩失败');const len=(u[p]<<8)|u[p+1];if(len<2||p+len>u.length)throw Error('JPEG压缩失败');p+=len;if(m!==254&&!(m>=225&&m<=239))out.push(u.slice(start,p));}
  throw Error('JPEG压缩失败');
 }
 const encode=(canvas,quality)=>new Promise((resolve,reject)=>canvas.toBlob(x=>x&&x.type==='image/jpeg'?resolve(x):reject(Error('设备无法压缩照片，请选择JPEG图片')),'image/jpeg',quality));
 async function compress(file){
  if(!file||file.size>30*1024*1024)throw Error('请选择小于30MB的照片');
  const url=URL.createObjectURL(file),img=new Image(), canvas=document.createElement('canvas');
  try{
   await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('无法解码此格式，请改拍或选择JPEG/PNG照片'));img.src=url;});
   if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>80_000_000)throw Error('照片尺寸过大');
   for(const edge of [1600,1280,1000,800]){
    const ratio=Math.min(1,edge/Math.max(img.naturalWidth,img.naturalHeight));
    canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('浏览器不支持照片压缩');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    for(const q of [.8,.68,.55]){
     const raw=await encode(canvas,q),blob=stripJpeg(await raw.arrayBuffer());
     if(blob.size<=250000||edge===800&&blob.size<=500000)return blob;
    }
   }
   throw Error('压缩后仍超过500KB，请换一张照片');
  }finally{URL.revokeObjectURL(url);canvas.width=0;canvas.height=0;img.src='';}
 }
 async function jpegBase64(blob){const u=new Uint8Array(await blob.arrayBuffer());let result='';for(let i=0;i<u.length;i+=16384)result+=String.fromCharCode(...u.subarray(i,i+16384));return btoa(result);}
 function picker(host,{onChange=()=>{}}={}){
  host.innerHTML='<div class="photo-picker-actions"><label class="material-photo-pick">拍照<input type="file" accept="image/*" capture="environment" aria-label="拍照"></label><label class="material-photo-pick">从相册选择<input type="file" accept="image/*" aria-label="从相册选择"></label><button class="quiet photo-remove-draft" type="button" hidden>移除待上传</button></div><div class="material-photo-preview" hidden><img alt="待上传照片预览"></div><p class="photo-picker-tip" role="status">照片选填，自动压缩。请仅拍摄实物，照片将公开用于物资查询。</p>';
  const preview=host.querySelector('.material-photo-preview'),image=preview.querySelector('img'),hint=host.querySelector('.photo-picker-tip'),remove=host.querySelector('.photo-remove-draft');let current=null,objectUrl='',epoch=0,busy=false;
  function clear(){epoch++;busy=false;current=null;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl='';image.removeAttribute('src');preview.hidden=true;remove.hidden=true;host.querySelectorAll('input').forEach(i=>i.value='');hint.textContent='照片选填，自动压缩。请仅拍摄实物，照片将公开用于物资查询。';onChange();}
  for(const input of host.querySelectorAll('input'))input.onchange=async()=>{
   const f=input.files?.[0];if(!f)return;clear();const ticket=++epoch;busy=true;hint.textContent='正在压缩照片…';onChange();
   try{const blob=await compress(f);if(ticket!==epoch)return;current=blob;objectUrl=URL.createObjectURL(blob);image.src=objectUrl;preview.hidden=false;remove.hidden=false;hint.textContent='已自动压缩至 '+Math.ceil(blob.size/1000)+' KB，核对照片后保存。';}catch(e){if(ticket===epoch)hint.textContent=e.message||'照片压缩失败，请重新选择';}
   finally{if(ticket===epoch){busy=false;input.value='';onChange();}}
  };
  remove.onclick=clear;
  return {clear,dispose:clear,get blob(){return current;},get busy(){return busy;},disable(yes){host.querySelectorAll('input,button').forEach(x=>x.disabled=yes);}};
 }
 const makeJob=(code,version,blob)=>({code,version,request:crypto.randomUUID().replaceAll('-',''),action:blob?'upload':'delete',blob});
 const payload=async job=>({code:job.code,version:job.version,request:job.request,action:job.action,...(job.blob?{jpeg:await jpegBase64(job.blob)}:{})});
 // A photo-only editor opened directly from a query result. It owns an
 // immutable material code and a separate idempotent request, never a stock form.
 let editor=null;
 const actionLabel=r=>idValid(r?.photoId)?'更换照片':'补拍照片';
 function edit({code,name,initial,canEdit,requestAccess,send,onSaved,onConflict,onUnauthorized}){
  if(editor?.open)return;
  let base=initial,job=null,busy=false;
  const d=document.createElement('dialog');editor=d;d.className='material-photo-edit-dialog';
  d.innerHTML='<div class="photo-dialog-header"><h2>物资照片</h2><button type="button" class="photo-edit-close">关闭</button></div><p class="photo-target"><strong></strong><small></small></p><div class="photo-edit-current"></div><div class="photo-edit-picker"></div><p class="photo-status" role="status"></p><div class="photo-action-row"><button class="primary photo-edit-save" type="button">保存照片</button><button class="danger photo-edit-delete" type="button">删除照片</button></div>';
  d.querySelector('strong').textContent=name;d.querySelector('.photo-target small').textContent=code;
  document.body.append(d);
  const status=d.querySelector('.photo-status'),save=d.querySelector('.photo-edit-save'),del=d.querySelector('.photo-edit-delete'),close=d.querySelector('.photo-edit-close'),current=d.querySelector('.photo-edit-current');
  const pick=picker(d.querySelector('.photo-edit-picker'),{onChange:()=>paint()});
  function paint(){
   pick.disable(busy||!!job);save.disabled=busy||pick.busy||(!job&&!pick.blob);
   save.textContent=job?'核对／重试照片':'保存照片';del.hidden=!idValid(base?.photoId);del.disabled=busy||!!job||pick.busy;close.disabled=busy;
  }
  function showCurrent(){current.innerHTML=thumb(base,name,'detail-photo');paint();}
  function askAccess(){status.textContent='请先验证编辑权限，验证后点击保存或重试照片。';requestAccess();}
  async function submit(){
   if(!job||busy)return;
   if(!canEdit()){askAccess();return;}
   busy=true;paint();status.textContent='正在同步照片…';
   let result;
   try{result=await send(job);}
   catch(e){
    const definitive=[400,404,409,413,415].includes(e.status);
    if(e.status===403){onUnauthorized?.();status.textContent='编辑授权已失效，请重新验证后重试同一照片。';}
    else if(definitive){job=null;pick.clear();status.textContent=e.message+'。请重新选择照片。';if(e.status===409||e.status===404){try{const fresh=await onConflict?.();if(fresh){base=fresh;showCurrent();}}catch{}}}
    else status.textContent='暂未确认照片结果；请重试同一照片，勿重复登记库存。'+(e.message?' '+e.message:'');
    busy=false;paint();return;
   }
   job=null;busy=false;d.close();
   // A confirmed server write remains successful even if the later list refresh fails.
   try{await onSaved(result);}catch{}
  }
  save.onclick=()=>{if(busy||pick.busy)return;if(!canEdit()){askAccess();return;}if(!job&&pick.blob)job=makeJob(code,base.version,pick.blob);submit();};
  del.onclick=()=>{if(busy||job)return;if(!canEdit()){askAccess();return;}if(!confirm('删除此物资的主照片？库存和二维码不变。'))return;job=makeJob(code,base.version,null);submit();};
  close.onclick=()=>{if(!busy&&(!job||confirm('照片结果尚未确认，关闭后请先刷新查询核对。确定关闭？')))d.close();};
  d.addEventListener('cancel',e=>{if(busy||job)e.preventDefault();});
  d.addEventListener('close',()=>{pick.dispose();d.remove();if(editor===d)editor=null;},{once:true});
  showCurrent();d.showModal();
 }
 return {ref,thumb,picker,open,compress,payload,makeJob,actionLabel,edit};
})();
