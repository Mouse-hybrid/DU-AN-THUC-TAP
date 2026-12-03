export function cards(view,d){
 const v=x=>new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(Number(x));const t=x=>`${x.tickets} phiếu · ${x.quantity} phần`;
 if(view==='waiter')return [['Bàn có khách',String(d.tables_serving),`gồm ${d.tables_seated} bàn chưa gọi món`],['Món chờ mang ra',String(d.ready_items),'dòng món'],['Món QR chờ xác nhận',String(d.qr_pending_items),'khách tự gọi'],['Bàn chờ thanh toán',String(d.billing_tables)],['Bàn chờ dọn',String(d.cleaning_tables)]];
 if(view==='kitchen')return [['Đang chờ',String(d.queued.tickets),t(d.queued)],['Cần bắt đầu ngay',String(d.start_now.tickets),t(d.start_now)],['Đang nấu',String(d.in_progress.tickets),t(d.in_progress)],['Đang trễ',String(d.late_in_progress.tickets),t(d.late_in_progress)+` · quá ${d.late_after_minutes} phút`],['Xong hôm nay',String(d.done_today.tickets),`${d.late_done_today.tickets} phiếu trễ · quá ${d.late_after_minutes} phút`]];
 return [['Chờ thanh toán',`${d.billing_waiting.orders} đơn`,`còn thu ${v(d.billing_waiting.amount)}`],['VNPay đang chờ quét',`${d.vnpay_pending.length} giao dịch`,v(d.vnpay_pending.reduce((s,p)=>s+Number(p.amount),0))],['Đã thu hôm nay',v(d.collected_today),`thực thu ${v(d.net_collected_today)}`],['Tiền mặt trong két (dự kiến)',v(d.cash_expected),'thu tiền mặt − hoàn tiền mặt']];
}

export const readOnlyBrowser=method=>['GET','HEAD','OPTIONS'].includes(method);
export function zeroDashboard(dto){
 const d=structuredClone(dto);function zero(v,key){if(Array.isArray(v))return [];if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,zero(x,k)]));if(typeof v==='number')return key==='late_after_minutes'?v:0;if(typeof v==='boolean')return false;if(typeof v==='string'&&Number.isFinite(Number(v)))return '0.00';return v;}
 d[d.view]=zero(d[d.view]);return d;
}
export function sentinelDashboard(dto){
 const d=zeroDashboard(dto),v=d[d.view];
 if(d.view==='waiter'){v.tables_serving=7;v.tables_seated=2;}
 else if(d.view==='kitchen'){v.queued={tickets:7,quantity:11};v.workload={tickets:7,quantity:11};}
 else{v.unpaid={orders:7,amount:'700000.00'};v.outstanding_total='700000.00';v.billing_waiting={orders:7,amount:'700000.00'};}
 return d;
}
export async function assertKpis(expect,page,view,dto){const list=page.locator('.nova-dash-kpis .nova-stat-card'),expected=cards(view,dto[view]);await expect(list).toHaveCount(expected.length);for(let i=0;i<expected.length;i++){await expect(list.nth(i).locator('p')).toHaveText(expected[i][0]);await expect(list.nth(i).locator('strong')).toHaveText(expected[i][1]);if(expected[i][2]!==undefined)await expect(list.nth(i).locator('span')).toHaveText(expected[i][2]);}return expected.length;}
export function observeBrowserSockets({base,stored}){
 if(location.origin!==base)return;localStorage.setItem('pos_auth',JSON.stringify(stored));
 const Native=window.WebSocket;window.__qaSockets=[];window.__qaWsStats={opened:0,closed:0};
 window.WebSocket=class extends Native{constructor(...args){super(...args);window.__qaSockets.push(this);this.addEventListener('open',()=>window.__qaWsStats.opened++);this.addEventListener('close',()=>window.__qaWsStats.closed++);}};
}
