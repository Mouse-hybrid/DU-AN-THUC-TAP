import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../../../..');
const original=JSON.parse(fs.readFileSync(path.join(here,'phase2_ux_gate_manifest.json')));
const hash=b=>createHash('sha256').update(b).digest('hex');
const sources=[['P2-QR-008','QR.json','P2_TARGETED_GATE.json'],['P2-ORD-001','ORD.json','P2_TARGETED_GATE.json'],['P2-ORD-003','ORD003.json','ORD003_GATE.json']];
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'p2-supplement-'));
 fs.mkdirSync(path.join(dir,'scripts'));const m=structuredClone(original);
 for(const suite of m.suites)for(const row of suite.cases)for(const key of ['evidence_file','evidence_gate_file'])if(row[key]){
  const target=path.join(dir,row[key]);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,fs.readFileSync(path.join(here,'..',row[key])));
 }
 for(const [id,file,gateFile] of sources){
  const bytes=fs.readFileSync(path.join(root,'docs/qa/20261201/evidence',file)),report=JSON.parse(bytes);
  const gateBytes=fs.readFileSync(path.join(root,'docs/qa/20261201/evidence',gateFile)),gate=JSON.parse(gateBytes);
  const row=m.suites.find(x=>x.suite==='phase2').cases.find(x=>x.id===id);
  Object.assign(row,{status:'Passed',evidence:report.run_id,evidence_file:'evidence/qa20261201/'+file,evidence_sha256:hash(bytes),evidence_format:'phase2-targeted-v1',evidence_test_ref:id,evidence_run_id:report.run_id,evidence_build:report.staging_commit,evidence_ci_run_id:report.ci_run_id,evidence_qa_sha:gate.qa_source_sha,evidence_gate_file:'evidence/qa20261201/'+gateFile,evidence_gate_sha256:hash(gateBytes)});
  for(const [p,b] of [[row.evidence_file,bytes],[row.evidence_gate_file,gateBytes]]){fs.mkdirSync(path.dirname(path.join(dir,p)),{recursive:true});fs.writeFileSync(path.join(dir,p),b);}
 }
 return {dir,m};
}
function modify(f,id,mutate,rehash=true){const row=f.m.suites[0].cases.find(x=>x.id===id),file=path.join(f.dir,row.evidence_file);const report=JSON.parse(fs.readFileSync(file));mutate(report);const b=Buffer.from(JSON.stringify(report));fs.writeFileSync(file,b);if(rehash)row.evidence_sha256=hash(b);}
const cases=[
 ['accept 60/71 Phase2 and unchanged 40/42 UX',null,true],
 ['reject missing QR report',f=>fs.rmSync(path.join(f.dir,'evidence/qa20261201/QR.json')),false],
 ['reject changed bytes with original fingerprint',f=>modify(f,'P2-ORD-001',r=>r.scope+='tamper',false),false],
 ['reject false stale-version assertion',f=>modify(f,'P2-ORD-001',r=>r.checks.second_stale_patch_denied=false),false],
 ['reject QR cleanup failure',f=>modify(f,'P2-QR-008',r=>r.cleanup_pass=false),false],
 ['reject another application SHA',f=>modify(f,'P2-ORD-003',r=>r.build_after='f'.repeat(40)),false],
 ['reject another producer CI run',f=>modify(f,'P2-ORD-003',r=>r.ci_run_id='old'),false],
 ['reject still-active owned approver',f=>modify(f,'P2-ORD-003',r=>r.staff_cleanup.locked=false),false],
 ['reject missing QR producer gate',f=>fs.rmSync(path.join(f.dir,'evidence/qa20261201/P2_TARGETED_GATE.json')),false],
 ['reject forged producer attribution',f=>{f.m.suites[0].cases.find(r=>r.id==='P2-QR-008').evidence_qa_sha='f'.repeat(40);},false],
 ['reject duplicate stale endpoint matrix',f=>modify(f,'P2-ORD-001',r=>r.stale_probes[1]=r.stale_probes[0]),false],
 ['reject fabricated partial QR coverage',f=>modify(f,'P2-QR-008',r=>r.browser_checks.pop()),false],
 ['reject branch-only approval case',f=>modify(f,'P2-ORD-003',r=>r.result='PASSED_BRANCH_ONLY'),false],
 ['reject dropped supplemental format',f=>{delete f.m.suites[0].cases.find(r=>r.id==='P2-ORD-003').evidence_format;},false],
 ['reject dropped supplemental file reference',f=>{delete f.m.suites[0].cases.find(r=>r.id==='P2-QR-008').evidence_file;},false],
 ['reject failed producer gate despite refreshed fingerprint',f=>{const row=f.m.suites[0].cases.find(r=>r.id==='P2-QR-008'),p=path.join(f.dir,row.evidence_gate_file),g=JSON.parse(fs.readFileSync(p));g.result='FAILED';const b=Buffer.from(JSON.stringify(g));fs.writeFileSync(p,b);for(const r of f.m.suites[0].cases)if(r.evidence_gate_file===row.evidence_gate_file)r.evidence_gate_sha256=hash(b);},false],
 ['accept exactly 57 of71 at the approved 80 percent threshold',f=>{f.m.suites[0].cases.filter(r=>r.status==='Passed'&&!r.evidence_file).slice(0,3).forEach(r=>r.status='Skipped');},true],
 ['reject 56 of71 below the approved threshold',f=>{f.m.suites[0].cases.filter(r=>r.status==='Passed'&&!r.evidence_file).slice(0,4).forEach(r=>r.status='Skipped');},false],
 ['accept exactly 38 of42 above90 percent',f=>{f.m.suites[1].cases.filter(r=>r.status==='Passed'&&!r.evidence_file).slice(0,2).forEach(r=>r.status='Skipped');},true],
 ['reject 37 of42 below90 percent',f=>{f.m.suites[1].cases.filter(r=>r.status==='Passed'&&!r.evidence_file).slice(0,3).forEach(r=>r.status='Skipped');},false],
 ['reject missing approver identities',f=>modify(f,'P2-ORD-003',r=>{delete r.owned_approver_id;delete r.staff_cleanup.staff_id;delete r.audit.approved_by;}),false],
 ['reject missing audit actor',f=>modify(f,'P2-ORD-003',r=>delete r.audit.actor_id),false],
 ['reject duplicate QR cleanup entries',f=>modify(f,'P2-QR-008',r=>{r.cleanup_state=Array.from({length:4},()=>({code:'Q3-1',clean:true}));}),false],
 ['reject duplicate case ID',f=>{f.m.suites[0].cases[0].id='P2-QR-008';},false],
 ['reject no-reference Passed case',f=>{f.m.suites[0].cases[0].evidence='';},false],
];
for(const [name,mutate,pass] of cases)test(name,()=>{const f=fixture();try{
 mutate?.(f);fs.writeFileSync(path.join(f.dir,'scripts/phase2_ux_gate_manifest.json'),JSON.stringify(f.m));fs.writeFileSync(path.join(f.dir,'scripts/check_phase2_ux_gate.mjs'),fs.readFileSync(path.join(here,'check_phase2_ux_gate.mjs')));
 const r=spawnSync(process.execPath,[path.join(f.dir,'scripts/check_phase2_ux_gate.mjs')],{encoding:'utf8',env:{...process.env,GITHUB_STEP_SUMMARY:path.join(f.dir,'summary.md')}});
 assert.equal(r.status,pass?0:1,r.stderr+r.stdout);
 if(pass){assert.ok(r.stdout.includes('phase2 | '+f.m.suites[0].cases.filter(x=>x.status==='Passed').length+'/71'));assert.ok(r.stdout.includes('ux_ui | '+f.m.suites[1].cases.filter(x=>x.status==='Passed').length+'/42'));assert.match(r.stdout,/≥80%/);assert.match(r.stdout,/>90%/);}
}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});

test('derive QA checkout revision separately from workflow GITHUB_SHA',()=>{const f=fixture();try{
 fs.writeFileSync(path.join(f.dir,'scripts/phase2_ux_gate_manifest.json'),JSON.stringify(f.m));fs.writeFileSync(path.join(f.dir,'scripts/check_phase2_ux_gate.mjs'),fs.readFileSync(path.join(here,'check_phase2_ux_gate.mjs')));
 for(const args of [['init','--quiet'],['add','.'],['-c','user.name=QA policy test','-c','user.email=qa-policy@example.invalid','commit','--quiet','-m','fixture']]){const p=spawnSync('git',['-C',f.dir,...args],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);}
 const sha=spawnSync('git',['-C',f.dir,'rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
 const r=spawnSync(process.execPath,[path.join(f.dir,'scripts/check_phase2_ux_gate.mjs')],{encoding:'utf8',env:{...process.env,GITHUB_SHA:'f'.repeat(40),GITHUB_STEP_SUMMARY:path.join(f.dir,'summary.md')}});
 assert.equal(r.status,0,r.stderr);assert.ok(r.stdout.includes('QA gate revision: '+sha),r.stdout);
}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
