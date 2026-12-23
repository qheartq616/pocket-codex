import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {root} from '../pc/codex.js';
import {Service} from '../pc/service.js';
import {summary} from '../pc/history.js';
import {collect} from '../pc/records.js';
import {activate} from '../pc/updates.js';
import {approval} from '../pc/approvals.js';

const create=()=>{
  const rpc=new EventEmitter(),service=new Service(rpc);
  service.catalog.set('one',{id:'one',cwd:join(root,'Work')});
  return service;
};
test('no guessed wall-clock duration or model for old replies',async()=>{
  const record={context:new Map(),models:new Map(),times:new Map()};
  collect(record,{type:'turn_context',payload:{turn_id:'a',model:'configured'}});
  collect(record,{type:'token_usage_record',payload:{turn_id:'a',model:'effective'}});
  collect(record,{type:'event_msg',payload:{type:'task_complete',turn_id:'a',duration_ms:1500}});
  assert.equal(record.models.get('a'),'effective');assert.equal(record.times.get('a'),1500);
  assert.equal(summary({createdAt:1,updatedAt:99999}).durationMs,null);
  assert.equal(summary({turns:[{durationMs:1100},{durationMs:400}]}).durationMs,1500);
  const service=create();service.supportsAttachments=false;
  service.rpc.call=async()=>({thread:{model:'current',turns:['a','b'].map(id=>({id,items:[{id,type:'agentMessage',text:'hello'}]}))}});
  service.event({method:'model/rerouted',params:{threadId:'one',turnId:'a',toModel:'alternate'}});
  const view=await service.read('one');assert.deepEqual(view.messages.map(row=>row.model),['alternate',null]);
});
test('terminal events are explicit and a disappeared thread never reports success',async()=>{
  const service=create();const poll=service.alerts('start');
  for(const status of ['interrupted','failed','completed'])service.event({method:'turn/completed',params:{threadId:'one',turn:{status,id:status}}});
  service.event({method:'thread/closed',params:{threadId:'one'}});
  const result=await poll;assert.deepEqual(result.events.map(event=>event.status),['interrupted','failed','completed']);
  assert.equal((await service.alerts('')).events.length,0);
  service.rpc.emit('desktop',true);assert.equal(service.state().desktop,true);service.rpc.emit('desktop',false);assert.equal(service.state().desktop,false);
});
test('native queue locks to active turn and preserves attached inputs on edit',async()=>{
  const service=create(),calls=[];service.live.set('one',{id:'turn'});
  const image={type:'localImage',path:'image.jpg'};
  service.rpc.call=async(method,params)=>{calls.push({method,params});if(method==='thread/queue/list')return {data:[{id:'item',input:[{type:'text',text:'old'},image]}]};return {}};
  const request={op:'queue',thread:'one',turn:'turn',id:randomUUID(),text:'test'};
  await assert.rejects(service.handle({...request,turn:'stale'}));await service.handle(request);
  assert.equal(calls[0].method,'thread/queue/add');
  const edit={op:'editQueue',thread:'one',entry:'item',original:'old',text:'changed'};
  await service.handle(edit);assert.deepEqual(calls.at(-1).params.input[1],image);
  await assert.rejects(service.handle({...edit,original:'stale'}));
  await service.handle({...edit,op:'cancelQueue'});assert.equal(calls.at(-1).method,'thread/queue/delete');
});
test('upload chunks reject wrong offsets and expire without a send',async()=>{
  const service=create();const first={op:'upload',name:'../test?.png',offset:0,bytes:'YWJj'};
  const {upload,name}=await service.handle(first);assert.doesNotMatch(name,/[\\/?:]/);
  await assert.rejects(service.handle({...first,upload}));
  assert.throws(()=>service.uploads.resolve([upload]));
  const result=await service.handle({...first,upload,offset:3,end:true});assert.equal(result.size,6);
  service.uploads.entries.get(upload).until=0;assert.throws(()=>service.uploads.resolve([upload]));
});
test('free text allowed for Codex questions, required answers enforced',()=>{
  const question=approval({id:3,method:'item/tool/requestUserInput',params:{threadId:'one',questions:[{id:'a',options:[{label:'yes'}]}]}});
  assert.throws(()=>question.answer({choice:'submit'}));
  assert.deepEqual(question.answer({choice:'submit',answers:{a:['other']}}).answers.a.answers,['other']);
});
test('service refresh waits for idle and retains the original event source',async()=>{
  const service=create(),rpc=service.rpc;
  const next=new URL('../pc/service.js?refresh',import.meta.url);
  service.lock.add('one');assert.equal(await activate(service,next),false);service.lock.clear();
  assert.equal(await activate(service,next),true);assert.equal(service.rpc,rpc);assert.ok(service.catalog.has('one'));
  rpc.emit('message',{method:'thread/settings/updated',params:{threadId:'one',threadSettings:{approvalPolicy:'never'}}});
  assert.equal(service.state('one').settings.approval,'never');
});

test('effort follows individual turn contexts, including disabled and unknown values',async()=>{
  const record={context:new Map(),models:new Map(),times:new Map()};
  for(const [turn_id,effort] of [['first','high'],['second','none']])collect(record,{type:'turn_context',payload:{turn_id,effort}});
  assert.equal(record.efforts.get('first'),'high');assert.equal(record.efforts.get('second'),'none');
  const service=create();service.supportsAttachments=false;
  service.event({method:'thread/settings/updated',params:{threadId:'one',threadSettings:{model:'sample',effort:'xhigh'}}});
  service.event({method:'turn/started',params:{threadId:'one',turn:{id:'live'}}});
  assert.equal(service.state('one').live.effort,'xhigh');
  service.rpc.call=async method=>method==='thread/queue/list'?{data:[]}:{thread:{reasoningEffort:'xhigh',turns:['medium',null].map((reasoningEffort,index)=>({id:String(index),reasoningEffort,items:[{id:String(index),type:'agentMessage',text:'answer'}]}))}};
  const result=await service.read('one');assert.deepEqual(result.messages.map(message=>message.effort),['medium',null]);
});
