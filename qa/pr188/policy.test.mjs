import {base,paths,app,permit,pinned,identity,room,allowMock,canRead,mockPath,heading} from './policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const url=base+mockPath,body={decor:room().decor};
test('live always read only, explicit login only',()=>{
 for(const m of ['POST','PUT','PATCH','DELETE']){assert(!canRead(m,url));for(const key of Object.keys(paths))assert.equal(permit(key,m),key==='login'&&m==='POST')}
 assert(!canRead('GET',base+'.example.com/'));assert(!pinned({environment:'production',commit:app}));assert(!pinned({environment:'staging',commit:app.slice(0,8)}));assert(!identity({staff:{}},'SUPERVISOR'))
});
test('only intercept a strictly local write at the synthetic ID',()=>{
 assert(allowMock('PATCH',url,body,'turn'));assert(!allowMock('PATCH',url,body,null));
 for(const bad of [url+'x',url+'?x',base+'/api/v1/areas','https://example.org/'])assert(!allowMock('PATCH',bad,body,'turn'));
 for(const bad of [{...body,name:'B'},null,{decor:[]},{decor:[{...body.decor[0],x:19},body.decor[1]]},{decor:[{...body.decor[0],flip:3},body.decor[1]]}])assert(!allowMock('PATCH',url,bad,'turn'))
});
test('independent direction oracle',()=>assert.deepEqual([[2,1],[1,2,true],[2,1,true],[1,2,false],[2,1,false]].map(([w,h,flip])=>heading({w,h,flip})),['up','right','down','left','up']));
