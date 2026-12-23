import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createRoot} from 'react-dom/client';
import {Manage,Queue,SearchResults,Attachments,addMenu,sandboxName,ApprovalMode} from './features';
import {QuickModel,Workbench,Device,Directory,ConsoleBlock,Diff,MessageMenu,messageActions,haptic,contextText} from './workbench';
import Chat from './ReadingChat';
import {Bubble} from '@chatui/core/es/index.js';
import {Button,Space,NavBar,TabBar,Badge,Tag,SearchBar,Empty,List,Card,Button as Action,DotLoading,Dialog,Collapse,CapsuleTabs,NoticeBar,Toast,Steps,PullToRefresh,Ellipsis,AutoCenter} from 'antd-mobile';
import {AddCircleOutline,FolderOutline,FileOutline,MessageOutline,CheckShieldOutline,SetOutline,StopOutline,LinkOutline,DownOutline,ClockCircleOutline,LockOutline,ChatAddOutline,RightOutline,CheckCircleFill,CloseOutline,UnorderedListOutline,ScanCodeOutline,SmileOutline} from 'antd-mobile-icons';
import {invoke,pause,basename,when,size} from './native';
import {TransferBar,addressDialog,ImageFiles,Approval,Settings,FilesPanel,Pair,Rich,Sheet,notify,showError} from './panels';
import '@chatui/core/dist/index.css';
import './theme.css';
import './workbench.css';
const initial={model:'',effort:'',approval:'on-request',plan:false,cwd:''};
const blank={messages:[],files:[],before:0,info:{}};
const idle={pending:[],active:[],live:null,revision:0,version:0};
const unique=(a,b)=>[...new Map([...a,...b].map(x=>[x.id,x])).values()];
const elapsed=ms=>{if(!Number.isFinite(ms)||ms<0)return '';const s=Math.round(ms/1000);if(s<60)return s+'秒';const m=Math.floor(s/60),h=Math.floor(m/60);return h?`${h}小时${m%60}分`:m+'分钟';};
function Rows({rows,active,pending,open,grouped}){
  if(grouped&&rows.length){
    const projects=new Map();
    for(const row of rows){const key=row.pinned?'已置顶':row.cwd||'其他';if(!projects.has(key))projects.set(key,[]);projects.get(key).push(row)}
    return [...projects].map(([key,items])=><section key={key}><h3 className="project-name">{key}</h3><Rows rows={items} active={active} pending={pending} open={open}/></section>);
  }
  return !rows.length?<Empty description="没有匹配的会话"/>:<List mode="card">{rows.map(t=>{
    const waiting=pending.filter(c=>c.thread===t.id).length,running=active.includes(t.id)||t.active;
    const flag=waiting?'':running?'进行中':t.readonly?'本地副本':t.sub?'子任务':'';
    return <List.Item key={t.id} clickable arrow={false} onClick={()=>open(t)} extra={<div className="time">{waiting>0&&<Badge content={waiting}/>} {when(t.updated)}{t.created&&<div className="session-meta">开始 {when(t.created)}{elapsed(t.durationMs)&&` · ${elapsed(t.durationMs)}`}</div>}{flag&&<div><Tag fill="outline" color={waiting?'warning':running?'primary':'default'}>{flag}</Tag></div>}</div>}
      description={<Space align="center"><FolderOutline/>{t.snippet||basename(t.cwd)}</Space>}><Ellipsis rows={2} content={(t.pinned?'置顶 · ':'')+t.name}/></List.Item>;
  })}</List>;
}
function Message({message,files,fill}){
  if(message.type==='typing')return <Bubble><DotLoading/></Bubble>;
  const m=message.content||{};
  const actions=<div className="message-actions">{m.stamp&&<time>{when(m.stamp)}</time>}{m.kind!=='userMessage'&&<span>{m.model||'模型未记录'}{m.configured?' · 本轮配置':''}{m.effort?' · '+m.effort:''}</span>}
    <button onClick={async()=>{try{await invoke('copy',{text:m.text});notify('已复制')}catch(error){showError(error)}}}>复制</button>
    {m.kind==='userMessage'&&fill&&<button onClick={()=>fill(m.text)}>重新编辑</button>}</div>;
  if(m.kind==='userMessage')return <div className="reply" data-result={m.id}><Bubble content={m.text}/>{actions}</div>;
  if(m.kind==='error'||m.kind==='status')return <Bubble><span className={m.kind}>{m.text}</span></Bubble>;
  if(m.kind==='tools')return <div className="activity-shell">{m.steps.map(s=><ActivityStep key={s.id} step={s}/>)}</div>;
  return <div className="reply" data-result={m.id}><Bubble type="richtext">{m.kind==='plan'&&<Tag color="primary" fill="outline">执行计划</Tag>}<Rich text={m.text||''} onFile={files}/>{m.questions?.map((q,i)=><Card key={i} title={q.title}><Space wrap>{q.options?.map(o=><Button key={o.label||o} size="small" onClick={()=>fill?.(o.label||o)}>{o.label||o}</Button>)}</Space></Card>)}</Bubble>{actions}</div>;
}
function ActivityStep({step}){
  const [open,setOpen]=useState(()=>step.kind==='reasoning'&&(step.live||JSON.parse(localStorage.getItem('prefs')||'{}').fold===false));
  useEffect(()=>{if(step.kind==='reasoning'&&!step.live)setOpen(JSON.parse(localStorage.getItem('prefs')||'{}').fold===false)},[step.live,step.kind]);
  useEffect(()=>{const expand=event=>{if(event.detail===step.id)setOpen(true)};window.addEventListener('expandStep',expand);return()=>window.removeEventListener('expandStep',expand)},[step.id]);
  return <div className="activity-collapse" data-result={step.id}><button className="activity-toggle" type="button" onClick={()=>setOpen(v=>!v)}>{open?<DownOutline/>:<RightOutline/>}<span>{step.label||step.kind}{step.kind==='reasoning'&&step.durationMs>0?' · '+(step.durationMs/1000).toFixed(1)+' 秒':''}{step.kind==='progress'&&step.model?' · '+step.model:''}{step.kind==='progress'&&step.effort?' · '+step.effort:''}</span></button>{open&&<div className="step-body">{step.kind==='commandExecution'?<ConsoleBlock text={step.text} command commandText={step.command}/>:step.kind==='fileChange'?<Diff text={step.text}/>:['reasoning','progress'].includes(step.kind)?<Rich text={step.text||''}/>:<pre className="activity-pre">{step.text||''}</pre>}</div>}</div>;
}
function group(items,live){
  const list=[];
  if(live?.text)items=[...items,{id:'live-'+live.id,kind:live.kind||'progress',label:live.label||live.step,text:live.text,model:live.model,live:true,durationMs:live.thinkingSince?Date.now()-live.thinkingSince:0,effort:live.effort}];
  for(const m of items){let item=m;
    if(!['userMessage','agentMessage','error','plan','status'].includes(m.kind)){
      if(list[list.length-1]?.content.kind==='tools'){list[list.length-1].content.steps.push(m);continue;}
      item={kind:'tools',steps:[m]};
    }
    list.push({_id:m.id,type:'text',position:m.kind==='userMessage'?'right':'left',content:item});
  }

  return list;
}
function App(){
  const [ready,setReady]=useState(null),[online,setOnline]=useState(false),[err,setErr]=useState('');
  const [tab,setTab]=useState('list'),[scope,setScope]=useState('recent'),[search,setSearch]=useState('');
  const [rows,setRows]=useState([]),[active,setActive]=useState(null),[view,setView]=useState(blank),[state,setState]=useState(idle);
  const [options,setOptions]=useState(initial),[choices,setChoices]=useState({models:[],dirs:[]}),[panel,setPanel]=useState(''),[license,setLicense]=useState('');
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[force,setForce]=useState(0);
  const [mode,setMode]=useState('steer'),[uploads,setUploads]=useState({}),[picking,setPicking]=useState(false),[alerts,setAlerts]=useState(false);
  const [prefs,setPrefs]=useState(()=>{try{return JSON.parse(localStorage.getItem('prefs'))||{pins:[]}}catch{return {pins:[]}}});
  const savePrefs=value=>{const next={...prefs,...value};setPrefs(next);localStorage.setItem('prefs',JSON.stringify(next))};
  const input=useRef(null),drafts=useRef(null),sending=useRef(false),seq=useRef(0);
  if(!drafts.current){try{drafts.current=JSON.parse(localStorage.getItem('drafts'))||{}}catch{drafts.current={}}}
  const [suggest,setSuggest]=useState([]),[refs,setRefs]=useState({}),[delivery,setDelivery]=useState('');
  const lookup=useRef(0),lastRequest=useRef({});
  const id=active?.id,creating=id==='new',pending=state.pending||[],mine=pending.filter(x=>x.thread===id),live=state.live;
  const remember=(key,value)=>{
    if(value)drafts.current[key]=value;else delete drafts.current[key];
    try{localStorage.setItem('drafts',JSON.stringify(drafts.current))}catch{notify('手机存储空间不足，草稿仅保留在内存')}
  };
  const editDraft=value=>{
    remember(id,value);
    const token=value.match(/(?:^|\s)([$@])([^\s$@]*)$/),ticket=++lookup.current;
    setSuggest([]);if(!token)return;
    setTimeout(async()=>{
      if(ticket!==lookup.current)return;
      try{const result=await invoke('suggest',{cwd:options.cwd,thread:creating?null:id,kind:token[1]==='$'?'skill':'file',query:token[2]});
        if(ticket===lookup.current)setSuggest(result.items||[]);
      }catch(error){if(ticket===lookup.current)showError(error)}
    },300);
  };
  const fill=async text=>{if(text.length>24000){notify('超过输入长度，请复制后分段编辑');return}
    if(drafts.current[id]&&!await Dialog.confirm({title:'替换当前草稿？',confirmText:'替换',cancelText:'保留'}))return;
    remember(id,text);input.current?.setText(text);
  };
  const jump=(row,rows,before)=>{
    close();setView(old=>({...old,before,messages:unique(rows,old.messages)}));
    setTimeout(()=>{
      window.dispatchEvent(new CustomEvent('expandStep',{detail:row.id}));
      const target=[...document.querySelectorAll('[data-result]')].find(node=>node.dataset.result===row.id);
      if(target){target.scrollIntoView({block:'center'});target.animate([{background:'#eaa42e66'},{background:'transparent'}],1400)}else notify('消息已变化，请刷新后重试');
    },350);
  };
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)');
    const sync=()=>{document.documentElement.dataset.theme=(prefs.theme==='dark'||(prefs.theme||'system')==='system'&&media.matches)?'dark':'light'};
    sync();media.addEventListener('change',sync);return()=>media.removeEventListener('change',sync);
  },[prefs.theme]);
  useEffect(()=>{const reconnect=()=>{if(!document.hidden)setForce(old=>old+1)};window.addEventListener('online',reconnect);document.addEventListener('visibilitychange',reconnect);return()=>{window.removeEventListener('online',reconnect);document.removeEventListener('visibilitychange',reconnect)}},[]);
  useEffect(()=>{window.pocketMessage=message=>messageActions(message,fill,id,enter,!view.info.writable);return()=>{delete window.pocketMessage}});
  useEffect(()=>{
    const save=()=>{try{localStorage.setItem('lastChat',JSON.stringify({id,scope,cwd:options.cwd||active?.cwd}))}catch{}};
    if(ready&&active)save();
  },[id,scope,ready,options.cwd]);
  const close=()=>setPanel('');const refresh=()=>setForce(v=>v+1);
  const enter=t=>{if(!t)localStorage.removeItem('lastChat');close();lookup.current++;setSuggest([]);setDelivery('');setMode('steer');setState(s=>({...s,live:null,usage:null,settings:null}));setView(blank);setActive(t);setOptions({...initial,cwd:t?.cwd||choices.dirs[0]||''});};
  const back=()=>{if(window.closeCode){window.closeCode();return true}if(sending.current||picking||download)return true;if(panel)close();else if(active)enter(null);else if(tab!=='list')setTab('list');else return false;return true;};
  useEffect(()=>{window.pocketBack=back;});
  useEffect(()=>{invoke('status').then(x=>{
      if(x.paired){
        let saved;try{saved=JSON.parse(localStorage.getItem('lastChat'))}catch{}
        if(saved?.id){setScope(saved.scope||'recent');enter({id:saved.id,name:saved.id==='new'?'新会话':'正在恢复会话…',cwd:saved.cwd})}
      }
      setReady(x.paired);setAlerts(!!x.alerts)}).catch(e=>{showError(e);setReady(false);});},[]);
  useEffect(()=>{
    if(!ready)return;
    const open=async()=>{
      try{const {thread}=await invoke('target');if(thread){setTab('list');setScope('recent');setSearch('');enter({id:thread,name:'正在打开会话…'})}}catch{}
    };
    window.pocketOpen=open;open();return()=>{delete window.pocketOpen};
  },[ready]);
  useEffect(()=>{
    if(!ready)return;let alive=true;const sc=++seq.current;let version=-1,revision=-1,first=true,misses=0,last=0;
    function current(){return alive&&sc===seq.current;}
    async function run(){

      while(current()){
        if(document.hidden){await pause(750);continue;}
        try{
          if(first){setLoading(true);if(!id||!choices.models.length)invoke('choices').then(r=>{if(current())setChoices(old=>({...r,dirs:old.dirs.length?old.dirs:r.dirs}));}).catch(()=>{});}
          const now=Date.now();let res;
          if(first||Date.now()-last>(id&&!creating?4800:28000)){
            res=creating?await invoke('watch',{version:-1}):id?await invoke('read',{thread:id}):await invoke('list',{archived:scope==='archived'});
          }else{
            res=await invoke('watch',{thread:creating?null:id,version});if(!current())return;
            if(!creating&&((res.revision!==revision&&(!res.live||Date.now()-last>1200))||id&&!res.live&&Date.now()-last>3600))res=id?await invoke('read',{thread:id}):await invoke('list',{archived:scope==='archived'});
          }
          if(!current())return;
          if(res.rows){setRows(res.rows);setChoices(c=>({...c,dirs:res.dirs}));last=now;}
          if(!res.live||res.queueError)setMode('steer');
          if(res.messages){setActive(res.info);if(res.info.cwd)setOptions(old=>({...old,cwd:res.info.cwd}));setView(old=>{if(old.info.id!==id||old.messages.length===0)return res;
            const overlap=old.messages.findIndex(m=>m.id===res.messages[0]?.id);
            if(overlap===-1)return res;
            return {...res,before:old.before,messages:unique(old.messages.slice(0,overlap),res.messages)};});last=now;}
          if(creating){last=now;if(first&&!options.cwd)invoke('choices').then(result=>{if(current())setOptions(old=>({...old,cwd:old.cwd||result.dirs[0]}))}).catch(()=>{})}
          setState({api:res.api,release:res.release,usage:res.usage,webPorts:res.webPorts,settings:res.settings,desktop:res.desktop,pending:res.pending,active:res.active,live:res.live,revision:res.revision,version:res.version});
          setErr('');setOnline(true);setLoading(false);misses=0;if(res.rows||res.messages||creating)revision=res.revision;version=res.version;first=false;
          await pause(res.live?160:750);
         }catch(e){if(!current())return;
          if(document.hidden){first=true;await pause(700);continue;}
          const transient=/连接中断|暂时连不上|响应超时|电脑端已重启|响应不完整/.test(e.message);
          if(transient&&misses<2){await pause([650,1600][misses++]);continue;}
          setErr(e.message);if(transient||/未授权|配对/.test(e.message))setOnline(false);setLoading(false);first=true;
          if(id&&e.message.includes('列表已过期'))try{await invoke('list',{archived:scope==='archived'});}catch{}
          await pause(Math.min(12000,1400*Math.pow(2,misses++)));
        }
      }
    }
    run();return()=>{alive=false;};
  },[id,ready,scope,force]);
  // Do not force the scroll position while new events arrive. The user may be reading older content.
  async function older(){if(!view.before||creating)return;const n=seq.current;try{const res=await invoke('read',{thread:id,before:view.before});if(n===seq.current)setView(x=>({...x,before:res.before,messages:unique(res.messages,x.messages)}));}catch(e){showError(e);}}
  const attached=uploads[id]||[];
  async function pick(mode){
    if(state.api!==22){notify('请先加载电脑端 2.2.0');return}
    if(picking||attached.length>=6){notify('一次最多添加 6 个附件');return}
    setTransfer(null);setPicking(true);
    try{const batch=await invoke('pick',{mode,remaining:6-attached.length},setTransfer);setFailedUploads(old=>({...old,[id]:batch.error||''}));setUploads(old=>({...old,[id]:[...(old[id]||[]),...(batch.items||[batch])]}));
      if(!drafts.current[id]?.trim()){remember(id,'请查看附件');input.current?.setText('请查看附件')}
    }catch(error){if(!['已取消添加','上传已取消'].includes(error.message))setFailedUploads(old=>({...old,[id]:error.message||'附件上传失败'}));showError(error)}finally{setPicking(false);setTransfer(null)}
  }
  function remove(item){setUploads(old=>({...old,[id]:attached.filter(file=>file.upload!==item.upload)}));invoke('discard',{upload:item.upload}).catch(()=>{})}
  async function send(_,text){
    if(!text.trim()||sending.current||picking)return false;
    if(state.release!=='2.3.0'&&refs[id]?.length){notify('请等待 2.3.0 热更新生效');return false}
    if(delivery.startsWith('送达状态未知')&&!await Dialog.confirm({title:'是否已经核对会话？',content:'若先前消息已送达，请取消。继续会尝试使用相同编号重试。',confirmText:'重试',cancelText:'取消'}))return false;
    if(failedUploads[id]){notify('请重新添加附件或先确认忽略失败的附件');return false}
    if(text.length>24000){notify('发送内容最多 24000 字，请分开发送');return false}
    if(!online){notify('电脑离线，内容已保留');return false;}
    if(mine.length&&!live){setPanel(mine[0].key);return false;}
    if(creating&&!options.cwd){setPanel('settings');return false;}
    sending.current=true;setBusy(true);
    try{
      if(attached.length&&state.api!==22){notify('请先加载电脑端 2.2.0');return false}
      const request={...options,text,refs:(refs[id]||[]).filter(ref=>text.includes(ref.token)).map(ref=>ref.id),uploads:attached.map(file=>file.upload),thread:creating?null:id,turn:live?.id};
      const op=live?mode:'send',fingerprint=JSON.stringify([op,request]);
      if(lastRequest.current[id]?.fingerprint!==fingerprint){
        const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
        const hex=[...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
        lastRequest.current[id]={fingerprint,key:[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')};
      }
      request.messageId=lastRequest.current[id].key;setDelivery('发送中…');
      let result=await invoke(op,request);
      delete lastRequest.current[id];setDelivery(result.queued?'已排队':'已送达');haptic();setRefs(old=>({...old,[id]:[]}));setSuggest([]);lookup.current++;
      if(result.conflict){notify('电脑端为旧版，请启动 Pocket 2.0');return false;}
      setUploads(old=>({...old,[id]:[]}));if(result.queued)notify('已加入队列');remember(id,'');if(creating||result.thread!==id){setView(blank);setState(s=>({...s,live:null}));setActive(result.info||{id:result.thread,name:text,cwd:options.cwd});}else refresh();return true;
     }catch(e){setDelivery(/中断|超时|不完整/.test(e.message)?'送达状态未知，请核对后重试':'未发送，草稿已保留');showError(e);refresh();return false;}finally{sending.current=false;setBusy(false);}
  }
  async function stop(){if(!live||!await Dialog.confirm({title:'停止当前任务？',content:'已完成的改动会保留。',confirmText:'停止'}))return;
    try{await invoke('stop',{thread:id,turn:live.id});haptic();refresh();}catch(e){showError(e);}}
  const forget=async()=>{if(await Dialog.confirm({title:'清除手机上的配对？',content:'如手机丢失，请在电脑按 R 并回车撤销授权。'})){await invoke('forget');setSearch('');setReady(false);enter(null);setRows([]);setState(idle);setChoices({dirs:[],models:[]});drafts.current={};lastRequest.current={};localStorage.removeItem('drafts');localStorage.removeItem('transfers');setRefs({});setUploads({});setFailedUploads({});setAlerts(false);savePrefs({pins:[]});setTab('list');}};
  const [transfer,setTransfer]=useState(null),[download,setDownload]=useState(null),[failedUploads,setFailedUploads]=useState({});
  if(ready===null)return <AutoCenter><DotLoading/></AutoCenter>;
  if(!ready&&window.PocketDesktop)return <Empty description="连接已失效，请在 Pocket 控制台输入 D 重新打开"/>;
  if(!ready)return <Pair done={()=>setReady(true)}/>;
  const disconnect=online&&!err&&state.version&&state.release!=='2.3.0'&&state.api===22?<NoticeBar color="info" content="电脑端尚未加载 2.3.0，新功能将在更新后可用"/>:online&&!err&&state.version&&state.api!==22?<NoticeBar color="alert" content="电脑端尚未加载 2.2.0，部分功能暂不可用"/>:err?<NoticeBar color="alert" content={err} extra={<Button size="mini" onClick={refresh}>重连</Button>}/>:null;
  const status=<Tag color={online?'success':'default'} fill="outline">{online?'电脑在线':err?'已断开':'连接中'}</Tag>;
  const current=pending.find(x=>x.key===panel);
  const pinned=prefs.pins.includes(id);
  const management=<><ApprovalMode settings={creating?{approval:options.approval,sandbox:'workspaceWrite'}:state.settings} creating={creating} update={patch=>setOptions(old=>({...old,...patch}))} thread={id} refresh={refresh}/>
    {!creating&&<><Directory info={view.info} dirs={choices.dirs} thread={id} close={close} refresh={refresh}/><Manage info={view.info} enter={enter} refresh={refresh} pinned={pinned} togglePin={()=>savePrefs({pins:pinned?prefs.pins.filter(key=>key!==id):[...prefs.pins,id]})} rename={name=>setActive(old=>({...old,name}))} close={close}/></>}</>;
  const overlays=panel==='quick'?<QuickModel options={options} setOptions={setOptions} choices={choices} close={close} running={!!live}/>:panel==='workbench'?<Workbench thread={id} close={close} state={state} view={view} refresh={refresh} enter={enter} jump={jump}/>:current?<Approval key={current.key} card={current} close={close} refresh={refresh}/>:panel==='settings'?<Settings management={management} opts={options} set={setOptions} choices={choices} creating={creating} thread={id} info={view.info} running={!!live||mine.length>0||busy} close={close} onArchived={()=>{setRows(old=>old.filter(row=>row.id!==id));enter(null);refresh();}}/>:panel==='files'?<FilesPanel download={download} setDownload={setDownload} ports={state.webPorts} thread={id} files={view.files} close={close}/>:panel==='licenses'?<Sheet title="开源许可" close={close}><pre>{license}</pre></Sheet>:null;
  const openNew=()=>{const cwd=choices.dirs[0];enter({id:'new',name:'新会话',cwd});if(!cwd)setPanel('settings');};
  if(active){
    const selectedModel=options.model||state.settings?.model||view.info.model;
    const selectedEffort=options.effort||state.settings?.effort||view.info.effort;
    const displayEffort=live?.effort||(!live&&selectedEffort);
    const readonly=!creating&&(active.readonly||active.archived||view.info.writable===false);
    const settings=<Button onClick={()=>setPanel('settings')} size="small" fill="none" aria-label="会话设置"><SetOutline fontSize={21}/></Button>;
    const tools=<Button onClick={()=>setPanel('files')} size="small" fill="none" aria-label="会话产物"><Badge content={view.files.length||null}><FolderOutline fontSize={22}/></Badge></Button>;
    return <ImageFiles.Provider value={{thread:id,ports:state.webPorts,cwd:view.info.cwd,files:view.files,open:()=>setPanel('files')}}><Chat key={id} composerRef={input} text={drafts.current[id]||''} onInputChange={editDraft}
      renderNavbar={()=><header><NavBar onBack={back} right={<>{!creating&&tools}{(creating||view.info.id===id&&!view.info.readonly)&&settings}</>}><Ellipsis rows={1} content={active.name}/></NavBar>{disconnect}
        {creating&&delivery&&<div className="sync">{delivery}</div>}
        {!creating&&<button className="thread-tools" onClick={()=>setPanel('workbench')}><span>{contextText(state.usage||view.usageSnapshot)}</span><span>{delivery}</span><span>搜索 · 工具</span></button>}
        {loading&&!view.info.id&&!creating&&<div className="center"><DotLoading/></div>}
        {state.desktop&&live&&<div className="sync">共享桌面已连接 · {mine.length?'待审批':live.step}</div>}
        {live?.plan?.length>0&&<Collapse><Collapse.Panel key="plan" title="任务进度"><Steps direction="vertical" current={live.plan.filter(x=>x.status==='completed').length}>{live.plan.map((s,i)=><Steps.Step title={s.step} key={i}/>)}</Steps></Collapse.Panel></Collapse>}
      </header>}
      messages={group(view.messages,live)}
      renderBeforeMessageList={()=>creating?<Empty image={<ChatAddOutline fontSize={50}/>} description={'新会话 · '+options.cwd+(options.cwd===choices.dirs[0]?' · 自动创建子目录':'')}/>:view.before>0?<AutoCenter><Button fill="none" color="primary" size="small" onClick={older}>查看更早消息</Button></AutoCenter>:null}
      onRefresh={view.before?older:undefined} renderMessageContent={m=>{const message=<Message message={m} files={()=>setPanel('files')} fill={readonly?null:fill}/>;return ['agentMessage','userMessage'].includes(m.content?.kind)?<MessageMenu message={m.content}>{message}</MessageMenu>:message}}
      renderQuickReplies={()=><>{suggest.length>0&&<div className="suggestions">{suggest.map(ref=><button key={ref.id} onClick={()=>{
        const token=(ref.type==='skill'?'$':'@')+ref.name;
        const value=(drafts.current[id]||'').replace(/[$@][^\s$@]*$/,()=>token+' ');
        remember(id,value);input.current?.setText(value);setRefs(old=>({...old,[id]:[...(old[id]||[]).filter(item=>item.token!==token),{...ref,token}]}));setSuggest([]);
      }}>{ref.name}<small>{ref.description}</small></button>)}</div>}<Queue thread={id} entries={view.queue} refresh={refresh}/><Attachments items={attached} remove={remove}/>{transfer?<TransferBar key={transfer.id} value={transfer} label="上传中"/>:picking&&<div className="sync">正在选择附件 <DotLoading/></div>}{download&&panel!=='files'&&<TransferBar key={download.id} value={download} label="下载中"/>}{!picking&&failedUploads[id]&&<NoticeBar color="alert" content={'附件未发送 · '+failedUploads[id]} extra={<Button size="mini" onClick={()=>setFailedUploads(old=>({...old,[id]:''}))}>忽略此附件</Button>}/>}{mine.map(c=><NoticeBar key={c.key} color="alert" icon={<CheckShieldOutline/>} content={c.title} extra={<Button size="mini" color="primary" onClick={()=>setPanel(c.key)}>查看</Button>}/>)}
        {readonly?<div className="foot">{active.readonly?'本地副本 · 只读':active.archived?'归档会话 · 只读':'原项目不可写 · 只读'}</div>:<div className="controls"><Button className="clip" size="small" fill="none" onClick={()=>setPanel('quick')}><DownOutline/><span className="model-label">{live?.model||selectedModel||'跟随电脑'}</span><span className="effort-label">{displayEffort||'默认'}{options.plan?' · 计划':''}</span></Button>
          {live&&<Button size="mini" color="primary" fill="outline" disabled={mode==='steer'&&(view.queueError||state.api!==22)} onClick={()=>setMode(mode==='steer'?'queue':'steer')}>{mode==='steer'?'引导':'排队'} ⇄</Button>}
          {live?<Button size="small" fill="none" color="danger" onClick={stop}><StopOutline/> 停止</Button>:<span className="permission-state">{creating?'工作区写入':sandboxName(state.settings?.sandbox)}</span>}</div>}</>}
      attachmentButton={!readonly&&<Button className="attach-action" fill="none" aria-label="添加附件" disabled={busy||picking||!online} onClick={()=>addMenu(pick)}><AddCircleOutline fontSize={27}/></Button>}
      Composer={readonly?()=>null:undefined} inputOptions={{variant:'filled',showCount:false,maxLength:24000,disabled:busy||picking||(!creating&&!view.info.id)}} placeholder={live?mode==='queue'?'排队 · 当前任务结束后执行':'追加到当前任务 · '+live.step:'告诉 Codex 要做什么'} onBeforeSend={send} onSend={()=>{}}/>{overlays}</ImageFiles.Provider>;
  }
  const shown=rows.filter(row=>scope!=='active'||row.active||state.active.includes(row.id)||pending.some(card=>card.thread===row.id)).map(row=>({...row,pinned:prefs.pins.includes(row.id)})).sort((first,second)=>Number(second.pinned)-Number(first.pinned));
  return <div className="home"><header><NavBar backIcon={false} left={status} right={pending.length>0&&<Badge content={pending.length}><Button size="small" fill="none" aria-label="待处理" onClick={()=>setPanel(pending[0].key)}><CheckShieldOutline fontSize={20}/></Button></Badge>}>{({list:window.PocketDesktop?'Pocket · 共享桌面':'Pocket',device:'我的电脑'})[tab]||'Pocket'}</NavBar>{disconnect}</header>
    {tab==='list'?<><div className="filters"><div className="search-line"><SearchBar value={search} onChange={setSearch} placeholder="搜索标题、项目或正文"/><Button size="mini" fill="none" onClick={()=>savePrefs({grouped:!prefs.grouped})}>{prefs.grouped?'按时间':'按项目'}</Button></div><CapsuleTabs activeKey={scope} onChange={v=>{setRows([]);setScope(v);}}><CapsuleTabs.Tab key="recent" title="全部"/><CapsuleTabs.Tab key="active" title="进行中"/><CapsuleTabs.Tab key="archived" title="已归档"/></CapsuleTabs></div>
      <main className="scroll"><PullToRefresh onRefresh={async()=>{refresh();await pause(550);}}>{loading&&!rows.length?<div className="center"><DotLoading/></div>:<SearchResults search={search} scope={scope} rows={shown} render={filtered=><Rows rows={filtered} grouped={prefs.grouped} pending={pending} active={state.active} open={enter}/>}/>}</PullToRefresh>
      </main>
      <div className="new"><Button color="primary" block shape="rounded" onClick={openNew} disabled={!online}><ChatAddOutline/> 新会话</Button></div></>:
      <main className="scroll"><Device prefs={prefs} savePrefs={savePrefs} alerts={alerts} version={state.release}/><List mode="card" header="连接"><List.Item prefix={<LinkOutline/>} extra={status} description={state.desktop?'共享桌面已连接 · 双端同步':'尚未检测到共享桌面连接'}>Windows 上的 Codex</List.Item><List.Item prefix={<LockOutline/>} description="配对密钥由 Android 系统保护，模型凭证留在电脑。">端到端加密</List.Item>
      <List.Item onClick={()=>addressDialog(state.webPorts)} description="访问普通网址或电脑上的 localhost 开发项目">打开网址</List.Item>
      <List.Item extra={<Button size="mini" color={alerts?'primary':'default'} onClick={async()=>{try{await invoke('background',{enabled:!alerts});setAlerts(!alerts)}catch(error){showError(error)}}}>{alerts?'关闭':'开启'}</Button>} description="保持后台连接，接收任务、提问和审批通知。开启后显示常驻通知。">后台通知</List.Item>
      <List.Item prefix={<FolderOutline/>} description={choices.dirs.map(d=><div key={d}>{d}</div>)}>可选项目</List.Item></List>
      <List mode="card" header="Pocket 2.3.0"><List.Item description="从原图标打开 Codex，说“连接手机”获取二维码。执行中可切换引导或排队，排队任务沿用会话设置。">多端使用</List.Item><List.Item onClick={async()=>{try{setLicense((await invoke('notices')).text);setPanel('licenses');}catch(e){showError(e);}}}>开源许可</List.Item>{!window.PocketDesktop&&<List.Item onClick={forget}><span className="error">清除本机配对</span></List.Item>}</List></main>}
    <TabBar activeKey={tab} onChange={setTab}><TabBar.Item key="list" title="会话" icon={<MessageOutline/>}/><TabBar.Item key="device" title="电脑" icon={<SetOutline/>}/></TabBar>{overlays}
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
