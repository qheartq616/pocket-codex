import http from 'node:http';
import {randomBytes, createCipheriv, createDecipheriv} from 'node:crypto';
import {readFileSync, writeFileSync, renameSync, existsSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';

export const route = '/pocket-codex/v1';
export const endpoint = (process.env.POCKET_RELAY_ORIGIN||'https://relay.example.invalid') + route;
const enc = b => b.toString('base64url');
export function seal(key, aad, msg) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  return enc(Buffer.concat([iv, c.update(JSON.stringify(msg), 'utf8'), c.final(), c.getAuthTag()]));
}
export function open(key, aad, text) {
  const buf = Buffer.from(text, 'base64url');
  if (buf.length < 30 || enc(buf) !== text) throw Error('invalid packet');
  const c = createDecipheriv('aes-256-gcm', key, buf.subarray(0,12));
  c.setAAD(Buffer.from(aad)); c.setAuthTag(buf.subarray(-16));
  return JSON.parse(Buffer.concat([c.update(buf.subarray(12,-16)),c.final()]).toString());
}
export class Pairing {
  constructor(dir, onChange=()=>{}) {
    this.file = dir && join(dir,'phone.key'); this.onChange = onChange;
    this.device = this.file && existsSync(this.file) ? readFileSync(this.file) : null;
    if (this.device && this.device.length !== 32) throw Error('配对文件损坏，请在电脑上重置配对');
    this.seen = new Map(); this.epoch = enc(randomBytes(16));
  }
  ticket() {
    this.temp = randomBytes(32); this.until = Date.now()+300000;
    return 'PCX1:' + enc(this.temp);
  }
  revoke() {
    if (this.file && existsSync(this.file)) unlinkSync(this.file);
    this.device=this.temp=null; this.epoch=enc(randomBytes(16)); this.onChange(false);
  }
  async accept(wire, dispatch) {
    const [mode, body, ...rest] = wire.split('.');
    const pair=mode==='P', key=pair && this.until>Date.now()?this.temp:mode==='D'?this.device:null;
    if (!key || rest.length || !body) throw Error('auth');
    const req=open(key, 'pocket/1/'+mode,body), {id,time,op}=req;
    if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||!Number.isSafeInteger(time)||Math.abs(time-Date.now())>120000) throw Error('time');
    for (const [k,v] of this.seen) { if(v>Date.now())break; this.seen.delete(k); }
    if(this.seen.has(id)||this.seen.size>5000) throw Error('replay');
    this.seen.set(id,Date.now()+250000);
    const reply = data=>seal(key,'pocket/1/reply/'+id,data);
    if(pair){
      if(op!=='pair'||typeof req.device!=='string'||!/^[\w-]{43}$/.test(req.device)) throw Error('pair');
      const next=Buffer.from(req.device,'base64url');
      if(next.length!==32) throw Error('key');
      if(this.file){writeFileSync(this.file+'.new',next,{mode:0o600});renameSync(this.file+'.new',this.file);}
      this.device=next; this.temp=null; this.epoch=enc(randomBytes(16)); this.onChange(true);
      return reply({ok:true,epoch:this.epoch});
    }
    if(op==='hello')return reply({ok:true,epoch:this.epoch});
    if(req.epoch!==this.epoch)return reply({ok:false,code:'epoch',error:'电脑端已重启，请刷新后重试'});
    try {
      const data=await dispatch(req);
      if(key!==this.device)throw Error('设备已解绑');
      return reply({ok:true,data});
    } catch(e){return reply({ok:false,error:e.publicMessage||'操作失败，请检查电脑端状态'});}
  }
}
export function serve(pairing, dispatch){
  let active=0;
  const server=http.createServer(async(req,res)=>{
    const end=(n,body='')=>{res.writeHead(n,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});res.end(body);};
    if(req.method!=='POST'||req.url!==route||req.headers.origin||req.headers['content-type']!=='application/octet-stream')return end(404);
    if(active>=24)return end(429);
    active++;
    try {
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>196608)return end(413);chunks.push(chunk);}
      end(200,await pairing.accept(Buffer.concat(chunks).toString(),dispatch));
    }catch{if(!res.headersSent)end(403);}finally{active--;}
  });
  server.requestTimeout=20000;server.headersTimeout=10000;
  return server;
}
export function fail(message){throw Object.assign(Error(message),{publicMessage:message});}
