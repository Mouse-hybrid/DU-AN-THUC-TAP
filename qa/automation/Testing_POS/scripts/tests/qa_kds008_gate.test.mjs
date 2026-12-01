import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const checker=path.resolve('scripts/check_qa_kds008_report.mjs');
for(const [name,change,pass] of [
 ['complete evidence accepted',null,true],
 ['cleanup failure rejected',r=>r.cleanup_pass=false,false],
 ['wrong deployed build rejected',r=>r.build_after='b'.repeat(40),false],
 ['wrong UI priority order rejected',r=>r.ui_order.reverse(),false],
 ['missing image rejected',r=>r.screenshots[0]='missing.png',false],
 ['earlier CI evidence rejected',r=>r.ci_run_id='old',false],
 ['false assertion rejected',r=>r.checks.normal_fifo=false,false]
])test(name,()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kds008-policy-'));try{
 const labels=['RUSH','VIP','ALLERGY','NORMAL-1','NORMAL-2'];
 const r={test_ref:'QA-KDS-008',run_id:'unit-test',ci_run_id:'123',result:'PASSED',cleanup_pass:true,build_stable:true,staging_commit:'a'.repeat(40),build_after:'a'.repeat(40),secrets_recorded:false,ui_writes:[],queue:labels.map((label,i)=>({label,item_id:String(i)})),ui_order:[...labels],screenshots:['a.png','b.png'],checks:Object.fromEntries(['five_owned_items','priority_order_api','station_and_priority_match','normal_fifo','no_payment_before_cleanup','priority_order_ui','reload_keeps_order','no_ui_business_write'].map(k=>[k,true]))};
 for(const f of r.screenshots)fs.writeFileSync(path.join(dir,f),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
 change?.(r);const p=path.join(dir,'report.json');fs.writeFileSync(p,JSON.stringify(r));
 const child=spawnSync(process.execPath,[checker,p,'a'.repeat(40),'123'],{encoding:'utf8'});assert.equal(child.status,pass?0:1,child.stderr);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'GATE.json'))).result,pass?'PASSED':'FAILED');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}});
