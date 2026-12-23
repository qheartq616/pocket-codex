import {spawn} from 'node:child_process';
import {EventEmitter,once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {existsSync,writeFileSync,readFileSync,unlinkSync} from 'node:fs';
import WebSocket from 'ws';
import {fail} from './transport.js';

export const root=dirname(dirname(fileURLToPath(import.meta.url)));
const vendor=join(root,'node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc');
export const exe=process.env.POCKET_CODEX || join(vendor,'bin/codex.exe');
export const priv=process.env.POCKET_PRIV||join(root,'.private');
const sessionFile=join(priv,'console.json');
export const sources=['cli','vscode','exec','appServer','subAgent','subAgentReview','subAgentCompact','subAgentThreadSpawn','subAgentOther','unknown'];
export const policy={sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'user'};
export const env=()=>({...process.env,PATH:join(vendor,'codex-path')+';'+process.env.PATH});
function friendly(message){
  if(/active writer|already.*running|already.*active/i.test(message))return '这条会话仍由原版桌面占用。等任务完成并退出原版后，可在 Pocket 共享桌面继续原会话。';
  if(/not found|no rollout|does not exist/i.test(message))return '未找到会话或原项目目录，请刷新列表';
  if(/quota|limit|429/i.test(message))return '模型额度或请求频率受限';
  if(/login|unauth|401|403|api.key/i.test(message))return '电脑上的模型登录或授权不可用';
  if(/sandbox|permissions? profile/i.test(message))return '电脑端沙箱未就绪，请在电脑端检查 Codex 权限';
  if(/archived/i.test(message))return '请先在电脑上取消归档';
  return 'Codex 未能执行此操作，请刷新或检查电脑端';
}
export class Rpc extends EventEmitter {
  constructor(){super();this.seq=1;this.wait=new Map();}
  async start({publish=false,cwd=join(root,'Work'),core=exe}={}){
    if(!existsSync(core))fail('未找到项目内的 Codex');
    const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
    const url='ws://127.0.0.1:'+probe.address().port;
    await new Promise(r=>probe.close(r));
    const token=randomBytes(32).toString('base64url'),file=join(priv,'ws-'+randomBytes(8).toString('hex'));
    this.tokenFile=file;writeFileSync(file,token,{mode:0o600,flag:'wx'});
    this.child=spawn(core,['app-server','--listen',url,'--ws-auth','capability-token','--ws-token-file',file,'-c','approval_policy="on-request"','-c','sandbox_mode="workspace-write"','-c','approvals_reviewer="user"'],{cwd,env:env(),windowsHide:true,stdio:'ignore'});
    this.child.once('error',()=>this.exited=true);this.child.once('exit',()=>{this.exited=true;this.socket?.terminate();});
    // Wait for a successful local handshake, never forward this socket to the network.
    for(let n=0;n<40&&!this.exited;n++){
      const ws=new WebSocket(url,{headers:{Authorization:'Bearer '+token},handshakeTimeout:1200,maxPayload:128*1024*1024});
      ws.on('error',()=>{});
      try {await once(ws,'open'); this.socket=ws; break;}catch{ws.terminate();await delay(Math.min(50+n*30,600));}
    }
    if(!this.socket){this.close();fail('本机 Codex 启动失败，检查配置与安装目录');}
    this.socket.on('message',b=>{let m;try{m=JSON.parse(b.toString());}catch{return;}
      if(m.method){this.emit('message',m);return;}
      const f=this.wait.get(m.id);if(f){this.wait.delete(m.id);clearTimeout(f.timer);if(m.error){const msg=friendly(m.error.message);f.reject(Object.assign(Error(f.method+' '+m.error.code+' '+msg),{publicMessage:msg,rpcCode:m.error.code,writerConflict:/already has an active writer/i.test(m.error.message)}));}else f.resolve(m.result);}
    });
    this.socket.once('close',()=>{for(const f of this.wait.values()){clearTimeout(f.timer);f.reject(Error('连接中断'));}this.wait.clear();this.emit('offline');});
    await this.call('initialize',{clientInfo:{name:'pocket_codex',title:'Pocket',version:'2.3.0'},capabilities:{experimentalApi:true}});
    this.write({method:'initialized',params:{}});
    if(publish){this.published=true;writeFileSync(sessionFile,JSON.stringify({url,token}),{mode:0o600});}
    return this;
  }
  write(obj){if(this.socket?.readyState!==1)fail('电脑端 Codex 未连接');this.socket.send(JSON.stringify(obj));}
  call(method,params={}){return new Promise((resolve,reject)=>{
    const id=this.seq++;this.write({id,method,params});
    const timer=setTimeout(()=>{this.wait.delete(id);reject(Object.assign(Error('timeout '+method),{publicMessage:'电脑响应超时，请先刷新核对任务状态'}));},32000);
    this.wait.set(id,{method,resolve,reject,timer});
  });}
  close(){this.socket?.terminate();this.child?.kill();for(const f of [this.tokenFile,this.published&&sessionFile])if(f&&existsSync(f))try{unlinkSync(f);}catch{}}
}
export function consoleClient(cwd){
  const {url,token}=JSON.parse(readFileSync(sessionFile,'utf8'));
  if(!/^ws:\/\/127\.0\.0\.1:\d+$/.test(url))fail('电脑端未连接');
  const term=spawn(exe,['--remote',url,'--remote-auth-token-env','POCKET_LOCAL_TOKEN','-C',cwd],{stdio:'inherit',env:{...env(),POCKET_LOCAL_TOKEN:token}});
  term.on('exit',code=>process.exitCode=code??1);
}
