import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const here=dirname(fileURLToPath(import.meta.url));
const original=JSON.parse(readFileSync(join(here,'phase2_ux_gate_manifest.json'),'utf8'));
const uatFile='evidence/qa27/UAT_FULL_VIDEO_20261129115318466.json';
const uatBytes=readFileSync(join(here,'..',uatFile));
const checker=readFileSync(join(here,'check_phase2_ux_gate.mjs'));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

function fixture({changeReport,changeRow,tamper=false}={}){
 const dir=mkdtempSync(join(tmpdir(),'phase2-ux-gate-'));
 mkdirSync(join(dir,'scripts'));mkdirSync(join(dir,'evidence/qa27'),{recursive:true});
 const manifest=structuredClone(original);
 for(const suite of manifest.suites)for(const row of suite.cases){
  for(const key of ['evidence_file','evidence_gate_file'])if(row[key] && !(row.id==='S4-UX-034'&&key==='evidence_file')){
   const target=join(dir,row[key]);mkdirSync(dirname(target),{recursive:true});
   writeFileSync(target,readFileSync(join(here,'..',row[key])));
  }
 }
 const report=JSON.parse(uatBytes);
 if(changeReport)changeReport(report);
 const bytes=Buffer.from(JSON.stringify(report));
 const row=manifest.suites.find(s=>s.suite==='ux_ui').cases.find(c=>c.id==='S4-UX-034');
 Object.assign(row,{status:'Passed',evidence:'UAT-POS-014 signed failed Return and UI retry; original full UAT JSON',
  evidence_file:uatFile,evidence_sha256:digest(bytes),evidence_format:'uat-full-video-v1',
  evidence_test_ref:'UAT-POS-014',evidence_run_id:'UAT_FULL_VIDEO_20261129115318466',
  evidence_build:'18105a871ee5ce7ec03741621a4cc6c53d13938b'});
 if(changeRow)changeRow(row);
 writeFileSync(join(dir,uatFile),tamper?Buffer.concat([bytes,Buffer.from(' ')]):bytes);
 writeFileSync(join(dir,'scripts/phase2_ux_gate_manifest.json'),JSON.stringify(manifest));
 writeFileSync(join(dir,'scripts/check_phase2_ux_gate.mjs'),checker);
 return {dir,run:()=>spawnSync(process.execPath,[join(dir,'scripts/check_phase2_ux_gate.mjs')],{
  encoding:'utf8',env:{...process.env,GITHUB_STEP_SUMMARY:join(dir,'summary.md')}})};
}
function check(options,code,pattern){
 const f=fixture(options);
 try{const result=f.run();assert.equal(result.status,code,result.stderr||result.stdout);
  if(pattern)assert.match(result.stderr+result.stdout,pattern);
 }finally{rmSync(f.dir,{recursive:true,force:true});}
}

test('accept original UAT failed-return/UI-retry evidence as UX 40/42 with verified Phase 2 supplements 60/71',()=>{
 const f=fixture();
 try{const r=f.run();assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/ux_ui \| 40\/42/);
  assert.match(r.stdout,/phase2 \| 60\/71/);assert.match(readFileSync(join(f.dir,'summary.md'),'utf8'),/40\/42/);
 }finally{rmSync(f.dir,{recursive:true,force:true});}
});
test('reject UI retry assertion missing even if UAT overall says Passed',()=>check({changeReport:r=>r.checks.retry_UI_new_id_signed_return_settles_once=false},1,/UAT|retry/));
test('reject a nonpassing UAT-014 case despite a passing overall result',()=>check({changeReport:r=>r.case_results['UAT-POS-014']='NOT_EXECUTED'},1,/UAT|case/));
test('reject failed cleanup in the source UAT report',()=>check({changeReport:r=>r.cleanup_pass=false},1,/Pass|cleanup/));
test('reject a source build that changed during the UAT run',()=>check({changeReport:r=>r.build_before='f'.repeat(40)},1,/UAT|SHA|build/));
test('reject unsigned failure evidence',()=>check({changeReport:r=>r.gateway_returns[0].confirmations[0].source='querydr'},1,/UAT|Return|signed/));
test('reject retry with the same payment ID',()=>check({changeReport:r=>{
 r.gateway_returns[1].payment_id=r.gateway_returns[0].payment_id;r.retry_payment_id=r.first_vnpay_payment_id;
}},1,/UAT|retry|payment/));
test('reject altered source bytes when the fingerprint is unchanged',()=>check({tamper:true},1,/fingerprint/));
test('reject mapping the UAT exception to another UX testcase',()=>check({changeRow:r=>r.id='S4-UX-099'},1,/UAT|mapping/));
test('reject an unknown evidence format instead of trusting the status',()=>check({changeRow:r=>r.evidence_format='unknown'},1,/format|unsupported/));
