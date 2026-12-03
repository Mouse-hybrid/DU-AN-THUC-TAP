import {test} from 'node:test';import assert from 'node:assert/strict';
import {allowUi020,geometryFindings} from './check_evening_ui.mjs';
const ids={area:'a',tables:new Set(['t']),sessions:new Set(['s']),orders:new Set(['o']),items:new Map([['i','o']]),menu:new Set(['m'])};
test('priority fixture create only in owned order and allowed menu',()=>{
 for(const priority of ['RUSH','VIP','ALLERGY'])assert.equal(allowUi020('/api/v1/orders/o/items','POST',{items:[{menu_item_id:'m',quantity:1,note:'Dị ứng đậu phộng',priority}]},ids),true);
 for(const [order,menu,priority] of [['foreign','m','RUSH'],['o','foreign','RUSH'],['o','m','INVALID']])assert.equal(allowUi020('/api/v1/orders/'+order+'/items','POST',{items:[{menu_item_id:menu,quantity:1,note:'QA',priority}]},ids),false);
});
test('shared menu and payment writes stay forbidden',()=>{assert.equal(allowUi020('/api/v1/menu/m','PATCH',{prep_minutes:1},ids),false);assert.equal(allowUi020('/api/v1/orders/o/pay','POST',{},ids),false);});
test('valid content and hit target has no findings',()=>assert.deepEqual(geometryFindings({fields:[{name:'eta',outside_card_px:0,hidden_clip:false,neighbor_occluded:false}],button:{hit:true,trial:true}}),[]));
test('outside-card observation is not automatically an inaccessible action',()=>{const x=geometryFindings({fields:[{name:'name',outside_card_px:20}],button:{hit:true,trial:true}});assert.equal(x.length,1);assert.equal(x[0].critical,false);});
test('hidden clip, neighboring card occlusion and actual actionability failure are critical',()=>{
 for(const m of [{fields:[{name:'name',hidden_clip:true}],button:{hit:true,trial:true}},{fields:[{name:'eta',neighbor_occluded:true}],button:{hit:true,trial:true}},{fields:[],button:{hit:false,trial:false}}])assert.ok(geometryFindings(m).some(x=>x.critical));
});
