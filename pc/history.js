import fs from 'node:fs';
import path from 'node:path';
import {homedir} from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {fail} from './transport.js';
import {root} from './codex.js';
const home=process.env.CODEX_HOME||path.join(homedir(),'.codex');
const photos=path.join(home,'generated_images');
const real=p=>fs.realpathSync.native(p);
const inside=(dir,file)=>{const d=path.relative(dir,file);return !d.startsWith('..')&&!path.isAbsolute(d);};
const forbidden=/(^|[\\/])(\.[^\\/]+|node_modules|AppData|Windows|Program Files(?: \(x86\))?|secrets?|credentials?|keys?|private|auth\.json|config\.toml|id_(rsa|ed25519)|.*(?:password|secret|token|credential).*|.*\.(?:key|pfx|jks|pem|keystore|p12|db|sqlite\d*|env))(?=$|[\\/])/i;
export function project(p){
  try{if(typeof p!=='string'||!path.isAbsolute(p)||/^\\\\(?!\?\\[A-Za-z]:)/.test(p))return null;
    const d=real(p);if(!fs.statSync(d).isDirectory()||d===path.parse(d).root||d===homedir()||forbidden.test(d)||inside(d,root)||inside(d,homedir())||inside(home,d))return null;
    if(inside(root,d)&&!inside(path.join(root,'Work'),d))return null;
    return d;
  }catch{return null;}
}
export function clean(s){return String(s??'').replace(/(\b(?:bearer|basic)\s+|\b(?:[\w-]*api[_-]?key|[\w-]*token|password|passwd|secret)\s*["']?\s*[:=]\s*["']?)[^\s"'&,;]+/gi,'$1[已隐藏]').replace(/\b(?:sk-|ghp_|gho_|github_pat_)[a-zA-Z0-9_-]{14,}/g,'[已隐藏]');}
const crop=(s,n=4000)=>s.length>n?s.slice(0,n)+'\n…（已截取）':s;
export const workspace=path.resolve(process.env.POCKET_WORKSPACE||path.join(root,'Work'));
export function dayDir(date=new Date()){
  const day=[date.getFullYear(),date.getMonth()+1,date.getDate()].map(x=>String(x).padStart(2,'0')).join('-');
  return path.join(workspace,day);
}
export function newWorkspace(){
  const base=dayDir();
  if(project(workspace)!==workspace)fail('请检查 POCKET_WORKSPACE 目录');
  fs.mkdirSync(base,{recursive:true});
  if(project(base)!==base)fail('日期目录不可用');
  for(let n=1;n<=10000;n++){
    const cwd=path.join(base,n===1?'new-chat':'new-chat-'+n);
    try{fs.mkdirSync(cwd);}catch(e){if(e.code==='EEXIST')continue;throw e;}
    if(project(cwd)!==cwd)fail('新目录不可用');
    for(const name of ['work','outputs'])fs.mkdirSync(path.join(cwd,name));
    return cwd;
  }
  fail('当天的会话目录已满');
}
export function summary(t,archived=false){
  const created=t.createdAt||t.created_at||t.updatedAt,updated=t.updatedAt||t.updated_at||created;
  const turnDuration=(t.turns||[]).reduce((n,x)=>n+(Number.isFinite(x.durationMs)?x.durationMs:0),0);
  return {id:t.id,parent:t.parentThreadId||t.source?.subAgent?.thread_spawn?.parent_thread_id,role:t.agentRole,nickname:t.agentNickname,name:crop(clean(t.name||t.preview||'新会话').replace(/\s+/g,' '),88),cwd:t.cwd||'',created,updated,durationMs:turnDuration||null,model:t.model,archived,readonly:!!t.readonly,sub:typeof t.source==='object'&&!!t.source,active:t.status?.type==='active'};
}
export function render(i){
  let kind=i.type,text='',label='',extra={};
  switch(kind){
    case 'userMessage':text=(i.content||[]).map(x=>x.type==='text'?x.text:x.type==='mention'?x.name:['image','localImage'].includes(x.type)?'[图片]':'[附件]').join('\n');break;
    case 'agentMessage':
      text=i.text;extra.questions=i.questions;
      if(i.phase==='commentary'&&!i.questions?.length){kind='progress';label='工作进度';}
      break;
    case 'reasoning':
      text=(i.summary||[]).filter(x=>typeof x==='string').join('\n');
      if(!text)return null;
      label='思考摘要';break;
    case 'plan':text=i.text;label='计划';break;
    case 'commandExecution':
      label='命令 · '+(i.exitCode==null?({inProgress:'执行中',completed:'已完成',failed:'失败',declined:'已拒绝'}[i.status]||i.status||'已记录'):'退出码 '+i.exitCode);
      if(i.durationMs!=null)label+=' · '+(i.durationMs/1000).toFixed(2)+' 秒';
      text='命令\n'+(i.command||'')+(i.cwd?'\n目录  '+i.cwd:'')+'\n\n输出\n'+(i.aggregatedOutput||(i.status==='inProgress'?'等待输出…':'（无输出）'));break;
    case 'fileChange':label='变更 · '+i.changes.length+' 个文件';text=i.changes.map(c=>c.path+'\n'+(c.diff||'')).join('\n');break;
    case 'imageGeneration':label='图片';text=i.savedPath||i.status;break;
    case 'mcpToolCall':case 'dynamicToolCall':case 'collabAgentToolCall':label=[i.server,i.tool].filter(Boolean).join(' / ');text=[i.status,i.arguments!=null?'参数\n'+JSON.stringify(i.arguments,null,2):'',i.error?.message,
      ...(i.result?.content||i.contentItems||[]).map(v=>typeof v.text==='string'?v.text:'')].filter(Boolean).join('\n\n');break;
    case 'webSearch':label='搜索';text=i.query;break;
    case 'enteredReviewMode':case 'exitedReviewMode':label='审查';text=i.review;break;
    default:return null;
  }
  if(!text&&!label)return null;
  return {id:i.id||randomUUID(),kind,label,durationMs:i.durationMs,text:clean(text),...extra};
}
// The phone receives opaque IDs only. Resolve each open again so a later junction cannot escape the project.
export class Files {
  constructor(){this.map=new Map();}
  resolve(base,name,generated=false){
    try{
      if(!name||typeof name!=='string'||name.length>1800)return;
      name=decodeURIComponent(name.replace(/^file:\/\/\//i,'').replace(/^\/([a-z]:[\\/])/i,'$1').replace(/#L\d+.*$|:\d+(?::\d+)?$/,''));
      if(/^[/\\]{2}/.test(name)||name.replace(/^[A-Za-z]:/,'').includes(':')||name.includes('\0'))return;
      let dir=project(base);
      if(generated&&fs.existsSync(photos)&&inside(photos,path.resolve(name))){dir=real(photos);if(!/\.(png|webp|jpe?g)$/i.test(name))return;}
      if(!dir)return;
      const p=path.resolve(dir,name);if(!inside(dir,p)||forbidden.test(path.relative(dir,p)))return;
      const full=real(p);if(!inside(dir,full)||forbidden.test(path.relative(dir,full)))return;
      const stat=fs.statSync(full);if(!stat.isFile()||stat.nlink!==1)return;
      return {full,size:stat.size,stamp:stat.mtimeMs,ino:stat.ino,name:path.basename(full),path:path.relative(dir,full)};
    }catch{return;}
  }
  list(t,attachments=[]){
    const result=new Map();
    const add=(name,generated=false)=>{const x=this.resolve(t.cwd,name,generated);if(!x)return;
      const id=createHash('sha256').update([t.id,x.full,x.stamp,x.size,x.ino].join('|')).digest('hex');
      if(this.map.size>=6000)this.map.delete(this.map.keys().next().value);
      this.map.set(id,{...x,thread:t.id,cwd:t.cwd,generated});result.set(id,{id,name:x.name,path:x.path,size:x.size});};
    for(const turn of t.turns||[])for(const i of turn.items||[]){
      if(i.type==='fileChange')for(const c of i.changes||[])add(c.kind?.move_path||c.kind?.movePath||c.path);
      if(i.type==='imageGeneration')add(i.savedPath,true);
      if(i.type==='agentMessage'){
        for(const m of (i.text||'').matchAll(/\]\((?:<([^>]+)>|([^\n)]+))\)|`([^`\n]+\.[\w]{1,10})`/g))add(m[1]||m[2]||m[3]);
      }
    }
    for(const name of attachments)add(name);
    return [...result.values()].reverse();
  }
  chunk({file,thread,offset=0}){
    const x=this.map.get(file);if(!x||x.thread!==thread||!Number.isSafeInteger(offset)||offset<0||offset>x.size)fail('文件暂不可用，请重新打开会话');
    const y=this.resolve(x.cwd,x.full,x.generated);
    if(!y||x.full!==y.full||x.ino!==y.ino||x.stamp!==y.stamp||x.size!==y.size)fail('文件已更新或移走，请刷新产物');
    const fd=fs.openSync(y.full,'r');try{const st=fs.fstatSync(fd);if(st.ino!==x.ino||st.nlink!==1||st.size!==x.size||st.mtimeMs!==x.stamp)fail('文件已经变化');
      const b=Buffer.alloc(Math.min(384*1024,x.size-offset));const n=fs.readSync(fd,b,0,b.length,offset);
      if(n!==b.length)fail('文件读取中断');return {bytes:b.toString('base64'),size:x.size,next:offset+n};
    }finally{fs.closeSync(fd);}
  }
}
// Keep unindexed local rollouts separate, even if their first metadata line repeats a different thread ID.
export class ExtraHistory {
  files=new Map();
  async find(index,archived){
    const dir=path.join(home,archived?'archived_sessions':'sessions');if(!fs.existsSync(dir))return [];
    const rows=[];
    const walk=async d=>{for(const e of await fs.promises.readdir(d,{withFileTypes:true})){
      const f=path.join(d,e.name);if(e.isSymbolicLink())continue;
      if(e.isDirectory()&&/^\d{2,4}$/.test(e.name)){await walk(f);continue;}
      const id=e.name.match(/([0-9a-f-]{36})\.jsonl$/i)?.[1];if(!id||index.has(id)||!e.isFile())continue;
      try{const key='local-'+id;const item=await this.load(f,key,true);this.files.set(key,{f,archived});rows.push(summary(item,archived));}catch{}
    }};await walk(dir);return rows;
  }
  async load(f,id,head=false){
    const t={id,readonly:true,turns:[{items:[]}],updatedAt:Math.floor(fs.statSync(f).mtimeMs/1000)};
    const s=fs.createReadStream(f,{encoding:'utf8'});let seq=0,turnId;
    try{for await(const line of createInterface({input:s,crlfDelay:Infinity})){
      let row;try{row=JSON.parse(line.replace(/^\uFEFF/,''));}catch{continue;}const p=row.payload||{};
      if(row.type==='turn_context')turnId=p.turn_id;
      if(row.type==='session_meta'&&!t.cwd){t.cwd=p.cwd;t.source=p.source;}
      if(row.type==='response_item'&&p.type==='message'&&['user','assistant'].includes(p.role)){
        const text=(p.content||[]).filter(v=>v.type==='input_text'||v.type==='output_text').map(v=>v.text).join('\n');
        if(!text||/^\s*(?:<environment_context>|<permissions instructions>|<user_instructions>|<turn_aborted>|<skills_instructions>|# AGENTS\.md instructions)/i.test(text))continue;
        const user=p.role==='user';if(user&&!t.name)t.name=text;if(head&&t.name)break;
        if(t.turns[0].items.at(-1)?.text!==text)t.turns[0].items.push({turnId,id:'hist-'+(++seq),type:user?'userMessage':'agentMessage',phase:p.phase,text,content:[{type:'text',text}]});
      }
      if(row.type==='event_msg'&&['user_message','agent_message'].includes(p.type)&&t.turns[0].items.at(-1)?.text!==p.message){
        const user=p.type==='user_message';if(user&&!t.name)t.name=p.message;
        if(head&&t.name)break;
        t.turns[0].items.push({turnId,id:'hist-'+(++seq),type:user?'userMessage':'agentMessage',phase:p.phase,text:p.message,content:[{type:'text',text:p.message}]});
      }
      if(row.type==='response_item'&&p.type==='reasoning'&&Array.isArray(p.summary))t.turns[0].items.push({id:'hist-'+(++seq),type:'reasoning',summary:p.summary.filter(x=>x.type==='summary_text').map(x=>x.text)});
      if(row.type==='event_msg'&&p.type==='patch_apply_end'&&p.changes)t.turns[0].items.push({id:'hist-'+(++seq),type:'fileChange',changes:Object.entries(p.changes).map(([path,c])=>({path,diff:c.unified_diff||c.content||''}))});
      if(row.type==='event_msg'&&p.type==='exec_command_end')t.turns[0].items.push({id:'hist-'+(++seq),type:'commandExecution',command:(p.command||[]).join(' '),aggregatedOutput:p.aggregated_output,exitCode:p.exit_code});
    }}finally{s.destroy();}return t;
  }
}
