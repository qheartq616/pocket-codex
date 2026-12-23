import {join,resolve} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import readline from 'node:readline';
import QRCode from 'qrcode';
import {priv,root,consoleClient,Rpc} from './codex.js';
import {Pairing,serve} from './transport.js';
import {Service} from './service.js';
import {watchTitles} from './titles.js';
import {monitorCore} from './core-monitor.js';
import {installedCore} from './desktop.js';
import {sharedProxy} from './shared-proxy.js';
import {forward} from './tunnel.js';
import {monitorPairing} from './maintenance.mjs';
import {installUpdates} from './updates.js';
import {listenInline} from './inline-pair.mjs';
const work=join(root,'Work');
let rpc,server,shared,disconnect,stopping=false;
function shutdown(code=0){if(stopping)return;stopping=true;shared?.close();disconnect?.();server?.close();rpc?.close();process.exit(code);}
async function launch(){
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
  let inline,service;
  const pair=new Pairing(priv,()=>{inline?.clear();service?.uploads.clear();if(process.stdout.isTTY){console.clear();display()}});
  let rendering=false;
  const qr=async()=>{
    if(!process.stdout.isTTY||rendering)return;
    rendering=true;
    try{
      // Both renderers must use the same single-use pairing ticket.
      const ticket=pair.ticket(),image=join(priv,'pairing.png');
      console.clear();display();
      console.log('用手机 Pocket 扫描，5 分钟内有效。');
      try{
        const text=await QRCode.toString(ticket,{type:'terminal',small:true,margin:4,errorCorrectionLevel:'M'});
        console.log(text);
      }catch{console.warn('终端无法显示二维码，请使用下方图片。')}
      try{
        await QRCode.toFile(image,ticket,{width:720,margin:4,errorCorrectionLevel:'H'});
        console.log('备用图片：'+image);
      }catch{console.warn('备用图片未更新，请勿使用旧图。')}
    }catch{console.warn('生成失败，请重新输入 P。')}
    finally{rendering=false}
  };
  let reported=false;
  function reportApi(result,deviceRequest){
    try{
      writeFileSync(join(priv,'runtime-status.json'),JSON.stringify({pid:process.pid,api:result.api,web:Array.isArray(result.webPorts),deviceRequest}),{mode:0o600});
    }catch{console.warn('无法记录服务版本')}
  }
  server=serve(pair,async request=>{
    const result=await service.handle(request);
    if(!reported&&result?.api){reported=true;reportApi(result,true)}
    return result;
  });server.listen(42762,'127.0.0.1');await once(server,'listening');
  rpc=new Rpc();service=new Service(rpc,process.argv.slice(2).map(x=>resolve(x)));
  const core=installedCore();
  await rpc.start({publish:true,core});
  const titles=watchTitles(rpc);
  rpc.once('offline',titles.stop);
  shared=await sharedProxy(rpc);
  if(!reported)reportApi(await service.handle({op:'watch',version:-1}),false);
  installUpdates(service,priv);monitorPairing(pair);
  monitorCore(service,core,shutdown);
  inline=listenInline(priv,pair,()=>online);
  console.log('共享 App Server 已就绪，可在 Codex 使用 PocketCodex 连接手机。');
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
