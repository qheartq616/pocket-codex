import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {root} from '../pc/codex.js';
import {Files} from '../pc/history.js';
import {webResource} from '../pc/browser.js';

test('read project HTML and local assets from its own directory',async()=>{
  const work=join(root,'Work');mkdirSync(work,{recursive:true});
  const cwd=mkdtempSync(join(work,'web-test-'));
  try{
    mkdirSync(join(cwd,'site'));writeFileSync(join(cwd,'site','首页.html'),'<script src="app.js"></script>');
    writeFileSync(join(cwd,'site','app.js'),'true');
    const files=new Files();
    const [page]=files.list({id:'demo',cwd,turns:[{items:[{type:'agentMessage',text:'[网页](site/首页.html)'}]}]});
    const request={file:page.id,thread:'demo',resource:'/app.js'};
    assert.equal((await webResource(files,{...request,resource:'/'+encodeURIComponent('首页.html')})).mime,'text/html');
    assert.equal(Buffer.from((await webResource(files,request)).bytes,'base64').toString(),'true');
    await assert.rejects(webResource(files,{...request,thread:'other'}));
    for(const resource of ['/../outside.js','/%2e%2e/other','//other.test','/config.toml'])await assert.rejects(webResource(files,{...request,resource}));
  }finally{rmSync(cwd,{recursive:true,force:true})}
});
test('loopback site preserves queries, never follows redirects',async()=>{
  const server=createServer((req,res)=>{
    if(req.url==='/external'){res.writeHead(302,{Location:'https://example.com/'});res.end();return}
    if(req.url==='/redirect'){res.writeHead(302,{Location:'/'});res.end();return}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(req.method+' '+req.url);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port,previous=process.env.POCKET_WEB_PORTS;
  try{
    process.env.POCKET_WEB_PORTS=String(port);
    const data=await webResource(null,{port,resource:'/path?q=1'});
    assert.equal(Buffer.from(data.bytes,'base64').toString(),'GET /path?q=1');
    await assert.rejects(webResource(null,{port,resource:'/redirect'}));
    assert.equal((await webResource(null,{port,resource:'/redirect',navigation:true})).mime,'text/html');
    await assert.rejects(webResource(null,{port,resource:'/external',navigation:true}));
    await assert.rejects(webResource(null,{port:6806,resource:'/'}));
  }finally{server.close();if(previous===undefined)delete process.env.POCKET_WEB_PORTS;else process.env.POCKET_WEB_PORTS=previous}
});

test('development server bound only to IPv6 loopback',async context=>{
  const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('local')});
  server.listen(0,'::1');
  try{await once(server,'listening')}catch(error){if(['EADDRNOTAVAIL','EAFNOSUPPORT'].includes(error.code))return context.skip('IPv6 unavailable');throw error}
  const port=server.address().port,previous=process.env.POCKET_WEB_PORTS;
  try{
    process.env.POCKET_WEB_PORTS=String(port);
    const data=await webResource(null,{port,resource:'/'});
    assert.equal(Buffer.from(data.bytes,'base64').toString(),'local');
  }finally{server.close();if(previous===undefined)delete process.env.POCKET_WEB_PORTS;else process.env.POCKET_WEB_PORTS=previous}
});
