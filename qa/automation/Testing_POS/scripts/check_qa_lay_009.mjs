import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,basename,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
export function ownedRectButtonName(code){if(!/^[A-Za-z0-9-]+$/.test(code))throw Error('UNSAFE_FIXTURE_CODE');return new RegExp('^Bàn vuông / chữ nhật '+code+', 4 chỗ$');}
export function ownedCreate(kind,d,f){
 const ok=uuid(d?.id)&&(kind==='area'?d.name===f.area_name:d.code===f.table_code&&uuid(f.area_id)&&d.area_id===f.area_id&&d.status==='AVAILABLE'&&d.seats===4&&d.shape==='RECT'&&d.rotated===false&&d.pos_x===2&&d.pos_y===2);
 if(!ok)throw Error('OWNED_CREATE_IDENTITY_MISMATCH');return d;
}
const kinds=[['RECT',4,false,2,2],['RECT',10,false,6,2],['RECT',10,true,2,6],['ROUND',12,false,4,4],['STOOL',1,false,1,1]];
export function expectedApiStatus(w,f){
 const b=w.body||{},keys=Object.keys(b).sort().join(','),same=(a)=>JSON.stringify(b)===JSON.stringify(a);
 if(w.method==='POST'&&w.path==='/api/v1/areas'&&keys==='name,sort_order'&&b.name===f.area_name&&b.sort_order===999)return 201;
 if(w.method==='POST'&&w.path==='/api/v1/tables'&&keys==='area_id,code,pos_x,pos_y,rotated,seats,shape'&&uuid(f.area_id)&&b.area_id===f.area_id&&b.code===f.table_code&&b.pos_x===2&&b.pos_y===2&&b.seats===4&&b.shape==='RECT'&&b.rotated===false)return 201;
 if(w.method!=='PATCH')return null;
 if(w.path==='/api/v1/areas/'+f.area_id){if(w.phase==='OWNED_CLEANUP'&&same({is_active:false}))return 200;if(w.phase==='GRID_23_15'&&same({cols:23,rows:15}))return 200;return null;}
 if(w.path!=='/api/v1/tables/'+f.table_id||!uuid(f.table_id))return null;
 if(w.phase==='OWNED_CLEANUP'&&same({is_active:false}))return 200;
 if(w.phase==='API_SCHEMA_REJECTIONS'&&['pos_x','pos_y'].includes(keys)&&[-1,1001].includes(b[keys]))return 422;
 if(keys==='pos_x,pos_y'&&[[2,2],[0,0],[18,10],[21,13],[1000,1000]].some(([x,y])=>b.pos_x===x&&b.pos_y===y))return 200;
 if(keys==='pos_x,pos_y,rotated,seats,shape'&&kinds.some(([shape,seats,rotated,w,h])=>b.shape===shape&&b.seats===seats&&b.rotated===rotated&&[[2,2],[23-w,15-h],[24-w,15-h],[23-w,16-h]].some(([x,y])=>b.pos_x===x&&b.pos_y===y)))return 200;
 return null;
}
function crc(b){let c=0xffffffff;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function png(b){
 if(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error();let p=8,w,h,ch,ended=false;const data=[];
 while(p<b.length){const n=b.readUInt32BE(p),type=b.toString('ascii',p+4,p+8);if(n>10000000||p+12+n>b.length)throw Error();const d=b.subarray(p+8,p+8+n);if(crc(b.subarray(p+4,p+8+n))!==b.readUInt32BE(p+8+n))throw Error();
  if(type==='IHDR'){if(p!==8||n!==13||d[8]!==8||![2,6].includes(d[9])||d[12]!==0)throw Error();w=d.readUInt32BE();h=d.readUInt32BE(4);ch=d[9]===6?4:3;}if(type==='IDAT')data.push(d);p+=n+12;if(type==='IEND'){if(n||p!==b.length)throw Error();ended=true;break;}}
 if(!ended||w<100||w>3000||h<20||h>4000||!data.length)throw Error();if(inflateSync(Buffer.concat(data),{maxOutputLength:50000000}).length!==h*(1+w*ch))throw Error();
}

export function allowedUiWrite(q,t){
 return q.method==='PATCH'&&q.url==='https://staging.novapos.io.vn/api/v1/tables/'+t.id&&q.body?.pos_x===4&&q.body?.pos_y===3&&Object.keys(q.body).every(k=>['area_id','pos_x','pos_y'].includes(k))&&(!('area_id' in q.body)||q.body.area_id===t.area_id);
}
export function validate(r,dir,c){
 const errors=[],check=(b,s)=>{if(!b)errors.push(s);},f=r.fixture;
 check(r.result==='PARTIAL'&&r.case_status==='Pending'&&JSON.stringify(r.test_refs)==='["QA-LAY-009"]','no false full Pass');
 check(!r.error&&!r.cleanup_error&&!r.interrupted,'execution');
 check(/^[a-f0-9]{40}$/.test(c.app)&&r.build_before===c.app&&r.build_after===c.app&&r.build_stable===true,'build');
 check(/^[a-f0-9]{40}$/.test(c.qa)&&r.qa_sha===c.qa&&r.ci_run_id===c.run&&r.ci_run_attempt===c.attempt&&!!c.run&&!!c.attempt,'provenance');
 check(r.cleanup_pass===true&&r.cleanup?.table_inactive===true&&r.cleanup?.area_inactive===true&&r.cleanup?.errors?.length===0,'cleanup');
 check(r.secrets_recorded===false&&r.token_recorded===false,'secrets');
 check(!!f?.table_id&&!!f?.area_id&&!!f?.table_code,'fixture');
 const identity=s=>s?.id===f?.table_id&&s?.code===f?.table_code&&s?.area_id===f?.area_id;
 const same=(a,b)=>identity(a)&&identity(b)&&['pos_x','pos_y','seats','shape','rotated'].every(k=>a[k]===b[k]);
 check(['other_layouts_unchanged','no_session_order_payment','only_owned_writes'].every(k=>r.checks?.[k]===true)&&r.blocked_writes?.length===0,'scope');
 const pc=r.positive_control;
 check(r.ui_writes?.length===1&&r.ui_writes[0].http===200&&allowedUiWrite(r.ui_writes[0],{id:f?.table_id,area_id:f?.area_id})&&pc?.http===200&&identity(pc.before)&&identity(pc.after)&&pc.before.pos_x===2&&pc.before.pos_y===2&&pc.after.pos_x===4&&pc.after.pos_y===3,'positive control only');
 const writes=r.api_writes||[],trace=seq=>writes.find(w=>w.seq===seq);
 const restored=a=>{const w=trace(a?.restore_seq);return a?.restored===true&&a.restore_seq===a.trace_seq+1&&w?.path==='/api/v1/tables/'+f?.table_id&&w.http===200&&JSON.stringify(w.body)==='{"pos_x":2,"pos_y":2}'&&identity(a.restored_snapshot)&&a.restored_snapshot.pos_x===2&&a.restored_snapshot.pos_y===2;};
 check(writes.length>=30&&writes.every((w,i)=>w.seq===i+1&&expectedApiStatus(w,f)!==null&&(w.http===expectedApiStatus(w,f)||w.phase==='OWNED_CLEANUP'&&w.method==='POST'&&w.http===200)),'owned API write trace');
 for(const [path,id] of [['/api/v1/areas',f?.area_id],['/api/v1/tables',f?.table_id]])check(writes.some(w=>w.method==='POST'&&w.path===path&&w.identity_verified===true&&w.resource_id===id),'verified create '+path);
 check(writes.some(w=>w.path==='/api/v1/areas/'+f?.area_id&&w.body?.cols===23&&w.body?.rows===15&&w.http===200),'resize trace');
 for(const idPath of ['/api/v1/tables/'+f?.table_id,'/api/v1/areas/'+f?.area_id])check(writes.some(w=>w.method==='PATCH'&&w.path===idPath&&w.phase==='OWNED_CLEANUP'&&JSON.stringify(w.body)==='{"is_active":false}'&&w.http===200),'cleanup trace '+idPath);
 check(r.grids?.length===2,'grid count');
 for(const [cols,rows] of [[20,12],[23,15]]){
  const g=r.grids?.find(g=>g.cols===cols&&g.rows===rows);
  check(g?.completed===true&&g.max_x===cols-2&&g.max_y===rows-2,'grid '+cols);
  check(g?.outside?.length===4&&['left','right','top','bottom'].every(edge=>{const x=g?.outside?.find(x=>x.edge===edge);return x&&['start_hit','target_hit','in_viewport','drag_active','drop_delivered'].every(k=>x[k]===true)&&x.zone===null&&x.ui_write_count===0&&same(x.before,x.after); }),'outside '+cols);
  check(g?.arrows?.length===4&&['left','top','right','bottom'].every(edge=>{const x=g?.arrows?.find(x=>x.edge===edge),lo=['left','top'].includes(edge);return x&&x.ui_write_count===0&&same(x.before,x.after)&&x.after.pos_x===(lo?0:cols-2)&&x.after.pos_y===(lo?0:rows-2);}),'arrows '+cols);
 }
 check(r.invalid?.length===4&&['pos_x','pos_y'].every(axis=>[-1,1001].every(value=>r.invalid.some(x=>x.axis===axis&&x.value===value&&x.http===422&&x.unchanged===true))),'invalid schema');
 check(r.invalid?.every(x=>{const w=trace(x.trace_seq);return w?.path==='/api/v1/tables/'+f?.table_id&&w.http===422&&Object.keys(w.body||{}).length===1&&w.body[x.axis]===x.value;}),'invalid trace linkage');
 check(r.schema_extreme?.http===200&&identity(r.schema_extreme.snapshot)&&r.schema_extreme.snapshot.pos_x===1000&&r.schema_extreme.snapshot.pos_y===1000&&r.schema_extreme.restored===true,'schema extreme observed/restored');
 const dom=r.schema_extreme?.dom,ext=trace(r.schema_extreme?.trace_seq);
 check(ext?.body?.pos_x===1000&&ext.body.pos_y===1000&&ext.http===200,'extreme trace');
 check(restored(r.schema_extreme),'extreme restore trace/snapshot');
 check(dom?.count===1&&dom.identity===true&&['relative_left','relative_top','width','height','canvas_width','canvas_height'].every(k=>Number.isFinite(dom[k]))&&dom.width>0&&dom.height>0&&dom.outside_canvas===(dom.relative_left>=dom.canvas_width||dom.relative_top>=dom.canvas_height||dom.relative_left+dom.width<=0||dom.relative_top+dom.height<=0),'actual DOM observation');
 check(typeof r.policy_gap==='string'&&r.policy_gap.includes('RFI-LDK-03'),'open policy');
 check(r.footprints?.length===5,'footprints count');
 for(const [shape,seats,rotated,w,h] of kinds){
  const p=r.footprints?.find(p=>p.shape===shape&&p.seats===seats&&p.rotated===rotated);
  check(p?.w===w&&p?.h===h&&p?.restored===true&&[['edge',23-w,15-h],['out_x',24-w,15-h],['out_y',23-w,16-h]].every(([key,x,y])=>{const a=p?.[key];return a?.http===200&&identity(a.snapshot)&&a.snapshot.pos_x===x&&a.snapshot.pos_y===y&&a.snapshot.shape===shape&&a.snapshot.seats===seats&&a.snapshot.rotated===rotated;}),'footprint '+shape+seats+rotated);
  check(['edge','out_x','out_y'].every(key=>{const a=p?.[key],w=trace(a?.trace_seq);return restored(a)&&w?.http===200&&w.body?.shape===shape&&w.body?.seats===seats&&w.body?.rotated===rotated&&w.body?.pos_x===a.snapshot?.pos_x&&w.body?.pos_y===a.snapshot?.pos_y;}),'individual probe trace/restore '+shape+seats+rotated);
 }
 for(const stage of ['grid20','grid23','outside_canvas_probe','cleanup'])try{
  const s=r.screenshots?.find(s=>s.stage===stage);if(!s||s.file!==basename(s.file)||s.file!==r.run_id+'_'+stage+'.png')throw Error();
  const b=readFileSync(join(dir,s.file));png(b);if(createHash('sha256').update(b).digest('hex')!==s.sha256)throw Error();
 }catch{errors.push('image '+stage);}
 return errors;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const[file,app,run,qa,attempt]=process.argv.slice(2);let errors,r;
 try{r=JSON.parse(readFileSync(file,'utf8'));errors=validate(r,dirname(file),{app,run,qa,attempt});}catch{errors=['missing/invalid report'];}
 const gate={result:!errors.length?'PASSED_BRANCH_ONLY':r?.result==='BLOCKED'?'BLOCKED':'FAILED',full_testcase_status:'Pending',errors,app_sha:app,qa_sha:qa,ci_run_id:run,ci_run_attempt:attempt};
 try{writeFileSync(join(dirname(file),'GATE.json'),JSON.stringify(gate,null,2));}catch{}console.log(JSON.stringify(gate));if(errors.length)process.exitCode=1;
}

