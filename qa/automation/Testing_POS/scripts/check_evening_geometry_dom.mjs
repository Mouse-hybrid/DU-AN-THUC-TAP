import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {extractTicketGeometry} from './extract_evening_geometry.mjs';
const browser=await chromium.launch({headless:true});
try{const p=await browser.newPage();
for(const [name,css,text,expected] of [['wrap','width:180px;white-space:normal','short text',false],['nowrap','width:80px;white-space:nowrap;overflow:hidden','Long visible text hidden past the right edge',true],['vertical','width:100px;height:15px;overflow:hidden','Long wrapped text that fills multiple rows and must be reported',true],['clamp','width:90px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden','Long line-clamped content invisible below the first line',true]]){
 await p.setContent(`<article class="nova-kds-ticket" style="width:240px;padding:12px"><h2 style="${css}">${text}</h2><button class="nova-kds-action">Start</button></article>`);
 const m=await p.locator('article').evaluate(extractTicketGeometry);assert.equal(m.fields.find(x=>x.name==='name').hidden_clip,expected,name);
}console.log('4/4 real DOM geometry checks passed');}finally{await browser.close();}
