import {test} from 'node:test';import assert from 'node:assert/strict';
import {allowed010Write,gate010} from './check_qa_lay_010.mjs';
const own={area:'a',A:'A',B:'B',C:'C'};
test('010 allows only exact owned body/path combinations',()=>{
 assert.equal(allowed010Write('/api/v1/tables/A','PATCH',{rotated:true},own),true);
 assert.equal(allowed010Write('/api/v1/tables/A','PATCH',{pos_x:2,pos_y:2,rotated:true},own),true);
 assert.equal(allowed010Write('/api/v1/tables/B','PATCH',{area_id:'a',pos_x:6,pos_y:2},own),true);
 for(const [p,m,b] of [['/api/v1/tables/foreign','PATCH',{pos_x:6,pos_y:2}],['/api/v1/tables/A/open-session','POST',{guest_count:1}],['/api/v1/orders','POST',{}],['/api/v1/tables/B','PATCH',{area_id:'foreign',pos_x:6,pos_y:2}],['/api/v1/tables/A','PATCH',{seats:12}],['/api/v1/areas/a','PATCH',{cols:40}]])assert.equal(allowed010Write(p,m,b,own),false);
});
const fixture=()=>({result:'PARTIAL',case_status:'Pending',build_before:'sha',build_after:'sha',build_stable:true,cleanup_pass:true,other_layouts_unchanged:true,no_session_order_payment:true,blocked_writes:[],api:[...['create_overlap','move_overlap','grow_overlap','rotate_overlap'].map(id=>({id,http:409,unchanged:true})),{id:'edge_touch',http:200,verified:true}],ui:[...['drag_overlap','rotate_overlap'].map(id=>({id,blocked:true,unchanged:true,writes:0})),{id:'touch_drag',http:200,verified:true},{id:'rotate_free',http:200,verified:true},{id:'server_409',http:409,unchanged:true,rollback:true,reconciled:true,reconciled_without_reload:true}],screenshots:[{file:'a.png',sha256:'x'}]});
test('010 gate accepts table branch only and never full Passed',()=>{assert.deepEqual(gate010(fixture(),'sha'),[]);const r=fixture();r.case_status='Passed';assert.ok(gate010(r,'sha').length);});
for(const [name,change] of [
 ['accepted overlap',r=>r.api[0].http=201],['changed rejected state',r=>r.api[1].unchanged=false],['missing rotate',r=>r.api.splice(3,1)],['UI sent blocked write',r=>r.ui[0].writes=1],['missing rollback',r=>r.ui[4].rollback=false],['missing reconciliation',r=>r.ui[4].reconciled=false],['reload masks reconciliation',r=>r.ui[4].reconciled_without_reload=false],['foreign write',r=>r.blocked_writes.push({})],['cleanup failed',r=>r.cleanup_pass=false],['build changed',r=>r.build_after='other'],['business write',r=>r.no_session_order_payment=false]])test('010 rejects '+name,()=>{const r=fixture();change(r);assert.ok(gate010(r,'sha').length);});
