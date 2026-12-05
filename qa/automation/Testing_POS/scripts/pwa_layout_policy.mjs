import assert from'node:assert/strict';
export const BASE='https://staging.novapos.io.vn';
export const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function executionDecision(c,{executeArg=false,consent,attempt}={}){
 if(!executeArg||c?.enabled!==true)return{execute:false,reason:'PREPARED_NOT_EXECUTED'};
 assert.equal(c.mode,'OWNED_EMPTY_LAYOUT_ONLY');assert.equal(consent,c.mode);assert.equal(attempt,'1','NO_FRESH_FIXTURE_ON_RERUN');assert.ok(/^[a-f0-9]{40}$/.test(c.app_sha??''));assert.ok(/^QA_PWA_[A-Za-z0-9_]{6,80}$/.test(c.request_id??''));return{execute:true,app_sha:c.app_sha,request_id:c.request_id};
}
export function activationChanged(c,previous,changed,attempt){if(!previous||!changed||attempt!=='1'||c?.request_id===previous.request_id||c?.enabled!==true)return false;return executionDecision(c,{executeArg:true,consent:'OWNED_EMPTY_LAYOUT_ONLY',attempt}).execute;}
export function allowWrite(q,s){
 if(!s.authorized||!q.key||s.intents?.[q.kind]?.key!==q.key)return false;
 if(['area','table'].includes(q.kind)&&s.cleaning){const i=s.intents[q.kind];if(!i.attempted||i.confirmed||i.rejected&&!i.ambiguous)return false;}
 if(q.kind==='area')return q.method==='POST'&&q.path==='/api/v1/areas'&&same(q.body,s.areaBody);
 if(q.kind==='table')return uuid(s.area?.id)&&q.method==='POST'&&q.path==='/api/v1/tables'&&same(q.body,{...s.tableBody,area_id:s.area.id});
 if(q.kind==='move')return !s.cleaning&&s.offlineProven===true&&uuid(s.table?.id)&&q.method==='PATCH'&&q.path==='/api/v1/tables/'+s.table.id&&same(q.body,{pos_x:4,pos_y:3});
 const resource=q.kind==='archive_table'?s.table:q.kind==='archive_area'?s.area:null;
 return !!resource&&s.cleaning===true&&uuid(resource.id)&&q.method==='PATCH'&&q.path==='/api/v1/'+(q.kind==='archive_table'?'tables/':'areas/')+resource.id&&same(q.body,{is_active:false});
}
export function ownedPosition(detail,list,f){
 for(const k of ['id','code','area_id','seats'])assert.equal(detail[k],f[k],'OWN_IDENTITY');assert.equal(detail.status,'AVAILABLE');assert.equal(detail.current_session,null);assert.deepEqual(detail.orders,[]);assert.equal(detail.merged_into_table_id,null);
 const rows=list.filter(t=>t.id===f.id);assert.equal(rows.length,1);const t=rows[0];for(const k of ['code','area_id','seats','shape','rotated'])assert.equal(t[k],f[k]);assert.ok(Number.isInteger(t.pos_x)&&Number.isInteger(t.pos_y));return{id:f.id,pos_x:t.pos_x,pos_y:t.pos_y};
}
export const receiptState=(prior,res)=>prior.ambiguous?{ambiguous:true,rejected:false}:res?.appRejection&&[400,401,403,404,409,422].includes(res.http)?{ambiguous:false,rejected:true}:{ambiguous:true,rejected:false};
export function freshPair(records,id,x,y){const match=e=>e.phase==='reconnect'&&e.http===200&&e.id===id&&e.pos_x===x&&e.pos_y===y;return records.some(e=>match(e)&&e.owner==='worker'&&e.from_worker===false)&&records.some(e=>match(e)&&e.owner==='page'&&e.from_worker===true);}
export const safeFailure=(phase,e)=>'CHECK_FAILED_'+String(phase).replace(/[^A-Z0-9_]/g,'_')+'_'+(['AssertionError','TimeoutError','AbortError'].includes(e?.name)?e.name:'Error');
export function gateErrors(r){const errors=[];for(const k of ['execution_authorized','role_verified','outlet_verified','worker_controlled','cache_warm','offline_reload','admin_locked','outbox_empty','origin_move','browser_fresh','final_ui_matches','cleanup_pass','baseline_unchanged','build_stable'])if(r[k]!==true)errors.push(k.toUpperCase());if(r.browser_write_attempts?.length)errors.push('BROWSER_WRITE_ATTEMPT');if(!/^[a-f0-9]{40}$/.test(r.app_sha??'')||!/^[a-f0-9]{40}$/.test(r.qa_sha??'')||!/^\d+$/.test(r.ci_run_id??'')||r.ci_attempt!=='1'||r.build_before!==r.app_sha||r.build_after!==r.app_sha)errors.push('PROVENANCE');if(!uuid(r.fixture?.table_id)||!uuid(r.fixture?.area_id)||!freshPair(r.browser_reads??[],r.fixture?.table_id,4,3))errors.push('OWNED_FRESH_RESPONSE_PAIR');for(const file of ['pwa_offline_owned.png','pwa_reconnected_fresh.png'])if(!r.screenshots?.some(s=>s.file===file&&/^[a-f0-9]{64}$/.test(s.sha256??'')))errors.push('PNG_'+file);return[...errors,...(r.errors??[]),...(r.findings??[]).map(f=>f.code)];}
