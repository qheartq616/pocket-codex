import {join,resolve} from 'node:path';
import {mkdirSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import readline from 'node:readline';
import QRCode from 'qrcode';
import {exe,priv,root,consoleClient,Rpc} from './codex.js';
import {Pairing,serve} from './transport.js';
import {Service} from './service.js';
function installedCore(){
  try{
    const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
    const location=execFileSync(ps,['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],{encoding:'utf8',windowsHide:true,timeout:15000}).trim();
    const bin=join(location,'app','resources','codex.exe');
    if(location&&existsSync(bin))return bin;
  }catch{}
  return exe;
}

import {sharedProxy} from './shared-proxy.js';
import {forward} from './tunnel.js';
const work=join(root,'Work');
let rpc,server,shared,disconnect,stopping=false;
function shutdown(code=0){if(stopping)return;stopping=true;shared?.close();disconnect?.();server?.close();rpc?.close();process.exit(code);}
async function launch(){
  if(process.argv[2]!=='--console'&&(!process.env.POCKET_RELAY_ORIGIN||!process.env.POCKET_SSH_HOST))throw Object.assign(Error(),{publicMessage:'Set POCKET_RELAY_ORIGIN and POCKET_SSH_HOST before starting Pocket.'});
  mkdirSync(work,{recursive:true});
  if(process.argv[2]==='--console')return consoleClient(process.argv[3]?resolve(process.argv[3]):work);
  mkdirSync(priv,{recursive:true});
  const sys=join(process.env.SystemRoot||'C:/Windows','System32');
  const who=execFileSync(join(sys,'whoami.exe'),['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-[0-9-]+/i)?.[0];
  if(!who)throw Error('windows user');
  execFileSync(join(sys,'icacls.exe'),[priv,'/inheritance:r','/grant:r',`*${who}:(OI)(CI)F`,'*S-1-5-18:(OI)(CI)F'],{stdio:'ignore'});
  let online=false;
  const ui=readline.createInterface({input:process.stdin,output:process.stdout});
  const display=()=>console.log(`\n  Pocket  /  Codex     ${online?'外网已连接':'正在连接外网'}  ·  ${pair.device?'已绑定手机':'等待配对'}\n  输入字母并回车    P  新二维码    T  配对文本    R  撤销手机    Q  退出\n  保持窗口开启，电脑请勿休眠。`);
  const pair=new Pairing(priv,()=>{console.clear();display();});
  const qr=async()=>{if(!process.stdout.isTTY)return;console.clear();display();console.log('\n  正在打开黑白二维码图片，请用手机 Pocket 扫描。二维码 5 分钟内有效。');
    const image=join(priv,'pairing.png');
    await QRCode.toFile(image,pair.ticket(),{width:720,margin:4,errorCorrectionLevel:'H',color:{dark:'#000000',light:'#FFFFFF'}});
    try{execFileSync(join(process.env.SystemRoot,'explorer.exe'),[image],{stdio:'ignore'});}catch{console.log('QR image: '+image)}
  };
  server=serve(pair,q=>service.handle(q));server.listen(42762,'127.0.0.1');await once(server,'listening');
  rpc=new Rpc();const service=new Service(rpc,process.argv.slice(2).map(x=>resolve(x)));
  const core=installedCore();
  await rpc.start({publish:true,core});
  shared=await sharedProxy(rpc,service);
  console.log('共享 App Server 已就绪，运行 Open-Codex-Shared.cmd 可让官方 Codex 接入同一会话。');
  rpc.on('offline',()=>{if(!stopping){console.error('Codex 已断开，请重开 Pocket。');shutdown(1);}});
  disconnect=forward(server.address().port,connected=>{const was=online;online=connected;if(online&&!was){if(!pair.device&&process.stdout.isTTY)qr();else display();}else if(!online)console.log('暂时离线，将自动重新连接。');});
  display();
  ui.on('line',s=>{switch(s.trim().toLowerCase()){
    case 'p':qr();break;
    case 't':if(process.stdout.isTTY){console.clear();display();console.log('仅粘贴到自己的 Pocket，5 分钟有效。\n'+pair.ticket());}break;
    case 'r':pair.revoke();console.log('手机已撤销。重新配对请按 P 并回车。');break;
    case 'q':shutdown();break;
    default:display();
  }});
  ui.on('SIGINT',()=>shutdown());process.on('SIGINT',()=>shutdown());process.on('SIGTERM',()=>shutdown());
}
launch().catch(e=>{console.error(e.publicMessage||(e.code==='EADDRINUSE'?'Pocket 已在运行，请使用原窗口。':'启动失败，请确认已解压完整，并先运行电脑端启动程序。'));shutdown(1);});
