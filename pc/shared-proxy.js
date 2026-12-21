import {randomBytes} from 'node:crypto';
import {writeFileSync,unlinkSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {once} from 'node:events';
import WebSocket,{WebSocketServer} from 'ws';
import {priv} from './codex.js';

export async function sharedProxy(rpc,service){
  const upstream=rpc.socket?.url, token=readFileSync(rpc.tokenFile,'utf8').trim();
  if(!/^ws:\/\/127\.0\.0\.1:\d+\/?$/.test(upstream)||!token)throw Error('共享 App Server 未就绪');
  const path='/'+randomBytes(32).toString('base64url');
  const server=new WebSocketServer({host:'127.0.0.1',port:0,path,verifyClient:({req})=>!req.headers.origin&&req.headers.host==='127.0.0.1:'+server.address().port,maxPayload:128*1024*1024,perMessageDeflate:false});
  await once(server,'listening');
  const url=`ws://127.0.0.1:${server.address().port}${path}`;
  const sessions=new Set();
  server.on('connection',client=>{
    console.error('shared proxy client connected');
    const target=new WebSocket(upstream,{headers:{Authorization:'Bearer '+token},handshakeTimeout:5000,maxPayload:128*1024*1024});
    let closed=false;
    const close=()=>{if(closed)return;closed=true;console.error('shared proxy client closed');sessions.delete(client);if(!sessions.size){service.desktop=false;service.update(true)}client.terminate();target.terminate()};
    sessions.add(client);for(const x of [client,target]){x.on('close',close);x.on('error',e=>{console.error('shared proxy socket error:',e.message);close()})}
    const pending=[];
    client.on('message',(d,b)=>{if(b)return close();const text=d.toString();if(target.readyState!==WebSocket.OPEN){if(pending.length>=16||text.length>262144)return close();pending.push(text);return}target.send(text)});
    target.once('open',()=>{service.desktop=true;service.update(true);for(const d of pending)if(client.readyState===WebSocket.OPEN)target.send(d);pending.length=0});
    target.on('message',(d,b)=>{if(b||client.readyState!==WebSocket.OPEN)return close();client.send(d.toString())});
  });
  writeFileSync(join(priv,'shared-app-server.json'),JSON.stringify({url,path,pid:process.pid}),{mode:0o600});
  return {url,close(){for(const c of sessions)c.terminate();server.close();try{unlinkSync(join(priv,'shared-app-server.json'))}catch{}}};
}
