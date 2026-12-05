export function extractTicketGeometry(el){
  const rect=b=>({x:b.x,y:b.y,width:b.width,height:b.height,right:b.right,bottom:b.bottom});const c=el.getBoundingClientRect();
  const selectors={table:'.nova-kds-table',code:'.nova-kds-order-code',name:'h2',priority:'[data-testid="kds-priority"]',eta:'[data-testid="kds-eta"]',note:'.nova-kds-note'};
  const fields=[];
  for(const [name,selector] of Object.entries(selectors)){
   const e=el.querySelector(selector);if(!e)continue;const b=e.getBoundingClientRect();let hidden_clip=false;const textRects=[];
   const textWalker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement?.closest('.nova-visually-hidden')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});let tn;while(tn=textWalker.nextNode()){if(!tn.textContent.trim())continue;const tr=document.createRange();tr.selectNodeContents(tn);textRects.push(...tr.getClientRects());}
   for(let a=e;a&&a!==el.parentElement;a=a.parentElement){const s=getComputedStyle(a),ar=a.getBoundingClientRect();const clips=['hidden','clip','scroll','auto'];for(const z of textRects){if(clips.includes(s.overflowX)&&(z.left<ar.left-2||z.right>ar.right+2))hidden_clip=true;if(clips.includes(s.overflowY)&&(z.top<ar.top-2||z.bottom>ar.bottom+2))hidden_clip=true;}}
   const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement?.closest('.nova-visually-hidden')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});let n,neighbor_occluded=false,samples=[];
   while(n=walker.nextNode()){if(!n.textContent.trim())continue;const range=document.createRange();range.selectNodeContents(n);const rs=[...range.getClientRects()];for(const z of [...rs.slice(0,3),...rs.slice(-3)])for(const x of [z.left+2,(z.left+z.right)/2,z.right-2]){const y=(z.top+z.bottom)/2;if(x<0||x>=innerWidth||y<0||y>=innerHeight)continue;const top=document.elementFromPoint(x,y),other=top?.closest('article.nova-kds-ticket');if(other&&other!==el)neighbor_occluded=true;if(samples.length<12)samples.push({x,y,other_ticket:!!other&&other!==el});}}
   fields.push({name,rect:rect(b),outside_card_px:Math.max(0,c.left-b.left,b.right-c.right),hidden_clip,neighbor_occluded,samples,scroll_width:e.scrollWidth,client_width:e.clientWidth});
  }
  const button=el.querySelector('.nova-kds-action'),b=button.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2,top=document.elementFromPoint(x,y);
  return {card:rect(c),fields,button:{rect:rect(b),hit:!!top&&(top===button||button.contains(top)),outside_card_px:Math.max(0,c.left-b.left,b.right-c.right)},document:{width:document.documentElement.clientWidth,scroll_width:document.documentElement.scrollWidth,scroll_x:scrollX,scroll_y:scrollY}};
}
