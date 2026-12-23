import fs from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {priv,root} from './codex.js';
import {endpoint} from './transport.js';
const read=name=>{try{return JSON.parse(fs.readFileSync(join(priv,name),'utf8'))}catch{return {}}};
const request=join(priv,'revoke-phone.request');
export function monitorPairing(pair){
  const timer=setInterval(()=>{
    try{
      const stat=fs.lstatSync(request);
      if(!stat.isFile()||stat.nlink!==1||stat.size>120||Date.now()-stat.mtimeMs>15000)return;
      const data=read('revoke-phone.request');
      if(data.pid!==process.pid||data.action!=='revoke')return;
      fs.unlinkSync(request);pair.revoke();
    }catch{}
  },800);timer.unref();return timer;
}
async function main(){
  const op=process.argv[2]||'status',meta=read('shared-app-server.json');
  const activity=read('pocket-activity.json'),update=read('reload-service.json');
  if(op==='update'){
    const result=spawnSync(process.execPath,[join(root,'pc','updates.js')],{cwd:root,windowsHide:true,stdio:'inherit'});
    process.exitCode=result.status??1;return;
  }
  if(op==='history'){console.log(JSON.stringify(activity.history||[]));return}
  if(op==='revoke'){
    if(process.argv[3]!=='--confirmed'||!Number.isSafeInteger(meta.pid))throw Error('请先确认解除绑定');
    const file=join(priv,'phone.key');if(!fs.existsSync(file)){console.log('当前没有已绑定设备');return}
    if(fs.existsSync(request)&&Date.now()-fs.statSync(request).mtimeMs>15000)fs.unlinkSync(request);
    fs.writeFileSync(request,JSON.stringify({pid:meta.pid,action:'revoke'}),{flag:'wx',mode:0o600});
    for(let index=0;index<30;index++){await delay(200);if(!fs.existsSync(file)&&!fs.existsSync(request)){console.log('绑定已解除');return}}
    try{fs.unlinkSync(request)}catch{}throw Error('后台未确认，请在电脑端加载新版启动模块');
  }
  const rpc=spawnSync(process.execPath,[join(root,'pc','check-shared.mjs')],{cwd:root,windowsHide:true,input:meta.url||'',timeout:12000});
  const status={rpc:rpc.status===0,paired:fs.existsSync(join(priv,'phone.key')),release:activity.pid===meta.pid?activity.version:null,updated:update.pid===meta.pid?update.state:null,lastContact:activity.time||null,desktopAtLastContact:activity.desktop??null};
  const core=read('core-status.json');
  if(core.pid===meta.pid)status.kernel=core;
  if(op==='check'){
    const start=Date.now();try{
      const result=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:'probe',redirect:'manual',signal:AbortSignal.timeout(8000)});
      status.relay=result.status===403;status.ms=Date.now()-start;await result.body?.cancel();
    }catch{status.relay=false}
  }
  console.log(JSON.stringify(status));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(error=>{console.error(error.message);process.exitCode=1});
