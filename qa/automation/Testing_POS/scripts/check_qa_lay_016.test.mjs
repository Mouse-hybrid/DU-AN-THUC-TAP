import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {validate,allowedPositionWrite,reconciledBeforeRetry,definitiveCreateRejection,ownedLayoutSnapshot} from './check_qa_lay_016.mjs';

const cfg={app:'6d911a145e1f8acf003bd1242360a362a733aa0c',qa:'7c825619b314955709b148038b60f4a756657adb',run:'123',attempt:'1'};
const table={id:'11111111-1111-4111-8111-111111111111',code:'QR016ab12',area_id:'22222222-2222-4222-8222-222222222222',seats:4,pos_x:2,pos_y:2,rotated:false};
const at=(x,y)=>({...table,pos_x:x,pos_y:y});
const checks={error_visible:true,server_verified:true,no_duplicate:true,reloaded_matches_server:true,empty_fixture:true};
const crc=b=>{let c=0xffffffff;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;};
function png(){const chunk=(name,data)=>{const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(name,4);data.copy(b,8);b.writeUInt32BE(crc(b.subarray(4,b.length-4)),b.length-4);return b;};const h=Buffer.alloc(13);h.writeUInt32BE(160);h.writeUInt32BE(40,4);h[8]=8;h[9]=6;return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.alloc(40*(160*4+1)))),chunk('IEND',Buffer.alloc(0))]);}
function sample(){
 const dir=mkdtempSync(join(tmpdir(),'lay016-'));
 const r={run_id:'QA_REC_TEST',result:'PASSED',test_refs:['QA-LAY-016'],qa_sha:cfg.qa,ci_run_id:cfg.run,ci_run_attempt:cfg.attempt,build_before:cfg.app,build_after:cfg.app,build_stable:true,secrets_recorded:false,token_recorded:false,fixture:{table_id:table.id,area_id:table.area_id,table_code:table.code},cleanup_pass:true,cleanup:{table_inactive:true,area_inactive:true,errors:[]},checks:{other_layouts_unchanged:true,no_session_order_payment:true,only_owned_ui_writes:true},blocked_writes:[],ui_writes:[],screenshots:[],branches:{before_send:{result:'PASSED',checks:{...checks,user_retry_succeeded:true},before:at(2,2),server_after_fault:at(2,2),after_recovery:at(3,2),attempts:[{seq:1,forwarded:false},{seq:2,forwarded:false}],timeline:[]},after_commit:{result:'PASSED',checks:{...checks,reconciled_before_retry:true},before:at(3,2),server_after_fault:at(3,3),after_recovery:at(3,3),attempts:[{seq:1,forwarded:true,http:200},{seq:4,forwarded:false}],timeline:[{seq:1,kind:'patch_attempt'},{seq:2,kind:'commit_confirmed',table:at(3,3)},{seq:3,kind:'browser_read',http:200,table:at(3,3)},{seq:4,kind:'patch_attempt'}]}}};
 r.ui_writes=['before_send','before_send','user_retry','after_commit','after_commit'].map(phase=>({method:'PATCH',url:'https://staging.novapos.io.vn/api/v1/tables/'+table.id,path:'/api/v1/tables/'+table.id,phase,pos_x:3,pos_y:phase==='after_commit'?3:2}));
 const pre=r.branches.before_send,post=r.branches.after_commit;
 pre.attempts=[{seq:1,forwarded:false,abort_seq:2,aborted:true},{seq:3,forwarded:false,abort_seq:4,aborted:true}];
 pre.timeline=[{seq:1,kind:'patch_attempt'},{seq:2,kind:'request_aborted',attempt_seq:1,delivered:true},{seq:3,kind:'patch_attempt'},{seq:4,kind:'request_aborted',attempt_seq:3,delivered:true},{seq:5,kind:'browser_read_started'},{seq:6,kind:'browser_read',start_seq:5,http:200,table:at(2,2)},{seq:7,kind:'patch_attempt'},{seq:8,kind:'user_retry_confirmed',attempt_seq:7,http:200}];
 post.attempts=[{seq:9,forwarded:true,http:200,abort_seq:11,aborted:true},{seq:14,forwarded:false,abort_seq:15,aborted:true}];
 post.timeline=[{seq:9,kind:'patch_attempt'},{seq:10,kind:'commit_confirmed',attempt_seq:9,table:at(3,3)},{seq:11,kind:'response_aborted',attempt_seq:9,delivered:true},{seq:12,kind:'browser_read_started'},{seq:13,kind:'browser_read',start_seq:12,http:200,table:at(3,3)},{seq:14,kind:'patch_attempt'},{seq:15,kind:'request_aborted',attempt_seq:14,delivered:true}];
 [1,3,7,9,14].forEach((seq,i)=>r.ui_writes[i].seq=seq);r.ui_writes[2].http=200;
 for(const stage of ['before_send_error','before_send_recovered','after_commit_error','after_commit_recovered']){const file=r.run_id+'_'+stage+'.png',b=png();writeFileSync(join(dir,file),b);r.screenshots.push({stage,file,sha256:createHash('sha256').update(b).digest('hex')});}
 return{r,dir};
}
function withReport(fn){const x=sample();try{fn(x);}finally{rmSync(x.dir,{recursive:true,force:true});}}
test('complete synthetic policy report accepted',()=>withReport(({r,dir})=>assert.deepEqual(validate(r,dir,cfg),[])));
for(const [label,mutate] of [
 ['Failed result',r=>r.result='FAILED'],['missing branch',r=>delete r.branches.after_commit],['wrong app SHA',r=>r.build_after='a'.repeat(40)],['wrong QA SHA',r=>r.qa_sha='b'.repeat(40)],['wrong run',r=>r.ci_run_id='other'],['wrong attempt',r=>r.ci_run_attempt='2'],['no cleanup',r=>r.cleanup_pass=false],['area cleanup failed',r=>r.cleanup.area_inactive=false],['cleanup error',r=>r.cleanup.errors.push('still active')],['error present',r=>r.error='interrupted'],['foreign changed',r=>r.checks.other_layouts_unchanged=false],['business write',r=>r.blocked_writes.push({path:'/api/v1/orders'})],['no error UI',r=>r.branches.before_send.checks.error_visible=false],['missing user retry',r=>r.branches.before_send.checks.user_retry_succeeded=false],['pre-send reached server',r=>r.branches.before_send.attempts[0].forwarded=true],['no committed first response',r=>r.branches.after_commit.attempts[0].http=500],['wrong server position',r=>r.branches.after_commit.server_after_fault.pos_y=2],['wrong identity',r=>r.branches.after_commit.after_recovery.id='foreign'],['no reconciliation',r=>r.branches.after_commit.checks.reconciled_before_retry=false],['claimed reconciliation without read',r=>r.branches.after_commit.timeline.splice(4,1)],['read wrong coordinates',r=>r.branches.after_commit.timeline[4].table.pos_y=2],['read returned error',r=>r.branches.after_commit.timeline[4].http=500],['read predates fault',r=>r.branches.after_commit.timeline[4].start_seq=8],['no real abort',r=>r.branches.after_commit.timeline[2].delivered=false],['empty pre trace',r=>r.branches.before_send.timeline=[]],['no retry200',r=>r.ui_writes[2].http=500],['wrong attempt linkage',r=>r.branches.before_send.attempts[0].seq=100],['image traversal',r=>r.screenshots[0].file='../other.png'],['image hash',r=>r.screenshots[0].sha256='bad'],['secrets flag',r=>r.secrets_recorded=true]
 ])test('rejects '+label,()=>withReport(({r,dir})=>{mutate(r);assert.ok(validate(r,dir,cfg).length>0);}));
