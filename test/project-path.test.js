import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {join} from 'node:path';
import {root} from '../pc/codex.js';
import {Service} from '../pc/service.js';


test('read refreshes a stale catalog, sends only to the same project',async()=>{
  const rpc=new EventEmitter(),service=new Service(rpc),cwd=join(root,'Work');
  const thread={id:'old',cwd,status:{type:'notLoaded'},turns:[]};
  service.catalog.set(thread.id,{id:thread.id,cwd:join(root,'Work','old')});
  service.supportsAttachments=false;
  let actual=cwd,starts=0;
  rpc.call=async(method,params)=>{
    if(method==='thread/read')return {thread};
    if(method==='thread/resume')return {cwd:actual,thread,sandbox:{type:'workspaceWrite'},approvalPolicy:'on-request'};
    assert.equal(method,'turn/start');assert.equal(params.cwd,cwd);starts++;
    return {turn:{id:'turn'}};
  };
  assert.equal((await service.read(thread.id)).info.cwd,cwd);
  const request={op:'send',thread:thread.id,cwd,text:'check'};
  await assert.rejects(service.send({...request,cwd:join(cwd,'missing')}),/目录已变化/);
  actual=join(cwd,'missing');await assert.rejects(service.send(request),/所选项目不同/);
  assert.equal(starts,0);actual=cwd;await service.send(request);assert.equal(starts,1);
});
