import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanupOwned} from './qa_layout_cleanup.mjs';
// Controlled API fixture: a rejected table create must not skip the separate empty-area cleanup.
test('definitively rejected table create still archives the owned empty area',async()=>{
 const calls=[];let active=true;
 const result=await cleanupOwned({area:{id:'area'},areaBody:{name:'owned'},tableAttempted:true,tableRejected:true,api:async(path,method,body)=>{calls.push([path,method]);if(method==='PATCH'){active=false;return{};}return[{id:'area',name:'owned',table_count:0,is_active:active}];},list:async()=>[]});
 assert.equal(result.area_inactive,true);assert.deepEqual(calls,[['/api/v1/areas',undefined],['/api/v1/areas/area','PATCH'],['/api/v1/areas',undefined]]);
});
test('unknown table outcome cannot prevent safe empty-area cleanup',async()=>{
 let archived=false;
 const result=await cleanupOwned({area:{id:'area'},areaBody:{name:'owned'},tableAttempted:true,tableRejected:false,tableBody:{},tableKey:'same-key',api:async(path,method)=>{if(path==='/api/v1/tables')throw Error('unresolved network');if(method==='PATCH'){archived=true;return{};}return[{id:'area',name:'owned',table_count:0,is_active:!archived}];},list:async()=>[]});
 assert.equal(result.area_inactive,true);assert.equal(result.errors.length,1);
});
test('occupied or foreign-named owned area is never archived',async()=>{
 let writes=0;const result=await cleanupOwned({area:{id:'area'},areaBody:{name:'owned'},api:async(path,method)=>{if(method==='PATCH')writes++;return[{id:'area',name:'foreign',table_count:1,is_active:true}];}});
 assert.equal(writes,0);assert.equal(result.errors.length,1);
});
