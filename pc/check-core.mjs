import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const work=mkdtempSync(join(process.env.POCKET_TEST_ROOT||tmpdir(),'pocket-core-'));
process.env.CODEX_HOME=work;
process.env.POCKET_PRIV=work;
delete process.env.CODEX_APP_SERVER_WS_URL;
const {Rpc}=await import('./codex.js');
const {installedCore}=await import('./desktop.js');
const {Service}=await import('./service.js');
const rpc=new Rpc(),service=new Service(rpc);
const core=installedCore(),host=join(dirname(core),'codex-code-mode-host.exe');
try{
  if(!process.argv[2]||core.toLowerCase()!==process.argv[2].toLowerCase())throw Error('unexpected core');
  execFileSync(host,['--help'],{timeout:6000,windowsHide:true,stdio:'ignore'});
  await rpc.start({core,cwd:work});
  const result=await service.handle({op:'list'});assert.equal(result.api,22);
  const file=join(work,'probe.txt'),value=randomUUID(),dataBase64=Buffer.from(value).toString('base64');
  await rpc.call('fs/writeFile',{path:file,dataBase64});
  assert.equal((await rpc.call('fs/readFile',{path:file})).dataBase64,dataBase64);
  const command=[join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),'-NoProfile','-NonInteractive','-Command',"[IO.File]::AppendAllText((Join-Path $PWD 'probe.txt'),' OK')"];
  const check=await rpc.call('command/exec',{command,cwd:work,timeoutMs:10000});
  assert.equal(check.exitCode,0);assert.equal(readFileSync(file,'utf8'),value+' OK');
  console.log('PASS isolated core, code host launch, RPC read/write and PowerShell edit');
}finally{rpc.close()}
