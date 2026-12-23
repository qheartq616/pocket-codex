import React from 'react';
import {ConfigProvider,Message} from '@chatui/core/es/index.js';
import {Composer} from '@chatui/core/es/components/Composer/index.js';
import {PullToRefresh} from 'antd-mobile';
import {DownOutline} from 'antd-mobile-icons';

// Take the snapshot before React changes the list. A poll can remove the first
// page item and append a new one at the same time, so height deltas alone fail.
export default class ReadingChat extends React.Component {
  box=React.createRef();
  following=true;
  state={away:false};
  gap=()=>{const el=this.box.current;return el.scrollHeight-el.clientHeight-el.scrollTop};
  follow=value=>{
    this.following=value;
    if(this.state.away===value)this.setState({away:!value});
  };
  bottom=()=>{
    const el=this.box.current;
    el.scrollTop=el.scrollHeight;
    this.follow(true);
  };
  componentDidMount(){
    this.bottom();
    if(typeof ResizeObserver==='undefined')return;
    this.observer=new ResizeObserver(()=>{if(this.following&&this.box.current)this.bottom()});
    this.observer.observe(this.box.current);
    this.observer.observe(this.box.current.querySelector('.MessageList'));
  }
  componentWillUnmount(){this.observer?.disconnect()}
  getSnapshotBeforeUpdate(prev){
    const el=this.box.current;
    if(this.following&&this.gap()<=12)return null;
    const top=el.getBoundingClientRect().top;
    const anchor=Array.from(el.querySelectorAll('.Message[data-id]')).find(n=>n.getBoundingClientRect().bottom>top);
    return {anchor,offset:anchor?.getBoundingClientRect().top,y:el.scrollTop};
  }
  componentDidUpdate(prev,old,snap){
    const el=this.box.current;
    if(!snap){
      if(prev.messages!==this.props.messages)this.bottom();
      return;
    }
    const delta=snap.anchor?.isConnected?snap.anchor.getBoundingClientRect().top-snap.offset:0;
    if(Math.abs(delta)>.5)el.scrollTop+=delta;
    else if(!snap.anchor?.isConnected&&el.scrollTop!==snap.y)el.scrollTop=snap.y;
    this.follow(this.gap()<=12);
  }
  render(){
    const {messages,renderNavbar,renderBeforeMessageList,renderQuickReplies,renderMessageContent,onRefresh,composerRef,onInputChange,Composer:Input=Composer,text,inputOptions,placeholder,onBeforeSend,onSend}=this.props;
    const list=<div className="MessageList">{messages.map(m=><Message key={m._id} {...m} renderMessageContent={renderMessageContent}/>)}</div>;
    return <ConfigProvider locale="zh-CN" colorScheme={document.documentElement.dataset.theme||'light'}><div className="ChatApp" data-x="false">
      {renderNavbar()}
      <div className="MessageContainer reading">
        <div className="MessageContainer-before">{renderBeforeMessageList()}</div>
        <div className="PullToRefresh reading-scroll" ref={this.box} onScroll={()=>this.follow(this.gap()<=2)}>
          <PullToRefresh disabled={!onRefresh} onRefresh={onRefresh||noop}>{list}</PullToRefresh>
        </div>
        {this.state.away&&<button type="button" className="reading-latest" aria-label="回到最新消息" onClick={()=>{const box=this.box.current;box.scrollTo({top:box.scrollHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}}><DownOutline/></button>}
      </div>
      <div className="ChatFooter">{renderQuickReplies()}
        <div className="compose-line"><Input ref={composerRef} text={text} onChange={onInputChange} inputOptions={inputOptions} placeholder={placeholder} onBeforeSend={onBeforeSend} onSend={onSend}/>{this.props.attachmentButton}</div>
      </div>
    </div></ConfigProvider>
  }
}
const noop=async()=>{};
