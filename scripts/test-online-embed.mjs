import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const platform='https://xuqixu-fzu.github.io/102-labspace/',site='https://lab102-inventory.twiggycat8.chatgpt.site',qa=process.argv.includes('--qa'),candidate=process.argv.includes('--candidate'),mockStock=process.argv.includes('--mock-stock'),entriesOnly=process.argv.includes('--entries-only');
assert(!(qa&&mockStock),'Choose either isolated QA or mock-stock');
let qaKey='';
if(qa){
 console.log('Ready for temporary isolated QA key (hidden).');
 qaKey=await new Promise(resolveKey=>{
  process.stdin.setEncoding('utf8');process.stdin.setRawMode?.(true);let s='';
  const read=c=>{s+=c;if(!/[\r\n]/.test(s))return;process.stdin.off('data',read);process.stdin.pause();process.stdin.setRawMode?.(false);resolveKey(s.trim());};
  process.stdin.on('data',read);process.stdin.resume();
 });
 assert(/^[a-f0-9]{64}$/.test(qaKey),'invalid QA key');
}
const br=await chromium.launch({channel:'msedge',headless:true,args:['--test-third-party-cookie-phaseout']});
const loc='R01-L04-B03',wait=15000;
async function newView(width,entry=platform+'?embedTest=1',automatic=false){
 const ctx=await br.newContext({viewport:{width,height:900},acceptDownloads:true});
 if(mockStock)await ctx.route(site+'/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  assert.equal(route.request().method(),'GET','mock-stock must not call production writes');
  const body=path==='/api/state'?{version:101,initialized:true,items:[{code:'QA-GITHUB-1',name:'合成扫码物资',category:'工具',spec:'M12',unit:'件',mode:'按量借还',positions:[{place:'R02-L04',ready:2,hold:0,away:0}]}],reservedCount:0,nextCode:'WZ-0001'}:path==='/api/history'?{changes:[]}:null;
  assert(body,'Unexpected production route '+path);await route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
 });
 if(qa)await ctx.addInitScript(({key,origin})=>{
  if(location.origin!==origin)return;const native=window.fetch.bind(window);
  window.fetch=(resource,init={})=>{const u=new URL(typeof resource==='string'?resource:resource.url,location.href);if(u.origin!==origin||!u.pathname.startsWith('/api/'))return native(resource,init);const h=new Headers(init.headers||{});h.set('X-Embed-QA',key);return native(resource,{...init,headers:h});};
 },{key:qaKey,origin:site});
 if(candidate)await ctx.route(platform+'**',async route=>{
  const u=new URL(route.request().url()),name=u.pathname.slice('/102-labspace/'.length)||'index.html';
  if(!/^(index\.html|inventory\.html|(?:src|assets)\/[\w.-]+\.(?:js|css))$/.test(name))return route.fulfill({status:404,body:'not found'});
  const type=({html:'text/html',js:'text/javascript',css:'text/css'})[name.split('.').at(-1)]+'; charset=utf-8';
  await route.fulfill({path:join(root,name),contentType:type});
 });
 const p=await ctx.newPage(),errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.goto(entry,{waitUntil:'domcontentloaded',timeout:60000});
 await p.locator('#uiBoot').waitFor({state:'hidden',timeout:60000});
 if(!automatic)await p.locator('#stockOpen').click();const dialog=p.locator('#stockWindow'),frame=p.frameLocator('#stockWindow iframe');
 await frame.locator('#back3d').waitFor({timeout:30000});assert(await dialog.evaluate(d=>d.open));assert.equal(ctx.pages().length,1);
 const f=p.frames().find(x=>x.url().startsWith(site));
 await f.waitForFunction(()=>document.querySelector('#connection').textContent.includes('已同步'),{},{timeout:30000});
 console.log('PASS embedded cloud inventory width',width);
 return {ctx,p,dialog,frame,f,errs};
}
async function state(v){return v.f.evaluate(async()=>await(await fetch('/api/state')).json())}
async function version(v,num){await v.f.waitForFunction(n=>document.querySelector('#version').textContent==='云端版本 '+n,num,{timeout:30000})}
async function openPlace(v,id){await v.p.evaluate(id=>labStock.open(id),id);await v.dialog.waitFor({state:'visible'});await v.frame.locator('#placeFocusText').waitFor();await v.f.waitForFunction(x=>document.querySelector('#placeFocusText').textContent.includes(x),id,{timeout:wait});await v.p.waitForTimeout(140);}
async function checkOverview(v){
 await v.dialog.waitFor({state:'hidden'});
 await v.p.waitForFunction(()=>!document.querySelector('#stockWindow').open&&document.querySelector('#stockTarget').hidden&&document.querySelector('#zoneFocusStatus').textContent.includes('未启用分区聚焦')&&document.querySelector('[data-view="door"]').classList.contains('active')&&!window.labspaceStatus().selected);
 assert.equal(await v.p.locator('.object-meta').filter({hasText:'分区外暂时隐藏'}).count(),0);
}
async function retained(v,saved){
 await v.dialog.waitFor({state:'hidden'});
 await v.p.waitForFunction(s=>JSON.stringify(labStock.viewState())===JSON.stringify(s),saved,{timeout:wait});
 assert.deepEqual(await v.p.evaluate(()=>labStock.viewState()),saved);
}
async function checkExit(v){
 // The original camera must remain fixed, including a non-default zoom and the selected zone/location.
 if(await v.dialog.evaluate(d=>d.open)){await v.frame.locator('#back3d').click();await v.dialog.waitFor({state:'hidden'});}
 await v.p.locator('[data-view="3d"]').click();
 const rect=await v.p.locator('#scene').boundingBox();await v.p.mouse.move(rect.x+rect.width*.5,rect.y+rect.height*.5);await v.p.mouse.wheel(0,-220);await v.p.waitForTimeout(200);
 let saved=await v.p.evaluate(()=>labStock.viewState());await openPlace(v,'R02-L04');await v.frame.locator('#back3d').click();await retained(v,saved);
 // Explicit 3D location remains an intentional view change.
 await openPlace(v,loc);await v.frame.locator('#locatePlace').click();await v.dialog.waitFor({state:'hidden'});await v.p.locator('#stockTarget').waitFor({state:'visible'});
 assert((await v.p.locator('#stockTarget').textContent()).includes(loc));
 saved=await v.p.evaluate(()=>labStock.viewState());await openPlace(v,loc);await v.frame.locator('#back3d').click();await retained(v,saved);
 await v.p.evaluate(id=>labStock.locate(id),'R02-L04');saved=await v.p.evaluate(()=>labStock.viewState());await openPlace(v,'R02-L04');await v.frame.locator('#search').focus();await v.p.keyboard.press('Escape');await retained(v,saved);
 await v.p.evaluate(id=>labStock.locate(id),'P02-L04-B01');saved=await v.p.evaluate(()=>labStock.viewState());await openPlace(v,'P02-L04-B01');await v.p.evaluate(()=>document.querySelector('#stockWindow').close());await retained(v,saved);
 await v.p.evaluate(()=>labStock.locate('P01-L01'));saved=await v.p.evaluate(()=>labStock.viewState());await openPlace(v,'P01-L01');
 if(v.p.viewportSize().width>640)await v.p.mouse.click(1,1);else await v.frame.locator('#back3d').click();
 await retained(v,saved);
 const beforeCancel=await v.p.evaluate(()=>labStock.viewState());
 await v.p.locator('#stockCancel').click();await v.p.locator('#stockActions').waitFor({state:'hidden'});
 const afterCancel=await v.p.evaluate(()=>labStock.viewState());
 assert.deepEqual(afterCancel.camera,beforeCancel.camera);assert.equal(afterCancel.viewMode,beforeCancel.viewMode);assert(beforeCancel.zone);assert.equal(afterCancel.zone,null);assert(await v.p.locator('#clearZoneFocus').isDisabled());assert.equal(await v.p.locator('.object-meta').filter({hasText:'分区外暂时隐藏'}).count(),0);
 assert.equal(afterCancel.inventoryTarget,null);assert.equal(afterCancel.boxId,'');assert.equal(afterCancel.place,'');assert.equal(afterCancel.selectedId,null);assert.equal(await v.dialog.evaluate(d=>d.open),false);
}
async function checkGithubEntries(){
 const code='QA-GITHUB-1';
 for(const [w,entry] of [[1440,platform+'?item='+code],[390,platform+'inventory.html?book=shared&item='+code]]){
  const v=await newView(w,entry,true);
  await v.frame.locator('#modal').waitFor({state:'visible'});assert((await v.frame.locator('#modal h2').textContent()).includes('合成扫码物资'));
  assert(v.p.url().startsWith(platform+'?item='+code));assert.equal(v.ctx.pages().length,1);
  await v.p.waitForTimeout(500);assert(await v.frame.locator('#modal').evaluate(m=>m.open),'iframe load/ready must not close deep-linked detail');
  await v.frame.locator('#modal [data-action=close]').click();await v.frame.locator('#back3d').click();await v.dialog.waitFor({state:'hidden'});
  await v.p.locator('#stockOpen').click();await v.frame.locator('#connection').waitFor();await v.frame.locator('#modal').waitFor({state:'hidden'});assert.equal(await v.frame.locator('#placeFocus').isVisible(),false);assert.deepEqual(v.errs,[]);
  await v.ctx.close();console.log('PASS GitHub direct and legacy shared QR open exact item in original popup',w);
 }
 const v=await newView(390,platform+'?inventory=1&place=R02-L04-B01',true);
 await v.f.waitForFunction(()=>document.querySelector('#placeFocusText').textContent.includes('R02-L04'));
 assert(!(await v.frame.locator('#placeFocusText').textContent()).includes('B01'));await v.ctx.close();
 const unknown=await newView(390,platform+'?item=QA-NOT-FOUND',true);
 await unknown.frame.locator('#notice').waitFor({state:'visible'});assert((await unknown.frame.locator('#notice').textContent()).includes('QA-NOT-FOUND'));assert(!(await unknown.frame.locator('#modal').evaluate(m=>m.open)));await unknown.ctx.close();
 if(!candidate){
  const legacy=await newView(390,site+'/?item='+code,true);
  assert(legacy.p.url().startsWith(platform+'?item='+code));await legacy.frame.locator('#modal').waitFor({state:'visible'});assert((await legacy.frame.locator('#modal h2').textContent()).includes('合成扫码物资'));await legacy.ctx.close();
  console.log('PASS already-issued Cloud QR forwards to the canonical GitHub detail popup');
 }
 console.log('PASS place alias, unrecognized item and reopening unfiltered inventory');
}
async function create(v){
 const before=await state(v);
 await v.frame.locator('#create').click();const f=v.frame.locator('#edit');
 assert.equal(await f.locator('[name=place]').inputValue(),loc);assert(await f.locator('[name=code]').evaluate(x=>x.readOnly));
 for(const [k,val] of Object.entries({name:'合成测试物资',spec:'M12',ready:'10'}))await f.locator('[name='+k+']').fill(val);
 await f.locator('[name=category]').selectOption('__new_category__');await f.locator('[name=customCategory]').fill('测试');
 await f.locator('[type=submit]').click();await v.frame.locator('#modal').waitFor({state:'hidden',timeout:wait});
 const after=await state(v),made=after.items.filter(i=>!before.items.some(j=>j.code===i.code));assert.equal(made.length,1);assert.match(made[0].code,/^WZ-\d{4,}$/);return made[0].code;
}
async function edit(v,code,num){
 await v.frame.locator('[data-action=edit][data-code="'+code+'"]').click();await v.frame.locator('#edit [name=ready]').fill(String(num));await v.frame.locator('#edit [type=submit]').click();await v.frame.locator('#modal').waitFor({state:'hidden',timeout:wait});
}
try{
 if(entriesOnly){assert(mockStock,'Entry-only tests require mock-stock');await checkGithubEntries();}
 else{
 const A=await newView(1440),B=await newView(390);
 const first=await state(A),other=await state(B);assert.equal(first.version,other.version);assert.deepEqual(first.items,other.items);
 if(qa){
  assert(first.items.some(i=>i.code.startsWith('QA-'))&&first.items.every(i=>i.code.startsWith('QA-')||(/^WZ-\d{4,}$/.test(i.code)&&i.name==='合成测试物资'&&i.category==='测试'))&&first.version>=7,'QA isolation not verified; no write performed');
  const base=first.version;
  await openPlace(A,loc);await openPlace(B,loc);
  const c=await create(A);await version(B,base+1);await B.frame.locator('[data-action=edit][data-code="'+c+'"]').waitFor();await edit(B,c,9);await version(A,base+2);
  async function race(v,n){return v.f.evaluate(async({code,version,n})=>{
    const x=await(await fetch('/api/state')).json(),s=await(await fetch('/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).json();
    const i=x.items.find(i=>i.code===code);i.positions[0].ready=n;
    const w=await fetch('/api/change',{method:'POST',headers:{'Content-Type':'application/json','X-Edit-Session':s.session,'X-Edit-CSRF':s.csrf},body:JSON.stringify({action:'edit',code,item:i,version,request:crypto.randomUUID().replaceAll('-','')})});return w.status;
   },{code:c,version:base+2,n})}
  assert.deepEqual((await Promise.all([race(A,7),race(B,8)])).sort(),[200,409]);await version(A,base+3);
  await A.frame.locator('[data-action=archive][data-code="'+c+'"]').click();await A.frame.locator('[data-action=confirmarchive]').click();await A.frame.locator('#modal').waitFor({state:'hidden'});await version(B,base+4);
  await B.frame.locator('[data-tab=archived]').click();await B.frame.locator('[data-action=restore][data-code="'+c+'"]').click();await B.frame.locator('[data-action=confirmrestore]').click();await B.frame.locator('#modal').waitFor({state:'hidden'});await version(A,base+5);
  const qr=await A.f.evaluate(c=>StockLabels.link(c,'shared'),c);assert.equal(qr,platform+'?item='+c);
  await A.frame.locator('[data-action=label][data-code="'+c+'"]').click();await A.frame.locator('#copies').fill('19');await A.frame.locator('#copies').dispatchEvent('change');assert.equal(await A.frame.locator('#preview .stock-label-page').count(),2);
  const dp=A.p.waitForEvent('download',{timeout:60000});await A.frame.locator('[data-action=download]').click();const d=await dp;await d.saveAs(join(tmpdir(),'lab102-embed-qa.pdf'));
  await A.f.evaluate(()=>window.print=()=>{window.__printCalled=true;});await A.frame.locator('[data-action=print]').click();await A.f.waitForFunction(()=>window.__printCalled===true);assert.equal(await A.frame.locator('#stockLabelPrint .stock-label-page').count(),2);await A.f.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  await A.frame.locator('#modal [data-action=close]').click();await A.frame.locator('[data-action=locate][data-code="'+loc+'"]').first().click();await A.dialog.waitFor({state:'hidden'});assert((await A.p.locator('#stockTarget').textContent()).includes(loc));
  console.log('PASS isolated two-browser create/edit/auto-refresh, concurrent conflict, archive/restore, stable QR, iframe PDF download and print, exact box localization');
 }else{
  assert(first.items.every(i=>!('owner'in i||'alias'in i))&&!('orders'in first||'users'in first));assert(first.initialized);
  await openPlace(A,loc);await A.frame.locator('#back3d').click();await A.dialog.waitFor({state:'hidden'});await A.p.evaluate(()=>labStock.open(''));await A.frame.locator('#connection').waitFor();assert(await A.dialog.evaluate(d=>d.open));assert.equal(A.ctx.pages().length,1);
  await A.frame.locator('#back3d').click();await checkOverview(A);await checkExit(A);await checkExit(B);
  console.log(mockStock?'PASS mocked inventory, original popup open/close/reopen and exact filtering':'PASS actual live shared data, no real write, original popup open/close/reopen and box filtering');
  console.log('PASS ordinary exits, Escape, native close, backdrop and mobile retain exact prior camera; explicit location/cancel still work');
 }
 assert.deepEqual(A.errs,[]);assert.deepEqual(B.errs,[]);
 await A.ctx.close();await B.ctx.close();if(mockStock)await checkGithubEntries();
 }
}finally{await br.close()}
