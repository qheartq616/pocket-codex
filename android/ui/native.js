const jobs=new Map();let seq=0;
window.onPocket=(id,error,result)=>{
  const task=jobs.get(id);if(!task)return;jobs.delete(id);
  if(error){task.reject(Error(error));return;}
  try{task.resolve(JSON.parse(result));}catch{task.reject(Error('返回数据不完整，请刷新'));}
};
export function invoke(op,params={}){
  return new Promise((resolve,reject)=>{
    if(!window.PocketNative){reject(Error('请在 Pocket 安卓应用中打开'));return;}
    const id=String(++seq);jobs.set(id,{resolve,reject});
    window.PocketNative.call(id,JSON.stringify({...params,op}));
  });
}
export const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const basename=p=>p?.split(/[\\/]/).filter(Boolean).pop()||'本机';
export const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.ceil(n/1024)+' KB':n+' B';
export const when=s=>{if(!s)return '';const t=new Date(s*1000);return t.toDateString()===new Date().toDateString()?t.toTimeString().slice(0,5):(t.getFullYear()===new Date().getFullYear()?'':t.getFullYear()+'/')+(t.getMonth()+1)+'/'+t.getDate();};
export async function preview(thread,f){
  const fmt=f.name.split('.').pop().toLowerCase();const image={png:'png',jpg:'jpeg',jpeg:'jpeg',webp:'webp',gif:'gif'}[fmt];
  if(!image&&!/^(txt|log|md|markdown|html?|xml|css|scss|sql|diff|patch|csv|tsv|toml|ya?ml|json|java|kt|swift|go|rs|c|h|cpp|vue|tsx?|jsx?|mjs|py|sh|gradle|dart|ps1|cs|properties)$/i.test(fmt))return null;
  if(image&&f.size>6000000)return null;
  let off=0,s='';do{const r=await invoke('chunk',{thread,file:f.id,offset:off});s+=r.bytes;off=r.next;}while(image&&off<f.size);
  if(image)return {image:'data:image/'+image+';base64,'+s};
  const text=new TextDecoder().decode(Uint8Array.from(atob(s),x=>x.charCodeAt(0)));
  return {text:text.slice(0,90000),cut:off<f.size||text.length>90000,md:['md','markdown'].includes(fmt)};
}
