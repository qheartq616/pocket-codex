import {randomUUID} from 'node:crypto';
import {fail} from './transport.js';
import {clean} from './history.js';
const variants={
 'item/commandExecution/requestApproval':'command', 'item/fileChange/requestApproval':'file',
 'item/permissions/requestApproval':'permission', 'item/tool/requestUserInput':'input',
 'mcpServer/elicitation/request':'form', execCommandApproval:'command', applyPatchApproval:'file'
};
export function approval({id,method,params:p},item){
  const kind=variants[method], legacy=!method.includes('/'),thread=p.threadId||p.conversationId;
  if(!kind||!thread)return null;
  const allowed=kind==='input'?['submit']:kind==='permission'?['accept','decline']:kind==='form'?['accept','decline','cancel']:['accept','acceptForSession','decline','cancel'];
  let decisions=allowed.filter(x=>!p.availableDecisions||p.availableDecisions.includes(x));
  let questions=[],title={command:'执行命令',file:'修改文件',permission:'额外权限',input:'需要你选择',form:'工具请求'}[kind];
  const details=[p.reason,p.message,p.description,p.cwd,p.grantRoot,Array.isArray(p.command)?JSON.stringify(p.command):p.command];
  if(kind==='file')details.push(JSON.stringify(p.fileChanges||item?.changes,null,2));
  if(kind==='permission'||p.additionalPermissions)details.push(JSON.stringify(p.permissions||p.additionalPermissions,null,2));
  if(p.networkApprovalContext)details.push(JSON.stringify(p.networkApprovalContext,null,2));
  if(kind==='input')questions=(p.questions||[]).map(question=>({...question,isOther:true}));
  if(kind==='form'){
    title=p.serverName||title;
    if(p.mode==='url'){details.push(p.url);}
    else if(['form','openai/form','openaiForm'].includes(p.mode)){
      const schema=p.requestedSchema||{};
      for(const [key,s] of Object.entries(schema.properties||{})){
        if(!['boolean','string','integer','number','array'].includes(s.type)||['__proto__','constructor','prototype'].includes(key)||(s.type==='array'&&!Array.isArray(s.items?.enum))){decisions=['decline','cancel'];details.push('复杂表单请在电脑处理');break;}
        const opts=s.type==='boolean'?['true','false']:s.enum||s.items?.enum||s.oneOf?.map(x=>x.const);
        questions.push({id:key,header:s.title||key,question:s.description||s.title||key,type:s.type,optional:!schema.required?.includes(key),multiple:s.type==='array',isSecret:s.format==='password',options:opts?.map((x,i)=>({label:String(x),description:s.enumNames?.[i]||s.oneOf?.[i]?.title||''}))});
      }
    }else{decisions=['decline','cancel'];details.push('请在电脑完成身份验证');}
  }
  const raw=details.filter(Boolean).join('\n\n');
  // Never approve a truncated or redacted command on the phone.
  if(raw.length>48000||(kind==='command'&&clean(raw)!==raw))decisions=decisions.filter(d=>d==='decline'||d==='cancel');
  const card={key:randomUUID(),thread,turn:p.turnId,kind,title,questions,decisions,detail:clean(raw.slice(0,48000))+(raw.length>48000?'\n内容过长，请在电脑审阅':'')};
  return {id,card,answer({choice,answers={}}){
    if(!decisions.includes(choice))fail('该选择不可用');
    if(kind==='permission')return {permissions:choice==='accept'?p.permissions:{},scope:'turn'};
    if(kind==='form'&&choice!=='accept')return {action:choice,content:null,_meta:null};
    if(kind==='input'||kind==='form'){
      const out=Object.create(null);
      for(const q of questions){
        let values=Object.hasOwn(answers,q.id)?answers[q.id]:[];
        if(!Array.isArray(values)||values.some(x=>typeof x!=='string'||x.length>4096)||(!q.multiple&&values.length>1))fail('回答格式错误');
        values=values.filter(x=>x.trim());if(!values.length){if(q.optional)continue;fail('请完成所有必填项');}
        if(q.options?.length&&!q.isOther&&values.some(v=>!q.options.some(o=>o.label===v)))fail('选项已失效');
        if(kind==='input')out[q.id]={answers:values};
        else if(['integer','number'].includes(q.type)){const v=Number(values[0]);if(!Number.isFinite(v)||(q.type==='integer'&&!Number.isInteger(v)))fail('请填写有效数字');out[q.id]=v;}
        else out[q.id]=q.multiple?values:q.type==='boolean'?values[0]==='true':values[0];
      }
      return kind==='input'?{answers:out}:{action:'accept',content:p.mode==='url'?null:out,_meta:null};
    }
    if(legacy)return {decision:({accept:'approved',acceptForSession:'approved_for_session',decline:{denied:{rejection:'用户拒绝'}},cancel:'abort'})[choice]};
    return {decision:choice};
  }};
}
