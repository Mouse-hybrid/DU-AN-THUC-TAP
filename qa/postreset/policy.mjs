export const base='https://staging.novapos.io.vn', app='38b4b9d2bdb48e9ef2ac062fbcec3523a75d951b',outlet='bf3373d1-afba-406a-8b5c-edbe5b076a67';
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
export const zeroDash=(view,d)=>{
 const empty=k=>Array.isArray(d[k])&&!d[k].length,zero=k=>d[k]!=null&&Number(d[k])===0;
 if(view==='waiter')return ['tables_serving','tables_seated','ready_items','qr_pending_items','billing_tables','cleaning_tables'].every(zero)&&['ready_list','qr_pending_list','billing_list','cleaning_list'].every(empty);
 if(view==='kitchen')return ['queued','in_progress','workload','start_now','late_in_progress','done_today','late_done_today'].every(k=>d[k]?.tickets===0&&d[k].quantity===0)&&['start_now_list','late_list','top_queued_dishes'].every(empty);
 return view==='cashier'&&['unpaid','pending','partially_paid','billing_waiting'].every(k=>d[k]?.orders===0&&Number(d[k].amount)===0)&&d.serving?.tables===0&&['billing_queue','vnpay_pending','failed_recent','refunds_today'].every(empty)&&['collected_today','net_collected_today','refunded_today','cash_expected','outstanding_total'].every(zero)
};
export function size(t){
 if(t.shape==='STOOL')return [1,1];
 if(t.shape==='ROUND'){const n=t.seats<=4?2:t.seats<=8?3:4;return [n,n]}
 const w=t.seats<=4?2:t.seats<=8?4:6;return t.rotated?[2,w]:[w,2]
}
export function cards(view,d){
 const v=x=>new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(Number(x));const t=x=>`${x.tickets} phiếu · ${x.quantity} phần`;
 if(view==='waiter')return [['Bàn có khách',String(d.tables_serving),`gồm ${d.tables_seated} bàn chưa gọi món`],['Món chờ mang ra',String(d.ready_items),'dòng món'],['Món QR chờ duyệt',String(d.qr_pending_items),'khách tự gọi'],['Bàn chờ thanh toán',String(d.billing_tables)],['Bàn chờ dọn',String(d.cleaning_tables)]];
 if(view==='kitchen')return [['Đang chờ',String(d.queued.tickets),t(d.queued)],['Cần bắt đầu ngay',String(d.start_now.tickets),t(d.start_now)],['Đang nấu',String(d.in_progress.tickets),t(d.in_progress)],['Đang trễ',String(d.late_in_progress.tickets),t(d.late_in_progress)+` · quá ${d.late_after_minutes} phút`],['Xong hôm nay',String(d.done_today.tickets),`${d.late_done_today.tickets} phiếu trễ · quá ${d.late_after_minutes} phút`]];
 return [['Chờ thanh toán',`${d.billing_waiting.orders} đơn`,`còn thu ${v(d.billing_waiting.amount)}`],['VNPay đang chờ quét',`${d.vnpay_pending.length} giao dịch`,v(d.vnpay_pending.reduce((s,p)=>s+Number(p.amount),0))],['Đã thu hôm nay',v(d.collected_today),`thực thu ${v(d.net_collected_today)}`],['Tiền mặt trong két (dự kiến)',v(d.cash_expected),'thu tiền mặt − hoàn tiền mặt']];
}


