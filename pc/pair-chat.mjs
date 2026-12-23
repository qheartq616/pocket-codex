import {priv} from './codex.js';
import {randomUUID} from 'node:crypto';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {connect} from 'node:net';
import {watch,readFileSync,writeFileSync,unlinkSync,statSync} from 'node:fs';
import {spawn} from 'node:child_process';
const here=dirname(fileURLToPath(import.meta.url));
export async function ensureFront(){
  const up=await new Promise(resolve=>{const s=connect(6806,'127.0.0.1'); const done=v=>{s.destroy();resolve(v)};s.once('connect',()=>done(true));s.once('error',()=>done(false));s.setTimeout(1500,()=>done(false))});
  if(up)return;
  const front=spawn(process.execPath,[join(here,'pocket-front.mjs')],{cwd:dirname(here),windowsHide:true,stdio:'ignore'});
  await new Promise((ok,fail)=>{front.once('spawn',ok);front.once('error',fail)});front.unref();
}
export function requestInline(dir,timeout=35000){
  const id=randomUUID(),file=join(dir,`inline-${id}.request`),png=join(dir,`inline-${id}.png`);
  return new Promise((resolve,reject)=>{
    let watcher,timer,finished=false;
    function finish(ok){if(finished)return;finished=true;clearTimeout(timer);watcher?.close();try{unlinkSync(file)}catch{}if(ok)resolve(png);else reject(new Error('offline'))}
    function check(){try{const s=readFileSync(file,'utf8');if(s==='ready'&&statSync(png).size>0)finish(true);else if(s==='error')finish(false)}catch{}}
    try{writeFileSync(file,'open',{flag:'wx',mode:0o600});watcher=watch(file,check);watcher.on('error',()=>finish(false));timer=setTimeout(()=>finish(false),timeout);check()}catch{finish(false)}
  });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    await ensureFront();
    const file=await requestInline(priv);
    console.log(`![PocketCodex 手机配对二维码](${file.replaceAll('\\','/')})`);
  }catch{console.error('Pocket 后台或公网通道未就绪，未返回二维码。');process.exitCode=1}
}
