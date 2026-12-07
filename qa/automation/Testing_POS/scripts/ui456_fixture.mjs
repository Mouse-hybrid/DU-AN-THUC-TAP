const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const IDS={table:id(1),session:id(2),order:id(3),staff:id(4),outlet:id(5),category:id(6),station:id(7),items:[11,12,13,14,15,16].map(id)};
export function localAllowed(url){try{const u=new URL(url);return u.protocol==='http:'&&u.hostname==='127.0.0.1'&&['4173','4174','4175'].includes(u.port);}catch{return false;}}
export const permissions=['ORDER_WRITE','SEND_TO_KITCHEN','SERVE_FOOD','VIEW_KDS','STAFF_MANAGE','TABLE_LAYOUT_MANAGE','PROCESS_PAYMENT','MENU_WRITE','TABLE_OPEN','QR_SESSION_MANAGE'];
export const staff={id:IDS.staff,outlet_id:IDS.outlet,username:'preview_only',full_name:'QA PREVIEW · dữ liệu giả',role:'SUPERVISOR',has_pin:false};
export function createFixture({screen='order',allowWrites=true}={}){
 const menu=IDS.items.map((_,i)=>({id:id(101+i),name:'Món QA '+(i+1),price:'20000.00',is_available:true,station_id:IDS.station,category_id:IDS.category,image_url:null,description:null,prep_minutes:3,course:'STARTER',has_modifiers:false}));
 const order={id:IDS.order,table_session_id:IDS.session,table_id:IDS.table,table_code:'PREVIEW456',status:'OPEN',current_version:5,created_at:'2026-12-07T00:00:00Z',customer_id:null,items:menu.map((m,i)=>({id:IDS.items[i],menu_item_id:m.id,menu_item_name:m.name,status:'CREATED',quantity:[1,2,1,3,1,2][i],unit_price:m.price,note:null,source:'POS',priority:'NORMAL',modifiers:[],image_url:null,line_total:String(20000*[1,2,1,3,1,2][i])})),subtotal:'200000',discount_total:'0',service_charge:'0',tax_total:'0',total:'200000',pricing_rates:{vat_rate:'0',prices_include_vat:false,service_charge_rate:'0',locked:false},applied_reward:null,amount_paid:'0',amount_due:'200000',has_pending_member:false};
 const session={id:IDS.session,table_id:IDS.table,status:'OPEN',guest_count:2,opened_at:'2026-12-07T00:00:00Z'};
 const table=()=>({id:IDS.table,code:'PREVIEW456',seats:4,status:'OCCUPIED',area_id:null,area_name:'PREVIEW ONLY',merged_into_table_id:null,pos_x:2,pos_y:2,rotated:false,shape:'RECT',current_session:session,orders:[order]});
 const categories=[{id:IDS.category,name:'Nhóm QA',sort_order:1,is_active:true}];const writes=[],rejected=[];
 const copy=x=>structuredClone(x),ok=x=>({http:200,body:copy(x)}),fail=(method,path)=>{rejected.push({method,path});return{http:400,body:{detail:'UNREVIEWED_PREVIEW_REQUEST'}};};
 const keys=(b,want)=>b&&Object.keys(b).sort().join(',')===want.sort().join(',');
 function handle(method,url,body,hasKey=false){
  const u=new URL(url,'http://127.0.0.1:4173'),path=u.pathname;
  const qr=path.startsWith('/api/v1/public/qr/preview-only');
  if(screen==='qr'&&!qr||screen==='staff'&&!['/api/v1/staff','/api/v1/auth/me'].includes(path)||screen==='order'&&qr)return fail(method,path);
  const query=path==='/api/v1/menu'?'?available_only=false':path==='/api/v1/menu/categories'?'?active_only=true':'';
  const send=method==='POST'&&path==='/api/v1/orders/'+IDS.order+'/send-to-kitchen';
  if(!send&&u.search!==query)return fail(method,path);
  const pending=order.items.filter(i=>i.status==='CREATED').length;
  if(method==='GET'){
   if(path==='/api/v1/auth/me')return ok({...staff,permissions});
   if(path==='/api/v1/menu')return ok(menu);
   if(path==='/api/v1/menu/categories')return ok(categories);
   if(path==='/api/v1/tables/'+IDS.table)return ok(table());
   if(path==='/api/v1/orders/'+IDS.order)return ok(order);
   if(path==='/api/v1/staff')return ok(Array.from({length:12},(_,i)=>({...staff,id:id(201+i),username:'demo_staff_'+i,full_name:'Nhân viên mô phỏng số '+i,is_active:true,created_at:'2026-12-07T00:00:00Z',updated_at:'2026-12-07T00:00:00Z',login_locked_until:null,pin_locked_until:null})));
   if(path==='/api/v1/tables')return ok([{...table(),current_session_id:IDS.session,ready_items:0,ordered_items:6,guest_count:2}]);
   if(path==='/api/v1/areas')return ok([]);
   if(path==='/api/v1/public/qr/preview-only')return ok({table_code:'PREVIEW456',area_name:'PREVIEW ONLY',expires_at:'2099-01-01T00:00:00Z',ordering_locked:false,send_mode:'DIRECT'});
   if(path==='/api/v1/public/qr/preview-only/menu')return ok({categories:categories.map(c=>({id:c.id,name:c.name})),items:menu.map(m=>({...m,modifier_groups:[]}))});
   if(path==='/api/v1/public/qr/preview-only/order')return ok({table_code:'PREVIEW456',items:[],subtotal:'0',discount_total:'0',service_charge:'0',tax_total:'0',total:'0'});
   return fail(method,path);
  }
  if(!hasKey||!allowWrites||screen!=='order')return fail(method,path);
  const item=order.items.find(i=>path==='/api/v1/orders/'+IDS.order+'/items/'+i.id||path==='/api/v1/orders/'+IDS.order+'/items/'+i.id+'/priority');
  if(method==='PATCH'&&item&&item.status==='CREATED'&&path.endsWith('/priority')&&keys(body,['priority'])&&['NORMAL','RUSH'].includes(body.priority))item.priority=body.priority;
  else if(method==='PATCH'&&item&&item.status==='CREATED'&&!path.endsWith('/priority')&&keys(body,['quantity','note'])&&Number.isInteger(body.quantity)&&body.quantity>=1&&body.quantity<=50&&(body.note===null||typeof body.note==='string'&&body.note.length<=500)){item.quantity=body.quantity;item.note=body.note;item.line_total=String(20000*body.quantity);}
  else if(method==='DELETE'&&item&&path==='/api/v1/orders/'+IDS.order+'/items/'+item.id&&item.status==='CREATED'&&body===undefined)order.items=order.items.filter(i=>i.id!==item.id);
  else if(method==='POST'&&path==='/api/v1/orders/'+IDS.order+'/send-to-kitchen'&&body===undefined&&u.search==='?expected_version='+order.current_version){for(const i of order.items)if(i.status==='CREATED')i.status='SENT';}
  else return fail(method,path);
  order.current_version++;order.subtotal=order.total=order.amount_due=String(order.items.reduce((s,i)=>s+20000*i.quantity,0));writes.push({method,path,body:copy(body),version:order.current_version,expected_version:send?Number(u.searchParams.get('expected_version')):undefined});const receipt=Object.fromEntries(['id','table_session_id','status','current_version','created_at','customer_id'].map(k=>[k,order[k]]));receipt.items=order.items.map(i=>Object.fromEntries(['id','menu_item_id','status','quantity','unit_price','note','source','priority','modifiers'].map(k=>[k,i[k]])));return ok(send?{order:receipt,kitchen_queue_entries_created:pending}:receipt);
 }
 return{handle,order,menu,writes,rejected};
}
