const jobs=new Map();let seq=0;
window.onPocket=(id,error,result)=>{
  const task=jobs.get(id);if(!task)return;jobs.delete(id);
  if(['pick','save'].includes(task.op)){
    try{
      const data=result?JSON.parse(result):{};
      const rows=JSON.parse(localStorage.getItem('transfers')||'[]');
      for(const file of data.items||[task.params])rows.unshift({time:Date.now(),name:file.name||(task.op==='pick'?'上传':'下载'),size:file.size,status:error?(error.includes('取消')?'已取消':'失败'):task.op==='pick'?'已上传':'已下载'});
      if(data.error)rows.unshift({time:Date.now(),name:'上传未完成',status:data.error});
      localStorage.setItem('transfers',JSON.stringify(rows.slice(0,40)));
    }catch{}
  }
  if(error){task.reject(Error(error));return;}
  try{task.resolve(JSON.parse(result));}catch{task.reject(Error('返回数据不完整，请刷新'));}
};
window.pocketProgress=(id,sent,total)=>{
  const task=jobs.get(id);if(!task)return;
  const now=performance.now();
  if(!task.start||sent===0||sent<task.last||task.last===0&&sent>98304&&task.op==='pick'){task.start=now;task.baseline=sent}
  task.last=sent;
  const speed=(sent-task.baseline)*1000/Math.max(1,now-task.start);
  task.progress?.({id,sent,total,speed,eta:speed>0&&total>sent?Math.ceil((total-sent)/speed):0});
};
export function invoke(op,params={},progress){
  return new Promise((resolve,reject)=>{
    if(!window.PocketNative){reject(Error('请在 Pocket 安卓应用中打开'));return;}
    const id=String(++seq);jobs.set(id,{resolve,reject,progress,op,params});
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
