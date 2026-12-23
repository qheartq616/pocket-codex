import {randomBytes} from 'node:crypto';
import {writeFileSync,unlinkSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {once} from 'node:events';
import WebSocket,{WebSocketServer} from 'ws';
import {priv} from './codex.js';

export async function sharedProxy(rpc){
  const upstream=rpc.socket?.url, token=readFileSync(rpc.tokenFile,'utf8').trim();
  if(!/^ws:\/\/127\.0\.0\.1:\d+\/?$/.test(upstream)||!token)throw Error('共享 App Server 未就绪');
  const keyFile=join(priv,'shared-proxy.key');
  let key='';
  try{key=readFileSync(keyFile,'utf8').trim()}catch{}
  if(!/^[A-Za-z0-9_-]{43}$/.test(key)){key=randomBytes(32).toString('base64url');writeFileSync(keyFile,key,{mode:0o600})}
  const path='/'+key;
  const server=new WebSocketServer({host:'127.0.0.1',port:6807,path,maxPayload:128*1024*1024,perMessageDeflate:false});
  await once(server,'listening');
  const url=`ws://127.0.0.1:6806${path}`;
  const internal=`ws://127.0.0.1:6807${path}`;
  const sessions=new Set(),desktops=new Set();
  const broadcast=()=>rpc.emit('desktop',desktops.size>0);
  server.on('connection',client=>{
    console.error('shared proxy client connected');
    const target=new WebSocket(upstream,{headers:{Authorization:'Bearer '+token},handshakeTimeout:5000,maxPayload:128*1024*1024});
    let closed=false;
    const close=()=>{if(closed)return;closed=true;console.error('shared proxy client closed');sessions.delete(client);if(desktops.delete(client))broadcast();client.terminate();target.terminate()};
    sessions.add(client);for(const x of [client,target]){x.on('close',close);x.on('error',e=>{console.error('shared proxy socket error:',e.message);close()})}
    const pending=[];let probe=false,identified=false;
    client.on('message',(d,b)=>{if(b)return close();const text=d.toString();
      if(!identified){try{const init=JSON.parse(text);if(init.method==='initialize'){identified=true;probe=init.params?.clientInfo?.name==='pocket_readiness'}}catch{}}if(target.readyState!==WebSocket.OPEN){pending.push(text);return}target.send(text)});
    target.once('open',()=>{for(const d of pending)if(client.readyState===WebSocket.OPEN)target.send(d);pending.length=0});
    target.on('message',(d,b)=>{if(b||client.readyState!==WebSocket.OPEN)return close();if(identified&&!probe&&!desktops.has(client)){desktops.add(client);broadcast()}client.send(d.toString())});
  });
  writeFileSync(join(priv,'shared-app-server.json'),JSON.stringify({url,internal,path,pid:process.pid}),{mode:0o600});
  return {url,close(){for(const c of sessions)c.terminate();server.close();try{unlinkSync(join(priv,'shared-app-server.json'))}catch{}}};
}
