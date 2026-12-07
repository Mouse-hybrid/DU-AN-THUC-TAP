export function expoGeometry(el){
 const card=el.getBoundingClientRect(),fields=[];
 for(const target of el.querySelectorAll('.nova-expo-count,[data-testid="expo-state"],li>span:first-child,li .nova-status-badge')){
  const range=document.createRange();range.selectNodeContents(target);const rects=[...range.getClientRects()].filter(t=>t.width>0&&t.height>0);let overflow=0,clipped=false,occluded=false;
  for(const t of rects){overflow=Math.max(overflow,t.right-card.right,card.left-t.left,t.bottom-card.bottom,card.top-t.top);
   for(let a=target;a;a=a.parentElement){const s=getComputedStyle(a),b=a.getBoundingClientRect();if(['hidden','clip','auto','scroll'].includes(s.overflowX)&&(t.left<b.left-1||t.right>b.right+1))clipped=true;if(['hidden','clip','auto','scroll'].includes(s.overflowY)&&(t.top<b.top-1||t.bottom>b.bottom+1))clipped=true;}
   const x=Math.min(innerWidth-1,t.right>card.right+1?(card.right+t.right)/2:(t.left+t.right)/2),y=Math.min(innerHeight-1,(t.top+t.bottom)/2),hit=document.elementFromPoint(x,y);if(x>=0&&y>=0&&!el.contains(hit))occluded=true;
  }
  fields.push({field:target.classList.contains('nova-status-badge')?'status':target.classList.contains('nova-expo-count')?'count':target.matches('[data-testid]')?'state':'name_note',text:target.textContent.trim(),overflow_px:Math.max(0,overflow),clipped,occluded});
 }
 return{card:{x:card.x,y:card.y,width:card.width,height:card.height},fields,violations:fields.filter(f=>f.overflow_px>1||f.clipped||f.occluded)};
}
