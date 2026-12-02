import {readFileSync,writeFileSync} from 'node:fs';
import {join,dirname,resolve,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
function crc(b){let c=0xffffffff;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function png(b){
 if(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error();let p=8,w,h,ch,ended=false;const data=[];
 while(p<b.length){const n=b.readUInt32BE(p),type=b.toString('ascii',p+4,p+8);if(n>10000000||p+12+n>b.length)throw Error();const d=b.subarray(p+8,p+8+n);if(crc(b.subarray(p+4,p+8+n))!==b.readUInt32BE(p+8+n))throw Error();
  if(type==='IHDR'){if(p!==8||n!==13||d[8]!==8||![2,6].includes(d[9])||d[12]!==0)throw Error();w=d.readUInt32BE();h=d.readUInt32BE(4);ch=d[9]===6?4:3;}if(type==='IDAT')data.push(d);p+=n+12;if(type==='IEND'){if(n||p!==b.length)throw Error();ended=true;break;}}
 if(!ended||w<100||w>3000||h<20||h>4000||!data.length)throw Error();if(inflateSync(Buffer.concat(data),{maxOutputLength:50000000}).length!==h*(1+w*ch))throw Error();
}
export function validate(r,dir,c){
 const e=[];
 if(r.result!=='PASSED'||r.cases?.['QA-LAY-013']?.result!=='PASSED'||r.cases?.['QA-LAY-014']?.result!=='PASSED')e.push('case result');
 if(r.interrupted||r.error||r.cleanup_error)e.push('execution error');
 if(r.build_before!==c.app||r.build_after!==c.app||r.build_stable!==true||!/^[a-f0-9]{40}$/.test(c.app))e.push('build');
 if(r.qa_sha!==c.qa||r.ci_run_id!==c.run||r.ci_run_attempt!==c.attempt||!/^[a-f0-9]{40}$/.test(c.qa)||!c.run||!c.attempt)e.push('provenance');
 if(r.secrets_recorded!==false)e.push('secrets');
 if(!r.outlet_ids?.qa2||!r.outlet_ids?.qa3||r.outlet_ids.qa2===r.outlet_ids.qa3)e.push('outlet');
 if(r.cleanup_pass!==true||r.fixtures?.length!==2||!['qa2','qa3'].every(o=>{const f=r.fixtures?.find(f=>f.outlet===o);return f?.table_id&&f?.area_id&&f?.cleanup?.table_inactive===true&&f?.cleanup?.area_inactive===true&&!f.cleanup.errors?.length;}))e.push('cleanup');
 if(!['no_session_order_payment','other_layouts_unchanged','only_owned_ui_write'].every(k=>r.checks?.[k]===true))e.push('checks');
 if(r.roles?.length!==4||!['SUPERVISOR','CASHIER','WAITER','KITCHEN'].every(role=>{const x=r.roles?.find(x=>x.role===role);return x&&x.list_tables===200&&x.list_areas===200&&x.table_patch===(role==='SUPERVISOR'?200:403)&&(role==='SUPERVISOR'||x.area_patch===403)&&x.ui===(role==='SUPERVISOR'?'ALLOWED':'DENIED')&&x.unchanged===true;}))e.push('role matrix');
 if(r.directions?.length!==2||!['qa2_to_qa3','qa3_to_qa2'].every(d=>{const x=r.directions?.find(x=>x.direction===d);return x&&x.table_get===404&&x.table_patch===404&&x.area_patch===404&&['denial_no_leak','lists_own_only','ui_own_only','both_unchanged'].every(k=>x[k]===true);} ))e.push('direction matrix');
 const f=r.fixtures?.find(f=>f.outlet==='qa3');if(r.ui_writes?.length!==1||r.ui_writes[0]?.method!=='PATCH'||r.ui_writes[0]?.path!=='/api/v1/tables/'+f?.table_id||r.ui_writes[0]?.http!==200)e.push('writes');
 for(const stage of ['SUPERVISOR','CASHIER','WAITER','KITCHEN','QA2','QA3'])try{const s=r.screenshots?.find(s=>s.stage===stage);if(!s||!r.run_id||s.file!==basename(s.file)||s.file!==r.run_id+'_'+stage+'.png')throw Error();const b=readFileSync(join(dir,s.file));png(b);if(createHash('sha256').update(b).digest('hex')!==s.sha256)throw Error();}catch{e.push('image '+stage);}
 return e;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const[file,app,run,qa,attempt]=process.argv.slice(2);let errors;try{errors=validate(JSON.parse(readFileSync(file,'utf8')),dirname(file),{app,run,qa,attempt});}catch{errors=['missing report'];}
 const gate={result:errors.length?'FAILED':'PASSED',errors,app_sha:app,qa_sha:qa,ci_run_id:run,ci_run_attempt:attempt};try{writeFileSync(join(dirname(file),'GATE.json'),JSON.stringify(gate,null,2));}catch{}console.log(JSON.stringify(gate));if(errors.length)process.exitCode=1;
}
