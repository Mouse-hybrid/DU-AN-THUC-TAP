import{writeFileSync,renameSync}from'node:fs';
export function writeJsonAtomic(path,value){writeFileSync(path+'.part',JSON.stringify(value,null,2),{mode:0o600});renameSync(path+'.part',path);}
