import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {Service} from '../pc/service.js';
import {collect} from '../pc/records.js';
import {root} from '../pc/codex.js';
import {attachRefs} from '../pc/tools.js';

const create=()=>{
  const rpc=new EventEmitter(),service=new Service(rpc);
  service.catalog.set('one',{id:'one',cwd:path.join(root,'Work')});
  return service;
};
test('same message retried during or after delivery only calls Codex once',async()=>{
  const service=create();let calls=0;
  service.send=async request=>{calls++;return {thread:'one',turn:request.id}};
  const request={op:'send',thread:'one',messageId:randomUUID(),text:'test'};
  const [first,second]=await Promise.all([service.handle(request),service.handle({...request,id:randomUUID()})]);
  assert.deepEqual(first,second);assert.deepEqual(first,await service.handle(request));assert.equal(calls,1);
  await assert.rejects(service.handle({...request,text:'changed'}));
});
test('uses current token window, never cumulative as context',()=>{
  const record={};collect(record,{type:'event_msg',payload:{type:'token_count',info:{model_context_window:10000,last_token_usage:{total_tokens:1400},total_token_usage:{total_tokens:50000}}}});
  assert.deepEqual(record.usage,{used:1400,total:50000,limit:10000});
  const service=create();service.event({method:'thread/tokenUsage/updated',params:{threadId:'one',tokenUsage:{last:{totalTokens:99},total:{totalTokens:3000},modelContextWindow:5000}}});
  assert.equal(service.state('one').usage.used,99);
});
test('limits omit identifiers, no simulated allowance',async()=>{
  const service=create();service.rpc.call=async()=>({accountId:'private',rateLimits:{primary:{usedPercent:20}}});
  const result=await service.handle({op:'limits'});assert.equal(result.limits[0].primary.usedPercent,20);assert.equal(JSON.stringify(result).includes('private'),false);
});
test('file and skill selections bound to current project and explicit identifiers',async()=>{
  const service=create(),cwd=fs.mkdtempSync(path.join(root,'Work','ref-'));
  try{
    service.catalog.get('one').cwd=cwd;fs.writeFileSync(path.join(cwd,'hello.txt'),'hello');fs.writeFileSync(path.join(cwd,'.env'),'fake');
    const request={op:'suggest',thread:'one',kind:'file'};
    const files=await service.handle(request);assert.deepEqual(files.items.map(file=>file.name),['hello.txt']);
    service.rpc.call=async()=>({data:[{skills:[{name:'example',enabled:true,path:'skill.md'}]}]});
    const skills=await service.handle({...request,kind:'skill'}),input=[];
    const refs=[files.items[0].id,skills.items[0].id];attachRefs(service,{thread:'one',refs},input);
    assert.equal(input[1].type,'skill');assert.ok(input[0].text.includes('hello.txt'));
    service.catalog.get('one').cwd=path.join(root,'Work');assert.throws(()=>attachRefs(service,{thread:'one',refs},[]));
  }finally{fs.rmSync(cwd,{recursive:true,force:true})}
});
test('resume after a missing block is contiguous and cancelled files cannot resume',async()=>{
  const service=create(),fingerprint='a'.repeat(64),bytes=Buffer.alloc(98304).toString('base64url');
  const request={op:'upload',name:'file',parallel:true,bytes,offset:0,fingerprint};
  const {upload}=await service.handle(request);assert.equal((await service.handle(request)).upload,upload);
  await service.handle({...request,upload,offset:2*98304,end:true,bytes:'YQ'});
  const resume=()=>service.handle({op:'resumeUpload',fingerprint});assert.deepEqual(await resume(),{upload,offset:98304});
  assert.equal((await service.handle({...request,upload,offset:98304})).done,true);
  assert.equal((await resume()).offset,0);
  await service.handle({op:'discard',upload});assert.equal(service.uploads.entries.size,0);
});
test('busy project cannot be switched or compacted',async()=>{
  const service=create();service.live.set('one',{id:'turn'});
  for(const op of ['compact','directory'])await assert.rejects(service.handle({op,thread:'one'}),/空闲/);
});
