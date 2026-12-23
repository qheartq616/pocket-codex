import {clean} from './history.js';

const pocketOrigin=o=>o==='codex'||o==='pocket_codex';
const greeting=/^(?:你好呀?|您好|在吗|嗨|hi|hello|hey|测试)[!！?？。,.，\s]*$/i;
const clock=sec=>new Date(sec*1000).toTimeString().slice(0,5);
const short=s=>{
  const chars=Array.from(s);
  if(chars.length<=26)return s;
  return chars.slice(0,25).join('').replace(/[，。；、：\s]+$/,'')+'…';
};
export function makeTitle(input,createdAt){
  const messages=input.map(s=>String(s||'').split(/## My request:\s*/i).pop().trim()).filter(Boolean);
  const meaningful=messages.filter(message=>!greeting.test(message)&&!/^请查看附件$|^\[手机附件\]/.test(message));
  let text=meaningful.find(message=>message.length>=5)||meaningful[0]||messages[0]||'';
  if(!text)return '';
  const time=createdAt?' · '+clock(createdAt):'';
  if(greeting.test(text))return '日常问候'+time;
  text=clean(text).replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\x60{3}[\s\S]*?\x60{3}/g,'代码片段').replace(/\bhttps?:\/\/\S+/gi,'链接').replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi,'邮箱')
    .replace(/[\w-]{25,}/g,'…').replace(/\b1\d{10}\b/g,'…').replace(/^(?:请问|麻烦你|麻烦|请你|请|能不能|帮我|帮忙|我想要|我想|我需要|你能不能|给我|能否|\s)+/,'')
    .replace(/^#+\s*/,'').replace(/[*#`]/g,'').trim();
  if(/已隐藏|口令|密码|密钥|私钥|验证码|token\b|api[ _-]?key/i.test(text))return '凭据相关问题'+time;
  const first=text.split(/[。！？!?；;\n]/).map(s=>s.trim()).find(s=>s.length>=4)||text;
  const parts=first.split(/[，,]/).map(s=>s.trim()).filter(Boolean);
  const target=parts.find(s=>/^(修复|解决|排查|检查|优化|实现|配置|整理|分析|生成|编写|创建|开发|添加|支持|改进|调整|写一)/.test(s)&&s.length>=6);
  return short((target||parts.filter(x=>!/^不要|^不用|^谢谢/.test(x)).join('，')||first).replace(/[。！？!?，,\s]+$/,''));
}
export async function nameIfEmpty(rpc,t,inputs,preferred){
  if(!t?.id||t.name?.trim()||t.ephemeral||!pocketOrigin(t.originator)||t.source!=='vscode'&&t.source!=='appServer')return false;
  const name=preferred||makeTitle(inputs,t.createdAt);
  if(!name)return false;
  const {thread}=await rpc.call('thread/read',{threadId:t.id,includeTurns:false});
  if(thread.id!==t.id||thread.name?.trim()||thread.ephemeral||!pocketOrigin(thread.originator))return false;
  await rpc.call('thread/name/set',{threadId:t.id,name});
  return name;
}

export function watchTitles(rpc,interval=12000){
  let busy=false,stopped=false;
  const done=new Set();
  async function check(){
    if(stopped||busy)return;
    busy=true;
    try{
      const {data}=await rpc.call('thread/list',{archived:false,sortKey:'updated_at',limit:50,modelProviders:[],sourceKinds:['vscode','appServer']});
      for(const t of data){
        if(stopped)break;
        if(!pocketOrigin(t.originator)||t.name?.trim()||!t.preview||done.has(t.id))continue;
        if(Date.now()-t.createdAt*1000<6000)continue;
        try{
          let inputs=[t.preview];
          if(greeting.test(t.preview.trim())){
            const {thread}=await rpc.call('thread/read',{threadId:t.id,includeTurns:true});
            inputs=(thread.turns||[]).flatMap(turn=>turn.items||[]).filter(i=>i.type==='userMessage').flatMap(i=>i.content.filter(c=>c.type==='text').map(c=>c.text));
            if(inputs.every(x=>greeting.test(x.trim()))&&Date.now()-t.createdAt*1000<90000)continue;
          }
          if(!stopped&&await nameIfEmpty(rpc,t,inputs))done.add(t.id);
        }catch{/* Retry on a later pass if the rollout is still being written. */}
      }
    }finally{busy=false}
  }
  const run=()=>check().catch(()=>{});
  const timer=setInterval(run,interval);timer.unref();run();
  return {check,stop(){stopped=true;clearInterval(timer)}};
}
