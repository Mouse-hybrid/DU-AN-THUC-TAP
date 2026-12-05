import assert from 'node:assert/strict';
import { freshPair } from './pwa_layout_policy.mjs';

// BrowserContext routing covers worker-owned outgoing fetches. Never call request.frame()
// on those requests; it throws. Only the exact owned table projection is retained.
export async function readOnlyTraffic(context,{base,table,report,phase}) {
 const pending=new Set(),requestPhases=new WeakMap(),writes=new WeakSet();
 report.browser_write_attempts??=[];report.browser_reads??=[];
 const recordWrite=q=>{if(['GET','HEAD','OPTIONS'].includes(q.method())||writes.has(q))return;writes.add(q);const u=new URL(q.url());report.browser_write_attempts.push({method:q.method(),owner:q.serviceWorker()?'worker':'page',phase:phase(),path:u.origin===base&&u.pathname==='/api/v1/tables'?'/api/v1/tables':'REDACTED_ROUTE'});};
 context.on('request',q=>{requestPhases.set(q,phase());recordWrite(q);});
 await context.route('**/*',async route=>{
  const q=route.request(),u=new URL(q.url());
  if(!['GET','HEAD','OPTIONS'].includes(q.method())){
   recordWrite(q);
   return route.abort('blockedbyclient');
  }
  if(u.origin!==base||phase().startsWith('offline'))return route.abort('internetdisconnected');
  return route.continue();
 });
 context.on('response',res=>{
  const q=res.request(),u=new URL(q.url());
  if(q.method()!=='GET'||u.origin!==base||u.pathname!=='/api/v1/tables')return;
  const responsePhase=requestPhases.get(q)??phase();
  const p=(async()=>{try{
   const owned=typeof table==='function'?table():table;if(!owned)return;const rows=await res.json();if(!Array.isArray(rows))return;const own=rows.filter(x=>x.id===owned.id);if(own.length!==1)return;const t=own[0];
   if(t.code!==owned.code||t.area_id!==owned.area_id||t.seats!==owned.seats||t.shape!==owned.shape||t.rotated!==owned.rotated)return;
   report.browser_reads.push({phase:responsePhase,http:res.status(),owner:q.serviceWorker()?'worker':'page',from_worker:res.fromServiceWorker(),id:t.id,pos_x:t.pos_x,pos_y:t.pos_y});
  }catch{}})();pending.add(p);p.finally(()=>pending.delete(p));
 });
 return{drain:async()=>{while(pending.size)await Promise.all([...pending]);},fresh:()=>freshPair(report.browser_reads,(typeof table==='function'?table():table)?.id,4,3)};
}
export async function controlled(page){
 await page.evaluate(async()=>{
  const reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('WORKER_READY_TIMEOUT')),20000))]);
  if(!reg.active)throw Error('WORKER_NOT_ACTIVE');
 });
 if(!await page.evaluate(()=>!!navigator.serviceWorker.controller))await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated',{},{timeout:20000});
}
export async function cacheOwn(page,{area,table}){
 return page.evaluate(async({area,table})=>{
  if(!await caches.has('nova-api'))return false;const c=await caches.open('nova-api');
  let hasTable=false,hasArea=false;for(const req of await c.keys()){
   const p=new URL(req.url).pathname;if(!['/api/v1/tables','/api/v1/areas'].includes(p))continue;
   const res=await c.match(req);if(res.status!==200)continue;let rows;try{rows=await res.json();}catch{continue;}if(!Array.isArray(rows))continue;
   if(p.endsWith('/tables'))hasTable=rows.filter(x=>x.id===table.id).length===1&&rows.some(x=>x.id===table.id&&x.code===table.code&&x.area_id===area.id&&x.seats===table.seats&&x.shape===table.shape&&x.rotated===table.rotated&&x.pos_x===2&&x.pos_y===2);
   if(p.endsWith('/areas'))hasArea=rows.some(x=>x.id===area.id&&x.name===area.name&&x.cols===area.cols&&x.rows===area.rows);
  }return hasTable&&hasArea;
 },{area,table});
}
export async function outboxEmpty(page){return page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('nova.outbox.q.')).every(k=>{try{const rows=JSON.parse(localStorage.getItem(k));return Array.isArray(rows)&&rows.length===0;}catch{return false;}}));}
export async function uiOwn(page,h,x,y,expect){
 const btn=page.getByRole('button',{name:'Bàn vuông / chữ nhật '+h.table.code+', 4 chỗ',exact:true});await expect(btn).toHaveCount(1);
 await expect.poll(()=>btn.evaluate((el,{cols})=>{const canvas=el.closest('[data-drop="canvas"]');if(!canvas)return null;const unit=parseFloat(getComputedStyle(canvas).width)/cols;const css=getComputedStyle(el);return{x:Math.round(parseFloat(css.left)/unit*1000)/1000,y:Math.round(parseFloat(css.top)/unit*1000)/1000};},{cols:h.area.cols})).toEqual({x,y});return btn;
}
export async function selectOwnedArea(page,h,expect){const tab=page.getByRole('tab',{name:h.area.name,exact:true});await expect(tab).toBeVisible();if(await tab.getAttribute('aria-selected')!=='true')await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');}
