import {EventEmitter,once} from 'node:events';
import {policy,sources} from './codex.js';
import {Files,ExtraHistory,summary,project,render,clean,dayDir,newWorkspace} from './history.js';
import {approval} from './approvals.js';
import {fail} from './transport.js';

import {randomUUID} from 'node:crypto';
import {webResource,previewPorts} from './browser.js';
import {Uploads,fileLimit} from './uploads.js';
import {records} from './records.js';
import {manage,settingsOf,approvalModes,queueItems,queuePreview} from './actions.js';

import {release,activity,health,deliver,suggestions,attachRefs,projectAction,limits} from './tools.js';
export const hotVersion=1;
export class Service {
  constructor(rpc,dirs=[],extra=new ExtraHistory()){
    this.rpc=rpc;this.dirs=dirs;this.extra=extra;this.files=new Files();
    this.catalog=new Map();this.pending=new Map();this.live=new Map();this.items=new Map();this.lock=new Set();this.owned=new Set();
    this.settings=new Map();this.modelsByTurn=new Map();this.notices=[];this.uploads=new Uploads();
    rpc.on('desktop',connected=>{this.desktop=connected;this.update()});
    this.version=1;this.revision=1;this.changes=new EventEmitter();this.changes.setMaxListeners(32);
    rpc.on('message',m=>this.event(m));
    rpc.on('offline',()=>{this.pending.clear();this.live.clear();this.owned.clear();this.update(true);});
  }
  update(full=false){this.version++;if(full)this.revision++;this.changes.emit('change');}
  notice(thread,status,key){
    this.notices.push({id:randomUUID(),thread,status,key});
    if(this.notices.length>128)this.notices.shift();
  }
  async alerts(cursor){
    if(cursor&&(this.notices.at(-1)?.id||'start')===cursor){
      try{await once(this.changes,'alert',{signal:AbortSignal.timeout(18000)})}catch{}
    }
    const index=this.notices.findIndex(row=>row.id===cursor);
    const events=this.notices.slice(cursor?(index+1):this.notices.length).filter(row=>!row.key||this.pending.has(row.key));
    return {cursor:this.notices.at(-1)?.id||'start',events};
  }
  async follow(t){
    this.following??=new Map();
    if(this.owned.has(t))return;
    if(this.following.has(t))return this.following.get(t);
    const task=(async()=>{
      try{
        const response=await this.rpc.call('thread/resume',{threadId:t});
        const {thread}=response;this.settings.set(t,settingsOf(response));
        this.owned.add(t);
        if(!thread.ephemeral)this.catalog.set(t,summary(thread));
        const turn=thread.turns?.findLast(x=>x.status==='inProgress');
        if(thread.status?.type==='active'&&turn&&!this.live.has(t))this.live.set(t,{id:turn.id,text:'',step:'正在处理'});
        this.update(true);return thread;
      }catch{return undefined;}finally{this.following.delete(t);}
    })();this.following.set(t,task);return task;
  }
  event(m){
    const p=m.params||{},t=p.threadId||p.thread?.id;
    if(m.id!==undefined){
      const a=approval(m,this.items.get(p.itemId));
      if(a){for(const [k,v] of this.pending)if(v.id===a.id&&v.card.thread===a.card.thread)this.pending.delete(k);this.pending.set(a.card.key,a);this.notice(a.card.thread,a.card.kind==='input'?'question':'approval',a.card.key);this.changes.emit('alert');this.update();}
      else this.rpc.write({id:m.id,error:{code:-32601,message:'Unsupported request'}});
      return;
    }
    if(m.method==='serverRequest/resolved'){
      for(const [k,v] of this.pending)if(v.id===p.requestId&&v.card.thread===t)this.pending.delete(k);this.update();return;
    }
    if(!t)return;
    switch(m.method){
      case 'thread/tokenUsage/updated':{
        const usage=p.tokenUsage;
        if(usage?.last)(this.usage??=new Map()).set(t,{used:usage.last.totalTokens,limit:usage.modelContextWindow,total:usage.total?.totalTokens});
        this.update();break;
      }
      case 'turn/diff/updated':{const live=this.live.get(t);if(live){live.diff=clean(p.diff).slice(0,120000);this.update()}break}
      case 'thread/settings/updated':this.settings.set(t,settingsOf(p.threadSettings));this.update(true);break;
      case 'model/rerouted':this.modelsByTurn.set(p.turnId,p.toModel);this.update(true);break;
      case 'thread/started': if(!p.thread.ephemeral){this.catalog.set(t,summary(p.thread));this.update(true);}break;
      case 'thread/closed':this.usage?.delete(t);this.settings.delete(t);this.owned.delete(t);this.live.delete(t);for(const [k,v] of this.pending)if(v.card.thread===t)this.pending.delete(k);this.update(true);break;
      case 'thread/status/changed':{
        if(p.status?.type==='active'&&!this.owned.has(t)&&!this.live.has(t))void this.follow(t);
        if(p.status?.type==='idle'&&this.live.has(t)){this.live.delete(t);this.update(true);}
        else this.update();break;
      }
      case 'thread/name/updated':{
        const entry=this.catalog.get(t);if(entry&&p.threadName)entry.name=clean(p.threadName);
        this.update(true);break;
      }
      case 'thread/queue/changed':case 'thread/archived':case 'thread/unarchived':this.update(true);break;
      case 'turn/started':this.live.set(t,{id:p.turn.id,text:'',step:'正在处理'});this.update(true);break;
      case 'turn/completed':{
        if(['completed','failed','interrupted'].includes(p.turn.status)){
          this.notice(t,p.turn.error?'failed':p.turn.status);this.changes.emit('alert');
        }
        if(this.live.get(t)?.id===p.turn.id)this.live.delete(t);
        for(const [k,v] of this.pending)if(v.card.thread===t&&(!v.card.turn||v.card.turn===p.turn.id))this.pending.delete(k);
        this.update(true);
        if(this.phoneTurns?.delete(p.turn.id)){
          setTimeout(async()=>{
            if(this.desktop||this.live.has(t)||this.lock.has(t)||!this.owned.has(t))return;
            try{await this.rpc.call('thread/unsubscribe',{threadId:t});this.owned.delete(t);}catch{}
          },2500).unref();
        }
        break;
      }
      case 'turn/plan/updated':{const l=this.live.get(t);if(l){l.plan=p.plan;this.update();}break;}
      case 'item/started':case 'item/completed':{
        const i=p.item,l=this.live.get(t);if(!i)break;
        if(m.method==='item/started'){
          if(i.type==='fileChange')this.items.set(i.id,i);
          if(i.type==='reasoning'&&l)l.thinkingSince=Date.now();
          if(l){l.step=({commandExecution:'执行命令',fileChange:'更新文件',agentMessage:'正在回复',plan:'整理计划',webSearch:'搜索',userMessage:'已收到',reasoning:'正在思考'})[i.type]||i.tool||'正在处理';if(['agentMessage','plan','reasoning','commandExecution'].includes(i.type)){
            l.item=i.id;l.text='';l.kind=i.type==='agentMessage'&&i.phase==='commentary'?'progress':i.type;
            l.label=({progress:'工作进度',reasoning:'思考摘要',commandExecution:'正在执行',plan:'计划'})[l.kind]||'';
            if(i.type==='commandExecution')l.text=render(i).text.replace(/等待输出…$/,'');
          }}
          this.update();
        }else{
          if(i.type==='reasoning'&&l?.thinkingSince){
            const times=this.thinking??=new Map();times.set(i.id,Date.now()-l.thinkingSince);delete l.thinkingSince;
            if(times.size>1000)times.delete(times.keys().next().value);
          }
          this.items.delete(i.id);if(l&&l.item===i.id){l.text='';l.item=null;}
          if(['userMessage','agentMessage','plan','fileChange','commandExecution','imageGeneration','reasoning','mcpToolCall','dynamicToolCall','webSearch'].includes(i.type))this.update(true);
        }break;
      }
      case 'item/reasoning/summaryTextDelta':case 'item/commandExecution/outputDelta':{
        const l=this.live.get(t);
        if(l?.item===p.itemId&&l.id===p.turnId){
          const sep=l.kind==='reasoning'&&p.summaryIndex!==l.part&&l.text?'\n':'';
          l.part=p.summaryIndex;l.text=(l.text+sep+p.delta).slice(-32000);this.update();
        }break;
      }
      case 'item/agentMessage/delta':case 'item/plan/delta':{
        const l=this.live.get(t);if(l){if(l.item!==p.itemId){l.kind=m.method==='item/plan/delta'?'plan':'progress';l.label='工作进度';l.text='';}l.item=p.itemId;l.text=((l.text||'')+p.delta).slice(-32000);this.update();}break;
      }
    }
  }
  state(t){const l=this.live.get(t);return {api:22,release,resumable:true,usage:this.usage?.get(t),parallelUpload:true,fileLimit,webPorts:previewPorts(),settings:this.settings.get(t),desktop:!!this.desktop,version:this.version,revision:this.revision,live:l?{...l,effort:l.effort??this.settings.get(t)?.effort??null,model:this.modelsByTurn.get(l.id)||this.settings.get(t)?.model,text:clean(l.text)}:null,active:[...this.live.keys()],pending:[...this.pending.values()].map(a=>a.card)};}
  async catalogPage(archived){
    let cursor;const seen=new Set(),rows=[];
    do{
      const p=await this.rpc.call('thread/list',{archived,sortKey:'updated_at',limit:100,modelProviders:[],sourceKinds:sources,cursor,useStateDbOnly:true});
      for(const t of p.data){if(!seen.has(t.id)){seen.add(t.id);const info=summary(t,archived);rows.push(info);
        if(t.path){this.paths??=new Map();this.paths.set(t.id,t.path)}}}
      if(p.nextCursor&&p.nextCursor===cursor)fail('分页游标无效，请刷新');cursor=p.nextCursor;
    }while(cursor);
    rows.push(...await this.extra.find(seen,archived));
    for(const t of rows)this.catalog.set(t.id,t);
    for(let start=0;start<rows.length;start+=4)await Promise.all(rows.slice(start,start+4).map(async row=>{
      const log=await records(this.paths?.get(row.id)||this.extra.files.get(row.id)?.f);
      if(log?.durationMs)row.durationMs=log.durationMs;
    }));
    return rows.sort((a,b)=>b.updated-a.updated);
  }
  dirsNow(){return [dayDir(),...new Set([...this.dirs,...[...this.catalog.values()].filter(t=>!t.readonly).map(t=>t.cwd)].map(project).filter(Boolean))];}
  async list(req){
    const archived=!!req.archived,rows=await this.catalogPage(archived);
    return {rows,dirs:this.dirsNow(),...this.state(null)};
  }
  async choices(){
    const models=[];let cursor;
    do{const r=await this.rpc.call('model/list',{cursor,limit:100});
      for(const x of r.data)if(!x.hidden)models.push({id:x.model||x.id,label:x.displayName||x.model,efforts:(x.supportedReasoningEfforts||[]).map(e=>e.reasoningEffort),default:x.defaultReasoningEffort});
      if(cursor===r.nextCursor)break;cursor=r.nextCursor;
    }while(cursor);
    this.models=models;return {models,dirs:this.dirsNow()};
  }
  async read(t,before){
    if(!this.catalog.has(t))fail('会话列表已过期，请刷新');
    const copy=this.extra.files.get(t),entry=this.catalog.get(t);
    let thread;
    if(copy)thread=await this.extra.load(copy.f,t);
    else {
      try{({thread}=await this.rpc.call('thread/read',{threadId:t,includeTurns:true}));}
      catch(e){if(this.blank?.has(t))thread={...entry,turns:[]};else throw e;}
      if(thread.status?.type==='active'&&!this.owned.has(t)){
        // Joining an existing turn is distinct from starting a second writer.
        thread=await this.follow(t)||thread;
      }
      const turn=thread.turns?.findLast(x=>x.status==='inProgress');
      if(turn&&thread.status?.type==='active'&&!this.live.has(t))this.live.set(t,{id:turn.id,step:'正在处理',text:''});
    }
    if(!copy&&thread.cwd){
      entry.cwd=summary(thread).cwd;
      this.catalog.set(t,entry);
    }
    const log=await records(thread.path||copy?.f||this.paths?.get(t));
    const running=this.live.get(t);
    if(running)running.effort=log?.efforts.get(running.id)??running.effort??thread.reasoningEffort;
    let queue=[],queueError=false;
    if(!copy&&!entry.archived&&!entry.readonly){
      if(!this.owned.has(t)&&thread.status?.type==='idle')await this.follow(t);
      if(this.owned.has(t)||this.live.has(t))try{queue=(await queueItems(this,t)).map(queuePreview)}catch{queueError=true}
    }
    const all=[];
    for(const turn of thread.turns||[]){
      for(const item of turn.items||[]){const m=render(item);if(!m||this.live.get(t)?.item===item.id&&this.live.get(t)?.text)continue;
        const turnId=item.turnId||turn.id;
        m.turnId=turnId;m.stamp=log?.stamps.get(item.id)||((m.kind==='userMessage'?turn.startedAt:turn.completedAt)||0)*1000||null;
        if(m.kind==='reasoning')m.durationMs??=this.thinking?.get(item.id);
        if(m.kind==='commandExecution'&&item.command)m.command=clean(item.command).slice(0,24000);
        if(['agentMessage','plan','progress'].includes(m.kind)){
          const reported=item.model||log?.models.get(turnId)||turn.model;
          m.model=reported||this.modelsByTurn.get(turnId)||log?.context.get(turnId)||null;
          m.configured=!!m.model&&!reported;
          m.effort=item.reasoningEffort??turn.reasoningEffort??log?.efforts.get(turnId)??null;
        }
        const width=['agentMessage','userMessage','plan','reasoning','progress'].includes(m.kind)?96000:24000;
        const parts=Math.max(1,Math.ceil(m.text.length/width));
        for(let i=0;i<parts;i++)all.push({...m,id:m.id+'-'+i,text:m.text.slice(i*width,(i+1)*width)});
      }
      if(turn.error?.message)all.push({id:turn.id+'-err',kind:'error',text:clean(turn.error.message).slice(0,1500)});
      if(turn.status==='interrupted'&&(thread.status?.type!=='notLoaded'||turn!==thread.turns.at(-1)||turn.completedAt))all.push({id:turn.id+'-stop',kind:'status',text:'已停止'});
    }
    let end=Number.isInteger(before)?Math.min(all.length,Math.max(0,before)):all.length;
    let start=end,bytes=0;
    while(start>0&&end-start<45&&bytes<4500000){bytes+=Buffer.byteLength(JSON.stringify(all[--start]))}
    const attachments=[];
    if(!copy&&this.supportsAttachments!==false){
      try{
        let cursor;
        do{
          const page=await this.rpc.call('thread/attachment/list',{threadId:t,cursor,limit:100});
          for(const a of page.data){const p=a.payload;if(!p||typeof p!=='object')continue;
            for(const value of [p.path,p.filePath,p.savedPath,p.localPath])if(typeof value==='string')attachments.push(value);
          }
          if(page.nextCursor===cursor)break;cursor=page.nextCursor;
        }while(cursor);
      }catch(e){if(e.rpcCode===-32601)this.supportsAttachments=false;}
    }
    const children=[...this.catalog.values()].filter(row=>row.parent===t);
    const diffs=all.filter(row=>row.kind==='fileChange').slice(-12).map(row=>row.text).join('\n').slice(-120000);
    return {children,diffs,usageSnapshot:log?.usage,queue,queueError,info:{...entry,name:thread.name?clean(thread.name):entry.name,durationMs:summary(thread).durationMs||log?.durationMs||entry.durationMs,model:thread.model||entry.model,effort:thread.reasoningEffort??null,writable:!entry.readonly&&!entry.archived&&thread.canAcceptDirectInput!==false&&!!project(entry.cwd)},messages:all.slice(start,end),before:start,files:this.files.list({...thread,cwd:entry.cwd},attachments),...this.state(t)};
  }
  async send(q){
    const ids=q.uploads||[];this.uploads.resolve(ids);
    const text=(typeof q.text==='string'?q.text.trim():'')||(ids.length?'请查看附件':'');if(!text||text.length>24000)fail('请输入 1 到 24000 个字符');
    let t=q.thread,slot=t||'new';if(this.lock.has(slot))fail('上一条指令还在发送');this.lock.add(slot);
    const input=[{type:'text',text,text_elements:[]}];
    try{
      attachRefs(this,q,input);
      if(t&&q.cwd&&(!project(q.cwd)||project(q.cwd)!==project(this.catalog.get(t)?.cwd)))fail('会话目录已变化，请刷新后核对项目再发送');
      if(q.op==='steer'||q.op==='queue'){
        if(!q.turn||this.live.get(t)?.id!==q.turn)fail('任务状态已变化，请刷新');
        this.uploads.attach(input,ids,this.catalog.get(t)?.cwd);
        if(q.op==='queue'){
          await this.rpc.call('thread/queue/add',{threadId:t,input,clientUserMessageId:q.id});
          this.update(true);return {thread:t,queued:true};
        }
        const accepted=await this.rpc.call('turn/steer',{threadId:t,expectedTurnId:q.turn,input,clientUserMessageId:q.id});
        if(accepted.turnId!==q.turn)fail('任务状态已变化，请刷新核对');
        return {thread:t,turn:accepted.turnId};
      }
      if(q.conflict)fail('当前版本仅支持同一会话直接发送，请刷新');
      if(this.live.has(t))fail('电脑刚开始执行，刷新后可直接追加');
      const opt=t?{}:{...policy};
      if(!t&&approvalModes.includes(q.approval))opt.approvalPolicy=q.approval;
      if(q.model){if(!this.models)await this.choices();if(!this.models.some(x=>x.id===q.model))fail('模型已不可用');opt.model=q.model;}
      if(q.effort&&!['none','minimal','low','medium','high','xhigh','max'].includes(q.effort))fail('推理强度无效');
      let res;
      if(!t){
        if(q.cwd===dayDir())q.cwd=newWorkspace();
        else if(!q.cwd||!this.dirsNow().includes(q.cwd))fail('请选择电脑端已有的项目目录');
        res=await this.rpc.call('thread/start',{cwd:q.cwd,...opt});t=res.thread.id;
        this.catalog.set(t,summary({...res.thread,preview:text}));this.blank??=new Set();this.blank.add(t);
      }else{
        const meta=this.catalog.get(t);
        if(!meta||meta.archived||meta.readonly||!project(meta.cwd))fail('该记录只支持查看，请在有效项目中新建会话');
        const cwd=project(meta.cwd);
        res=await this.rpc.call('thread/resume',{threadId:t,cwd,...opt});
        if(project(res.cwd||res.thread.cwd)!==cwd||project(this.catalog.get(t)?.cwd)!==cwd){
          this.update(true);
          fail('电脑端使用的目录与所选项目不同，未发送。请刷新后核对项目');
        }
        if(res.thread.canAcceptDirectInput===false)fail('此会话暂不允许直接输入');
      }
      if(res.thread.status?.type==='active')fail('该会话已有任务运行，请刷新');
      if(!['workspaceWrite','readOnly'].includes(res.sandbox?.type)||!['on-request','untrusted'].includes(res.approvalPolicy))fail('请检查电脑端工作区权限与审批设置');
      this.owned.add(t);this.settings.set(t,settingsOf(res));
      this.uploads.attach(input,ids,this.catalog.get(t)?.cwd);
      const params={threadId:t,input,summary:'auto',cwd:project(this.catalog.get(t)?.cwd)||undefined,clientUserMessageId:q.id,model:q.model||res.model,effort:q.effort||undefined,

        collaborationMode:{mode:q.plan?'plan':'default',settings:{model:q.model||res.model,reasoning_effort:q.effort||res.reasoningEffort||null,developer_instructions:null}}};
      const {turn}=await this.rpc.call('turn/start',params);this.blank?.delete(t);
      if((q.model||res.model)&&!this.modelsByTurn.has(turn.id))this.modelsByTurn.set(turn.id,q.model||res.model);
      if(this.modelsByTurn.size>2048)this.modelsByTurn.delete(this.modelsByTurn.keys().next().value);
      this.phoneTurns??=new Set();this.phoneTurns.add(turn.id);
      return {thread:t,turn:turn.id,info:this.catalog.get(t)};
    }finally{this.lock.delete(slot);}
  }
  async handle(q){
    if(this.rpc.published&&q.epoch)activity(this);
    if(!(this.uploads instanceof Uploads))Object.setPrototypeOf(this.uploads,Uploads.prototype);
    switch(q.op){
      case 'alerts':return this.alerts(q.cursor);
      case 'health':return health(this);
      case 'limits':return limits(this);
      case 'suggest':return suggestions(this,q);
      case 'compact':case 'directory':return projectAction(this,q);
      case 'resumeUpload':return this.uploads.resume(q);
      case 'clearStaged':if(this.lock.size)fail('正在发送');this.uploads.clear();return {};
      case 'upload':{
        const result=this.uploads.append(q);if(result.done&&this.rpc.published&&q.epoch)activity(this,'upload',result.size);return result;
      }
      case 'discard':this.uploads.entries.delete(q.upload);return {};
      case 'search':case 'fork':case 'permission':case 'rename':case 'retitle':case 'editQueue':case 'cancelQueue':return manage(this,q);
      case 'list':return this.list(q);
      case 'choices':return this.choices();
      case 'read':return this.read(q.thread,q.before);
      case 'webResource':return webResource(this.files,q);
      case 'chunk':{
        const result=this.files.chunk(q);if(q.download&&result.next===result.size&&this.rpc.published&&q.epoch)activity(this,'download',result.size);return result;
      }
      case 'watch':{
        if(this.version===q.version)try{await once(this.changes,'change',{signal:AbortSignal.timeout(q.thread&&!this.live.has(q.thread)?3800:9000)});}catch{}
        return this.state(q.thread);
      }
      case 'send':case 'steer':case 'queue':{
        const result=await deliver(this,q);
        for(const id of q.uploads||[])this.uploads.entries.delete(id);
        return result;
      }
      case 'archive':{
        const t=q.thread, entry=this.catalog.get(t);
        if(!entry||entry.readonly||typeof q.archived!=='boolean')fail('该会话不支持归档操作');
        if(this.lock.has(t)||this.live.has(t)||[...this.pending.values()].some(x=>x.card.thread===t))fail('请在任务结束后再操作');
        this.lock.add(t);
        try{
          const {thread}=await this.rpc.call('thread/read',{threadId:t,includeTurns:false});
          if(thread.status?.type==='active')fail('请在任务结束后再操作');
          await this.rpc.call(q.archived?'thread/archive':'thread/unarchive',{threadId:t});
          this.catalog.set(t,{...entry,archived:q.archived,active:false});
          this.update(true);return {archived:q.archived};
        }finally{this.lock.delete(t)}
      }
      case 'stop':{
        if(!q.turn||this.live.get(q.thread)?.id!==q.turn)fail('任务已结束或发生变化');
        await this.rpc.call('turn/interrupt',{threadId:q.thread,turnId:q.turn});return {};
      }
      case 'answer':{
        const a=this.pending.get(q.key);if(!a||a.card.thread!==q.thread||a.card.turn!==q.turn)fail('审批已处理或过期');
        this.rpc.write({id:a.id,result:a.answer(q)});this.pending.delete(q.key);this.update();return {};
      }
      default:fail('不支持的操作');
    }
  }
}
