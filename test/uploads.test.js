import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {createReadStream,mkdtempSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {root} from '../pc/codex.js';
import {Service} from '../pc/service.js';
import {Pairing,seal,open} from '../pc/transport.js';
import {activate} from '../pc/updates.js';

const limit=104857600;
test('100 MiB upload after hot reload: encrypted blocks and new thread file match',async()=>{
  const cwd=mkdtempSync(join(root,'Work','upload-test-'));
  try{
    const rpc=new EventEmitter(),service=new Service(rpc,[cwd]);
    const expected=createHash('sha256');
    const pair=new Pairing();pair.device=randomBytes(32);
    let upload;
    for(let offset=0;offset<limit;offset+=98304){
      const part=randomBytes(Math.min(98304,limit-offset));expected.update(part);
      const id=randomUUID();
      const body={id,op:'upload',epoch:pair.epoch,time:Date.now(),upload,offset,bytes:part.toString('base64url'),name:'sample.apk',end:offset+part.length===limit};
      const wire='D.'+seal(pair.device,'pocket/1/D',body);
      assert.ok(wire.length<196608);
      const result=open(pair.device,'pocket/1/reply/'+id,await pair.accept(wire,request=>service.handle(request)));
      assert.equal(result.ok,true);upload=result.data.upload;
      assert.equal(result.data.size,offset+part.length);
      if(offset===0)assert.ok(await activate(service,new URL('../pc/service.js?large',import.meta.url)));
    }
    assert.equal(service.state().fileLimit,limit);
    rpc.call=async(method,params)=>{
      if(method==='thread/start')return {thread:{id:'test',cwd},model:'fixture',sandbox:{type:'workspaceWrite'},approvalPolicy:'on-request'};
      assert.equal(method,'turn/start');
      const file=params.input[1].text.slice('[手机附件] '.length);
      assert.equal(statSync(file).size,limit);
      const actual=createHash('sha256');for await(const bytes of createReadStream(file))actual.update(bytes);
      assert.equal(actual.digest('hex'),expected.digest('hex'));return {turn:{id:'a'}};
    };
    await service.handle({op:'send',id:randomUUID(),text:'test',cwd,uploads:[upload]});
    assert.equal(service.uploads.entries.size,0);
  }finally{rmSync(cwd,{recursive:true,force:true})}
});
test('a byte over the single file or staging limit releases the rejected upload',async()=>{
  const service=new Service(new EventEmitter());
  const request={op:'upload',offset:0,name:'test',bytes:'YQ'};
  for(const total of [false,true]){
    const {upload}=await service.handle(request);
    const size=total?limit-1:limit;
    service.uploads.entries.get(upload).size=size;
    if(total)service.uploads.entries.set('other',{size:limit+1,until:Date.now()+10000});
    await assert.rejects(service.handle({...request,offset:size,upload}),total?/200 MB/:/100 MB/);
    assert.equal(service.uploads.entries.has(upload),false);
  }
});

test('parallel blocks accept reordered completion and preserve byte order, discard blocks late arrivals',async()=>{
  const service=new Service(new EventEmitter());
  const send=(upload,index,end=false)=>service.handle({op:'upload',name:'sample',parallel:true,upload,offset:index*98304,bytes:Buffer.alloc(end?12:98304,index).toString('base64url'),end});
  const {upload}=await send(null,0);
  assert.equal((await send(upload,3,true)).done,false);
  await send(upload,2);await send(upload,2);
  assert.throws(()=>service.uploads.resolve([upload]));
  const last=await send(upload,1);
  assert.equal(last.done,true);assert.equal(last.size,3*98304+12);
  assert.deepEqual(service.uploads.resolve([upload])[0].parts.map(buffer=>buffer[0]),[0,1,2,3]);
  await service.handle({op:'discard',upload});
  await assert.rejects(send(upload,2));assert.equal(service.uploads.entries.size,0);
});
