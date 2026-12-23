import {fail} from './transport.js';
import {project,summary,clean} from './history.js';
import {makeTitle} from './titles.js';

export const approvalModes=['on-request','untrusted'];
export function settingsOf(value){
  const approval=value.approvalPolicy;
  return {approval:typeof approval==='string'?approval:'custom',sandbox:(value.sandboxPolicy||value.sandbox)?.type,model:value.model,effort:value.effort??value.reasoningEffort??value.collaborationMode?.settings?.reasoning_effort??null};
}
export async function queueItems(service,threadId){
  const entries=[];let cursor;
  do{
    const result=await service.rpc.call('thread/queue/list',{threadId,limit:100,cursor});
    entries.push(...result.data);cursor=result.nextCursor;
  }while(cursor);
  return entries;
}
export function queuePreview(item){
  const first=item.input[0];
  return {id:item.id,editable:first?.type==='text'&&first.text===clean(first.text)&&first.text.length<=24000,text:first?.type==='text'?clean(first.text):'',attachments:item.input.length-(first?.type==='text'?1:0)};
}
export async function manage(service,request){
  const {thread:threadId,op}=request,entry=service.catalog.get(threadId);
  if(op==='search'){
    const term=String(request.term||'').trim().slice(0,200);
    if(!term)return {hits:[]};
    const page=await service.rpc.call('thread/search',{searchTerm:term,archived:!!request.archived,limit:50,cursor:request.cursor});
    return {hits:page.data.map(hit=>({id:hit.thread.id,snippet:clean(hit.snippet).slice(0,240)})),cursor:page.nextCursor};
  }
  if(!entry||entry.readonly||entry.archived||!project(entry.cwd))fail('会话不可修改');
  if(service.lock.has(threadId))fail('此会话正在处理请求');
  service.lock.add(threadId);
  try{
    const call=(method,params={})=>service.rpc.call(method,{threadId,...params});
    if(op==='rename'||op==='retitle'){
      let name=String(request.name||'').trim();
      if(op==='retitle'){
        const {thread}=await call('thread/read',{includeTurns:true});
        const inputs=thread.turns.flatMap(turn=>turn.items).filter(item=>item.type==='userMessage').flatMap(item=>item.content.filter(part=>part.type==='text').map(part=>part.text));
        name=makeTitle(inputs,entry.created);
      }
      if(!name||name.length>88)fail('标题需为 1 到 88 个字符');
      await call('thread/name/set',{name});entry.name=name;service.update(true);return {name};
    }
    if(op==='fork'){
      const {thread}=await call('thread/fork',{cwd:project(entry.cwd),ephemeral:false,lastTurnId:request.turnId||undefined});
      const info=summary(thread);service.catalog.set(info.id,info);service.update(true);return {info};
    }
    if(op==='permission'){
      if(!approvalModes.includes(request.approval))fail('无效的审批方式');
      if(!service.owned.has(threadId)&&!await service.follow(threadId))fail('无法连接当前会话');
      await call('thread/settings/update',{approvalPolicy:request.approval});
      const settings={...service.settings.get(threadId),approval:request.approval};
      service.settings.set(threadId,settings);service.update(true);return {settings};
    }
    const queuedSubmissionId=request.entry;
    const item=(await queueItems(service,threadId)).find(row=>row.id===queuedSubmissionId);
    if(!item)fail('排队消息已发送或已移除');
    if(op==='cancelQueue')await call('thread/queue/delete',{queuedSubmissionId});
    else if(op==='editQueue'){
      const text=String(request.text||'').trim();
      if(!text||text.length>24000||item.input[0]?.type!=='text'||item.input[0].text!==request.original)fail('原消息已变化或不可编辑');
      await call('thread/queue/update',{queuedSubmissionId,input:[{type:'text',text,text_elements:[]},...item.input.slice(1)]});
    }else fail('未知操作');
    service.update(true);return {};
  }finally{service.lock.delete(threadId)}
}
