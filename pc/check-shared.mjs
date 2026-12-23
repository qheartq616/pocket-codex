import WebSocket from 'ws';
// Input via stdin, never put the private endpoint in command arguments or logs.
let url='';
for await (const chunk of process.stdin) url+=chunk;
url=url.trim();
if(!/^ws:\/\/127\.0\.0\.1:6806\/[\w-]{43}$/.test(url)) process.exit(2);
const ws=new WebSocket(url,{handshakeTimeout:2500});
const deadline=setTimeout(()=>finish(1),10000);
function finish(code){clearTimeout(deadline);ws.terminate();process.exit(code)}
const send=(method,params,id)=>ws.send(JSON.stringify({method,params,id}));
ws.on('error',()=>finish(1));
ws.on('close',()=>finish(1));
ws.on('open',()=>send('initialize',{clientInfo:{name:'pocket_readiness',version:'1'}},1));
ws.on('message',raw=>{
  let r;try{r=JSON.parse(raw.toString())}catch{return finish(1)}
  if(r.id===1){
    if(!r.result)return finish(1);
    send('initialized',{});
    send('thread/list',{limit:1},2);
  }else if(r.id===2)finish(Array.isArray(r.result?.data)?0:1);
});
