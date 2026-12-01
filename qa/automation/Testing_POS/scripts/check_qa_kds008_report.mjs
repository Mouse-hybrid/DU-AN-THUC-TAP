import fs from 'node:fs';
import path from 'node:path';
const [file,sha,ci]=process.argv.slice(2),errors=[];
const checks=['five_owned_items','priority_order_api','station_and_priority_match','normal_fifo','no_payment_before_cleanup','priority_order_ui','reload_keeps_order','no_ui_business_write'];
try{
 const r=JSON.parse(fs.readFileSync(file));
 if(r.test_ref!=='QA-KDS-008'||!r.run_id||String(r.ci_run_id)!==ci)errors.push('report identity/run mismatch');
 if(r.result!=='PASSED'||r.cleanup_pass!==true||r.build_stable!==true||r.staging_commit!==sha||r.build_after!==sha||!/^[a-f0-9]{40}$/.test(sha||''))errors.push('result/cleanup/build mismatch');
 if(!checks.every(k=>r.checks?.[k]===true)||r.secrets_recorded!==false||r.ui_writes?.length!==0)errors.push('checks/privacy/UI writes mismatch');
 const labels=['RUSH','VIP','ALLERGY','NORMAL-1','NORMAL-2'];
 if(JSON.stringify(r.queue?.map(x=>x.label))!==JSON.stringify(labels)||JSON.stringify(r.ui_order)!==JSON.stringify(labels)||new Set(r.queue?.map(x=>x.item_id)).size!==5)errors.push('missing priority matrix');
 if(r.screenshots?.length!==2||new Set(r.screenshots).size!==2)errors.push('two screenshots required');
 for(const image of r.screenshots||[]){if(path.basename(image)!==image||!fs.readFileSync(path.join(path.dirname(file),image)).subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))errors.push('PNG unavailable');}
}catch{errors.push('report or image unavailable');}
const result={test_ref:'QA-KDS-008',result:errors.length?'FAILED':'PASSED',ci_run_id:ci,application_sha:sha,qa_source_sha:process.env.GITHUB_SHA||null,errors};
fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(path.join(path.dirname(file),'GATE.json'),JSON.stringify(result,null,2)+'\n');
console.log('[QA-KDS-008-GATE] '+JSON.stringify(result));if(errors.length)process.exitCode=1;
