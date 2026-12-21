import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {writeFileSync,mkdtempSync,renameSync,mkdirSync,symlinkSync,readFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {root} from '../pc/codex.js';
import {Pairing,seal,open} from '../pc/transport.js';
import {Files,project} from '../pc/history.js';
import {Service} from '../pc/service.js';
import {approval} from '../pc/approvals.js';
mkdirSync(join(root,'Work'),{recursive:true});
const req=(op,extra={})=>({op,time:Date.now(),id:randomUUID(),...extra});
function packet(k,body,mode='D'){return mode+'.'+seal(k,'pocket/1/'+mode,body);}
async function bind(p){let k=Buffer.from(p.ticket().slice(5),'base64url'),device=randomBytes(32),body=req('pair',{device:device.toString('base64url')}),w=packet(k,body,'P');let result=open(k,'pocket/1/reply/'+body.id,await p.accept(w));assert.ok(result.ok);await assert.rejects(p.accept(w));return device;}
test('pair once, no replays, no cross-epoch writes, reject tamper and revoked phone',async()=>{
 const p=new Pairing();const k=await bind(p);let count=0;const dispatch=async()=>({count:++count});
 const q=req('send',{epoch:p.epoch}),w=packet(k,q);const reply=await p.accept(w,dispatch);assert.equal(open(k,'pocket/1/reply/'+q.id,reply).data.count,1);
 assert.throws(()=>open(k,'pocket/1/reply/'+randomUUID(),reply));await assert.rejects(p.accept(w,dispatch));await assert.rejects(p.accept(w.slice(0,-4)+'AAAA',dispatch));
 await assert.rejects(p.accept(packet(k,req('send',{time:Date.now()-200000})),dispatch));
 const stale=req('send',{epoch:'old'});assert.equal(open(k,'pocket/1/reply/'+stale.id,await p.accept(packet(k,stale),dispatch)).code,'epoch');
 await bind(p);await assert.rejects(p.accept(packet(k,req('hello')),dispatch));p.revoke();assert.equal(count,1);
});
test('pairing ticket expires; unpaired command rejected',async()=>{const p=new Pairing(),key=Buffer.from(p.ticket().slice(5),'base64url');await assert.rejects(p.accept(packet(key,req('send'),'P')));p.until=Date.now()-1;await assert.rejects(p.accept(packet(key,req('pair',{device:key.toString('base64url')}),'P')));});
test('artifacts are scoped to thread, real project and file identity',()=>{
 const f=new Files(),d=mkdtempSync(join(root,'Work','fixture-')),fn=join(d,'normal.md'),dot=join(d,'.env'),outside=join(d,'link');
 try{writeFileSync(fn,'demo');writeFileSync(dot,'fixture');symlinkSync(join(root,'pc'),outside,'junction');
 assert.ok(!f.resolve(d,'../missing'));assert.ok(!f.resolve(d,'.env'));assert.ok(!f.resolve(d,'link/start.js'));assert.ok(!f.resolve(d,'normal.md:stream'));assert.ok(!project(root));assert.ok(!project(join(root,'.private')));
 const items=f.list({id:'a',cwd:d,turns:[{items:[{type:'agentMessage',text:'[demo](normal.md)'},{type:'fileChange',changes:[{path:dot},{path:fn}]}]}]});assert.equal(items.length,1);
 const q={file:items[0].id,thread:'a'};assert.equal(Buffer.from(f.chunk(q).bytes,'base64').toString(),'demo');assert.throws(()=>f.chunk({...q,thread:'b'}));assert.throws(()=>f.chunk({...q,offset:-1}));writeFileSync(fn,'changed');assert.throws(()=>f.chunk(q));
 }finally{unlinkSync(outside);unlinkSync(fn);unlinkSync(dot);rmdirSync(d);}
});
test('approval bound to actual request, thread, turn, explicit choice and no repeated approval',async()=>{
 const r=new EventEmitter(),s=new Service(r);let reply;r.write=m=>reply=m;
 const params={threadId:'a',turnId:'one',command:'node --version',availableDecisions:['accept','cancel']};s.event({method:'item/commandExecution/requestApproval',id:0,params});
 const c=s.state('a').pending[0],q={op:'answer',key:c.key,thread:'a',turn:'one',choice:'accept'};
 await assert.rejects(s.handle({...q,thread:'b'}));await assert.rejects(s.handle({...q,turn:'two'}));await assert.rejects(s.handle({...q,choice:'acceptForSession'}));
 await s.handle(q);assert.deepEqual(reply,{id:0,result:{decision:'accept'}});await assert.rejects(s.handle(q));
 s.event({method:'item/fileChange/requestApproval',id:11,params:{threadId:'a',turnId:'one'}});s.event({method:'serverRequest/resolved',params:{threadId:'a',requestId:11}});assert.equal(s.pending.size,0);
 await assert.rejects(s.handle({op:'command/exec'}));await assert.rejects(s.handle({op:'stop',thread:'a',turn:'old'}));
});
test('server permissions cannot be expanded by a client; questions retain option IDs',()=>{
 const params={threadId:'t',turnId:'k',permissions:{network:{enabled:true}}};
 const a=approval({method:'item/permissions/requestApproval',params,id:44});assert.deepEqual(a.answer({choice:'decline'}),{permissions:{},scope:'turn'});assert.deepEqual(a.answer({choice:'accept',scope:'session',permissions:{fileSystem:{}}}),{permissions:params.permissions,scope:'turn'});
 const q=approval({method:'item/tool/requestUserInput',params:{...params,questions:[{id:'x',options:[{label:'蓝'}]},{id:'z',isOther:true}]},id:46});assert.throws(()=>q.answer({choice:'submit',answers:{x:['unknown']}}));assert.deepEqual(q.answer({choice:'submit',answers:{x:['蓝'],z:['备注']}}).answers.x.answers,['蓝']);
 const f=approval({method:'mcpServer/elicitation/request',params:{...params,mode:'form',requestedSchema:{properties:{n:{type:'integer'},b:{type:'boolean'}}}},id:45});assert.equal(f.answer({choice:'accept',answers:{n:['3'],b:['true']}}).content.n,3);
});
test('long-poll wakes on new events and turn end drops stale approvals',async()=>{
 const s=new Service(new EventEmitter());const w=s.handle({op:'watch',thread:'a',version:s.version});
 s.event({method:'turn/started',params:{threadId:'a',turn:{id:'b'}}});assert.equal((await w).live.id,'b');
 s.event({method:'item/fileChange/requestApproval',params:{threadId:'a',turnId:'b'},id:55});assert.equal(s.pending.size,1);
 s.event({method:'turn/completed',params:{threadId:'a',turn:{id:'b'}}});assert.equal(s.pending.size,0);assert.equal(s.live.size,0);
});
import {render,dayDir,workspace} from '../pc/history.js';
test('progress, published summary and reply remain distinct',()=>{
 assert.equal(render({type:'agentMessage',phase:'commentary',text:'working'}).kind,'progress');
 assert.equal(render({type:'agentMessage',phase:'final_answer',text:'done'}).kind,'agentMessage');
 assert.equal(render({type:'reasoning',summary:['ok'],content:['not for display']}).text,'ok');
 assert.equal(render({type:'reasoning',summary:[],content:['not for display']}),null);
 assert.equal(dayDir(new Date(2026,0,2)),join(workspace,'2026-01-02'));
});
test('streaming activity stays separate and command output is retained',()=>{
 const s=new Service(new EventEmitter());
 const emit=(method,p)=>s.event({method,params:{threadId:'t',turnId:'a',itemId:'i',...p}});
 emit('turn/started',{turn:{id:'a'}});
 emit('item/started',{item:{type:'reasoning',id:'i'}});
 emit('item/reasoning/textDelta',{delta:'excluded'});
 emit('item/reasoning/summaryTextDelta',{delta:'shown',summaryIndex:0});
 assert.equal(s.state('t').live.text,'shown');
 emit('item/started',{item:{type:'commandExecution',id:'i',command:'echo hello',status:'inProgress'}});
 emit('item/commandExecution/outputDelta',{delta:'hello'});
 assert.match(s.state('t').live.text,/echo hello[\s\S]*hello/);
 const m=render({type:'commandExecution',command:'demo',aggregatedOutput:'x'.repeat(13000)+'end',exitCode:0,durationMs:100});
 assert.match(m.text,/end$/);assert.match(m.label,/0.10/);
});
test('writer conflicts never enqueue or fork',async()=>{
 const rpc=new EventEmitter(),calls=[];
 rpc.call=async m=>{calls.push(m);throw Object.assign(Error('active writer'),{writerConflict:true})};
 const s=new Service(rpc);s.catalog.set('t',{cwd:join(root,'Work')});
 mkdirSync(join(root,'Work'),{recursive:true});
const req={op:'send',thread:'t',text:'test',id:randomUUID()};
 await assert.rejects(s.send(req),/active writer/);
 for(const conflict of ['fork','queue'])await assert.rejects(s.send({...req,conflict}));
 assert.deepEqual(calls,['thread/resume']);
});
test('steering is bound to the active turn, even if an approval is open',async()=>{
 const rpc=new EventEmitter(),calls=[];
 rpc.call=async (m,p)=>{calls.push(m);return {turnId:p.expectedTurnId}};
 const s=new Service(rpc);s.desktop=true;
 s.event({method:'turn/started',params:{threadId:'t',turn:{id:'a'}}});
 s.event({method:'item/commandExecution/requestApproval',id:10,params:{threadId:'t',turnId:'a',command:'echo ok'}});
 mkdirSync(join(root,'Work'),{recursive:true});
const req={op:'steer',thread:'t',turn:'a',text:'more',id:randomUUID()};
 assert.equal((await s.handle(req)).turn,'a');
 const card=s.state('t').pending[0];
 s.event({method:'serverRequest/resolved',params:{threadId:'t',requestId:10}});
 assert.equal(s.pending.size,0);
 await assert.rejects(s.handle({op:'answer',key:card.key,thread:'t',turn:'a',choice:'accept'}));
 s.event({method:'turn/started',params:{threadId:'t',turn:{id:'b'}}});
 await assert.rejects(s.handle(req));assert.deepEqual(calls,['turn/steer']);
});
