import {allowUi020} from './check_evening_ui.mjs';
export function allowFollowupWrite(path,method,body,ids){const m=path.match(/^\/api\/v1\/orders\/([^/]+)\/items\/([^/]+)\/priority$/);if(m)return method==='PATCH'&&ids.orders.has(m[1])&&ids.items.get(m[2])===m[1]&&!!body&&Object.keys(body).length===1&&['NORMAL','RUSH'].includes(body.priority);return allowUi020(path,method,body,ids);}
export function responsiveFindings(m){const fs=[];if(m.page_overflow>2)fs.push({kind:'PAGE_HORIZONTAL_OVERFLOW',critical:false,pixels:m.page_overflow});for(const f of m.fields??[]){if(f.hidden_clip)fs.push({kind:'HIDDEN_TEXT_CLIP',field:f.name,text:f.text,critical:true});if(f.neighbor_occluded)fs.push({kind:'NEIGHBORING_CARD_OCCLUSION',field:f.name,text:f.text,critical:true});}if(m.refresh_trial===false)fs.push({kind:'REFRESH_ACTION_NOT_REACHABLE',critical:true});return fs;}
export function dashboardGeometry(main){
 const selectors=['.nova-dash-kpis .nova-stat-card > p','.nova-dash-kpis .nova-stat-card > strong','.nova-dash-kpis .nova-stat-card > span','.nova-dash-card > h2','.nova-dash-row strong','.nova-dash-row small','.nova-dash-row .nova-dash-tag','.nova-dash-row .nova-dash-table-code'];const fields=[];
 for(const selector of selectors)for(const e of main.querySelectorAll(selector)){
  const text=e.textContent.trim(),b=e.getBoundingClientRect();if(!text||!b.width||!b.height)continue;const own=e.closest('.nova-stat-card,.nova-dash-card');const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement?.closest('.nova-visually-hidden')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});let node,hidden_clip=false,neighbor_occluded=false;const samples=[];
  while(node=walker.nextNode()){if(!node.textContent.trim())continue;const range=document.createRange();range.selectNodeContents(node);for(const z of range.getClientRects()){
   for(let a=node.parentElement;a&&a!==main.parentElement;a=a.parentElement){const s=getComputedStyle(a),c=a.getBoundingClientRect();if(['hidden','clip','auto','scroll'].includes(s.overflowX)&&(z.left<c.left-2||z.right>c.right+2))hidden_clip=true;if(['hidden','clip','auto','scroll'].includes(s.overflowY)&&(z.top<c.top-2||z.bottom>c.bottom+2))hidden_clip=true;}
   for(const x of [z.left+2,(z.left+z.right)/2,z.right-2]){const y=(z.top+z.bottom)/2;if(x<0||x>=innerWidth||y<0||y>=innerHeight)continue;const hit=document.elementFromPoint(x,y),other=hit?.closest('.nova-stat-card,.nova-dash-card');if(other&&own&&other!==own&&!own.contains(other)&&!other.contains(own))neighbor_occluded=true;if(samples.length<6)samples.push({x,y,other_card:!!other&&other!==own});}
  }}
  fields.push({name:selector,text,rect:{x:b.x,y:b.y,width:b.width,height:b.height},hidden_clip,neighbor_occluded,samples});
 }
 return{page_overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),viewport:{width:innerWidth,height:innerHeight},fields};
}
