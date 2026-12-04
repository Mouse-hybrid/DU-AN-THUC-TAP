import{existsSync,readFileSync}from'node:fs';import{join}from'node:path';
const dir=process.argv[2]??'evidence/pwa-layout';
if(!existsSync(join(dir,'PRIVATE_RECOVERY.json')))console.log('NO_ORIGINAL_LEDGER: no authenticated cleanup or fixture creation.');
else{
 const{recoverOriginal}=await import('./pwa_layout_recovery.mjs');const cfg=JSON.parse(readFileSync(new URL('./pwa_layout_config.json',import.meta.url)));const r=await recoverOriginal(dir,cfg);if(!r.cleanup_pass||!r.baseline_unchanged||!r.build_stable)process.exitCode=1;
}
