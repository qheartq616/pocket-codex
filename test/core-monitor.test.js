import {test} from 'node:test';
import assert from 'node:assert/strict';
import {idle,coreState} from '../pc/core-monitor.js';
import {EventEmitter} from 'node:events';
import {Service} from '../pc/service.js';

test('missing kernel is not healthy and a missing replacement cannot trigger a switch',()=>{
  const state=coreState('C:/WindowsApps/OpenAI.Codex_1.2.3.4_x64/app/resources/codex.exe',null);
  assert.equal(state.current,'1.2.3.4');assert.equal(state.hostPresent,false);assert.equal(state.upgrade,false);
});
test('auto switch waits for no desktop, active turns, queue, uploads or approvals',async()=>{
  const service=new Service(new EventEmitter());let status='active',queue=['test'];
  service.rpc.call=async method=>method==='thread/loaded/list'?{data:['thread']}:method==='thread/read'?{thread:{status:{type:status}}}:{data:queue};
  assert.equal(await idle(service),false);status='idle';assert.equal(await idle(service),false);
  queue=[];service.desktop=true;assert.equal(await idle(service),false);service.desktop=false;
  service.uploads.entries.set('test',{});assert.equal(await idle(service),false);service.uploads.clear();
  service.pending.set('test',{});assert.equal(await idle(service),false);service.pending.clear();assert.equal(await idle(service),true);
});
