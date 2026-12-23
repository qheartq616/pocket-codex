import React,{useEffect,useState} from 'react';
import {Button,ProgressBar,Card,Dialog,Empty,Input,List,NavBar,Popup,Selector,Space,Tag,TextArea,Toast,Switch,ImageViewer,DotLoading,Result,Steps,Divider} from 'antd-mobile';
import {CheckShieldOutline,CloseOutline,FileOutline,PictureOutline,ScanCodeOutline,LockOutline,LinkOutline,DownlandOutline,CheckCircleOutline,FolderOutline,UndoOutline,RightOutline} from 'antd-mobile-icons';
import {ConsoleBlock,haptic} from './workbench';
import Markdown,{defaultUrlTransform} from 'react-markdown';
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
      <Steps.Step title="打开电脑端" description="打开 Codex，在新会话说“连接手机”。"/>
      <Steps.Step title="扫描一次性配对码" description="二维码 5 分钟内有效。过期后，请在 Codex 重新生成。"/>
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
    setBusy(true);try{await invoke('answer',{key:card.key,thread:card.thread,turn:card.turn,choice,answers});haptic();notify('已提交');close();refresh();}catch(e){showError(e);}finally{setBusy(false);}
  }
  return <Sheet title={card.title} close={close}>
    {card.detail&&<Card title={<Space><CheckShieldOutline/>请求详情</Space>}><pre>{card.detail}</pre></Card>}
    {card.questions.map(q=>{const set=v=>setAnswers(old=>({...old,[q.id]:v}));const selected=answers[q.id]||[];
      return <Card key={q.id} title={q.header||'问题'} className="question"><div className="lead">{q.question}{q.optional?'（可选）':''}</div>
        {!!q.options?.length&&<Selector showCheckMark columns={1} multiple={!!q.multiple} value={selected} onChange={set} options={q.options.map(o=>({...choice(o.label,o.label),description:o.description}))}/>}
        {(!q.options?.length||q.isOther)&&!q.isSecret&&<TextArea className="gap" autoSize={{minRows:2,maxRows:6}} maxLength={4096} placeholder={q.options?.length?'或输入其他回答':'填写答案'} value={q.options?.some(o=>o.label===selected[0])?'':selected[0]||''} onChange={v=>set([v])}/>}
        {(!q.options?.length||q.isOther)&&q.isSecret&&<Input className="gap" placeholder={q.options?.length?'或填写其他答案':'填写答案'} type={q.isSecret?'password':'text'} value={q.options?.some(o=>o.label===selected[0])?'':selected[0]||''} onChange={v=>set([v])}/>}
      </Card>})}
    <Space direction="vertical" block className="gap">{card.decisions.map((d,i)=><Button size="large" color={d==='decline'?'danger':d==='cancel'?'default':'primary'} fill={i===0&&['submit','accept'].includes(d)?'solid':d==='cancel'?'none':'outline'} key={d} block disabled={busy} onClick={()=>respond(d)}>{card.kind==='permission'&&d==='accept'?'仅本轮允许':actions[d]}</Button>)}</Space>
    <div className="foot">关闭面板会保留待处理请求</div>
  </Sheet>;
}
export function Settings({management,close,opts,set,choices,creating,thread,info,running,onArchived}){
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
    <List.Item><div className="lead">推理档位</div><Selector columns={3} value={[opts.effort]} onChange={v=>update({effort:v[0]||''})} options={[choice('默认',''),...(model?.efforts||['low','medium','high','xhigh']).map(e=>choice(e,e))]}/></List.Item>
    <List.Item description="先讨论步骤，确认后再执行" extra={<Switch checked={opts.plan} onChange={v=>update({plan:v})}/>}>计划模式</List.Item></List>
    {management}
    {archiveButton}
    <Button block color="primary" shape="rounded" onClick={close}>完成</Button></Sheet>;
}
export const ImageFiles=React.createContext(null);
function normalizePath(value){
  return String(value||'').replace(/\\/g,'/').replace(/^file:\/\/\//i,'').replace(/^\/\/\?\//,'').replace(/^\/(?=[a-z]:\/)/i,'').replace(/^\.\//,'').toLowerCase();
}
function InlineImage({src,alt}){
  const context=React.useContext(ImageFiles);
  let path='';
  try{path=normalizePath(decodeURIComponent(src||''))}catch{}
  const base=normalizePath(context?.cwd).replace(/\/$/,'');
  const file=path&&context?.files?.find(item=>{
    const relative=normalizePath(item.path);
    return relative&&(path===relative||path===base+'/'+relative);
  });
  if(!file)return <span>{alt||'图片'} · 暂无可预览文件</span>;
  return <Photo key={file.id} file={file} alt={alt||file.name} thread={context.thread} open={context.open}/>;
}
async function gallery(thread,file,image,files){
  const images=[image],items=[file];let bytes=file.size;
  for(const other of files||[]){
    if(other.id===file.id||!/[.](png|gif|webp|jpe?g)$/i.test(other.name)||bytes+other.size>12000000||items.length>=10)continue;
    try{const content=await preview(thread,other);if(content?.image){images.push(content.image);items.push(other);bytes+=other.size}}catch{}
  }
  const save=async index=>{const selected=items[index];try{await invoke('save',{thread,file:selected.id,name:selected.name,size:selected.size});notify('已保存')}catch(error){showError(error)}};
  ImageViewer.Multi.show({images,imageRender:(src,{ref,index})=><img ref={ref} src={src} onContextMenu={event=>{event.preventDefault();save(index)}}/>,renderFooter:(_,index)=><Button onClick={event=>{event.stopPropagation();save(index)}}>保存图片</Button>});
}
function Photo({file,alt,thread,open}){
  const context=React.useContext(ImageFiles);
  const [image,setImage]=useState(''),[failed,setFailed]=useState(false),[attempt,retry]=useState(0);
  const anchor=React.useRef(null);
  useEffect(()=>{
    if(file.size>6000000)return;
    let active=true;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      preview(thread,file).then(result=>{
        if(active){if(result?.image)setImage(result.image);else setFailed(true)}
      }).catch(()=>{if(active)setFailed(true)});
    },{rootMargin:'240px'});
    observer.observe(anchor.current);
    return()=>{active=false;observer.disconnect()};
  },[thread,file.id,attempt]);
  if(file.size>6000000)return <button className="inline-photo" onClick={open}>{alt} · 大图请从文件页保存</button>;
  return <button ref={anchor} type="button" className="inline-photo" onPointerDown={event=>event.stopPropagation()} onContextMenu={event=>{event.preventDefault();event.stopPropagation();if(image)invoke('save',{thread,file:file.id,name:file.name,size:file.size}).then(()=>notify('已保存')).catch(showError)}} aria-label={alt} onClick={()=>{
    if(failed){setFailed(false);setImage('');retry(value=>value+1)}
    else if(image)gallery(thread,file,image,context?.files);
  }}>{failed?alt+' · 加载失败，点此重试':image?<img alt={alt} src={image} onError={()=>setFailed(true)}/>:<span>正在加载图片 <DotLoading/></span>}</button>;
}
function openHtml(thread,file,ports){
  return invoke('browse',{thread,file:file.id,name:file.name,size:file.size,legacy:!ports}).catch(showError);
}
export async function browse(value,ports){
  try{
    const url=new URL(/^(localhost|127\.0\.0\.1):/i.test(value)?'http://'+value:value);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('仅支持 HTTP 和 HTTPS 网址');
    if(['localhost','127.0.0.1'].includes(url.hostname)){
      if(!ports)throw Error('请先加载电脑端 2.2.2，才能浏览电脑本机项目');
      if(url.protocol!=='http:'||!ports.includes(Number(url.port)))throw Error('请使用已启用的 HTTP 开发端口，例如 localhost:5173');
    }
    await invoke('browse',{url:url.href});
  }catch(error){showError(error)}
}
export function addressDialog(ports){
  let address='';
  Dialog.confirm({title:'打开网址',content:<><Input placeholder="localhost:5173 或 https://…" clearable onChange={value=>address=value.trim()}/><div className="foot">{ports?'电脑可预览端口 '+ports.join('、'):'电脑端更新后可浏览 localhost'}</div></>,confirmText:'打开',cancelText:'取消',onConfirm:()=>browse(address,ports)});
}
function webLink(value){return /^(?:https?:\/\/|(?:localhost|127\.0\.0\.1):\d+)/i.test(value||'')}
function Link({children,href}){
  const context=React.useContext(ImageFiles);
  if(!href)return <span>{children}</span>;
  if(webLink(href))return <a role="link" onClick={event=>{event.preventDefault();browse(href,context?.ports)}}>{children}</a>;
  let path='';
  try{path=normalizePath(decodeURIComponent(href.split(/[?#]/)[0]))}catch{}
  const base=normalizePath(context?.cwd).replace(/\/$/,'');
  const html=context?.files?.find(item=>/\.html?$/i.test(item.name)&&[normalizePath(item.path),base+'/'+normalizePath(item.path)].includes(path));
  return <a role="button" onClick={()=>html?openHtml(context.thread,html,context.ports):context?.open()}>{children}</a>;
}
function localLinks(){
  return tree=>{
    function visit(node){
      if(!node.children||['link','linkReference','code'].includes(node.type))return;
      node.children=node.children.flatMap(child=>{
        if(child.type==='inlineCode'&&/^(?:https?:\/\/|localhost:|127\.0\.0\.1:)\S+$/i.test(child.value))return [{type:'link',url:child.value,children:[child]}];
        if(child.type!=='text'){visit(child);return [child]}
        const parts=[];let offset=0;
        for(const match of child.value.matchAll(/(?:localhost|127\.0\.0\.1):\d{1,5}(?:[/?#][^\s，。！？；、<>）)]*)?/gi)){
          if(match.index&&/[\w./-]/.test(child.value[match.index-1]))continue;
          parts.push({type:'text',value:child.value.slice(offset,match.index)},{type:'link',url:'http://'+match[0],children:[{type:'text',value:match[0]}]});offset=match.index+match[0].length;
        }
        parts.push({type:'text',value:child.value.slice(offset)});return parts;
      });
    }
    visit(tree);
  };
}
function transform(url,key){
  if(key==='href'&&(webLink(url)||/\.html?(?:[?#].*)?$/i.test(url)))return url;
  if(key==='src'&&/\.(?:png|jpe?g|gif|webp)$/i.test(url)&&!/^(?:https?:|\/\/|data:)/i.test(url))return url;
  return defaultUrlTransform(url);
}
export function Rich({text,onFile}){return <div className="md"><Markdown remarkPlugins={[remarkGfm,localLinks]} urlTransform={transform} skipHtml components={{pre:({children})=>{const code=React.Children.toArray(children)[0];return <ConsoleBlock text={String(code?.props?.children??'')} language={code?.props?.className?.replace('language-','')||'text'}/>},a:Link,img:InlineImage,table:({children})=><div className="table"><table>{children}</table></div>}}>{text}</Markdown></div>}
export function TransferBar({value,label}){
  const [cancelling,setCancelling]=useState(false);
  if(!value)return null;
  const {id,sent,total}=value,percent=total>0?Math.min(100,Math.floor(sent*100/total)):0;
  const finalizing=total>=0&&sent===total;
  return <div className="file-transfer" aria-live="polite">
    <div><strong>{cancelling?'正在取消':finalizing?'正在保存':label} {total>0&&percent+'%'}</strong>
      <span>{size(sent)}{total>0&&' / '+size(total)}</span>
      <Button fill="none" color="danger" size="mini" disabled={cancelling||finalizing} onClick={async()=>{
        setCancelling(true);try{await invoke('cancelTransfer',{transfer:id})}catch(error){setCancelling(false);showError(error)}
      }}>取消</Button>
    </div>
    {value.speed>0&&<small>{size(value.speed)}/s {value.eta>0&&(' · 约 '+value.eta+' 秒')}</small>}
    <ProgressBar className={total<0?'unknown-total':''} percent={total<0?35:percent} rounded/>
  </div>;
}
export function FilesPanel({thread,files,close,ports,download,setDownload}){
  const [file,setFile]=useState(null),[content,setContent]=useState(),[busy,setBusy]=useState(false);
  useEffect(()=>{if(!file)return;let valid=true;setContent(undefined);preview(thread,file).then(v=>{if(valid)setContent(v);}).catch(e=>{if(valid){showError(e);setContent(null);}});return()=>{valid=false;};},[file]);
  async function save(){setBusy(true);try{await invoke('save',{thread,file:file.id,name:file.name,size:file.size},setDownload);notify('已保存到所选位置');}catch(e){showError(e);}finally{setDownload(null);setBusy(false);}}
  if(file)return <Sheet title={file.name} close={()=>{if(!busy){setFile(null);setContent(undefined)}}}>
    <Space block direction="vertical">{/[.]html?$/i.test(file.name)&&<Button block color="primary" onClick={()=>openHtml(thread,file,ports)}>浏览网页</Button>}<Button color="primary" block fill="outline" loading={busy} disabled={!!download} onClick={save}><DownlandOutline/> {window.PocketDesktop?"保存到电脑":"保存至手机"} · {size(file.size)}</Button>
    {download&&<TransferBar key={download.id} value={download} label="下载中"/>}
    {content===undefined?<DotLoading/>:content?.image?<img className="photo" alt={file.name} src={content.image} onClick={()=>gallery(thread,file,content.image,files)}/>:content?.text!=null?<Card>{content.md?<Rich text={content.text}/>:<pre>{content.text}</pre>}{content.cut&&<Divider>预览为节选，保存可查看全文</Divider>}</Card>:<Empty description="保存后可用手机上的应用打开"/>}</Space>
  </Sheet>;
  return <Sheet title={'会话产物 · '+files.length} close={close}>{!files.length?<Empty description="还没有可读取的项目文件"/>:<List mode="card">{files.map(f=><List.Item key={f.id} prefix={/\.(png|jpe?g|gif|webp)$/i.test(f.name)?<PictureOutline/>:<FileOutline/>} description={f.path} extra={size(f.size)} onClick={()=>setFile(f)}>{f.name}</List.Item>)}</List>}<div className="foot">仅显示会话引用或修改、当前仍可访问的项目文件。内容为电脑上的最新版本。</div></Sheet>;
}
