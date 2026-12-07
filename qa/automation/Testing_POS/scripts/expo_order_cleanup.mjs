import{existsSync,readFileSync}from'node:fs';import{join}from'node:path';const dir=process.argv[2]??'evidence/expeditor-order';
if(!existsSync(join(dir,'PRIVATE_RECOVERY.json')))console.log('NO_ORIGINAL_LEDGER: no authenticated recovery or new fixture.');
else{const{recover}=await import('./expo_order_recovery.mjs');const cfg=JSON.parse(readFileSync(new URL('./expo_order_config.json',import.meta.url))),r=await recover(dir,cfg);if(!r.cleanup_pass||!r.baseline_unchanged||!r.build_stable)process.exitCode=1;}
