import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
const [file,sha,ci,qa,attempt]=process.argv.slice(2),errors=[];
const required={'QA-DASH-006':['two_station_api_ui_match','switch_back_no_duplicate','read_only_unchanged'],'QA-DASH-015':['before_315000','applied_283500','removed_315000','no_reload','ledger_unchanged','two_reward_ui_writes','reward_audit_once'],'QA-KDS-020':['three_viewports_measured','same_owned_ticket','keyboard_tab_focus','no_ui_business_write','current_content_readable']};
try{
 const r=JSON.parse(fs.readFileSync(file));
 if(r.test_ref!=='PF-LDK-THREE-CASES'||!r.run_id||r.ci_run_id!==ci||!/^\d+$/.test(ci||'')||(!/^\d+$/.test(attempt||'')||r.ci_run_attempt!==attempt))errors.push('producer mismatch');
 if(!/^[a-f0-9]{40}$/.test(sha||'')||r.staging_commit!==sha||r.build_after!==sha||!r.build_stable||!/^[a-f0-9]{40}$/.test(qa||'')||r.qa_source_sha!==qa)errors.push('app/QA provenance mismatch');
 if(r.full_cases_passed!==0||r.result!=='PASSED_BRANCH_ONLY'||r.secrets_recorded!==false||r.token_recorded!==false||r.cleanup_pass!==true||!['table_available','order_closed','no_active_ticket','reward_inactive'].every(k=>r.cleanup_state?.[k]===true))errors.push('result/privacy/cleanup mismatch');
 for(const [id,keys] of Object.entries(required)){
  const c=r.cases?.[id],limit=id==='QA-KDS-020'?'PER_DISH_ETA_AND_PRIORITY_UI':'NEW_ROLE_DASHBOARD';
  if(c?.branch_result!=='PASSED'||c?.full_case_status!=='Not Executed'||!c?.remaining_coverage?.includes(limit)||!keys.every(k=>c?.checks?.[k]===true)||c?.screenshots?.length!==3)errors.push(id+' coverage incomplete or promoted');
  for(const name of c?.screenshots||[]){const im=r.images?.find(x=>x.name===name);if(!im||path.basename(name)!==name)throw Error('missing image reference');const b=fs.readFileSync(path.join(path.dirname(file),name));if(b.length<24||!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||!b.readUInt32BE(16)||!b.readUInt32BE(20)||createHash('sha256').update(b).digest('hex')!==im.sha256)errors.push('PNG integrity failed');}
 }
 if(JSON.stringify(r.money_trace?.map(x=>[x.total,x.remaining,x.paid]))!==JSON.stringify([[315000,315000,0],[283500,283500,0],[315000,315000,0]]))errors.push('money trace mismatch');
 const caseImages=Object.values(r.cases||{}).flatMap(c=>c.screenshots||[]);
 if(new Set(caseImages).size!==9||new Set((r.images||[]).map(i=>i.sha256)).size<4)errors.push('duplicate stage screenshots');
 const cleanupImage=r.images?.find(i=>i.name===r.cleanup_screenshot);
 if(!cleanupImage||path.basename(cleanupImage.name)!==cleanupImage.name)errors.push('cleanup PNG missing');else{const b=fs.readFileSync(path.join(path.dirname(file),cleanupImage.name));if(b.length<24||!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||createHash('sha256').update(b).digest('hex')!==cleanupImage.sha256)errors.push('cleanup PNG integrity failed');}
 if(![375,768,1366].every(width=>r.responsive?.some(x=>x.width===width&&x.measured===true&&x.page_scroll_width<=width+1&&['.nova-kds-table','.nova-kds-item h2','.nova-kds-note','.nova-kds-timer','.nova-kds-action'].every(k=>x.measures?.[k]?.visible===true&&x.measures[k].horizontal_text_readable===true))))errors.push('responsive content hidden or clipped');

}catch(e){errors.push('report or image unavailable: '+String(e).slice(0,140));}
const out={test_ref:'PF-LDK-THREE-CASES',result:errors.length?'FAILED':'PASSED_BRANCH_ONLY',full_cases_passed:0,application_sha:sha,qa_source_sha:qa,ci_run_id:ci,errors};fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(path.join(path.dirname(file),'GATE.json'),JSON.stringify(out,null,2)+'\n');console.log('[LDK-THREE-GATE] '+JSON.stringify(out));if(errors.length)process.exitCode=1;
