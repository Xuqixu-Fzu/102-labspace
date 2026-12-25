import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
const srv=createServer(async(req,res)=>{
  const path=req.url.split('?')[0].replace('/102-labspace/','')||'index.html';
  if(!/^(index\.html|inventory\.html|(?:assets|src)\/[\w.-]+\.(?:js|css))$/.test(path)){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',({'js':'text/javascript',html:'text/html',css:'text/css'})[path.split('.').at(-1)]+'; charset=utf-8');
  res.end(await readFile(new URL('../'+path,import.meta.url)));
});
srv.listen(0,'127.0.0.1');await once(srv,'listening');
const url=process.env.LABSPACE_QA_URL||'http://127.0.0.1:'+srv.address().port+'/102-labspace/';
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [1440,390]){
  const p=await browser.newPage({viewport:{width,height:900}});
  const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});
  p.setDefaultTimeout(5500);
  await p.goto(url);await p.locator('#uiBoot').waitFor({state:'hidden',timeout:30000});
  const slots=await p.evaluate(()=>inventoryMap.slots.map(b=>b.id));
  assert.equal(new Set(slots).size,46);assert(!slots.some(x=>x.startsWith('R02-L04-B')));
  const f=p.frameLocator('#stockWindow iframe');
  const click=a=>f.locator('[data-a="'+a+'"]').first().click();
  const fill=(name,s)=>f.locator('[name="'+name+'"]').fill(s);
  const submit=async()=>{await f.locator('#change footer .primary').click();await f.locator('#modal').waitFor({state:'hidden'});};
  await p.click('#stockOpen');await f.locator('.racks').waitFor();
  assert(await p.locator('#stockOpen').evaluate(b=>b.getBoundingClientRect().right<=innerWidth));
  await click('back');
  const overview=()=>p.waitForFunction(()=>!document.querySelector('#stockWindow').open&&document.querySelector('#stockTarget').hidden&&document.querySelector('[data-view="door"]').classList.contains('active')&&!labspaceStatus().selected);
  await overview();
  const tests=width===1440?[...slots,'R02-L04','R02-L04']:['R01-L04-B03','R02-L04','P02-L02-B02'];
  let checkedWorktop=false;
  for(const id of tests){
    await p.evaluate(id=>labStock.locate(id),id);await p.waitForTimeout(350);
    const part=id==='R02-L04'&&checkedWorktop?'platform':'';if(id==='R02-L04')checkedWorktop=true;
    const pt=await p.evaluate(({id,part})=>labStock.center(id,part),{id,part});
    const rect=await p.locator('#scene').boundingBox();
    await p.mouse.click(rect.x+pt.x,rect.y+pt.y);
    await p.locator('#stockTarget').waitFor({state:'visible'});
    assert.equal(await p.locator('#stockTarget').getAttribute('data-place'),id,'first box click must select exact physical box');
    assert.equal(await p.locator('#stockWindow').evaluate(d=>d.open),false,'first box click must not open dialog');
    assert(await p.locator('#stockActions').evaluate(el=>{const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();return a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1;}));
    const before=await p.evaluate(()=>labStock.viewState());
    await p.locator('#stockTarget').click();
    try{await f.locator('.location .chosen[data-id="'+id+'"]').waitFor({state:'visible',timeout:3000});}
    catch(e){console.log('FAILED',id,pt,await p.locator('#stockTarget').textContent());throw e;}
    if(id==='R02-L04')assert.equal(await f.locator('.location [data-id^="R02-L04-B"]').count(),0);
    await click('back');await p.locator('#stockWindow').waitFor({state:'hidden'});
    await p.waitForFunction(before=>JSON.stringify(labStock.viewState())===JSON.stringify(before),before);
    assert.deepEqual(await p.evaluate(()=>labStock.viewState()),before);
  }
  await p.evaluate(()=>labStock.locate('R01-L04-B03'));await p.waitForTimeout(300);
  const clicked=await p.evaluate(()=>labStock.center('R01-L04-B03')),sceneRect=await p.locator('#scene').boundingBox();
  await p.mouse.click(sceneRect.x+clicked.x,sceneRect.y+clicked.y);
  await p.locator('#stockCancel').waitFor({state:'visible'});
  const saved=await p.evaluate(()=>labStock.viewState());
  await p.locator('#stockCancel').click();await p.locator('#stockActions').waitFor({state:'hidden'});
  const cancelled=await p.evaluate(()=>labStock.viewState());
  assert.deepEqual(cancelled.camera,saved.camera);assert.equal(cancelled.viewMode,saved.viewMode);assert(saved.zone);assert.equal(cancelled.zone,null);
  assert.equal(cancelled.inventoryTarget,null);assert.equal(cancelled.boxId,'');assert.equal(cancelled.place,'');assert.equal(cancelled.selectedId,null);
  assert.equal(await p.locator('#stockWindow').evaluate(d=>d.open),false);
  assert(await p.locator('#clearZoneFocus').isDisabled());assert.equal(await p.locator('.object-meta').filter({hasText:'分区外暂时隐藏'}).count(),0);await overview();
  console.log('PASS real box/worktop pick, opt-in dialog, exact view retention and cancel',width,tests.length);
  await p.evaluate(()=>labStock.open('R01-L04-B03'));
  await click('box');await fill('box','BOX-01');await fill('name','测试箱');
  assert.equal(await f.locator('[name=slot]').inputValue(),'R01-L04-B03');
  await submit();await click('create');await fill('code','TEST-01');await fill('name','测试件');await fill('category','测试');
  assert.equal(await f.locator('[name=place]').inputValue(),'BOX-01');await submit();
  await f.locator('#results [data-a=locate]').first().click();
  assert.match(await p.locator('#stockTarget').textContent(),/R01-L04-B03/);
  await p.click('#stockTarget');await click('borrow');await fill('borrower','QA');await fill('purpose','QA');await fill('due','2099-01-01');await submit();
  await f.locator('[data-id=arrows]').click();await click('return');await submit();
  await click('back');await p.reload();await p.waitForFunction(()=>window.labStock);
  await p.evaluate(()=>labStock.open('R01-L04-B03'));await f.locator('#results [data-a=borrow]').waitFor();
  assert.deepEqual(errors,[]);console.log('PASS bind, create, locate, loan, return, reload',width);
  await p.close();
 }
}finally{await browser.close();srv.close();}
