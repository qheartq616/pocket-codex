import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fail} from './transport.js';
import {project} from './history.js';

export const fileLimit=100*1024*1024;
const stagingLimit=2*fileLimit;
export class Uploads {
  entries=new Map();
  clear(){this.entries.clear()}
  prune(){for(const [id,file] of this.entries)if(file.until<Date.now())this.entries.delete(id)}
  resume({fingerprint}){
    this.prune();
    if(!/^[a-f0-9]{64}$/.test(fingerprint))fail('文件标识无效');
    for(const [upload,file] of this.entries){
      if(file.fingerprint!==fingerprint||file.done)continue;
      let offset=0;
      for(const chunk of file.parts){if(!chunk||chunk.length!==98304)break;offset+=chunk.length}
      return {upload,offset};
    }
    return {offset:0};
  }
  append({upload,name,offset,bytes,end,parallel=false,fingerprint}){
    this.prune();
    if(typeof bytes!=='string')fail('附件内容无效');
    const chunk=Buffer.from(bytes,'base64url');
    if(!chunk.length||chunk.length>98304||chunk.toString('base64url')!==bytes&&chunk.toString('base64')!==bytes)fail('附件分块无效');
    if(!upload){
      if(offset!==0)fail('附件起始位置错误');
      if(this.entries.size>=16)fail('暂存附件过多，请移除后重试');
      if(fingerprint&&parallel){
        const existing=this.resume({fingerprint});
        if(existing.upload)return this.append({upload:existing.upload,name,offset,bytes,end,parallel,fingerprint});
      }
      upload=randomUUID();
      const safe=String(name||'file').replace(/[^\p{L}\p{N}._ -]/gu,'_').slice(-96).replace(/[. ]+$/,'');
      this.entries.set(upload,{name:safe||'file',fingerprint,parts:[],parallel:parallel===true,size:0,until:Date.now()+1800000});
    }
    const file=this.entries.get(upload);
    if(!file||file.parallel!==undefined&&file.parallel!==parallel)fail('附件已失效，请重新选择');
    const index=offset/98304;
    if(file.parallel){
      if(!Number.isInteger(index)||index<0||offset+chunk.length>fileLimit||(!end&&chunk.length!==98304))fail('附件分块位置错误');
      if(file.parts[index]){
        if(!file.parts[index].equals(chunk)||!!end!==(file.last===index))fail('附件分块不一致');
        return {upload,name:file.name,size:file.size,parallel:true,done:file.done};
      }
      if(file.done||index>file.last||end&&(file.last!==undefined||file.parts.length>index+1))fail('附件结束位置错误');
      if(end)file.last=index;
    }else if(file.done||file.size!==offset)fail('附件已失效，请重新选择');
    if(file.size+chunk.length>fileLimit){this.entries.delete(upload);fail('单个附件不能超过 100 MB')}
    if([...this.entries.values()].reduce((sum,item)=>sum+item.size,chunk.length)>stagingLimit){this.entries.delete(upload);fail('暂存附件合计不能超过 200 MB')}
    file.until=Date.now()+1800000;
    file.size+=chunk.length;
    if(file.parallel){
      file.parts[index]=chunk;
      file.done=file.last!==undefined&&file.size===file.last*98304+file.parts[file.last].length;
    }else{file.parts.push(chunk);file.done=!!end}
    return {upload,name:file.name,size:file.size,parallel:!!file.parallel,done:file.done};
  }
  resolve(ids){
    this.prune();
    if(!Array.isArray(ids)||ids.length>6)fail('一次最多发送 6 个附件');
    return ids.map(id=>{const file=this.entries.get(id);if(!file?.done)fail('附件未完成或已过期，请重新选择');return file});
  }
  attach(input,ids,cwd){
    if(!ids?.length)return;
    const files=this.resolve(ids),base=project(cwd);
    if(!base)fail('项目目录不可用');
    const dir=fs.mkdtempSync(path.join(base,'Pocket-'));
    for(const [index,file] of files.entries()){
      const target=path.join(dir,(index+1)+'-'+file.name);
      const descriptor=fs.openSync(target,'wx');
      try{for(const part of file.parts)fs.writeFileSync(descriptor,part)}finally{fs.closeSync(descriptor)}
      if(/\.(png|jpe?g|gif|webp)$/i.test(file.name))input.push({type:'localImage',path:target});
      else input.push({type:'text',text:'[手机附件] '+target,text_elements:[]});
    }
  }
}
