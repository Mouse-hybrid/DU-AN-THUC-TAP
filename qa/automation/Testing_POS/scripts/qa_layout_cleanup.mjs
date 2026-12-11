import assert from 'node:assert/strict';
export async function cleanupOwned(s){
 const result={table_inactive:false,area_inactive:false,errors:[]};
 let area=s.area,table=s.table;
 try{if(s.areaAttempted&&!area&&!s.areaRejected)area=await s.api('/api/v1/areas','POST',s.areaBody,201,s.areaKey);}catch(e){result.errors.push(e.message);}
 try{
  if(s.tableAttempted&&!table&&!s.tableRejected)table=await s.api('/api/v1/tables','POST',s.tableBody,201,s.tableKey);
  if(table){
   const d=await s.api('/api/v1/tables/'+table.id);assert.equal(d.id,table.id);assert.equal(d.code,s.tableBody.code);assert.equal(d.area_id,area.id);assert.equal(d.status,'AVAILABLE');assert.equal(d.current_session,null);assert.deepEqual(d.orders,[]);
   await s.api('/api/v1/tables/'+table.id,'PATCH',{is_active:false});assert.equal((await s.list()).some(t=>t.id===table.id),false);result.table_inactive=true;
  }
 }catch(e){result.errors.push(e.message);}
 try{
  if(area){const own=(await s.api('/api/v1/areas')).find(a=>a.id===area.id);assert.equal(own?.name,s.areaBody.name);assert.equal(own.table_count,0);await s.api('/api/v1/areas/'+area.id,'PATCH',{is_active:false});assert.equal((await s.api('/api/v1/areas')).find(a=>a.id===area.id)?.is_active,false);result.area_inactive=true;}
 }catch(e){result.errors.push(e.message);}
 return result;
}
