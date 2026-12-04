import {isDeepStrictEqual} from 'node:util';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export function allowed010Write(path,method,b,o){
 const eq=x=>isDeepStrictEqual(b,x);
 if(method==='PATCH'&&path==='/api/v1/areas/'+o.area)return eq({is_active:false});
 if(method!=='PATCH')return false;
 if(path==='/api/v1/tables/'+o.C)return eq({is_active:false});
 if(path==='/api/v1/tables/'+o.A)return [true,false].some(rotated=>eq({rotated})||eq({pos_x:2,pos_y:2,rotated}))||eq({seats:10})||[[2,2],[4,2]].some(([pos_x,pos_y])=>eq({pos_x,pos_y}))||eq({is_active:false});
 if(path==='/api/v1/tables/'+o.B)return [[8,2],[6,2],[5,2],[2,4]].some(([pos_x,pos_y])=>eq({pos_x,pos_y})||eq({area_id:o.area,pos_x,pos_y}))||eq({is_active:false});
 return false;
}
export function gate010(r,pin){
 const errors=[],check=(b,s)=>{if(!b)errors.push(s);};
 check(r.result==='PARTIAL'&&r.case_status==='Pending','table branch only');
 check(r.build_before===pin&&r.build_after===pin&&r.build_stable===true,'build');
 check(r.cleanup_pass===true&&r.other_layouts_unchanged===true&&r.no_session_order_payment===true&&r.blocked_writes?.length===0,'cleanup and scope');
 for(const id of ['create_overlap','move_overlap','grow_overlap','rotate_overlap']){const x=r.api?.find(x=>x.id===id);check(x?.http===409&&x.unchanged===true,id);}
 const edge=r.api?.find(x=>x.id==='edge_touch');check(edge?.http===200&&edge.verified===true,'API edge');
 for(const id of ['drag_overlap','rotate_overlap']){const x=r.ui?.find(x=>x.id===id);check(x?.blocked===true&&x.unchanged===true&&x.writes===0,id);}
 for(const id of ['touch_drag','rotate_free']){const x=r.ui?.find(x=>x.id===id);check(x?.http===200&&x.verified===true,id);}
 const x=r.ui?.find(x=>x.id==='server_409');check(x?.http===409&&x.unchanged===true&&x.rollback===true&&x.reconciled===true&&x.reconciled_without_reload===true,'real server409');
 check(r.screenshots?.length>0,'screenshots');return errors;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let r={},errors=[];const file=process.argv[2],pin=process.argv[3];
 try{r=JSON.parse(readFileSync(file,'utf8'));errors=gate010(r,pin);
  if(r.qa_sha!==process.argv[4]||r.ci_run_id!==process.argv[5]||r.ci_run_attempt!==process.argv[6])errors.push('provenance');
  for(const x of r.screenshots??[]){if(basename(x.file)!==x.file)throw Error('image path');const b=readFileSync(join(dirname(file),x.file));if(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||createHash('sha256').update(b).digest('hex')!==x.sha256)throw Error('image hash');}
 }catch{errors.push('missing or invalid evidence/images');}
 const gate={result:errors.length?'NOT_PASSED':'PASSED_TABLE_BRANCH_ONLY',case_status:'Pending',errors,run_id:r.run_id??null,application_sha:pin,qa_sha:r.qa_sha??null,ci_run_id:r.ci_run_id??null};
 if(file)writeFileSync(join(dirname(file),'GATE.json'),JSON.stringify(gate,null,2));console.log(JSON.stringify(gate));if(errors.length)process.exitCode=1;
}
