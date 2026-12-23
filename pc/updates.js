import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {root,priv} from './codex.js';
const hash=data=>createHash('sha256').update(data).digest('hex');
const bundle=join(root,'pc','service.hot.mjs');
export async function activate(service,location){
  const next=await import(location);
  if(next.hotVersion!==1||typeof next.Service?.prototype?.handle!=='function'||typeof next.Service.prototype.event!=='function')throw Error('不兼容的服务版本');
  if(service.lock.size||service.pending.size||service.live.size||service.following?.size)return false;
  const before=Object.getPrototypeOf(service);
  Object.setPrototypeOf(service,next.Service.prototype);
  try{
    const state=service.state(null);
    if(state.api!==22||!Array.isArray(state.pending)||!Array.isArray(state.active))throw Error('服务状态不兼容');
  }catch(error){Object.setPrototypeOf(service,before);throw error}
  service.update(true);return true;
}
export function installUpdates(service,dir){
  const marker=join(dir,'reload-service.json');
  let busy=false;
  const tick=async()=>{
    service.uploads.prune();
    if(busy||service.live.size||service.pending.size||service.lock.size)return;
    let request;
    try{request=JSON.parse(readFileSync(marker,'utf8'))}catch{return}
    if(request.pid!==process.pid||request.state!=='waiting')return;
    busy=true;
    try{
      if(hash(readFileSync(bundle))!==request.hash)throw Error('更新包已变化');
      if(!await activate(service,pathToFileURL(bundle).href+'?v='+request.hash))return;
      request.state='applied';
    }catch{request.state='failed'}finally{busy=false}
    writeFileSync(marker,JSON.stringify(request));
  };
  setInterval(()=>tick().catch(()=>{}),2500).unref();
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {build}=await import('esbuild');
  const {pid}=JSON.parse(readFileSync(join(priv,'shared-app-server.json'),'utf8'));
  await build({entryPoints:[join(root,'pc','service.js')],outfile:bundle,platform:'node',format:'esm',bundle:true,external:['./codex.js','./transport.js'],packages:'external'});
  const marker=join(priv,'reload-service.json');
  writeFileSync(marker,JSON.stringify({pid,state:'waiting',hash:hash(readFileSync(bundle))}));
  console.log('已提交更新，等待空闲。可在 reload-service.json 查看 applied / waiting / failed。');
}
