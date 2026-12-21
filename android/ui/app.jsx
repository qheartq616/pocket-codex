import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createRoot} from 'react-dom/client';
import Chat from './ReadingChat';
import {Bubble} from '@chatui/core/es/index.js';
import {Button,Space,NavBar,TabBar,Badge,Tag,SearchBar,Empty,List,Card,Button as Action,DotLoading,Dialog,Collapse,CapsuleTabs,NoticeBar,Toast,Steps,PullToRefresh,Ellipsis,AutoCenter} from 'antd-mobile';
import {FolderOutline,FileOutline,MessageOutline,CheckShieldOutline,SetOutline,StopOutline,LinkOutline,DownOutline,ClockCircleOutline,LockOutline,ChatAddOutline,RightOutline,CheckCircleFill,CloseOutline,UnorderedListOutline,ScanCodeOutline,SmileOutline} from 'antd-mobile-icons';
import {invoke,pause,basename,when} from './native';
import {Approval,Settings,FilesPanel,Pair,Rich,Sheet,notify,showError} from './panels';
import '@chatui/core/dist/index.css';
import './theme.css';
const initial={model:'',effort:'',readOnly:false,plan:false,strict:false,cwd:''};
const blank={messages:[],files:[],before:0,info:{}};
const idle={pending:[],active:[],live:null,revision:0,version:0};
const unique=(a,b)=>[...new Map([...a,...b].map(x=>[x.id,x])).values()];
const elapsed=ms=>{if(!Number.isFinite(ms)||ms<0)return '';const s=Math.round(ms/1000);if(s<60)return s+'秒';const m=Math.floor(s/60),h=Math.floor(m/60);return h?`${h}小时${m%60}分`:m+'分钟';};
function Rows({rows,active,pending,open}){
  return !rows.length?<Empty description="没有匹配的会话"/>:<List mode="card">{rows.map(t=>{
    const waiting=pending.some(c=>c.thread===t.id),running=active.includes(t.id)||t.active;
    const flag=waiting?'待处理':running?'进行中':t.readonly?'本地副本':t.sub?'子任务':'';
    return <List.Item key={t.id} clickable arrow={false} onClick={()=>open(t)} extra={<div className="time">{when(t.updated)}{t.created&&<div className="session-meta">开始 {when(t.created)}{elapsed(t.durationMs)&&` · ${elapsed(t.durationMs)}`}</div>}{flag&&<div><Tag fill="outline" color={waiting?'warning':running?'primary':'default'}>{flag}</Tag></div>}</div>}
      description={<Space align="center"><FolderOutline/>{basename(t.cwd)}</Space>}><Ellipsis rows={2} content={t.name}/></List.Item>;
  })}</List>;
}
function Message({message,files,fill}){
  if(message.type==='typing')return <Bubble><DotLoading/></Bubble>;
  const m=message.content||{};
  if(m.kind==='userMessage')return <Bubble content={m.text}/>;
  if(m.kind==='error'||m.kind==='status')return <Bubble><span className={m.kind}>{m.text}</span></Bubble>;
  if(m.kind==='tools')return <div className="activity-shell">{m.steps.map(s=><ActivityStep key={s.id} step={s}/>)}</div>;
  return <Bubble type="richtext">{m.kind==='plan'&&<Tag color="primary" fill="outline">执行计划</Tag>}<Rich text={m.text||''} onFile={files}/>{m.questions?.map((q,i)=><Card key={i} title={q.title}><Space wrap>{q.options?.map(o=><Button key={o} size="small" onClick={()=>fill(o)}>{o}</Button>)}</Space></Card>)}</Bubble>;
}
function ActivityStep({step}){
  const [open,setOpen]=useState(false);
  return <div className="activity-collapse"><button className="activity-toggle" type="button" onClick={()=>setOpen(v=>!v)}>{open?<DownOutline/>:<RightOutline/>}<span>{step.label||step.kind}</span></button>{open&&<pre className="activity-pre">{step.text||''}</pre>}</div>;
}
function group(items,live){
  const list=[];
  if(live?.text)items=[...items,{id:'live-'+live.id,kind:live.kind||'progress',label:live.label||live.step,text:live.text}];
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
  const input=useRef(null),drafts=useRef({}),sending=useRef(false),seq=useRef(0);
  const id=active?.id,creating=id==='new',pending=state.pending||[],mine=pending.filter(x=>x.thread===id),live=state.live;
  const close=()=>setPanel('');const refresh=()=>setForce(v=>v+1);
  const enter=t=>{close();setState(s=>({...s,live:null}));setView(blank);setActive(t);setOptions({...initial,cwd:t?.cwd||choices.dirs[0]||''});};
  const back=()=>{if(sending.current)return true;if(panel)close();else if(active)enter(null);else if(tab!=='list')setTab('list');else return false;return true;};
  useEffect(()=>{window.pocketBack=back;});
  useEffect(()=>{invoke('status').then(x=>setReady(x.paired)).catch(e=>{showError(e);setReady(false);});},[]);
  useEffect(()=>{
    if(!ready)return;let alive=true;const sc=++seq.current;let version=-1,revision=-1,first=true,misses=0,last=0;
    function current(){return alive&&sc===seq.current;}
    async function run(){
      let initialized=false,lastActive=new Set(),lastPending=new Set();
      while(current()){
        if(document.hidden){await pause(750);continue;}
        try{
          if(first){setLoading(true);if(!id)invoke('choices').then(r=>{if(current())setChoices(old=>({...r,dirs:old.dirs.length?old.dirs:r.dirs}));}).catch(()=>{});}
          const now=Date.now();let res;
          if(first||Date.now()-last>(id&&!creating?4800:28000)){
            res=creating?await invoke('watch',{version:-1}):id?await invoke('read',{thread:id}):await invoke('list',{archived:scope==='archived'});
          }else{
            res=await invoke('watch',{thread:creating?null:id,version});if(!current())return;
            if(!creating&&(res.revision!==revision||id&&!res.live&&Date.now()-last>3600))res=id?await invoke('read',{thread:id}):await invoke('list',{archived:scope==='archived'});
          }
          if(!current())return;
          if(res.rows){setRows(res.rows);setChoices(c=>({...c,dirs:res.dirs}));last=now;}
          if(res.messages){setView(old=>{if(old.info.id!==id||old.messages.length===0)return res;
            const overlap=old.messages.findIndex(m=>m.id===res.messages[0]?.id);
            if(overlap===-1)return res;
            return {...res,before:old.before,messages:unique(old.messages.slice(0,overlap),res.messages)};});last=now;}
          if(creating)last=now;
          if(initialized){
            for(const thread of (res.active||[]))if(!lastActive.has(thread)){}
            for(const thread of lastActive)if(!(res.active||[]).includes(thread))void invoke('notify',{title:'Codex 任务完成',text:rows.find(x=>x.id===thread)?.name||'任务已完成'}).catch(()=>{});
            for(const card of (res.pending||[]))if(!lastPending.has(card.key))void invoke('notify',{title:'需要审批',text:card.title||'Codex 等待你的处理'}).catch(()=>{});
          }
          lastActive=new Set(res.active||[]);lastPending=new Set((res.pending||[]).map(x=>x.key));initialized=true;
          setState({desktop:res.desktop,pending:res.pending,active:res.active,live:res.live,revision:res.revision,version:res.version});
          setErr('');setOnline(true);setLoading(false);misses=0;revision=res.revision;version=res.version;first=false;
          await pause(res.live?350:750);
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
  async function send(_,text){
    if(!text.trim()||sending.current)return false;
    if(!online){notify('电脑离线，内容已保留');return false;}
    if(mine.length&&!live){setPanel(mine[0].key);return false;}
    if(creating&&!options.cwd){setPanel('settings');return false;}
    sending.current=true;setBusy(true);
    try{
      const request={...options,text,thread:creating?null:id,turn:live?.id};
      let result=await invoke(live?'steer':'send',request);
      if(result.conflict){notify('电脑端为旧版，请启动 Pocket 2.0');return false;}
      drafts.current[id]='';if(creating||result.thread!==id){setView(blank);setState(s=>({...s,live:null}));setActive(result.info||{id:result.thread,name:text,cwd:options.cwd});}else refresh();return true;
    }catch(e){showError(e);refresh();return false;}finally{sending.current=false;setBusy(false);}
  }
  async function stop(){if(!live||!await Dialog.confirm({title:'停止当前任务？',content:'已完成的改动会保留。',confirmText:'停止'}))return;
    try{await invoke('stop',{thread:id,turn:live.id});refresh();}catch(e){showError(e);}}
  const forget=async()=>{if(await Dialog.confirm({title:'清除手机上的配对？',content:'如手机丢失，请在电脑按 R 并回车撤销授权。'})){await invoke('forget');setReady(false);enter(null);setRows([]);setState(idle);setChoices({dirs:[],models:[]});drafts.current={};setTab('list');}};
  if(ready===null)return <AutoCenter><DotLoading/></AutoCenter>;
  if(!ready&&window.PocketDesktop)return <Empty description="连接已失效，请在 Pocket 控制台输入 D 重新打开"/>;
  if(!ready)return <Pair done={()=>setReady(true)}/>;
  const disconnect=err?<NoticeBar color="alert" content={err} extra={<Button size="mini" onClick={refresh}>重连</Button>}/>:null;
  const status=<Tag color={online?'success':'default'} fill="outline">{online?'电脑在线':err?'已断开':'连接中'}</Tag>;
  const current=pending.find(x=>x.key===panel);
  const overlays=current?<Approval key={current.key} card={current} close={close} refresh={refresh}/>:panel==='settings'?<Settings opts={options} set={setOptions} choices={choices} creating={creating} thread={id} info={view.info} running={!!live||mine.length>0||busy} close={close} onArchived={()=>{setRows(old=>old.filter(row=>row.id!==id));enter(null);refresh();}}/>:panel==='files'?<FilesPanel thread={id} files={view.files} close={close}/>:panel==='licenses'?<Sheet title="开源许可" close={close}><pre>{license}</pre></Sheet>:null;
  const openNew=()=>{const cwd=choices.dirs[0];enter({id:'new',name:'新会话',cwd});if(!cwd)setPanel('settings');};
  if(active){
    const readonly=!creating&&(active.readonly||active.archived||view.info.writable===false);
    const settings=<Button onClick={()=>setPanel('settings')} size="small" fill="none" aria-label="会话设置"><SetOutline fontSize={21}/></Button>;
    const tools=<Button onClick={()=>setPanel('files')} size="small" fill="none" aria-label="会话产物"><Badge content={view.files.length||null}><FolderOutline fontSize={22}/></Badge></Button>;
    return <><Chat key={id} composerRef={input} text={drafts.current[id]||''} onInputChange={v=>drafts.current[id]=v}
      renderNavbar={()=><header><NavBar onBack={back} right={<>{!creating&&tools}{(creating||view.info.id===id&&!view.info.readonly)&&settings}</>}><Ellipsis rows={1} content={active.name}/></NavBar>{disconnect}
        {loading&&!view.info.id&&!creating&&<div className="center"><DotLoading/></div>}
        {state.desktop&&live&&<div className="sync">共享桌面已连接 · {mine.length?'待审批':live.step}</div>}
        {live?.plan?.length>0&&<Collapse><Collapse.Panel key="plan" title="任务进度"><Steps direction="vertical" current={live.plan.filter(x=>x.status==='completed').length}>{live.plan.map((s,i)=><Steps.Step title={s.step} key={i}/>)}</Steps></Collapse.Panel></Collapse>}
      </header>}
      messages={group(view.messages,live)}
      renderBeforeMessageList={()=>creating?<Empty image={<ChatAddOutline fontSize={50}/>} description={'新会话 · '+options.cwd+(options.cwd===choices.dirs[0]?' · 自动创建子目录':'')}/>:view.before>0?<AutoCenter><Button fill="none" color="primary" size="small" onClick={older}>查看更早消息</Button></AutoCenter>:null}
      onRefresh={view.before?older:undefined} renderMessageContent={m=><Message message={m} files={()=>setPanel('files')} fill={s=>input.current?.setText(s)}/>}
      renderQuickReplies={()=><>{mine.map(c=><NoticeBar key={c.key} color="alert" icon={<CheckShieldOutline/>} content={c.title} extra={<Button size="mini" color="primary" onClick={()=>setPanel(c.key)}>查看</Button>}/>)}
        {readonly?<div className="foot">{active.readonly?'本地副本 · 只读':active.archived?'归档会话 · 只读':'原项目不可写 · 只读'}</div>:<div className="controls"><Button className="clip" size="small" fill="none" onClick={()=>setPanel('settings')}><DownOutline/> {options.model||view.info.model||'跟随电脑'}{options.plan?' · 计划':''}{options.readOnly?' · 只读':''}</Button>
          {live?<Button size="small" fill="none" color="danger" onClick={stop}><StopOutline/> 停止</Button>:<span className="permission-state">工作区写入{options.strict?' · 严格审批':''}</span>}</div>}</>}
      Composer={readonly?()=>null:undefined} inputOptions={{variant:'filled',showCount:false,maxLength:24000,disabled:busy||(!creating&&!view.info.id)}} placeholder={live?'追加到当前任务 · '+live.step:'告诉 Codex 要做什么'} onBeforeSend={send} onSend={()=>{}}/>{overlays}</>;
  }
  const shown=rows.filter(t=>(scope!=='active'||t.active||state.active.includes(t.id)||pending.some(c=>c.thread===t.id))&&(t.name+' '+t.cwd).toLowerCase().includes(search.toLowerCase()));
  return <div className="home"><header><NavBar backIcon={false} left={status} right={pending.length>0&&<Badge content={pending.length}><Button size="small" fill="none" aria-label="待处理" onClick={()=>setPanel(pending[0].key)}><CheckShieldOutline fontSize={20}/></Button></Badge>}>{({list:window.PocketDesktop?'Pocket · 共享桌面':'Pocket',device:'我的电脑'})[tab]||'Pocket'}</NavBar>{disconnect}</header>
    {tab==='list'?<><div className="filters"><SearchBar value={search} onChange={setSearch} placeholder="搜索会话或项目"/><CapsuleTabs activeKey={scope} onChange={v=>{setRows([]);setScope(v);}}><CapsuleTabs.Tab key="recent" title="全部"/><CapsuleTabs.Tab key="active" title="进行中"/><CapsuleTabs.Tab key="archived" title="已归档"/></CapsuleTabs></div>
      <main className="scroll"><PullToRefresh onRefresh={async()=>{refresh();await pause(550);}}>{loading&&!rows.length?<div className="center"><DotLoading/></div>:<Rows rows={shown} pending={pending} active={state.active} open={enter}/>}</PullToRefresh>
      <div className="foot">{shown.length} 个会话 · 按最近更新排序</div></main>
      <div className="new"><Button color="primary" block shape="rounded" onClick={openNew} disabled={!online}><ChatAddOutline/> 新会话</Button></div></>:
      <main className="scroll"><List mode="card" header="连接"><List.Item prefix={<LinkOutline/>} extra={status} description={state.desktop?'共享桌面已连接 · 双端同步':'共享桌面未连接 · 请检查共享启动器'}>Windows 上的 Codex</List.Item><List.Item prefix={<LockOutline/>} description="配对密钥由 Android 系统保护，模型凭证留在电脑。">端到端加密</List.Item>
      <List.Item prefix={<FolderOutline/>} description={choices.dirs.map(d=><div key={d}>{d}</div>)}>可选项目</List.Item></List>
      <List mode="card" header="Pocket 2.1.5"><List.Item description="使用 Open-Codex-Shared.cmd 启动桌面，同一会话可在两端追加指令和处理审批。旧独立窗口不参与同步。">多端使用</List.Item><List.Item onClick={async()=>{try{setLicense((await invoke('notices')).text);setPanel('licenses');}catch(e){showError(e);}}}>开源许可</List.Item>{!window.PocketDesktop&&<List.Item onClick={forget}><span className="error">清除本机配对</span></List.Item>}</List></main>}
    <TabBar activeKey={tab} onChange={setTab}><TabBar.Item key="list" title="会话" icon={<MessageOutline/>}/><TabBar.Item key="device" title="电脑" icon={<SetOutline/>}/></TabBar>{overlays}
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
