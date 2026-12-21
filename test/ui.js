import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
const html=()=>readFileSync('.tools/assets/index.html','utf8').replace('<script src="app.js">','<script src="fixture.js"></script><script src="app.js">');
const server=createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost');
  if(p.pathname==='/'){
    res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<title>Pocket Preview</title><style>body{background:#e9edf1;display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;margin:6px}iframe{border:0;background:white;border-radius:14px;max-width:100%;height:760px}</style>'+['list','thread','pair'].map((s,i)=>`<iframe src="/index.html?state=${s}" width="${[360,390,360][i]}" title="${s}"></iframe>`).join(''));return;
  }
  if(p.pathname==='/index.html'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html());return;}
  if(p.pathname==='/fixture.js'){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(readFileSync('test/fixture.js'));return;}
  if(['/app.css','/app.js'].includes(p.pathname)){res.setHeader('Content-Type',p.pathname.endsWith('js')?'application/javascript':'text/css');res.end(readFileSync('.tools/assets'+p.pathname));return;}
  res.writeHead(404);res.end();
});server.listen(0,'127.0.0.1');await once(server,'listening');console.log('Pocket preview',server.address().port);
