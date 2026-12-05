import{readFileSync}from'node:fs';import{activationChanged}from'./pwa_layout_policy.mjs';
const cfg=JSON.parse(readFileSync(new URL('./pwa_layout_config.json',import.meta.url)));let previous=null;
try{previous=JSON.parse(readFileSync(process.argv[2]));}catch{}
const changed=!!previous&&JSON.stringify(cfg)!==JSON.stringify(previous);
console.log('execute='+activationChanged(cfg,previous,changed,process.env.GITHUB_RUN_ATTEMPT));
