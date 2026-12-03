import {test,expect} from '@playwright/test';
import {runSuggested} from '../scripts/qa_kds_suggested.mjs';
test('Five suggested POS/KDS scenarios with real 17-minute wait and owned cleanup',async({browser},testInfo)=>{
 const report=await runSuggested({browser,testInfo,step:test.step});
 expect(report.cleanup_pass,'Owned cleanup must pass').toBe(true);
 expect(report.build_stable,'Application SHA must remain pinned').toBe(true);
 expect(report.blocked_writes,'No unexpected browser mutation permitted').toEqual([]);
 expect(report.cases.map(x=>({id:x.id,result:x.result}))).toEqual([
  {id:'AUTO-NOTE',result:'PASSED'},
  {id:'AUTO-LONG-ORDER',result:'PASSED'},
  {id:'AUTO-STARTER-BATCH',result:'PASSED'},
  {id:'AUTO-DESSERT',result:'PASSED'},
  {id:'AUTO-MAIN-17M',result:'PASSED'},
 ]);
});
