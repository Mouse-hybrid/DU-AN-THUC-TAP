import {allowedWrite} from './check_kds_suggested.mjs';
export function allowUi020(path,method,body,ids){
 if(method==='POST'&&/^\/api\/v1\/orders\/[^/]+\/items$/.test(path)&&body?.items?.some(i=>'priority'in i)){
  const order=path.split('/')[4];
  return ids.orders.has(order)&&Object.keys(body).every(k=>k==='items')&&Array.isArray(body.items)&&body.items.length>0&&body.items.every(i=>Object.keys(i).every(k=>['menu_item_id','quantity','note','priority'].includes(k))&&ids.menu.has(i.menu_item_id)&&Number.isInteger(i.quantity)&&i.quantity>=1&&i.quantity<=3&&(i.note===null||typeof i.note==='string'&&i.note.length<=500)&&['RUSH','VIP','ALLERGY'].includes(i.priority));
 }
 return allowedWrite(path,method,body,ids);
}
export function geometryFindings(metrics){
 const findings=[];
 for(const f of metrics.fields??[]){
  if(f.hidden_clip)findings.push({field:f.name,kind:'HIDDEN_TEXT_CLIP',critical:true});
  if(f.neighbor_occluded)findings.push({field:f.name,kind:'OCCLUDED_BY_ANOTHER_TICKET',critical:true});
  if(f.outside_card_px>2)findings.push({field:f.name,kind:'OUTSIDE_CARD',critical:false,pixels:f.outside_card_px});
 }
 if(metrics.button?.hit===false||metrics.button?.trial===false)findings.push({field:'action',kind:'ACTION_NOT_REACHABLE',critical:true});
 return findings;
}
