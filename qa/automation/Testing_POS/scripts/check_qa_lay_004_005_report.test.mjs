import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {validate} from './check_qa_lay_004_005_report.mjs';
const sha='6d911a145e1f8acf003bd1242360a362a733aa0c';
const ctx={app:sha,qa:'a'.repeat(40),run:'123',attempt:'1'};
const tableId='11111111-1111-4111-8111-111111111111',areaId='22222222-2222-4222-8222-222222222222';
const snap=(x,y)=>({id:tableId,code:'QA-LAY-test',seats:4,area_id:areaId,pos_x:x,pos_y:y});
function crc(b){let c=0xffffffff;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function png(){const chunk=(t,b)=>{const type=Buffer.from(t),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(b.length);sum.writeUInt32BE(crc(Buffer.concat([type,b])));return Buffer.concat([size,type,b,sum]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(200);ihdr.writeUInt32BE(30,4);ihdr[8]=8;ihdr[9]=6;return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc(30*(1+200*4)))),chunk('IEND',Buffer.alloc(0))]);}
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'qa-layout-'));
 const image=png();
 for(const s of ['saved','reload','second_context','moved','cleanup'])writeFileSync(join(dir,'QA_LAYOUT_test_'+s+'.png'),image);
 const report={run_id:'QA_LAYOUT_test',result:'PASSED',build_before:sha,build_after:sha,build_stable:true,qa_sha:ctx.qa,ci_run_id:'123',ci_run_attempt:'1',
 secrets_recorded:false,token_recorded:false,cleanup_pass:true,independent_logins:2,
 cases:{'QA-LAY-004':{result:'PASSED',checks:{saved:true,reload:true,independent_context:true,no_duplicate:true},snapshots:{saved:snap(4,3),reload:snap(4,3),second_context:snap(4,3)}},'QA-LAY-005':{result:'PASSED',checks:{mouse_drag:true,same_id:true,same_area:true,only_position_changed:true,no_session_order_payment:true},before:snap(4,3),after:snap(7,4)}},
 checks:{other_layouts_unchanged:true,only_expected_ui_writes:true},cleanup:{table_inactive:true,area_inactive:true},
 fixture:{table_id:tableId,table_code:'QA-LAY-test',area_id:areaId},ui_writes:[{method:'PATCH',path:'/api/v1/tables/'+tableId,http:200},{method:'PATCH',path:'/api/v1/tables/'+tableId,http:200}],
 screenshots:Array.from({length:5},(_,i)=>({stage:['saved','reload','second_context','moved','cleanup'][i],file:'QA_LAYOUT_test_'+['saved','reload','second_context','moved','cleanup'][i]+'.png',sha256:createHash('sha256').update(image).digest('hex')}))};
 return {dir,report};
}
function check(mutate,expected){const f=fixture();try{mutate(f.report,f.dir);const errors=validate(f.report,f.dir,ctx);if(expected)assert.ok(errors.some(x=>x.includes(expected)),JSON.stringify(errors));else assert.deepEqual(errors,[]);}finally{rmSync(f.dir,{recursive:true,force:true});}}
test('complete matching evidence accepted',()=>check(()=>{}));
for(const [name,mutate,expected] of [
 ['cleanup failure',r=>r.cleanup_pass=false,'cleanup'],
 ['missing case',r=>delete r.cases['QA-LAY-005'],'case'],
 ['false check',r=>r.cases['QA-LAY-004'].checks.reload=false,'checks'],
 ['stale build',r=>r.build_after='b'.repeat(40),'build'],
 ['wrong run provenance',r=>r.ci_run_id='124','provenance'],
 ['missing image',(r,d)=>rmSync(join(d,r.screenshots[0].file)),'image'],
 ['changed image',(r,d)=>writeFileSync(join(d,r.screenshots[0].file),'changed'),'image'],
 ['unexpected order write',r=>r.ui_writes.push({method:'POST',path:'/api/v1/orders',http:201}),'writes'],
 ['path traversal',r=>r.screenshots[0].file='../proof.png','image'],
 ['same login reused',r=>r.independent_logins=1,'logins'],
 ['empty checks',r=>r.cases['QA-LAY-004'].checks={},'checks'],
 ['truncated PNG despite matching hash',(r,d)=>{const b=png().subarray(0,33);writeFileSync(join(d,r.screenshots[0].file),b);r.screenshots[0].sha256=createHash('sha256').update(b).digest('hex');},'image'],
 ['one image reused for stages',r=>r.screenshots.forEach(s=>s.file=r.screenshots[0].file),'image'],
 ['missing saved positions',r=>delete r.cases['QA-LAY-004'].snapshots,'position'],
 ['wrong independent position',r=>r.cases['QA-LAY-004'].snapshots.second_context.pos_x=9,'position'],
 ['different table moved',r=>r.cases['QA-LAY-005'].after.id='different','position'],
 ['no position change',r=>r.cases['QA-LAY-005'].after=snap(4,3),'position']
])test(name,()=>check(mutate,expected));
