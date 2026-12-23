import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {exe} from './codex.js';

export function installedCore(){
  try{
    const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
    const location=execFileSync(ps,['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],{encoding:'utf8',windowsHide:true,timeout:15000}).trim();
    const bin=join(location,'app','resources','codex.exe');
    if(location&&existsSync(bin))return bin;
  }catch{}
  return exe;
}
