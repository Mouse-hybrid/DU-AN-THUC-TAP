import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{join}from'node:path';
import{ownedPwa}from'./pwa_layout_owned.mjs';import{writeJsonAtomic}from'./pwa_layout_report.mjs';import{gateErrors,safeFailure}from'./pwa_layout_policy.mjs';
export async function recoverOriginal(dir,cfg,{env=process.env,fetcher=fetch,pin=env.S2_STAGING_PIN}={}){
 let r={result:'BLOCKED',evidence_valid:false,fullcase_upgrades:0,errors:[],findings:[]};
 try{
  const saved=JSON.parse(readFileSync(join(dir,'PRIVATE_RECOVERY.json')));
  for(const[k,e]of Object.entries({qa_sha:env.GITHUB_SHA,ci_run_id:env.GITHUB_RUN_ID,ci_attempt:env.GITHUB_RUN_ATTEMPT}))assert.equal(saved[k],e,'ORIGINAL_CI_ONLY');
  assert.equal(saved.app_sha,cfg.app_sha);assert.equal(saved.request_id,cfg.request_id);
  let publicReport;try{publicReport=JSON.parse(readFileSync(join(dir,'RESULT.json')));for(const k of ['run_id','qa_sha','ci_run_id','ci_attempt'])assert.equal(publicReport[k],saved[k]);assert.ok(Array.isArray(publicReport.errors));for(const k of ['findings','writes','cleanup_steps','screenshots','browser_reads','browser_write_attempts','baseline_checks','build_checks'])if(Object.hasOwn(publicReport,k))assert.ok(Array.isArray(publicReport[k]));}catch{publicReport=undefined;}
  if(publicReport&&['run_id','qa_sha','ci_run_id','ci_attempt'].every(k=>publicReport[k]===saved[k])&&Array.isArray(publicReport.errors))r=publicReport;
  else r={...r,run_id:saved.run_id,qa_sha:saved.qa_sha,ci_run_id:saved.ci_run_id,ci_attempt:saved.ci_attempt,app_sha:saved.app_sha,build_before:saved.app_sha,errors:['PUBLIC_REPORT_UNAVAILABLE']};
  const closed=saved.intents&&['area','table'].every(k=>{const i=saved.intents[k];return i&&(!i.attempted||i.confirmed===true||i.rejected===true&&!i.ambiguous);})&&['area','table'].every(k=>!saved[k]||saved.intents['archive_'+k]?.confirmed===true&&saved.intents['archive_'+k]?.ambiguous===false);
  const reportedClean=r.cleanup_pass===true&&r.baseline_unchanged===true&&r.build_stable===true;
  if(reportedClean&&!closed)r.errors.push('PUBLIC_CLEANUP_STATE_MISMATCH');
  if(!(reportedClean&&closed)){
   const h=await ownedPwa(r,dir,cfg,new AbortController().signal,{fetcher,pin,consent:{executeArg:true,consent:env.QA_PWA_EXECUTION_CONSENT,attempt:env.GITHUB_RUN_ATTEMPT},resume:saved});await h.resumeInitialize();await h.cleanup();
  }
 }catch(e){r.cleanup_pass=false;r.errors??=[];r.errors.push(safeFailure('RESUME',e));}
 const errors=gateErrors(r);r.evidence_valid=errors.length===0;r.result=r.evidence_valid?'PASSED_BRANCH_ONLY':'BLOCKED';r.acceptance_errors=errors;
 writeJsonAtomic(join(dir,'RESULT.json'),r);writeJsonAtomic(join(dir,'GATE.json'),{result:r.result,evidence_valid:r.evidence_valid,run_id:r.run_id,qa_sha:r.qa_sha,app_sha:r.app_sha,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,cleanup_pass:r.cleanup_pass,baseline_unchanged:r.baseline_unchanged,build_stable:r.build_stable,fullcase_upgrades:0,errors});return r;
}
