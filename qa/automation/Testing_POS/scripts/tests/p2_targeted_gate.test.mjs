import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const checker=resolve('scripts/check_p2_targeted_gate.mjs');
const sha='a'.repeat(40);
const qrChecks=['public_api_table_bound','anonymous_browser_table_bound','staff_cross_outlet_404','foreign_order_id_never_leaks','three_owned_orders'];
const ordChecks=['matching_version_accepted','all_stale_endpoints_409_current_version','stale_writes_leave_state_unchanged','same_key_replay_before_version_check','fresh_client_update_accepted','second_stale_patch_denied','no_payment_before_cleanup'];
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'p2-gate-policy-'));
 const common={checked_at:new Date().toISOString(),result:'PASSED',cleanup_pass:true,build_stable:true,staging_commit:sha,build_after:sha,ci_run_id:'123',secrets_recorded:false};
 const qr={...common,test_ref:'P2-QR-008',run_id:'RUN-policy-QR',checks:Object.fromEntries(qrChecks.map(k=>[k,true])),browser_checks:['A','B','C'].map(code=>({code,own_item_only:true,screenshot:code+'.png'}))};
 const ord={...common,test_ref:'P2-ORD-001',run_id:'RUN-policy-ORD',checks:Object.fromEntries(ordChecks.map(k=>[k,true])),stale_probes:Array.from({length:7},(_,i)=>({operation:'mutation-'+i,http:409,current_version:2,matches:true}))};
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
 for(const n of ['A','B','C'])writeFileSync(join(dir,n+'.png'),png);
 return{dir,qr,ord};
}
function run(f){
 writeFileSync(join(f.dir,'QR.json'),JSON.stringify(f.qr));writeFileSync(join(f.dir,'ORD.json'),JSON.stringify(f.ord));
 return spawnSync(process.execPath,[checker,f.dir,sha,'123'],{encoding:'utf8'});
}
const cases=[
 ['accepts two fresh complete reports and their PNGs',null,true],
 ['rejects business Passed with failed cleanup',f=>{f.ord.cleanup_pass=false;},false],
 ['rejects evidence from a different deployed build',f=>{f.qr.build_after='b'.repeat(40);},false],
 ['rejects stale evidence from an earlier CI run',f=>{f.ord.ci_run_id='122';},false],
 ['rejects branch-only coverage',f=>{f.qr.result='PASSED_BRANCH_ONLY';},false],
 ['rejects one false assertion despite a Passed label',f=>{f.ord.checks.second_stale_patch_denied=false;},false],
 ['rejects a missing customer screenshot',f=>{rmSync(join(f.dir,'B.png'));},false],
 ['rejects repeated mutation evidence',f=>{f.ord.stale_probes[1].operation=f.ord.stale_probes[0].operation;},false],
 ['rejects reuse of one screenshot for three tables',f=>{f.qr.browser_checks[1].screenshot='A.png';},false],
];
for(const [name,mutate,positive] of cases)test(name,()=>{const f=fixture();try{mutate?.(f);const r=run(f);assert.equal(r.status,positive?0:1,r.stderr);assert.match(r.stdout,positive?/P2 evidence gate PASSED/:/P2 evidence gate FAILED/);}finally{rmSync(f.dir,{recursive:true,force:true});}});
