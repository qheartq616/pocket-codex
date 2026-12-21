import React,{useEffect,useState} from 'react';
import {Button,Card,Dialog,Empty,Input,List,NavBar,Popup,Selector,Space,Tag,TextArea,Toast,Switch,ImageViewer,DotLoading,Result,Steps,Divider} from 'antd-mobile';
import {CheckShieldOutline,CloseOutline,FileOutline,PictureOutline,ScanCodeOutline,LockOutline,LinkOutline,DownlandOutline,CheckCircleOutline,FolderOutline,UndoOutline,RightOutline} from 'antd-mobile-icons';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {invoke,preview,size,basename} from './native';
export const notify=content=>Toast.show({content,position:'center',duration:2300});
export const showError=e=>notify(e.message||'操作失败');
export const choice=(label,value)=>({label,value});
export function Sheet({title,close,children}){return <Popup visible onMaskClick={close} onClose={close} bodyStyle={{borderRadius:'24px 24px 0 0',maxHeight:'92%',display:'flex',flexDirection:'column'}}>
  <NavBar backIcon={<CloseOutline/>} onBack={close}>{title}</NavBar><div className="panel">{children}</div></Popup>}
export function Pair({done}){
  const [manual,setManual]=useState(false),[ticket,setTicket]=useState(''),[busy,setBusy]=useState(false);
  async function pair(op){if(busy)return;setBusy(true);try{await invoke(op,op==='pair'?{ticket:ticket.trim()}:{});done();}catch(e){showError(e);}finally{setBusy(false);setTicket('');}}
  return <main className="scroll pair"><Result icon={<ScanCodeOutline/>} status="success" title="连接电脑上的 Codex" description="Pocket  ·  手机与电脑之间端到端加密"/>
    <Card><Steps direction="vertical" current={1}>
      <Steps.Step title="打开电脑端" description="双击 Start-Pocket.cmd，等窗口显示外网已连接。"/>
      <Steps.Step title="扫描一次性配对码" description="二维码 5 分钟内有效。过期后，在电脑窗口输入 P 并回车。"/>
      <Steps.Step title="在手机上继续工作" description="保持电脑联网和唤醒，手机可以用移动数据。"/>
    </Steps></Card>
    <Space block direction="vertical" className="gap"><Button color="primary" shape="rounded" size="large" block loading={busy} onClick={()=>pair('scan')}><ScanCodeOutline/> 扫码连接</Button>
    <Button block fill="none" color="primary" onClick={()=>setManual(!manual)}>{manual?'收起':'使用配对文本'}</Button>
    {manual&&<Card title="电脑端输入 T 并回车"><Input type="password" value={ticket} onChange={setTicket} placeholder="粘贴配对文本" clearable autoComplete="off"/><Button className="gap" block loading={busy} disabled={!ticket.trim()} onClick={()=>pair('pair')}>确认配对</Button></Card>}
    </Space><div className="foot"><LockOutline/> 仅绑定一台手机，配对码请勿转发</div></main>;
}
export function Approval({card,close,refresh}){
  const [answers,setAnswers]=useState({}),[busy,setBusy]=useState(false);
  const actions={accept:'允许一次',acceptForSession:'本会话允许',decline:'拒绝',cancel:'取消请求',submit:'提交回答'};
  async function respond(choice){
    if(busy)return;
    if(choice==='acceptForSession'&&!await Dialog.confirm({title:'本会话持续允许',content:'后续同范围操作可能无需逐次批准。',confirmText:'确认允许'}))return;
    setBusy(true);try{await invoke('answer',{key:card.key,thread:card.thread,turn:card.turn,choice,answers});notify('已提交');close();refresh();}catch(e){showError(e);}finally{setBusy(false);}
  }
  return <Sheet title={card.title} close={close}>
    {card.detail&&<Card title={<Space><CheckShieldOutline/>请求详情</Space>}><pre>{card.detail}</pre></Card>}
    {card.questions.map(q=>{const set=v=>setAnswers(old=>({...old,[q.id]:v}));const selected=answers[q.id]||[];
      return <Card key={q.id} title={q.header||'问题'} className="question"><div className="lead">{q.question}{q.optional?'（可选）':''}</div>
        {!!q.options?.length&&<Selector showCheckMark columns={1} multiple={!!q.multiple} value={selected} onChange={set} options={q.options.map(o=>({...choice(o.label,o.label),description:o.description}))}/>}
        {(!q.options?.length||q.isOther)&&<Input className="gap" placeholder={q.options?.length?'或填写其他答案':'填写答案'} type={q.isSecret?'password':'text'} value={q.options?.some(o=>o.label===selected[0])?'':selected[0]||''} onChange={v=>set([v])}/>}
      </Card>})}
    <Space direction="vertical" block className="gap">{card.decisions.map((d,i)=><Button size="large" color={d==='decline'?'danger':d==='cancel'?'default':'primary'} fill={i===0&&['submit','accept'].includes(d)?'solid':d==='cancel'?'none':'outline'} key={d} block disabled={busy} onClick={()=>respond(d)}>{card.kind==='permission'&&d==='accept'?'仅本轮允许':actions[d]}</Button>)}</Space>
    <div className="foot">关闭面板会保留待处理请求</div>
  </Sheet>;
}
export function Settings({close,opts,set,choices,creating,thread,info,running,onArchived}){
  const [savingArchive,setSavingArchive]=useState(false);
  const action=info.archived?'取消归档':'归档会话';
  async function changeArchive(){
    if(savingArchive||running||info.id!==thread)return;
    setSavingArchive(true);
    try{
      if(!info.archived&&!await Dialog.confirm({title:'归档会话？',content:'归档后可在“已归档”中查看和恢复。',confirmText:'归档',cancelText:'取消'}))return;
      await invoke('archive',{thread,archived:!info.archived});
      notify(info.archived?'已取消归档':'已归档');onArchived();
    }catch(e){
      if(/不支持的操作|不支持的请求/.test(e.message))Dialog.alert({title:'电脑端尚未支持归档',content:'请在所有任务结束后更新并重新启动电脑端 Pocket。当前会话已保留。',confirmText:'知道了'});
      else showError(e);
    }finally{setSavingArchive(false)}
  }
  const [section,change]=useState('');
  const update=o=>set(v=>({...v,...o}));const model=choices.models.find(m=>m.id===opts.model);
  const archiveButton=!creating&&thread===info.id&&!info.readonly&&
    <List mode="card" className="archive-actions">
      <List.Item disabled={running||savingArchive} onClick={changeArchive}
        prefix={<span className="archive-icon" aria-hidden="true">{info.archived?<UndoOutline/>:
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
            <rect x="3" y="4" width="18" height="4" rx="1.3"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4"/>
          </svg>}</span>}
        arrow={savingArchive?<DotLoading/>:<RightOutline/>}
        description={running?'任务结束后可操作':info.archived?'恢复到全部会话，继续对话':'移至「已归档」，可随时恢复'}>
        <span className="archive-title">{action}</span>
      </List.Item>
    </List>;
  if(info.archived)return <Sheet title="会话设置" close={close}>{archiveButton}</Sheet>;
  if(section)return <Sheet title={section==='model'?'选择模型':'选择电脑项目'} close={()=>change('')}>
    <List mode="card">{(section==='model'?[{id:'',label:'跟随电脑'},...choices.models]:choices.dirs.map(d=>({id:d,label:basename(d)}))).map(x=><List.Item key={x.id} description={x.id!==x.label?x.id:null} extra={opts[section]===x.id?<CheckCircleOutline color="var(--adm-color-primary)"/>:null} onClick={()=>{update(section==='model'?{model:x.id,effort:''}:{cwd:x.id});change('');}}>{x.label}</List.Item>)}</List></Sheet>;
  return <Sheet title="会话设置" close={close}><List mode="card" header="电脑端运行">
    {creating&&<List.Item prefix={<FolderOutline/>} extra={basename(opts.cwd)} onClick={()=>change('cwd')}>项目</List.Item>}
    <List.Item extra={model?.label||'跟随电脑'} onClick={()=>change('model')}>模型</List.Item>
    <List.Item><div className="lead">推理强度</div><Selector columns={3} value={[opts.effort]} onChange={v=>update({effort:v[0]||''})} options={[choice('默认',''),...(model?.efforts||['low','medium','high','xhigh']).map(e=>choice(({none:'关闭',minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'最大'})[e]||e,e))]}/></List.Item>
    <List.Item description="先讨论步骤，确认后再执行" extra={<Switch checked={opts.plan} onChange={v=>update({plan:v})}/>}>计划模式</List.Item></List>
    <div className="foot">手机新任务默认请求工作区写入权限。需要确认的操作会在当前会话中同步显示。</div>
    {archiveButton}
    <Button block color="primary" shape="rounded" onClick={close}>完成</Button></Sheet>;
}
export function Rich({text,onFile}){return <div className="md"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={{a:({children,href})=>href&&onFile&&!/^https?:/i.test(href)?<a role="button" onClick={onFile}>{children}</a>:<span>{children}{href&&/^https?:/i.test(href)?' ('+href+')':''}</span>,img:({alt})=><span>{alt||'图片'}</span>,table:({children})=><div className="table"><table>{children}</table></div>}}>{text}</Markdown></div>}
export function FilesPanel({thread,files,close}){
  const [file,setFile]=useState(null),[content,setContent]=useState(),[busy,setBusy]=useState(false);
  useEffect(()=>{if(!file)return;let valid=true;setContent(undefined);preview(thread,file).then(v=>{if(valid)setContent(v);}).catch(e=>{if(valid){showError(e);setContent(null);}});return()=>{valid=false;};},[file]);
  async function save(){setBusy(true);try{await invoke('save',{thread,file:file.id,name:file.name});notify('已保存到所选位置');}catch(e){showError(e);}finally{setBusy(false);}}
  if(file)return <Sheet title={file.name} close={()=>{setFile(null);setContent(undefined);}}>
    <Space block direction="vertical"><Button color="primary" block fill="outline" loading={busy} onClick={save}><DownlandOutline/> {window.PocketDesktop?"保存到电脑":"保存至手机"} · {size(file.size)}</Button>
    {content===undefined?<DotLoading/>:content?.image?<img className="photo" alt={file.name} src={content.image} onClick={()=>ImageViewer.show({image:content.image})}/>:content?.text!=null?<Card>{content.md?<Rich text={content.text}/>:<pre>{content.text}</pre>}{content.cut&&<Divider>预览为节选，保存可查看全文</Divider>}</Card>:<Empty description="保存后可用手机上的应用打开"/>}</Space>
  </Sheet>;
  return <Sheet title={'会话产物 · '+files.length} close={close}>{!files.length?<Empty description="还没有可读取的项目文件"/>:<List mode="card">{files.map(f=><List.Item key={f.id} prefix={/\.(png|jpe?g|gif|webp)$/i.test(f.name)?<PictureOutline/>:<FileOutline/>} description={f.path} extra={size(f.size)} onClick={()=>setFile(f)}>{f.name}</List.Item>)}</List>}<div className="foot">仅显示会话引用或修改、当前仍可访问的项目文件。内容为电脑上的最新版本。</div></Sheet>;
}
