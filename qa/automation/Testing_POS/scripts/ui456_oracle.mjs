export function isolatedInterfaces(names){return names.length===1&&names[0]==='lo';}
export function classifyControl(kind,o){
 if(!o.ready)return'BLOCKED_INVALID_CONTROL';
 if(kind==='order'){if(o.rows!==6||o.identity!=='Bàn PREVIEW456')return'BLOCKED_INVALID_CONTROL';if(o.toggles===0&&o.send==='Gửi bếp')return'EXPECTED_RED';if(o.toggles===6&&o.send==='Gửi bếp · 10 món')return'UNEXPECTED_GREEN';}
 if(kind==='qr'){if(o.quantity!==1)return'BLOCKED_INVALID_CONTROL';if(!o.visibleNote&&o.oldToggle===1)return'EXPECTED_RED';if(o.visibleNote)return'UNEXPECTED_GREEN';}
 if(kind==='scroll'){if(!(o.overflowTotal>o.overflowWidth+2&&o.fitTotal<=o.fitWidth&&o.overflowHint==='right'))return'BLOCKED_INVALID_CONTROL';if(o.fitHint==='right')return'EXPECTED_RED';if(o.fitHint===null)return'UNEXPECTED_GREEN';}
 return'BLOCKED_INVALID_CONTROL';
}
export function installPreviewOnline(nav=globalThis.navigator){Object.defineProperty(nav,'onLine',{configurable:true,get:()=>true});}
