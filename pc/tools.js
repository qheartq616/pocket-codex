import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {priv} from './codex.js';
import {project,clean,workspace,dayDir} from './history.js';
import {fail} from './transport.js';

export const release='2.3.0';
const loadedAt=Date.now();
const readJson=name=>{try{return JSON.parse(fs.readFileSync(path.join(priv,name),'utf8'))}catch{return {}}};
const audit=path.join(priv,'pocket-activity.json');
export function activity(service,kind,bytes){
  if(!service.audit)service.audit=readJson('pocket-activity.json');
  const data=service.audit;
  if(kind){
    data.history=[{kind,bytes,time:Date.now()},...(data.history||[])].slice(0,60);
  }else if(data.pid===process.pid&&data.version===release&&Date.now()-data.time<15000)return;
  Object.assign(data,{pid:process.pid,version:release,time:Date.now(),desktop:!!service.desktop,loadedAt});
  try{fs.writeFileSync(audit,JSON.stringify(data),{mode:0o600})}catch{}
}
export function health(service){
  const update=readJson('reload-service.json');
  const kernel=readJson('core-status.json');
  return {kernel:kernel.pid===process.pid?kernel:null,version:release,loadedAt,started:Date.now()-process.uptime()*1000,desktop:!!service.desktop,active:service.live.size,pending:service.pending.size,staged:service.uploads.entries.size,history:service.audit?.history||[],update:update.pid===process.pid?update.state:'startup'};
}
const digest=value=>createHash('sha256').update(value).digest('hex');
export async function deliver(service,request){
  if(!request.messageId)return service.send(request);
  if(!/^[a-z0-9-]{12,72}$/i.test(request.messageId))fail('消息编号无效');
  const {id,time,epoch,messageId,...body}=request;
  const key=digest(JSON.stringify(body));
  const receipts=service.receipts??=new Map();
  for(const [code,row] of receipts)if(row.expires<Date.now())receipts.delete(code);
  const previous=receipts.get(messageId);
  if(previous){if(key!==previous.key)fail('消息内容已改变');return previous.task}
  if(receipts.size>=1000)fail('消息过多，请稍后重试');
  const task=service.send({...request,id:messageId});
  const receipt={key,task,expires:Date.now()+3600000};receipts.set(messageId,receipt);
  try{return await task}catch(error){if(!/timeout|中断|超时|断开/i.test(error.message))receipts.delete(messageId);throw error}
}
export async function suggestions(service,request){
  const creating=!request.thread&&request.cwd===dayDir();
  if(creating&&request.kind!=='skill')fail('请在会话设置中选择已有项目，再引用文件');
  const cwd=project(creating?workspace:request.thread?service.catalog.get(request.thread)?.cwd:request.cwd);
  if(!cwd||!creating&&!request.thread&&!service.dirsNow().includes(cwd))fail('请先选择已有项目目录');
  const query=String(request.query||'').toLowerCase();
  const results=[];
  if(request.kind==='skill'){
    const reply=await service.rpc.call('skills/list',{cwds:[cwd]});
    for(const entry of reply.data)for(const skill of entry.skills){
      if(skill.enabled&&skill.name.toLowerCase().includes(query))results.push({type:'skill',path:skill.path,name:skill.name,description:clean(skill.shortDescription||skill.description).slice(0,100)});
    }
  }else{
    const dirs=[cwd];let visited=0;
    while(dirs.length&&visited<10000&&results.length<40){
      const folder=dirs.shift();let items;
      try{items=await fs.promises.readdir(folder,{withFileTypes:true})}catch{continue}
      for(const entry of items){
        if(++visited>10000||results.length>=40)break;
        if(entry.isSymbolicLink()||entry.name.startsWith('.'))continue;
        const full=path.join(folder,entry.name);
        if(entry.isDirectory()){if(project(full)===full)dirs.push(full);continue}
        const name=path.relative(cwd,full);
        if(entry.isFile()&&name.toLowerCase().includes(query)&&service.files.resolve(cwd,encodeURIComponent(name)))results.push({name,path:full,type:'file'});
      }
    }
  }
  const refs=service.references??=new Map();
  return {items:results.slice(0,80).map(item=>{
    const id=randomUUID();if(refs.size>=2000)refs.delete(refs.keys().next().value);
    refs.set(id,{...item,cwd:creating?request.cwd:cwd});return {id,name:item.name,type:item.type,description:item.description};
  })};
}
export function attachRefs(service,request,input){
  if(!request.refs?.length)return;
  const cwd=project(request.thread?service.catalog.get(request.thread)?.cwd:request.cwd);
  if(!Array.isArray(request.refs)||request.refs.length>12)fail('引用数量过多');
  for(const id of request.refs){
    const ref=service.references?.get(id);
    if(!ref||ref.cwd!==cwd&&!(ref.type==='skill'&&!request.thread&&request.cwd===dayDir()&&ref.cwd===request.cwd))fail('引用已失效，请重新选择');
    if(ref.type==='skill')input.push({type:'skill',name:ref.name,path:ref.path});
    else{
      const file=service.files.resolve(cwd,encodeURIComponent(ref.name));
      if(!file||file.full!==ref.path)fail('项目文件已变化，请重新选择');
      input.push({type:'text',text:'[引用文件] '+file.full,text_elements:[]});
    }
  }
}
export async function projectAction(service,request){
  const threadId=request.thread,entry=service.catalog.get(threadId),source=project(entry?.cwd);
  if(!source||entry.readonly||entry.archived||service.live.has(threadId)||service.lock.has(threadId)||[...service.pending.values()].some(item=>item.card.thread===threadId))fail('仅支持空闲的可写会话');
  service.lock.add(threadId);
  try{
    if(!service.owned.has(threadId)&&!await service.follow(threadId))fail('无法连接会话');
    const queue=await service.rpc.call('thread/queue/list',{threadId,limit:1});
    if(queue.data?.length)fail('请等待排队任务结束');
    const check=async()=>{
      const {thread}=await service.rpc.call('thread/read',{threadId,includeTurns:false});
      if(thread.status?.type!=='idle'||project(thread.cwd)!==source||service.live.has(threadId))fail('任务或工作目录已变化');
    };
    await check();
    if(request.op==='compact'){
      await service.rpc.call('thread/compact/start',{threadId});return {};
    }
    if(!service.dirsNow().includes(request.cwd))fail('请选择电脑已有目录');
    let cwd=project(request.cwd);
    if(!cwd||!service.dirsNow().includes(cwd)||source===cwd)fail('请选择其他已有项目');
    if(request.copy===true){
      if(!cwd.startsWith(workspace+path.sep)||cwd.startsWith(source+path.sep)||source.startsWith(cwd+path.sep))fail('迁移目标需为独立的 Codex 项目目录');
      const files=[],folders=[];let total=0;
      async function scan(folder){
        for(const entry of await fs.promises.readdir(folder,{withFileTypes:true})){
          const full=path.join(folder,entry.name),relative=path.relative(source,full);
          if(entry.isSymbolicLink()||entry.name.startsWith('.'))fail('包含链接或隐藏文件，请在电脑上迁移');
          if(entry.isDirectory()){if(!project(full))fail('存在受限目录');folders.push(relative);await scan(full);continue}
          const file=service.files.resolve(source,encodeURIComponent(relative));
          if(!file||file.full!==full||!entry.isFile())fail('存在受限文件，请在电脑上迁移');
          total+=file.size;if(total>512*1024*1024||files.length>=5000)fail('项目较大，请在电脑上迁移');
          files.push(file);
        }
      }
      await scan(source);
      if(!files.length&&!folders.length)fail('没有可复制的文件，请使用仅切换目录');
      cwd=await fs.promises.mkdtemp(path.join(cwd,'Migrated-'));
      for(const folder of folders)await fs.promises.mkdir(path.join(cwd,folder),{recursive:true});
      for(const file of files){
        const target=path.join(cwd,file.path);
        await fs.promises.mkdir(path.dirname(target),{recursive:true});
        const current=service.files.resolve(source,encodeURIComponent(file.path));
        if(!current||current.ino!==file.ino||current.stamp!==file.stamp)fail('源文件已变化，未切换目录');
        await fs.promises.copyFile(file.full,target,fs.constants.COPYFILE_EXCL);
        if((await fs.promises.stat(target)).size!==file.size||(await fs.promises.stat(file.full)).mtimeMs!==file.stamp)fail('复制不完整，未切换目录');
      }
      await check();
    }
    await service.rpc.call('thread/settings/update',{threadId,cwd});
    let verified=false;
    for(let attempt=0;attempt<8;attempt++){
      const read=await service.rpc.call('thread/read',{threadId,includeTurns:false});
      if(project(read.thread.cwd)===cwd){verified=true;break}
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    if(!verified)fail('目录切换未确认，请刷新后核对');
    entry.cwd=cwd;service.catalog.set(threadId,entry);service.update(true);return {cwd};
  }finally{service.lock.delete(threadId)}
}
export async function limits(service){
  const result=await service.rpc.call('account/rateLimits/read',{});
  const values=Object.values(result.rateLimitsByLimitId||{});
  return {limits:(values.length?values:[result.rateLimits]).filter(Boolean).map(row=>({name:row.limitName||row.limitId||'Codex',primary:row.primary,secondary:row.secondary,balance:row.credits?.balance}))};
}
