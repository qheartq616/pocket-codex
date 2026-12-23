import fs from 'node:fs';
import path from 'node:path';
import {homedir} from 'node:os';
const cache=new Map();
const home=process.env.CODEX_HOME||path.join(homedir(),'.codex');
export function collect(record,row){
  const data=row.payload,turn=data?.turn_id;
  if(row.type==='event_msg'&&data?.type==='token_count'&&data.info?.last_token_usage){
    const info=data.info;
    record.usage={used:info.last_token_usage.total_tokens,limit:info.model_context_window,total:info.total_token_usage?.total_tokens};
  }
  if(row.type==='response_item'&&data?.type==='message'&&data.id)record.stamps?.set(data.id,Date.parse(row.timestamp));
  if(row.type==='response_item'&&data?.type==='reasoning'&&data.id)record.stamps?.set(data.id,Date.parse(row.timestamp));
  if(row.type==='event_msg'&&data?.type==='item_completed'&&data.item?.id)record.stamps?.set(data.item.id,Date.parse(row.timestamp));
  if(!turn)return;
  if(row.type==='turn_context'){
    if(data.model)record.context.set(turn,data.model);
    const effort=data.effort??data.reasoning_effort??data.collaboration_mode?.settings?.reasoning_effort;
    if(typeof effort==='string'&&effort)(record.efforts??=new Map()).set(turn,effort);
  }
  if(row.type==='token_usage_record'&&data.model)record.models.set(turn,data.model);
  if(row.type==='event_msg'&&['task_complete','turn_aborted'].includes(data.type)&&Number.isFinite(data.duration_ms)&&data.duration_ms>=0)record.times.set(turn,data.duration_ms);
}
export async function records(file){
  if(!file)return;
  try{
    const full=await fs.promises.realpath(file);
    const relative=path.relative(home,full);
    if(!/^(?:sessions|archived_sessions)[\\/](?:\d{2,4}[\\/])*[^\\/]+\.jsonl$/i.test(relative))return;
    const stat=await fs.promises.stat(full);
    const entry=cache.get(full);
    if(entry?.stamp===stat.mtimeMs&&entry.size===stat.size)return entry.result;
    const previous=entry?.size<stat.size&&entry.ino===stat.ino?entry:null;
    const result=(async()=>{
      const old=await previous?.result;
      const record={usage:old?.usage,stamps:new Map(old?.stamps),context:new Map(old?.context),models:new Map(old?.models),efforts:new Map(old?.efforts),times:new Map(old?.times),offset:old?.offset||0};
      if(!stat.size)return record;
      const stream=fs.createReadStream(full,{start:record.offset,end:stat.size-1,encoding:'utf8'});
      let partial='';
      for await(const chunk of stream){
        const lines=(partial+chunk).split('\n');partial=lines.pop();
        for(const line of lines){
          if(!/"type"\s*:\s*"(turn_context|token_usage_record|event_msg|response_item)"/.test(line.slice(0,160)))continue;
          if(line.includes('"response_item"')&&!/"type":"(message|reasoning)"/.test(line.slice(0,250)))continue;
          try{collect(record,JSON.parse(line))}catch{}
        }
      }
      record.offset=stat.size-Buffer.byteLength(partial);
      if(partial)try{collect(record,JSON.parse(partial))}catch{}
      record.durationMs=[...record.times.values()].reduce((sum,time)=>sum+time,0)||null;
      return record;
    })().catch(()=>{cache.delete(full);return undefined});
    if(cache.size>=256)cache.delete(cache.keys().next().value);
    cache.set(full,{stamp:stat.mtimeMs,size:stat.size,ino:stat.ino,result});return result;
  }catch{return undefined}
}