test('rejects missing image bytes',()=>withReport(({r,dir})=>{rmSync(join(dir,r.screenshots[0].file));assert.ok(validate(r,dir,cfg).length>0);}));
test('rejects missing UI attempt trace',()=>withReport(({r,dir})=>{r.ui_writes=[];assert.ok(validate(r,dir,cfg).length>0);}));
test('rejects foreign-origin UI write',()=>withReport(({r,dir})=>{r.ui_writes[0].url=r.ui_writes[0].url.replace('staging.novapos.io.vn','example.com');assert.ok(validate(r,dir,cfg).length>0);}));
test('rejects UI write with query',()=>withReport(({r,dir})=>{r.ui_writes[0].url+='?extra=1';assert.ok(validate(r,dir,cfg).length>0);}));
test('rejects extra UI retry',()=>withReport(({r,dir})=>{r.ui_writes.push({...r.ui_writes[0]});assert.ok(validate(r,dir,cfg).length>0);}));
test('rejects wrong UI target coordinates',()=>withReport(({r,dir})=>{r.ui_writes[0].pos_x=8;assert.ok(validate(r,dir,cfg).length>0);}));
test('retry without browser read fails, runner reads never substitute',()=>{
 const events=[{seq:1,kind:'patch_attempt'},{seq:2,kind:'response_aborted',attempt_seq:1,delivered:true},{seq:3,kind:'browser_read_started'},{seq:4,kind:'runner_read',start_seq:3,http:200,table:at(3,3)},{seq:5,kind:'patch_attempt'}];assert.equal(reconciledBeforeRetry(events,at(3,3)),false);
 events[3].kind='browser_read';assert.equal(reconciledBeforeRetry(events,at(3,3)),true);
});
test('unexpected success and server errors require fixture recovery',()=>{
 for(const http of [200,201,202,204,409,500,undefined])assert.equal(definitiveCreateRejection(http),false);
 for(const http of [400,401,403,422])assert.equal(definitiveCreateRejection(http),true);
});
test('coordinates come from layout list when detail contract omits them',()=>{
 const detail={id:table.id,code:table.code,seats:4,area_id:table.area_id,status:'AVAILABLE',current_session:null,orders:[]};
 assert.deepEqual(ownedLayoutSnapshot([at(3,2)],detail,table),at(3,2));
 assert.throws(()=>ownedLayoutSnapshot([],detail,table));
 assert.throws(()=>ownedLayoutSnapshot([at(3,2)],{...detail,status:'OCCUPIED',orders:[{private:'never print'}]},table),/OWNED_LAYOUT/);
});
test('Blocked prerequisites stay non-green Blocked in CLI',()=>withReport(({r,dir})=>{
 r.result='BLOCKED';const file=join(dir,'RECOVERY.json');writeFileSync(file,JSON.stringify(r));
 const p=spawnSync(process.execPath,[fileURLToPath(new URL('./check_qa_lay_016.mjs',import.meta.url)),file,cfg.app,cfg.run,cfg.qa,cfg.attempt],{encoding:'utf8'});
 assert.equal(p.status,1);assert.equal(JSON.parse(p.stdout).result,'BLOCKED');
}));
test('missing report is non-green Blocked in CLI',()=>withReport(({dir})=>{
 const p=spawnSync(process.execPath,[fileURLToPath(new URL('./check_qa_lay_016.mjs',import.meta.url)),join(dir,'missing.json'),cfg.app,cfg.run,cfg.qa,cfg.attempt],{encoding:'utf8'});
 assert.equal(p.status,1);assert.equal(JSON.parse(p.stdout).result,'BLOCKED');
}));
test('allowlist exact own table position body only',()=>{
 const path='/api/v1/tables/'+table.id;
 assert.equal(allowedPositionWrite({method:'PATCH',path,body:{pos_x:3,pos_y:2}},table,3,2),true);
 for(const q of [{method:'POST',path,body:{pos_x:3,pos_y:2}},{method:'PATCH',path:path+'x',body:{pos_x:3,pos_y:2}},{method:'PATCH',path,body:{pos_x:3,pos_y:2,is_active:false}},{method:'PATCH',path,body:{pos_x:4,pos_y:2}},{method:'PATCH',path,body:{pos_x:3,pos_y:2,area_id:'foreign'}}])assert.equal(allowedPositionWrite(q,table,3,2),false);
});
