import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,basename,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
function crc(b){let c=0xffffffff;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function completePng(b){
 if(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error();
 let p=8,w,h,channels,ended=false;const idat=[];
 while(p<b.length){const n=b.readUInt32BE(p),type=b.toString('ascii',p+4,p+8);if(n>10000000||p+12+n>b.length)throw Error();const d=b.subarray(p+8,p+8+n);if(crc(b.subarray(p+4,p+8+n))!==b.readUInt32BE(p+8+n))throw Error();
  if(type==='IHDR'){if(p!==8||n!==13||d[8]!==8||![2,6].includes(d[9])||d[12]!==0)throw Error();w=d.readUInt32BE(0);h=d.readUInt32BE(4);channels=d[9]===6?4:3;}
  if(type==='IDAT')idat.push(d);p+=12+n;if(type==='IEND'){if(n!==0||p!==b.length)throw Error();ended=true;break;}}
 if(!ended||w<100||w>3000||h<20||h>3000||!idat.length)throw Error();
 const raw=inflateSync(Buffer.concat(idat),{maxOutputLength:40000000});if(raw.length!==h*(1+w*channels))throw Error();
}
const required={
 'QA-LAY-004':['saved','reload','independent_context','no_duplicate'],
 'QA-LAY-005':['mouse_drag','same_id','same_area','only_position_changed','no_session_order_payment']
};
export function validate(r,dir,c){
 const e=[];
 if(r.result!=='PASSED')e.push('result');
 if(!/^[a-f0-9]{40}$/.test(c.app)||r.build_before!==c.app||r.build_after!==c.app||r.build_stable!==true)e.push('build');
 if(!/^[a-f0-9]{40}$/.test(c.qa)||!c.run||!c.attempt||r.qa_sha!==c.qa||r.ci_run_id!==c.run||r.ci_run_attempt!==c.attempt)e.push('provenance');
 if(r.secrets_recorded!==false||r.token_recorded!==false)e.push('secrets');
 if(r.cleanup_pass!==true||r.cleanup?.table_inactive!==true||r.cleanup?.area_inactive!==true)e.push('cleanup');
 if(r.independent_logins!==2)e.push('logins');
 if(r.checks?.other_layouts_unchanged!==true||r.checks?.only_expected_ui_writes!==true)e.push('checks');
 for(const [id,names] of Object.entries(required)){
  if(r.cases?.[id]?.result!=='PASSED')e.push('case '+id);
  if(!names.every(k=>r.cases?.[id]?.checks?.[k]===true))e.push('checks '+id);
 }
 const f=r.fixture,c4=r.cases?.['QA-LAY-004'],c5=r.cases?.['QA-LAY-005'];
 const matches=(s,x,y)=>s?.id===f?.table_id&&s?.code===f?.table_code&&s?.area_id===f?.area_id&&s?.seats===4&&s?.pos_x===x&&s?.pos_y===y;
 if(!f?.table_id||!f?.area_id||!['saved','reload','second_context'].every(k=>matches(c4?.snapshots?.[k],4,3))||!matches(c5?.before,4,3)||!matches(c5?.after,7,4))e.push('position and identity');
 if(!r.fixture?.table_id||!Array.isArray(r.ui_writes)||r.ui_writes.length!==2||!r.ui_writes.every(w=>w.method==='PATCH'&&w.path===`/api/v1/tables/${r.fixture.table_id}`&&w.http===200))e.push('writes');
 for(const stage of ['saved','reload','second_context','moved','cleanup']){
  const s=r.screenshots?.find(x=>x.stage===stage);
  try{
   if(!s||s.file!==basename(s.file)||!r.run_id||s.file!==r.run_id+'_'+stage+'.png')throw Error();
   const b=readFileSync(join(dir,s.file));
   completePng(b);if(createHash('sha256').update(b).digest('hex')!==s.sha256)throw Error();
  }catch{e.push('image '+stage);}
 }
 return e;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [file,app,run,qa,attempt]=process.argv.slice(2);let errors;
 try{errors=validate(JSON.parse(readFileSync(file,'utf8')),dirname(file),{app,run,qa,attempt});}catch{errors=['missing or invalid report'];}
 const gate={result:errors.length?'FAILED':'PASSED',errors,app_sha:app,qa_sha:qa,ci_run_id:run,ci_run_attempt:attempt};
 try{writeFileSync(join(dirname(file),'GATE.json'),JSON.stringify(gate,null,2));}catch{}
 console.log(JSON.stringify(gate));if(errors.length)process.exitCode=1;
}
