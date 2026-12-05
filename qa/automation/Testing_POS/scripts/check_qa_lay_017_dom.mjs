import{chromium}from'@playwright/test';import assert from'node:assert/strict';import{dragPoints,tableReadability,nativeSwipe}from'./check_qa_lay_017.mjs';
const b=await chromium.launch(process.env.QA017_BROWSER_PATH?{executablePath:process.env.QA017_BROWSER_PATH}:{});try{
 const c=await b.newContext({viewport:{width:375,height:812},isMobile:true,hasTouch:true});const p=await c.newPage();
 await p.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;height:1800px}#s{margin:12px;width:330px;overflow:auto}#size{width:432px;height:260px}#c{position:relative;width:960px;height:576px;transform:scale(.45);transform-origin:0 0;background:#eee}button{position:absolute;left:96px;top:96px;width:96px;height:96px;touch-action:none}.nova-floor-top{display:block;white-space:nowrap}</style><div id="s"><div id="size"><div id="c"><button><span class="nova-floor-top"><strong>OWN</strong></span></button></div></div></div>');
 assert.equal((await p.locator('button').evaluate(tableReadability,'OWN')).readable,true);
 await p.locator('.nova-floor-top').evaluate(e=>{e.style.width='1px';e.style.overflow='hidden';});assert.equal((await p.locator('button').evaluate(tableReadability,'OWN')).readable,false);
 await p.locator('.nova-floor-top').evaluate(e=>e.removeAttribute('style'));await p.evaluate(()=>{const z=document.createElement('div');z.id='cover';z.style='position:fixed;inset:0;background:white;z-index:999';document.body.appendChild(z);});assert.equal((await p.locator('button').evaluate(tableReadability,'OWN')).readable,false);await p.locator('#cover').evaluate(e=>e.remove());
 await p.evaluate(()=>{window.events=[];for(const type of['pointerdown','pointermove','pointerup'])document.querySelector('button').addEventListener(type,e=>{window.events.push({type,touch:e.pointerType==='touch',trusted:e.isTrusted});if(type==='pointerdown')e.target.setPointerCapture(e.pointerId);});});
 const client=await c.newCDPSession(p),cb=await p.locator('#c').boundingBox(),tb=await p.locator('button').boundingBox();const pts=dragPoints({...cb,cols:20},tb,{x:4,y:3},{width:375,height:812});
 await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...pts.start,id:1}]});await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...pts.end,id:1}]});await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 assert.ok(await p.evaluate(()=>['pointerdown','pointermove','pointerup'].every(type=>window.events.some(e=>e.type===type&&e.touch&&e.trusted))),'trusted CDP touch input');
 await p.locator('button').evaluate(e=>{e.style.left='192px';e.style.top='144px';});
 await nativeSwipe(client,{x:300,y:200},{x:235,y:200});await p.waitForTimeout(350);
 const scroll=await p.locator('#s').evaluate(e=>e.scrollLeft);assert.ok(scroll>10,'raw native horizontal touch scroll');const after=await p.locator('#c').boundingBox();assert.ok(after.x<cb.x-10);const moved=dragPoints({...after,cols:20},await p.locator('button').boundingBox(),{x:6,y:4},{width:375,height:812});assert.ok(moved.end.x<163.2,'fresh transformed canvas origin');
 console.log('NATIVE_SCROLL '+JSON.stringify({scrollLeft:scroll,canvas_before:cb.x,canvas_after:after.x}));
 console.log('6/6 native touch, scroll, transformed-origin and readability checks passed');await c.close();
}finally{await b.close();}
