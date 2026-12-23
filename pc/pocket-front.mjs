import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {appendFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {connect} from 'node:net';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import WebSocket,{WebSocketServer} from 'ws';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const priv=process.env.POCKET_PRIV||join(root,'.private');
const frontPort=Number(process.env.POCKET_FRONT_PORT)||6806;
const internalPort=Number(process.env.POCKET_INTERNAL_PORT)||6807;
const noStart=process.env.POCKET_FRONT_NO_START==='1';
mkdirSync(priv,{recursive:true});
const log=m=>appendFileSync(join(priv,'pocket-front.log'),`${new Date().toLocaleString()} ${m}\n`);
const keyFile=join(priv,'shared-proxy.key');
let key='';
try{key=readFileSync(keyFile,'utf8').trim()}catch{}
if(!/^[A-Za-z0-9_-]{43}$/.test(key)){key=randomBytes(32).toString('base64url');writeFileSync(keyFile,key,{mode:0o600})}
const path='/'+key;
const entry=join(root,'pc','start.js');
let lastLaunch=0;
function reachable(port){
  return new Promise(resolve=>{
    const s=connect({host:'127.0.0.1',port},()=>{s.destroy();resolve(true)});
    s.on('error',()=>resolve(false));
    s.setTimeout(500,()=>{s.destroy();resolve(false)});
  });
}
function startPocket(){
  if(noStart)return;
  const now=Date.now();
  if(now-lastLaunch<12000)return;
  lastLaunch=now;
  log('starting Pocket');
  // Run the companion directly, with no console or command interpreter.
  const child=spawn(process.execPath,[entry],{cwd:root,stdio:'ignore',windowsHide:true});
  child.on('error',e=>log('start Pocket error '+e.message));
  child.unref();
}
async function waitPocket(ms=60000){
  const end=Date.now()+ms;
  while(Date.now()<end){
    if(await reachable(internalPort))return true;
    startPocket();
    await new Promise(r=>setTimeout(r,300));
  }
  return false;
}
const wss=new WebSocketServer({host:'127.0.0.1',port:frontPort,path,maxPayload:128*1024*1024,perMessageDeflate:false});
// Only the process owning the listener may start a companion.
wss.on('error',e=>{log('front '+e.code);process.exit(e.code==='EADDRINUSE'?0:1)});
wss.once('listening',async()=>{
  log('front listening '+frontPort);
  for(;;){
    if(!(await reachable(internalPort)))startPocket();
    await new Promise(r=>setTimeout(r,1500));
  }
});
wss.on('connection',client=>{
  log('client connected');
  const state={client,target:null,pending:[],closed:false};
  const close=()=>{if(state.closed)return;state.closed=true;try{client.terminate()}catch{};try{state.target?.terminate()}catch{}};
  client.on('close',close);
  client.on('error',()=>close());
  client.on('message',(d,b)=>{
    if(state.closed)return;
    if(b)return close();
    const text=d.toString();
    if(state.target&&state.target.readyState===WebSocket.OPEN)state.target.send(text);
    else state.pending.push(text);
  });
  (async()=>{
    // Retry only before forwarding any RPC. Never replay a live session.
    const deadline=Date.now()+30000;
    while(!state.closed && Date.now()<deadline){
      if(!(await waitPocket(deadline-Date.now())) || state.closed)break;
      const target=new WebSocket(`ws://127.0.0.1:${internalPort}${path}`,{handshakeTimeout:Math.max(1,Math.min(4000,deadline-Date.now())),maxPayload:128*1024*1024});
      state.target=target;
      const opened=await new Promise(resolve=>{
        let live=false;
        target.on('error',()=>{if(live)close();else resolve(false)});
        target.once('close',()=>{if(live)close();else resolve(false)});
        target.once('open',()=>{
          if(state.closed || client.readyState!==WebSocket.OPEN){target.terminate();return resolve(false)}
          live=true;
          target.on('message',(d,b)=>{if(b||client.readyState!==WebSocket.OPEN)return close();client.send(d.toString())});
          for(const m of state.pending)target.send(m);
          state.pending.length=0;
          log('upstream open');resolve(true);
        });
      });
      if(opened || state.closed)return;
      target.terminate();state.target=null;
      log('upstream handshake failed; retrying');
      await new Promise(r=>setTimeout(r,350));
    }
    if(!state.closed){log('Pocket handshake deadline exceeded');close()}
  })();
});
