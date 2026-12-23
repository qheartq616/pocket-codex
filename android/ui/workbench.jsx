import React,{useEffect,useRef,useState} from 'react';
import {ActionSheet,Button,Dialog,List,ProgressBar,SearchBar,Selector,Switch} from 'antd-mobile';
import {invoke,size} from './native';
import {Sheet,showError,notify} from './panels';

export const haptic=()=>{if(localStorage.getItem('vibration')!=='off')invoke('haptic').catch(()=>{})};
const copy=text=>invoke('copy',{text}).then(()=>notify('已复制')).catch(showError);
export function contextText(usage){
  if(!Number.isFinite(usage?.used))return '上下文未报告';
  return usage.limit?'上下文 '+(100*usage.used/usage.limit).toFixed(1)+'%':usage.used.toLocaleString()+' tokens';
}
export function ConsoleBlock({text='',language='text',command=false,commandText}){
  const [full,setFull]=useState(false);
  useEffect(()=>{if(full){window.closeCode=()=>setFull(false);return()=>{delete window.closeCode}}},[full]);
  const [head,...rest]=text.split('\n\n输出\n');
  const code=head.replace(/^命令\n/,'').split('\n目录  ')[0];
  const pieces=command||text.length>48000?[text]:text.split(/(\/\/[^\n]*|#[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:function|return|class|const|let|var|def|from|import|export|async|await|if|else|for|while|try|catch|true|false|null|public|private|void|new|SELECT|WHERE|INSERT|UPDATE|FROM)\b|\b\d+(?:\.\d+)?\b)/g);
  const body=<div className="terminal"><div className="code-actions"><span>{command?'CMD':language}</span><button onClick={()=>copy(command?commandText||code:text)}>{command?'复制命令':'复制'}</button>{command&&rest.length>0&&<button onClick={()=>copy(rest.join('\n\n输出\n'))}>复制输出</button>}<button onClick={()=>setFull(!full)}>{full?'关闭':'全屏'}</button></div><pre>{pieces.map((part,index)=>index%2?<span key={index} className={/^(#|\/\/)/.test(part)?'comment':/^["']/.test(part)?'string':/^\d/.test(part)?'number':'keyword'}>{part}</span>:part)}</pre></div>;
  return full?<div className="code-full">{body}</div>:body;
}
export function Diff({text}){return <pre className="diff">{text.split('\n').map((line,index)=><span className={line.startsWith('+')?'added':line.startsWith('-')?'removed':line.startsWith('@@')?'range':''} key={index}>{line+'\n'}</span>)}</pre>}
export function MessageMenu({message,children}){
  const timer=useRef();const cancel=()=>clearTimeout(timer.current);
  useEffect(()=>cancel,[]);
  const start=()=>{cancel();timer.current=setTimeout(()=>{haptic();window.pocketMessage?.(message)},550)};
  return <div onPointerDown={start} onPointerCancel={cancel} onPointerUp={cancel} onPointerMove={event=>{if(Math.abs(event.movementX)+Math.abs(event.movementY)>5)cancel()}} onContextMenu={event=>{event.preventDefault();cancel();window.pocketMessage?.(message)}}>{children}</div>;
}
export function messageActions(message,fill,thread,enter,readonly){
  const actions=[{key:'copy',text:'复制'}];
  if(!readonly)actions.push({key:'edit',text:'放入输入框编辑'},{key:'quote',text:'引用回复'});
  if(!readonly&&message.turnId)actions.push({key:'fork',text:'从本轮结束处创建分支'});
  ActionSheet.show({actions,closeOnAction:true,cancelText:'取消',onAction:async action=>{
    if(action.key==='copy')return copy(message.text);
    if(action.key==='fork'){
      if(!await Dialog.confirm({title:'保留到本轮并新建分支？',confirmText:'创建',cancelText:'取消'}))return;
      try{const response=await invoke('fork',{thread,turnId:message.turnId});enter(response.info)}catch(error){showError(error)}return;
    }
    fill(action.key==='quote'?'> '+message.text.replaceAll('\n','\n> ')+'\n\n':message.text);
  }});
}
export function Device({prefs,savePrefs,alerts,version}){
  const [status,setStatus]=useState(null),[error,setError]=useState(''),[limits,setLimits]=useState(null),[native,setNative]=useState({});
  async function check(){
    invoke('status').then(setNative).catch(()=>{});
    const start=Date.now();
    try{const data=await invoke('health');if(!data.version)throw Error('电脑端需加载 2.3.0');setStatus({...data,ms:Date.now()-start,time:Date.now()});setError('')}catch(error){setError(error.message)}
  }
  useEffect(()=>{check();const timer=setInterval(()=>{if(!document.hidden)check()},15000);return()=>clearInterval(timer)},[]);
  const recent=native.lastPoll&&Date.now()-native.lastPoll<70000;
  return <><List mode="card" header="连接诊断">
    <List.Item extra={<Button size="mini" onClick={check}>检查连接</Button>} description={error||status&&('往返 '+status.ms+' ms · '+new Date(status.time).toLocaleTimeString())}>电脑 {status?.version||version||'待检查'} · 手机 2.3.0</List.Item>
    <List.Item extra={error?'检查失败':status?'已连通':'检测中'} description={status?'最近同步 '+new Date(status.time).toLocaleString():null}>手机到电脑</List.Item>
    {status&&<><List.Item extra={status.desktop?'已连接':'未连接'} description={'服务启动 '+new Date(status.started).toLocaleString()}>共享桌面</List.Item>
    <List.Item extra={({applied:'已加载',waiting:'等待空闲',startup:'随服务启动',failed:'失败'})[status.update]||'未知'} description={new Date(status.loadedAt).toLocaleString()}>业务代码</List.Item>
    <List.Item extra={status.active+' 执行 · '+status.pending+' 待处理'}>任务</List.Item></>}
    <List.Item extra={!alerts?'未开启':!native.notifications?'通知权限关闭':recent?'最近在线':'等待连接'}>后台服务</List.Item>
    <List.Item onClick={async()=>{try{const result=await invoke('limits');setLimits(result.limits||[])}catch{setLimits([])}}}>查询账号额度</List.Item>
    {limits?.length===0&&<List.Item>服务商未返回可用额度</List.Item>}
    {limits?.map((row,index)=><List.Item key={index} description={[row.primary,row.secondary].filter(Boolean).map((bucket,key)=><div key={key}>{bucket.windowDurationMins||'—'} 分钟 · 已用 {bucket.usedPercent}% {bucket.resetsAt&&' · '+new Date(bucket.resetsAt*1000).toLocaleString()+' 重置'}</div>)}>{row.name} {row.balance!=null?'余额 '+row.balance:''}</List.Item>)}
  </List><List mode="card" header="显示与操作">
    <List.Item><Selector columns={3} value={[prefs.theme||'system']} onChange={values=>savePrefs({theme:values[0]||'system'})} options={[{label:'跟随系统',value:'system'},{label:'浅色',value:'light'},{label:'深色',value:'dark'}]}/></List.Item>
    <List.Item extra={<Switch checked={prefs.fold!==false} onChange={fold=>savePrefs({fold})}/>}>自动折叠已完成的思考摘要</List.Item>
    <List.Item extra={<Switch checked={prefs.vibrate!==false} onChange={vibrate=>{localStorage.setItem('vibration',vibrate?'on':'off');savePrefs({vibrate})}}/>}>操作振动</List.Item>
  </List><List mode="card" header="最近传输">
    <List.Item onClick={async()=>{if(await Dialog.confirm({title:'清理临时文件？',content:'清除电脑端未发送附件和手机未完成下载，已发送的项目文件保留。',confirmText:'清理',cancelText:'取消'}))try{await invoke('cleanCache');await invoke('clearStaged');notify('已清理');check()}catch(error){showError(error)}}} description={'电脑暂存 '+(status?.staged||0)+' 个附件'}>清理临时文件</List.Item>
    {JSON.parse(localStorage.getItem('transfers')||'[]').slice(0,20).map((row,index)=><List.Item key={index} extra={row.status} description={new Date(row.time).toLocaleString()+' · '+size(row.size||0)}>{row.name}</List.Item>)}
    {status?.history?.length>0&&<List.Item description={status.history.slice(0,6).map(row=><div key={row.time}>{new Date(row.time).toLocaleString()} · {row.kind==='upload'?'上传':'下载'} {size(row.bytes)}</div>)}>电脑端传输记录</List.Item>}
    <List.Item onClick={()=>{localStorage.removeItem('transfers');check()}}>清空手机传输记录</List.Item>
  </List></>;
}
export function Directory({thread,info,dirs,close,refresh}){
  const [select,setSelect]=useState(false);
  async function change(cwd){
    ActionSheet.show({cancelText:'取消',closeOnAction:true,actions:[{key:'switch',text:'仅切换工作目录'},{key:'copy',text:'复制项目到新子目录并切换'}],onAction:async action=>{
      const copy=action.key==='copy';
      if(!await Dialog.confirm({title:copy?'复制并切换？':'切换工作目录？',content:info.cwd+' → '+cwd+(copy?'（保留原文件）':'（不会移动文件）'),confirmText:'继续',cancelText:'取消'}))return;
      try{const response=await invoke('directory',{thread,cwd,copy});notify('当前目录 '+response.cwd);refresh();close()}catch(error){showError(error)}
    }});
  }
  return <List mode="card"><List.Item onClick={()=>setSelect(!select)} description={info.cwd}>工作目录</List.Item>{select&&dirs.filter(item=>item!==info.cwd).map(dir=><List.Item key={dir} onClick={()=>change(dir)}>{dir}</List.Item>)}</List>;
}
export function QuickModel({options,setOptions,choices,close,running}){
  const [query,setQuery]=useState('');
  const current=choices.models.find(model=>model.id===options.model);
  return <Sheet title="模型与推理" close={close}>
    {running&&<div className="foot">设置从下一轮新任务生效</div>}
    <Selector columns={3} value={[options.effort]} options={['',...(current?.efforts?.length?current.efforts:['low','medium','high','xhigh'])].map(value=>({value,label:value||'默认'}))} onChange={values=>setOptions(old=>({...old,effort:values[0]||''}))}/>
    <SearchBar className="gap" placeholder="查找模型" value={query} onChange={setQuery}/>
    <List mode="card">{[{id:'',label:'跟随电脑'},...choices.models].filter(model=>(model.id+' '+model.label).toLowerCase().includes(query.toLowerCase())).map(model=><List.Item key={model.id} extra={model.id===options.model?'已选':''} description={model.id===model.label?null:model.id} onClick={()=>setOptions(old=>({...old,model:model.id,effort:''}))}>{model.label}</List.Item>)}</List>
    <Button color="primary" block onClick={close}>完成</Button></Sheet>;
}
export function Workbench({thread,view,state,close,enter,jump,refresh}){
  const [query,setQuery]=useState(''),[rows,setRows]=useState(view.messages),[before,setBefore]=useState(view.before),[loading,setLoading]=useState(false);
  const usage=state.usage||view.usageSnapshot,diff=state.live?.diff||view.diffs;
  const matches=query?rows.filter(row=>row.text?.toLowerCase().includes(query.toLowerCase())):[];
  async function searchMore(){
    setLoading(true);try{const page=await invoke('read',{thread,before});setBefore(page.before);setRows([...page.messages,...rows])}catch(error){showError(error)}finally{setLoading(false)}
  }
  return <Sheet title="会话工具" close={close}>
    <SearchBar placeholder="搜索本会话" value={query} onChange={setQuery}/>
    {query?<><div className="foot">已加载 {rows.length} 条 · 匹配 {matches.length} 条</div><List>{matches.map(row=>{const start=Math.max(0,row.text.toLowerCase().indexOf(query.toLowerCase())-24);return <List.Item key={row.id} onClick={()=>jump(row,rows,before)}>{row.text.slice(start,start+100)}</List.Item>})}</List>{before>0&&<Button block loading={loading} onClick={searchMore}>搜索更早消息</Button>}</>:<>
    <List mode="card" header="上下文"><List.Item description={usage&&('当前 '+(usage.used??0).toLocaleString()+' / '+(usage.limit?.toLocaleString()||'未知')+' · 累计 '+(usage.total?.toLocaleString()||'未知')+' tokens')}>{contextText(usage)}{usage?.limit>0&&<ProgressBar percent={Math.min(100,usage.used*100/usage.limit)}/>}</List.Item>
    <List.Item disabled={!!state.live||!view.info.writable} onClick={async()=>{if(await Dialog.confirm({title:'压缩当前会话上下文？',content:'Codex 会生成摘要，部分细节可能不再保留在后续上下文。',confirmText:'压缩',cancelText:'取消'}))try{await invoke('compact',{thread});notify('已请求压缩');refresh();close()}catch(error){showError(error)}}}>手动压缩</List.Item></List>
    <List mode="card" header="子任务">{view.children?.length?view.children.map(row=><List.Item key={row.id} extra={state.active.includes(row.id)||row.active?'执行中':'查看结果'} description={row.name} onClick={()=>enter(row)}>{row.nickname||row.role||'子任务'}</List.Item>):<List.Item>暂无可见子任务</List.Item>}</List>
    {state.live?.plan?.length>0&&<List header="执行计划">{state.live.plan.map((item,index)=><List.Item key={index} extra={item.status}>{item.step}</List.Item>)}</List>}
    {diff&&<><h3>文件变更</h3><Diff text={diff}/></>}
    </>}
  </Sheet>;
}
