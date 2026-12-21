import React,{useLayoutEffect,useRef,useState} from 'react';
import {ArrowUp} from 'lucide-react';
import {collapseDistance,sizeWorkspace} from './workspacePolicy';
import './workspaceHeading.css';

// Reuse window chrome when the full page heading is above the viewport.
// Only the heading subscribes. No shell re-render for each wheel event, no
// document height changes, and no interception of scroll or keyboard events.
export default function WorkspaceHeading({page,label,english,children}:{
  page:string;label:string;english:boolean;children:React.ReactNode;
}){
  const [title,setTitle]=useState('');
  const scrollRoot=useRef<HTMLElement|null>(null);
  const button=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    const main=document.getElementById('hk-main-content');
    if(!main)return;
    let distance=80,shown='',frame=0,wasDeep=false;
    function update(){
      frame=0;
      const pane=scrollRoot.current;
      const deep=!!pane&&pane.isConnected&&pane.scrollTop>=distance;
      wasDeep=deep;
      const host=deep?main!.querySelector<HTMLElement>('.ve-host[data-section-label]'):null;
      // A wallet has its own pinned identity and a tab strip.
      const hidden=!deep||host?.hasAttribute('data-studio-editing')||main!.querySelector('.wallet-detail');
      const section=english?undefined:host?.dataset.sectionLabel;
      const next=hidden?'':section||label;
      if(next!==shown){
        shown=next;
        setTitle(next);
      }
    }
    function schedule(){
      if(!frame)frame=requestAnimationFrame(update);
    }
    function resize(){
      sizeWorkspace(main!,window.innerWidth,window.innerHeight,main!.clientWidth);
      distance=collapseDistance(main!.clientHeight);
      schedule();
    }
    function scroll(e:Event){
      const el=e.target;
      if(!(el instanceof HTMLElement))return;
      if(el!==main){
        if(el.closest('dialog,[role=dialog],textarea,[contenteditable=true],[data-studio-editing],.wallet-detail'))return;
        // Independent reading panes (for instance the journal and search results)
        // return to their own start. Never take over a short dropdown or sheet.
        if(el!==scrollRoot.current&&(el.clientHeight<main!.clientHeight*.43||
          el.clientWidth<main!.clientWidth*.38||main!.scrollTop>=distance))return;
      }
      if(el===scrollRoot.current&&(el.scrollTop>=distance)===wasDeep)return;
      scrollRoot.current=el;
      schedule();
    }
    function sectionChanged(){scrollRoot.current=main;schedule();}
    scrollRoot.current=main;
    setTitle('');
    resize();
    main.addEventListener('scroll',scroll,{capture:true,passive:true});
    main.addEventListener('hk-section-change',sectionChanged);
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(resize);
    observer?.observe(main);
    window.addEventListener('resize',resize);
    return ()=>{
      cancelAnimationFrame(frame);observer?.disconnect();
      main.removeEventListener('scroll',scroll,true);
      main.removeEventListener('hk-section-change',sectionChanged);
      window.removeEventListener('resize',resize);
      scrollRoot.current=null;
    };
  },[page,label,english]);
  if(!title)return <>{children}</>;
  const action=english?'Back to top':'返回顶部';
  return <button type="button" className="hk-section-heading window-no-drag" ref={button}
      title={title+' · '+action} aria-label={title+' · '+action}
      onClick={()=>{
        const root=scrollRoot.current;
        if(!root?.isConnected)return;
        root.scrollTop=0;
        const main=document.getElementById('hk-main-content');
        if(main&&root!==main)main.scrollTop=0;
        if(document.activeElement===button.current)main?.focus({preventScroll:true});
      }}>
    <span>{title}</span><ArrowUp size={15} aria-hidden="true"/>
  </button>;
}
