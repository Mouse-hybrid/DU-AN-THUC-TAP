export const base='https://staging.novapos.io.vn', app='b7bb1e83a7f46eb7e6e329acc4a2b9116e57082f',outlet='bf3373d1-afba-406a-8b5c-edbe5b076a67';
export const views=['waiter','kitchen','cashier'];
export const endpoints={tables:'tables',areas:'areas?active_only=true',menu:'menu?available_only=false',sale:'menu?available_only=true',groups:'menu/categories?active_only=false',stations:'kitchen/stations',queue:'kitchen/queue',late:'kitchen/queue?delayed_only=true',readyItems:'kitchen/queue?item_status=READY',...Object.fromEntries(views.map(v=>[v,'dashboard?view='+v]))};
export const paths=Object.fromEntries(Object.entries(endpoints).map(([k,v])=>[k,'/api/v1/'+v]));
Object.assign(paths,{version:'/version',health:'/health',ready:'/ready',me:'/api/v1/auth/me',login:'/api/v1/auth/login'});
export const canRead=(method,url)=>['GET','HEAD','OPTIONS'].includes(method)&&new URL(url).origin===base;
export function permit(key,method){return Object.hasOwn(paths,key)&&(key==='login'?method==='POST':method==='GET')}
export const pinned=v=>v?.environment==='staging'&&v.commit===app;
export const identity=(auth,role)=>!!auth?.access_token&&auth.staff?.role===role&&auth.staff.outlet_id===outlet&&auth.expires_in_minutes>0;
export const emptyTable=t=>t.status==='AVAILABLE'&&t.current_session_id===null&&t.merged_into_table_id===null&&t.ready_items===0&&t.ordered_items===0;
export const normalized=x=>String(x).replace(/\s+/g,' ').trim();
export function same(a,b){return JSON.stringify(a)===JSON.stringify(b)}
export const sameSet=(a,b)=>same([...a].sort(),[...b].sort());
export const mockId='435e3565-93c1-44c8-b7b0-20a004413188',mockPath='/api/v1/areas/'+mockId;
export const room=(kit=false)=>({id:mockId,name:'QA 188',sort_order:1,is_active:true,cols:18,rows:12,decor:kit?[]:[{kind:'DOOR',x:3,y:3,w:2,h:1},{kind:'BAR',x:11,y:3,w:6,h:1}]});
export const heading=d=>d.w>d.h?(d.flip?'down':'up'):(d.flip?'right':'left');
export function allowMock(method,url,body,mode){
 if(!mode||method!=='PATCH'||url!==base+mockPath||Object.keys(body??{}).join()!=='decor'||!Array.isArray(body.decor))return false;
 const [d,b]=body.decor;
 const valid=x=>x&&Object.keys(x).every(k=>['x','y','kind','w','h','flip'].includes(k))&&[x.x,x.y,x.w,x.h].every(Number.isInteger)&&x.x>=0&&x.y>=0&&x.x+x.w<=18&&x.y+x.h<=12&&(!('flip'in x)||typeof x.flip==='boolean');
 return body.decor.length===(mode==='kit'?1:2)&&valid(d)&&d.kind==='DOOR'&&d.w>0&&d.w*d.h===2&&(mode==='kit'||(valid(b)&&b.kind==='BAR'&&b.x===11&&b.y===3&&Math.min(b.w,b.h)===1&&b.w*b.h===6))&&(mode!=='turn'||(d.x===3&&d.y===3))
}
