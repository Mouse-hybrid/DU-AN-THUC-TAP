import assert from'node:assert/strict';
export function assertConfirmedSession(id,a){assert.ok(a?.received&&!a.rejected&&a.id===id,'SESSION_NOT_CONFIRMED_BY_OWN_OPEN');}
export function readableTicketFields(el){return ['.nova-kds-table','.nova-kds-order-code','h2','[data-testid="kds-priority"]','[data-testid="kds-eta"]','.nova-kds-note'].map(selector=>{const e=el.querySelector(selector),b=e?.getBoundingClientRect(),s=e&&getComputedStyle(e);return{selector,readable:!!e&&!!b.width&&!!b.height&&s.display!=='none'&&s.visibility!=='hidden'&&!!e.innerText.trim()};});}
