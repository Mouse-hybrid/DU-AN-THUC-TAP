const {defineConfig}=require('@playwright/test');
module.exports=defineConfig({
 testDir:'./kds-suggested',testMatch:'*.spec.mjs',timeout:26*60*1000,
 expect:{timeout:15000},workers:1,retries:0,fullyParallel:false,
 outputDir:'test-results/kds-suggested',
 reporter:[['list'],['html',{outputFolder:'playwright-report-kds-suggested',open:'never'}]],
 use:{baseURL:'https://staging.novapos.io.vn',viewport:{width:1440,height:900},
  trace:'off',video:'off',screenshot:'off',serviceWorkers:'block'},
});
