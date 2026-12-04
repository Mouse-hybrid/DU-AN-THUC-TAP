export function decodeBody(raw){try{return{raw,json:true,data:JSON.parse(raw)};}catch{return{raw,json:false,data:null};}}
export function cleanDenial(body,forbidden){return body.json&&body.data&&Object.keys(body.data).length===1&&typeof body.data.detail==='string'&&!forbidden.some(v=>body.raw.includes(v));}
