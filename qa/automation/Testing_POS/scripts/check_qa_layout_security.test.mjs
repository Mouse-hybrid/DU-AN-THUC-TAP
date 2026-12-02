import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {validate} from './check_qa_layout_security.mjs';
const sha='a'.repeat(40),ctx={app:sha,qa:'b'.repeat(40),run:'123',attempt:'1'};
const stages=['SUPERVISOR','CASHIER','WAITER','KITCHEN','QA2','QA3'];
function crc(b){let c=0xffffffff;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function png(){const chunk=(t,b)=>{const type=Buffer.from(t),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(b.length);sum.writeUInt32BE(crc(Buffer.concat([type,b])));return Buffer.concat([size,type,b,sum]);};const h=Buffer.alloc(13);h.writeUInt32BE(200);h.writeUInt32BE(30,4);h[8]=8;h[9]=6;return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.alloc(30*801))),chunk('IEND',Buffer.alloc(0))]);}
function sample(){const dir=mkdtempSync(join(tmpdir(),'layout-security-'));const image=png();
 const r={run_id:'QA_SEC_test',result:'PASSED',build_before:sha,build_after:sha,build_stable:true,qa_sha:ctx.qa,ci_run_id:ctx.run,ci_run_attempt:ctx.attempt,secrets_recorded:false,cleanup_pass:true,
 outlet_ids:{qa3:'outlet3',qa2:'outlet2'},cases:{'QA-LAY-013':{result:'PASSED'},'QA-LAY-014':{result:'PASSED'}},checks:{no_session_order_payment:true,other_layouts_unchanged:true,only_owned_ui_write:true},
 fixtures:[{outlet:'qa3',table_id:'table3',area_id:'area3',cleanup:{table_inactive:true,area_inactive:true}},{outlet:'qa2',table_id:'table2',area_id:'area2',cleanup:{table_inactive:true,area_inactive:true}}],
 roles:['SUPERVISOR','CASHIER','WAITER','KITCHEN'].map(role=>({role,list_tables:200,list_areas:200,table_patch:role==='SUPERVISOR'?200:403,area_patch:role==='SUPERVISOR'?null:403,ui:role==='SUPERVISOR'?'ALLOWED':'DENIED',unchanged:true})),
 directions:['qa2_to_qa3','qa3_to_qa2'].map(direction=>({direction,table_get:404,table_patch:404,area_patch:404,denial_no_leak:true,lists_own_only:true,ui_own_only:true,both_unchanged:true})),
 ui_writes:[{method:'PATCH',path:'/api/v1/tables/table3',http:200}],screenshots:stages.map(stage=>{const file='QA_SEC_test_'+stage+'.png';writeFileSync(join(dir,file),image);return{stage,file,sha256:createHash('sha256').update(image).digest('hex')};})};return{dir,r};}
const cases=[['complete security evidence',()=>{},null],['missing reverse direction',r=>r.directions.pop(),'direction'],['duplicated direction',r=>r.directions[1]=r.directions[0],'direction'],['missing role',r=>r.roles.pop(),'role'],['role can write',r=>r.roles[1].table_patch=200,'role'],['foreign data leak',r=>r.directions[0].denial_no_leak=false,'direction'],['changed foreign snapshot',r=>r.directions[1].both_unchanged=false,'direction'],['same outlets',r=>r.outlet_ids.qa2=r.outlet_ids.qa3,'outlet'],['cleanup failure',r=>r.fixtures[1].cleanup.area_inactive=false,'cleanup'],['stale build',r=>r.build_after='c'.repeat(40),'build'],['stale run',r=>r.ci_run_id='old','provenance'],['unexpected write',r=>r.ui_writes.push({method:'POST',path:'/api/v1/orders',http:201}),'writes'],['missing image',(r,d)=>rmSync(join(d,r.screenshots[0].file)),'image'],['tampered image',(r,d)=>writeFileSync(join(d,r.screenshots[0].file),'bad'),'image'],['empty checks',r=>r.checks={},'checks']];
cases.push(['truncated image with matching hash',(r,d)=>{const b=png().subarray(0,33);writeFileSync(join(d,r.screenshots[0].file),b);r.screenshots[0].sha256=createHash('sha256').update(b).digest('hex');},'image']);
cases.push(['cleanup recovery error',r=>r.fixtures[0].cleanup.errors=['unresolved'],'cleanup'],['interrupted passed report',r=>r.interrupted=true,'execution error'],['error alongside Passed',r=>r.error='failure','execution error'],['cleanup error alongside Passed',r=>r.cleanup_error='unverified','execution error']);
for(const [name,mutate,wanted] of cases)test(name,()=>{const f=sample();try{mutate(f.r,f.dir);const errors=validate(f.r,f.dir,ctx);if(wanted)assert.ok(errors.some(e=>e.includes(wanted)),JSON.stringify(errors));else assert.deepEqual(errors,[]);}finally{rmSync(f.dir,{recursive:true,force:true});}});
