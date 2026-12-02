import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,basename,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
export function definitiveCreateRejection(http) { return [400,401,403,422].includes(http); }
export function ownedLayoutSnapshot(rows,detail,expected) {
 const t=rows.find(t=>t.id===expected.id);
 if(!t||t.code!==expected.code||t.area_id!==expected.area_id||t.seats!==4||!Number.isInteger(t.pos_x)||!Number.isInteger(t.pos_y)||detail.id!==expected.id||detail.code!==expected.code||detail.area_id!==expected.area_id||detail.status!=='AVAILABLE'||detail.current_session!==null||!Array.isArray(detail.orders)||detail.orders.length!==0)throw Error('OWNED_LAYOUT_IDENTITY_COORDINATES_OR_OCCUPANCY_CHANGED');
 return {id:t.id,code:t.code,seats:t.seats,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y,rotated:t.rotated??false};
}
function crc(b){let c=0xffffffff;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function png(b){
 if(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error();let p=8,w,h,ch,ended=false;const data=[];
 while(p<b.length){const n=b.readUInt32BE(p),type=b.toString('ascii',p+4,p+8);if(n>10000000||p+12+n>b.length)throw Error();const d=b.subarray(p+8,p+8+n);if(crc(b.subarray(p+4,p+8+n))!==b.readUInt32BE(p+8+n))throw Error();
  if(type==='IHDR'){if(p!==8||n!==13||d[8]!==8||![2,6].includes(d[9])||d[12]!==0)throw Error();w=d.readUInt32BE();h=d.readUInt32BE(4);ch=d[9]===6?4:3;}if(type==='IDAT')data.push(d);p+=n+12;if(type==='IEND'){if(n||p!==b.length)throw Error();ended=true;break;}}
 if(!ended||w<100||w>3000||h<20||h>4000||!data.length)throw Error();if(inflateSync(Buffer.concat(data),{maxOutputLength:50000000}).length!==h*(1+w*ch))throw Error();
}

export function allowedPositionWrite(q,table,x,y) {
 if(q.url){const u=new URL(q.url);if(u.origin!=='https://staging.novapos.io.vn'||u.search||u.hash||u.pathname!==q.path)return false;}
 return q.method==='PATCH'&&q.path==='/api/v1/tables/'+table.id&&q.body&&q.body.pos_x===x&&q.body.pos_y===y&&Object.keys(q.body).every(k=>['pos_x','pos_y','area_id'].includes(k))&&(!('area_id' in q.body)||q.body.area_id===table.area_id);
}
function hasRead(events,after,before,target){return events.some(e=>e.kind==='browser_read'&&e.http===200&&e.start_seq>after&&e.seq>e.start_seq&&e.seq<before&&events.some(s=>s.kind==='browser_read_started'&&s.seq===e.start_seq)&&e.table?.id===target.id&&e.table?.pos_x===target.pos_x&&e.table?.pos_y===target.pos_y);}
export function reconciledBeforeRetry(events,target) {
 const patches=events.filter(e=>e.kind==='patch_attempt');
 if(patches.length<2)return false;
 return patches.slice(1).every((p,i)=>{const fault=events.find(e=>e.kind==='response_aborted'&&e.attempt_seq===patches[i].seq&&e.delivered===true);return fault&&hasRead(events,fault.seq,p.seq,target);})===true;
}
export function validate(r,dir,c) {
 const errors=[];
 const require=(ok,label)=>{if(!ok)errors.push(label);};
 require(r.result==='PASSED'&&JSON.stringify(r.test_refs)===JSON.stringify(['QA-LAY-016']),'case result');
 require(!r.error&&!r.cleanup_error&&!r.interrupted,'execution error');
 require(/^[a-f0-9]{40}$/.test(c.app)&&r.build_before===c.app&&r.build_after===c.app&&r.build_stable===true,'build');
 require(/^[a-f0-9]{40}$/.test(c.qa)&&!!c.run&&!!c.attempt&&r.qa_sha===c.qa&&r.ci_run_id===c.run&&r.ci_run_attempt===c.attempt,'provenance');
 require(r.secrets_recorded===false&&r.token_recorded===false,'secrets');
 require(r.cleanup_pass===true&&r.cleanup?.table_inactive===true&&r.cleanup?.area_inactive===true&&Array.isArray(r.cleanup?.errors)&&r.cleanup.errors.length===0,'cleanup');
 require(['other_layouts_unchanged','no_session_order_payment','only_owned_ui_writes'].every(k=>r.checks?.[k]===true),'scope checks');
 require(Array.isArray(r.blocked_writes)&&r.blocked_writes.length===0,'unexpected writes');
 const f=r.fixture;
 require(!!f?.table_id&&!!f?.area_id&&!!f?.table_code,'fixture');
 const match=(s,x,y)=>s?.id===f?.table_id&&s?.area_id===f?.area_id&&s?.code===f?.table_code&&s?.seats===4&&s?.pos_x===x&&s?.pos_y===y;
 for(const name of ['before_send','after_commit']){
  const b=r.branches?.[name];
  require(b?.result==='PASSED'&&['error_visible','server_verified','no_duplicate','reloaded_matches_server','empty_fixture'].every(k=>b?.checks?.[k]===true),'branch '+name);
 }
 const pre=r.branches?.before_send,post=r.branches?.after_commit;
 require(pre?.checks?.user_retry_succeeded===true&&match(pre?.before,2,2)&&match(pre?.server_after_fault,2,2)&&match(pre?.after_recovery,3,2),'before-send recovery');
 require(pre?.attempts?.length===2&&pre.attempts.every(a=>a.forwarded===false),'before-send injection');
 require(match(post?.before,3,2)&&match(post?.server_after_fault,3,3)&&match(post?.after_recovery,3,3),'after-commit recovery');
 require(post?.attempts?.length===2&&post.attempts[0]?.forwarded===true&&post.attempts[0]?.http===200&&post.attempts[1]?.forwarded===false,'after-commit injection');
 require(post?.checks?.reconciled_before_retry===true&&reconciledBeforeRetry(post?.timeline||[],post?.server_after_fault),'browser reconciliation before retry');
 const phases=['before_send','before_send','user_retry','after_commit','after_commit'];
 require(Array.isArray(r.ui_writes)&&r.ui_writes.length===5&&r.ui_writes.every((q,i)=>q.phase===phases[i]&&q.url==='https://staging.novapos.io.vn/api/v1/tables/'+f?.table_id&&allowedPositionWrite({method:q.method,url:q.url,path:q.path,body:{pos_x:q.pos_x,pos_y:q.pos_y}},{id:f?.table_id,area_id:f?.area_id},3,q.phase==='after_commit'?3:2)),'owned UI writes');
 for(const [b,indices] of [[pre,[0,1]],[post,[3,4]]]){
  const events=b?.timeline||[];
  require(events.every((e,i)=>Number.isInteger(e.seq)&&e.seq>0&&(i===0||e.seq>events[i-1].seq)),'ordered timeline');
  require(indices.every((index,i)=>{const a=b?.attempts?.[i],w=r.ui_writes?.[index];return a&&a.seq===w?.seq&&a.aborted===true&&events.some(e=>e.kind==='patch_attempt'&&e.seq===a.seq)&&events.some(e=>e.attempt_seq===a.seq&&e.seq===a.abort_seq&&e.seq>a.seq&&e.kind===(a.forwarded?'response_aborted':'request_aborted')&&e.delivered===true);}),'linked abort trace');
 }
 const retry=r.ui_writes?.[2];
 require(retry?.http===200&&pre?.timeline?.some(e=>e.kind==='user_retry_confirmed'&&e.http===200&&e.attempt_seq===retry.seq)&&hasRead(pre?.timeline||[],pre?.attempts?.[1]?.abort_seq,retry?.seq,pre?.server_after_fault),'user retry after browser reconciliation');
 const committed=post?.timeline?.find(e=>e.kind==='commit_confirmed');
 require(committed?.attempt_seq===post?.attempts?.[0]?.seq&&committed?.seq<post?.attempts?.[0]?.abort_seq&&match(committed?.table,3,3),'linked commit');
 for(const stage of ['before_send_error','before_send_recovered','after_commit_error','after_commit_recovered'])try{
  const s=r.screenshots?.find(s=>s.stage===stage);
  if(!s||s.file!==basename(s.file)||s.file!==r.run_id+'_'+stage+'.png')throw Error();
  const bytes=readFileSync(join(dir,s.file));png(bytes);
  if(createHash('sha256').update(bytes).digest('hex')!==s.sha256)throw Error();
 }catch{errors.push('image '+stage);}
 return errors;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const[file,app,run,qa,attempt]=process.argv.slice(2);let errors,report;
 try{report=JSON.parse(readFileSync(file,'utf8'));errors=validate(report,dirname(file),{app,run,qa,attempt});}catch{errors=['missing or invalid report'];}
 const gate={result:!report||report.result==='BLOCKED'?'BLOCKED':errors.length?'FAILED':'PASSED',errors,app_sha:app,qa_sha:qa,ci_run_id:run,ci_run_attempt:attempt};
 try{writeFileSync(join(dirname(file),'GATE.json'),JSON.stringify(gate,null,2));}catch{}
 console.log(JSON.stringify(gate));if(errors.length)process.exitCode=1;
}

