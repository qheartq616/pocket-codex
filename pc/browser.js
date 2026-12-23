import path from 'node:path';
import fs from 'node:fs';
import {fail} from './transport.js';

const types=new Map(Object.entries({html:'text/html',htm:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',json:'application/json',png:'image/png',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml',jpg:'image/jpeg',jpeg:'image/jpeg',ico:'image/x-icon',avif:'image/avif',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',wasm:'application/wasm'}));
const limit=6*1024*1024;
export function previewPorts(){
  const ports=process.env.POCKET_WEB_PORTS??'3000,3001,4000,4173,4200,5000,5173,5174,5500,8000,8080,8081,8888,9000';
  return ports.split(',').map(Number).filter(port=>Number.isInteger(port)&&port>=1024&&port<=65535&&![6806,6807,42761,42762].includes(port));
}
function result(mime,bytes){
  if(bytes.length>limit)fail('单个网页资源超过 6 MiB');
  return {mime,bytes:bytes.toString('base64')};
}
export async function webResource(files,request){
  const {thread,file,port,resource}=request;
  if(typeof resource!=='string'||resource.length>4096||!/^\/(?!\/)/.test(resource)||/[\\#\x00-\x1f]/.test(resource))fail('网页路径无效');
  const pathname=decodeURIComponent(resource.split('?')[0]);
  if(/[\\:\x00-\x1f]/.test(pathname)||pathname.includes('//')||pathname.split('/').some(part=>part==='..'||part==='.'||part==='.git'||part==='.env'))fail('网页路径无效');
  if(file){
    const entry=files.map.get(file);
    if(!entry||entry.thread!==thread||entry.generated||!/\.html?$/i.test(entry.name))fail('请重新打开会话中的 HTML 文件');
    const base=path.dirname(entry.full);
    const candidate=path.resolve(base,'.'+pathname);
    const resourceFile=files.resolve(entry.cwd,encodeURIComponent(candidate));
    if(!resourceFile||!resourceFile.full.startsWith(base+path.sep))fail('找不到同目录网页资源');
    const mime=types.get(path.extname(candidate).slice(1).toLowerCase());
    if(!mime||resourceFile.size>limit)fail('文件类型不支持或超过 6 MiB');
    const handle=await fs.promises.open(resourceFile.full,'r');
    try{
      const stat=await handle.stat();
      if(stat.ino!==resourceFile.ino||stat.nlink!==1||stat.size!==resourceFile.size)fail('文件已变化，请刷新');
      return result(mime,await handle.readFile());
    }finally{await handle.close()}
  }
  if(!previewPorts().includes(port))fail('该端口未启用网页预览，请在电脑配置 POCKET_WEB_PORTS');
  const origin='http://127.0.0.1:'+port;
  let url=new URL(resource,origin);
  if(url.origin!==origin)fail('仅支持电脑本机项目');
  const options={redirect:'manual',signal:AbortSignal.timeout(12000)};
  let response;
  for(let redirects=0;redirects<=4;redirects++){
    try{response=await fetch(url,options)}catch(error){
      if(error.cause?.code!=='ECONNREFUSED')fail('无法连接电脑上的开发服务');
      url.hostname='[::1]';
      response=await fetch(url,options).catch(()=>fail('无法连接电脑上的开发服务'));
    }
    if(!request.navigation||![301,302,303,307,308].includes(response.status))break;
    await response.body?.cancel();
    const location=response.headers.get('location');if(!location)fail('开发服务重定向缺少位置');
    const next=new URL(location,url);
    if(redirects===4||next.origin!==url.origin||next.username||next.password||decodeURIComponent(next.pathname).split('/').some(part=>part==='.git'||part==='.env'))fail('仅允许同源开发页面跳转');
    url=next;
  }
  const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if(!response.ok||!mime||Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();fail('开发服务响应 '+response.status+'，请检查地址或资源大小');
  }
  const pieces=[];let size=0;
  for await(const piece of response.body||[]){
    size+=piece.length;if(size>limit)fail('单个网页资源超过 6 MiB');pieces.push(piece);
  }
  return result(mime,Buffer.concat(pieces));
}
