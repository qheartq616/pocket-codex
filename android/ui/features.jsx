import React,{useEffect,useState} from 'react';
import {Button,Dialog,List,TextArea,ActionSheet,Switch,DotLoading} from 'antd-mobile';
import {invoke,size} from './native';
import {notify,showError} from './panels';

export const modes={'on-request':'按需审批',never:'无需审批',untrusted:'非受信操作需审批','on-failure':'失败时审批',custom:'自定义审批'};
export const sandboxName=value=>({dangerFullAccess:'完全访问',workspaceWrite:'工作区写入',readOnly:'只读',externalSandbox:'外部沙箱'})[value]||'跟随电脑';
export function ApprovalMode({settings,thread,creating,update,refresh}){
  const [saving,setSaving]=useState(false);
  async function change(approval){
    if(!approval||saving||approval===settings?.approval)return;
    if(approval==='never'&&!await Dialog.confirm({title:'无需审批？',content:'当前会话将不再请求操作确认。',confirmText:'确认',cancelText:'取消'}))return;
    if(creating){update({approval});return}
    setSaving(true);
    try{await invoke('permission',{thread,approval});refresh();notify('已更新会话审批方式')}catch(error){showError(error)}finally{setSaving(false)}
  }
  return <List mode="card" header={'会话权限 · '+sandboxName(settings?.sandbox)}>
    <List.Item description="变更同步到电脑上的同一会话，已发出的审批仍需处理。" extra={saving?<DotLoading/>:modes[settings?.approval]||'跟随电脑'} onClick={()=>ActionSheet.show({cancelText:'取消',actions:['on-request','untrusted'].map(key=>({key,text:modes[key]})),onAction:action=>change(action.key),closeOnAction:true})}>审批方式</List.Item>
  </List>;
}
function promptText(title,initial,limit,save){
  let value=initial;
  Dialog.confirm({title,content:<TextArea autoSize={{minRows:2,maxRows:8}} defaultValue={initial} maxLength={limit} onChange={next=>value=next}/>,confirmText:'保存',cancelText:'取消',onConfirm:async()=>{
    if(!value.trim()){notify('内容不能为空');return}
    try{await save(value.trim())}catch(error){showError(error)}
  }});
}
export function Manage({info,enter,refresh,pinned,togglePin,rename,close}){
  async function title(name){
    const result=await invoke(name?'rename':'retitle',{thread:info.id,name});
    rename(result.name);refresh();close();
  }
  return <List mode="card" header="会话管理">
    <List.Item onClick={()=>promptText('重命名',info.name,88,title)}>重命名</List.Item>
    <List.Item onClick={async()=>{if(await Dialog.confirm({title:'按对话内容重新生成标题？',confirmText:'生成',cancelText:'取消'}))try{await title()}catch(error){showError(error)}}}>重新生成标题</List.Item>
    <List.Item extra={<Switch checked={pinned} onChange={togglePin}/>}>在这台手机置顶</List.Item>
    <List.Item onClick={async()=>{if(!await Dialog.confirm({title:'从当前会话创建分支？',content:'原会话保留，新分支独立继续。',confirmText:'创建',cancelText:'取消'}))return;
      try{const result=await invoke('fork',{thread:info.id});enter(result.info)}catch(error){showError(error)}}}>创建分支</List.Item>
  </List>;
}
export function Queue({entries,thread,refresh}){
  if(!entries?.length)return null;
  return <div className="queue">{entries.map((item,index)=>{
    const save=async(op,text)=>{await invoke(op,{thread,entry:item.id,original:item.text,text});refresh()};
    return <div className="queued" key={item.id}><span>{index+1}. {item.text||'附件'}{item.attachments>0?' · 附件 '+item.attachments:''}</span>
      {!!item.text&&item.editable!==false&&<button onClick={()=>promptText('编辑排队消息',item.text,24000,text=>save('editQueue',text))}>编辑</button>}
      <button onClick={async()=>{if(await Dialog.confirm({title:'取消这条排队消息？',confirmText:'取消排队',cancelText:'保留'}))try{await save('cancelQueue')}catch(error){showError(error)}}}>取消</button></div>
  })}</div>;
}
export function SearchResults({search,scope,rows,render}){
  const [hits,setHits]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const term=search.trim();
  useEffect(()=>{
    setHits([]);setError('');setBusy(false);if(!term)return;
    let alive=true;
    setBusy(true);
    const timer=setTimeout(async()=>{
      try{
        let next;
        do{
          const page=await invoke('search',{term,archived:scope==='archived',cursor:next});
          if(!alive)return;
          if(!Array.isArray(page.hits))throw Error('正文检索不可用');
          setHits(old=>[...old,...page.hits]);if(next===page.cursor)break;next=page.cursor;
        }while(next);
      }catch(error){if(alive)setError('正文检索不可用，当前仅匹配标题和目录')}
      finally{if(alive)setBusy(false)}
    },350);
    return()=>{alive=false;clearTimeout(timer)};
  },[term,scope]);
  const snippets=new Map(hits.map(hit=>[hit.id,hit.snippet]));
  const filtered=rows.filter(row=>snippets.has(row.id)||(row.name+' '+row.cwd).toLowerCase().includes(term.toLowerCase())).map(row=>({...row,snippet:snippets.get(row.id)}));
  return <>{busy&&<div className="foot">正在搜索正文 <DotLoading/></div>}{error&&<div className="foot">{error}</div>}{render(filtered)}<div className="foot">{filtered.length} 个会话</div></>;
}
export function Attachments({items,remove}){
  return items.length?<div className="uploads">{items.map(item=><button key={item.upload} onClick={()=>remove(item)}>{item.thumb&&<img src={item.thumb} alt=""/>}{item.name} · {size(item.size)} ×</button>)}</div>:null;
}
export function addMenu(pick){
  ActionSheet.show({cancelText:'取消',closeOnAction:true,actions:[{key:'image',text:'从相册选择'},{key:'camera',text:'拍照'},{key:'file',text:'选择文件'}],onAction:action=>pick(action.key)});
}
