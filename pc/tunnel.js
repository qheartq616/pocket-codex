import {spawn} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import https from 'node:https';
import {endpoint,fail} from './transport.js';
export const host=process.env.POCKET_SSH_HOST;
export const ssh=join(process.env.SystemRoot||'C:/Windows','System32/OpenSSH/ssh.exe');
export const identity=process.env.POCKET_SSH_KEY||join(homedir(),'.ssh','pocket_relay');
export const options=['-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','BatchMode=yes','-o','ConnectTimeout=10','-o','ForwardAgent=no','-o','ForwardX11=no','-i',identity];
export function forward(port,notify=()=>{}){
  if(!host||!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host))fail('请配置 POCKET_SSH_HOST');
  if(!/^https:\/\/[a-zA-Z0-9.-]+(:[0-9]+)?$/.test(process.env.POCKET_RELAY_ORIGIN||''))fail('请配置 POCKET_RELAY_ORIGIN');
  if(!existsSync(identity))fail('本机未找到 SSH 身份文件');
  let closed=false,child,job,wait=1500;
  function connect(){
    if(closed)return;
    const proc=child=spawn(ssh,[...options,'-NT','-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=20','-o','ServerAliveCountMax=3','-R',`127.0.0.1:42761:127.0.0.1:${port}`,host],{windowsHide:true,stdio:'ignore'});
    proc.on('error',()=>notify(false));
    proc.once('close',()=>{if(closed)return;notify(false);clearTimeout(job);job=setTimeout(connect,wait);wait=Math.min(wait*2,30000);});
    let misses=0;
    function failed(){
      if(closed||proc!==child||proc.exitCode!==null)return;
      if(++misses>=4){notify(false);proc.kill();return}
      job=setTimeout(check,6000);
    }
    function check(){
      if(closed||proc!==child||proc.exitCode!==null)return;
      const req=https.request(endpoint,{method:'POST',headers:{'Content-Type':'application/octet-stream'},timeout:8000},res=>{res.resume();if(closed||proc!==child||proc.exitCode!==null)return;
        if(res.statusCode===403){wait=1500;misses=0;notify(true);job=setTimeout(check,60000);}else failed();
      });req.on('timeout',()=>req.destroy());req.on('error',failed);req.end('probe');
    }
    job=setTimeout(check,1400);
  }
  connect();return ()=>{closed=true;clearTimeout(job);child?.kill();};
}
