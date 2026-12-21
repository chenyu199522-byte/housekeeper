import React, { useRef, useState } from 'react';
import type { modulesService } from '../../services/modules';

interface Props {
  items: ReturnType<typeof modulesService.getNavItems>;
  activePage: string;
  afterActivity?: React.ReactNode;
  navigate: (page:string) => Promise<void> | void;
}

// Keep navigation feedback local. The editor and its unsaved text stay mounted
// while the destination module loads and the pending save is confirmed.
export function ModuleNavigation({items,activePage,navigate,afterActivity}: Props) {
  const [pending,setPending]=useState('');
  const latest=useRef(0);
  const open=async (id:string)=>{
    const ticket=++latest.current;
    setPending(id);
    try { await navigate(id); }
    finally { if (ticket===latest.current) setPending(''); }
  };
  return <>
    {items.map(({id,label,icon:Icon})=>(
      <React.Fragment key={id}>
      <button data-hk-route={id} type="button" onClick={()=>void open(id)}
        aria-busy={pending===id || undefined} aria-current={id===activePage?'page':undefined}
        className="hk-nav-item hk-press w-full flex items-center gap-4 px-4 py-3 rounded-2xl">
        <Icon size={18} className="shrink-0" aria-hidden="true"/>
        <span className="font-medium tracking-wide text-sm">{label}</span>
        {pending===id && <span aria-hidden="true" className="hk-opening">加载中</span>}
      </button>
      {id==='assistantActivity' && afterActivity}
      </React.Fragment>
    ))}
    <span role="status" className="sr-only">{pending?'正在打开'+items.find(item=>item.id===pending)?.label:''}</span>
  </>;
}
