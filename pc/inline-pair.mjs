import {watch, readdirSync, lstatSync, readFileSync, writeFileSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import QRCode from 'qrcode';
const pattern=/^inline-([a-f0-9-]{36})\.request$/;
function remove(path){try{unlinkSync(path)}catch{}}
// Only accept fixed commands from the existing user-private Pocket directory.
// A request cannot choose the output directory or supply a pairing secret.
export function listenInline(dir,pair,online){
  let busy=false,current,expiry;
  function clear(){clearTimeout(expiry);if(current)remove(current);current=null}
  for(const name of readdirSync(dir))if(/^inline-[a-f0-9-]{36}\.png$/.test(name))remove(join(dir,name));
  async function handle(name){
    const match=pattern.exec(name);if(!match)return;
    const file=join(dir,name),image=join(dir,`inline-${match[1]}.png`);
    function pending(){try{const st=lstatSync(file);return st.isFile()&&st.nlink===1&&st.size===4&&Date.now()-st.mtimeMs<35000&&readFileSync(file,'utf8')==='open'}catch{return false}}
    if(busy||!pending())return;
    busy=true;
    try{
      if(!online())return;
      clear();
      const png=await QRCode.toBuffer(pair.ticket(),{width:420,margin:4,errorCorrectionLevel:'H'});
      if(!pending()||!pair.temp)return;
      writeFileSync(image,png,{flag:'wx',mode:0o600});current=image;
      expiry=setTimeout(clear,Math.max(1,pair.until-Date.now())).unref();
      writeFileSync(file,'ready',{flag:'r+'});
    }catch{clear();try{if(pending())writeFileSync(file,'error',{flag:'r+'})}catch{}}
    finally{busy=false}
  }
  const watcher=watch(dir,(_,name)=>{if(name)void handle(name)});
  watcher.on('error',()=>console.warn('Pocket inline watcher unavailable'));
  // Retry pending requests across a cold start or delayed tunnel connection.
  const tick=setInterval(()=>{try{for(const n of readdirSync(dir))if(pattern.test(n))void handle(n)}catch{}},1000).unref();
  return {clear,close(){watcher.close();clearInterval(tick);clear()}};
}
