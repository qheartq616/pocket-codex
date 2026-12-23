import {existsSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {priv,root} from './codex.js';
const run=promisify(execFile);
const versionOf=file=>file?.match(/OpenAI\.Codex_([\d.]+)_x64/i)?.[1]||null;
export const ready=file=>!!file&&existsSync(file)&&existsSync(join(dirname(file),'codex-code-mode-host.exe'));
export function coreState(running,installed){
  const current=versionOf(running),latest=versionOf(installed),hostPresent=ready(running);
  return {current,latest,hostPresent,upgrade:!!latest&&ready(installed)&&(latest!==current||!hostPresent)};
}
export async function idle(service){
  if(service.desktop||service.lock.size||service.pending.size||service.live.size||service.following?.size||service.uploads.entries.size)return false;
  const loaded=await service.rpc.call('thread/loaded/list',{limit:100});
  if(loaded.nextCursor)return false;
  for(const threadId of loaded.data){
    const {thread}=await service.rpc.call('thread/read',{threadId,includeTurns:false});
    if(thread.status?.type!=='idle'||(await service.rpc.call('thread/queue/list',{threadId,limit:1})).data.length)return false;
  }
  return !service.desktop&&!service.lock.size&&!service.pending.size&&!service.live.size&&!service.following?.size&&!service.uploads.entries.size;
}
export function monitorCore(service,running,shutdown){
  const target=join(priv,'core-status.json');
  const options={windowsHide:true,timeout:18000};
  let busy=false,previous=null;
  const inspect=async()=>{
    if(busy)return;
    busy=true;
    try{
      const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
      const {stdout}=await run(ps,['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],options);
      const installed=join(stdout.trim(),'app','resources','codex.exe');
      const state=coreState(running,installed);
      const report=status=>writeFileSync(target,JSON.stringify({...state,status,pid:process.pid,at:Date.now()}),{mode:0o600});
      report(state.upgrade?'pending':state.hostPresent?'current':'missing');
      if(!state.upgrade||!state.current||!await idle(service)){previous=null;return}
      if(previous!==installed){previous=installed;return}
      const check=async()=>{
        const {stdout}=await run(ps,['-NoProfile','-NonInteractive','-Command',"$parent=Get-CimInstance Win32_Process -Filter 'ProcessId="+process.ppid+"'; if($parent.Name -eq 'node.exe' -and $parent.CommandLine -like '*pocket-front.mjs*' -and (Get-NetTCPConnection -State Listen -LocalPort 6806 -OwningProcess $parent.ProcessId -ErrorAction SilentlyContinue) -and !(Get-Process ChatGPT -ErrorAction SilentlyContinue)){'ready'}"],options);
        return stdout.trim()==='ready';
      };
      if(!await check())return;
      await run(process.execPath,[join(root,'pc','check-core.mjs'),installed],{...options,timeout:45000});
      if(await check()&&ready(installed)&&await idle(service)){report('switching');shutdown()}
    }catch{previous=null}finally{busy=false}
  };
  void inspect();setInterval(inspect,120000).unref();
}
