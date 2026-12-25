import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const srv=createServer(async(req,res)=>{
 const f=req.url.split('?')[0].replace(/^\//,'')||'inventory.html';
 if(!/^(inventory\.html|src\/[\w.-]+\.(?:js|css))$/.test(f)){res.writeHead(404).end();return;}
 try{res.setHeader('Content-Type',({'js':'text/javascript',html:'text/html',css:'text/css'})[f.split('.').at(-1)]+'; charset=utf-8');res.end(await readFile(new URL('../'+f,import.meta.url)));}catch{res.writeHead(404).end()}
});
srv.listen(0,'127.0.0.1');await once(srv,'listening');
const url='http://127.0.0.1:'+srv.address().port+'/inventory.html', browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const p=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(url);await p.locator('.racks').waitFor();
 const urls=await p.evaluate(()=>[StockLabels.link('WZ-0001','shared'),StockLabels.link('QA-01','draft')]);assert.equal(urls[0],'https://xuqixu-fzu.github.io/102-labspace/?item=WZ-0001');assert.equal(urls[1],'https://xuqixu-fzu.github.io/102-labspace/inventory.html?book=draft&item=QA-01');
 await p.evaluate(async()=>{
   const domain=stockStore.domain,map=inventoryMap;
   let s=domain.initial();
   for(let n=1;n<=19;n++)s=domain.change(s,{action:'create',code:'QA-'+String(n).padStart(2,'0'),name:'测试物资 '+n,category:'测试',unit:'件',spec:'M12',mode:'逐件借还',qty:1,place:map.layers[0].id,request:String(n).padStart(32,'0')}).data;
   localStorage.setItem('labspace.102.inventory.v1',JSON.stringify(s));
 });
 await p.reload();await p.locator('[data-id=box][data-a=tab]').click();
 assert.equal(await p.locator('[data-label-code]').count(),19);
 await p.locator('[data-a=selectFiltered]').click();await p.locator('[data-a=labels]').click();
 assert.equal(await p.locator('#labelPreview svg').count(),19);
 assert.equal(await p.locator('#labelPreview .stock-label-page').count(),2);
 await p.evaluate(()=>window.print=()=>{});
 await p.locator('[data-a=printLabels]').click();await p.waitForFunction(()=>document.body.classList.contains('printing-stock-labels'));
 const pdf=join(tmpdir(),'labspace-synthetic-labels-qa.pdf');await p.pdf({path:pdf,format:'A4',preferCSSPageSize:true,printBackground:true});
 await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 await p.locator('[data-a=close]').first().click();
 await p.locator('[data-a=detail][data-id^="QA-01|"]').first().click();assert.equal(await p.locator('.item-qr-inline > svg').count(),1);
 await p.locator('#modal [data-a=undoCreate]').click();await p.locator('[name=note]').fill('测试撤销');await p.locator('#change footer .primary').click();await p.locator('#modal').waitFor({state:'hidden'});
 await p.locator('[data-a=detail][data-id^="QA-01|"]').first().click();await p.locator('#modal [data-a=unarchive]').click();await p.locator('[name=note]').fill('测试恢复');await p.locator('#change footer .primary').click();await p.locator('#modal').waitFor({state:'hidden'});
 await p.goto(url+'?book=shared&item=QA-02');await p.locator('.qr-notice').waitFor();assert.equal(await p.locator('#modal').evaluate(m=>m.open),false);
 assert.deepEqual(errors,[]);console.log('PASS batch 19 labels / 2 intended sheets, undo and restore UI, shared QR isolation; PDF '+pdf);
}finally{await browser.close();srv.close();}
