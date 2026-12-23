import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeTitle,nameIfEmpty,watchTitles} from '../pc/titles.js';
const t={id:'a',originator:'pocket_codex',source:'vscode',createdAt:100,preview:'请帮我修复手机页面跳底，其他维持原状。'};
test('create compact titles locally',()=>{
 assert.equal(makeTitle([t.preview]),'修复手机页面跳底');
 assert.equal(makeTitle(['你好','请整理会议纪要。']),'整理会议纪要');
 assert.ok(Array.from(makeTitle(['消息'.repeat(90)])).length<=26);
 assert.equal(makeTitle(['密码='+'x'.repeat(8)]),'凭据相关问题');
});
test('skip named, ephemeral and non-Pocket threads and recheck before writing',async()=>{
 let reads=0;
 const rpc={call:async m=>{assert.equal(m,'thread/read');reads++;return {thread:{...t,name:'我刚改过'}}}};
 for(const x of [{...t,name:'A'},{...t,ephemeral:true},{...t,originator:'Codex Desktop'},t])assert.equal(await nameIfEmpty(rpc,x,[x.preview]),false);
 assert.equal(reads,1);
});
test('new conversation gets one title without starting a turn',async()=>{
 const writes=[];
 const rpc={call:async(m,p)=>{
 if(m==='thread/list'){assert.equal(p.archived,false);return {data:[t]}}
 if(m==='thread/read')return {thread:t};
 assert.equal(m,'thread/name/set');writes.push(p);return {};
 }};
 const worker=watchTitles(rpc);
 await new Promise(resolve=>setImmediate(resolve));await worker.check();worker.stop();
 assert.deepEqual(writes,[{threadId:'a',name:'修复手机页面跳底'}])
});
test('new codex originator from Pocket is titled too',async()=>{
 const writes=[];
 const x={...t,id:'b',originator:'codex'};
 const rpc={call:async(m,p)=>{
  if(m==='thread/read')return {thread:x};
  assert.equal(m,'thread/name/set');writes.push(p);return {};
 }};
 assert.equal(await nameIfEmpty(rpc,x,['新标题']),'新标题');
 assert.deepEqual(writes,[{threadId:'b',name:'新标题'}]);
});
