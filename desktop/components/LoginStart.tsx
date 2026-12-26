import React, {useEffect, useRef, useState} from 'react';
import {isMacDesktop} from './layout/desktopPlatform';

type Status = Awaited<ReturnType<NonNullable<NonNullable<Window['katanos']>['loginStartStatus']>>>;
const states: Record<Status,string> = {
  enabled:'已开启', off:'已关闭', disabled:'Windows 已禁用此启动项',
  other:'发现其他启动项，请在 Windows 启动应用中核对。',
  unavailable:'仅正式安装的 Windows 版可设置。',
};

const macStates: Record<Status,string> = {
  ...states,
  disabled:'请在「系统设置」的「通用」中打开「登录项」，允许个人管家在登录时打开。',
  other:'请在「系统设置」中核对个人管家的登录项。',
  unavailable:'请先将个人管家移至「应用程序」文件夹。',
};

export default function LoginStart() {
  const mac = isMacDesktop();
  const [status,setStatus]=useState<Status>();
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  const revision=useRef(0), saving=useRef(false);
  useEffect(()=>{
    const read=async()=>{
      if(saving.current)return;
      const request=++revision.current;
      try {
        const value=await window.katanos?.loginStartStatus?.();
        if(request===revision.current){setStatus(value??'unavailable');setFailed(false);}
      } catch {
        if(request===revision.current){setStatus(undefined);setFailed(true);}
      }
    };
    void read();
    window.addEventListener('focus',read);
    return ()=>{revision.current++;window.removeEventListener('focus',read);};
  },[]);
  const change=async(enabled:boolean)=>{
    if(saving.current||!window.katanos?.setLoginStart)return;
    const request=++revision.current;
    saving.current=true;setBusy(true);setFailed(false);
    try {
      const value=await window.katanos.setLoginStart(enabled);
      if(request===revision.current){
        setStatus(value);
        setFailed(enabled?value!=='enabled':value!=='off'&&value!=='other');
      }
    } catch {
      if(request===revision.current){setStatus(undefined);setFailed(true);}
    } finally {
      saving.current=false;
      if(request===revision.current)setBusy(false);
    }
  };
  return <section className="space-y-1 text-sm" aria-label={mac?'Mac 登录启动':'Windows 登录启动'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" role="switch" checked={status==='enabled'}
          disabled={busy||!status||status==='unavailable'||status==='other'||(mac&&status==='disabled')||!window.katanos?.setLoginStart}
          style={{accentColor:'var(--hk-accent)'}} onChange={e=>void change(e.target.checked)}/>
        {mac?'登录 Mac 时打开个人管家':'登录 Windows 后在托盘启动'}
      </label>
      <span role="status" style={{color:'var(--hk-muted)'}}>{busy?'正在设置…':status?(mac?macStates:states)[status]:failed?'状态未知':'读取中…'}</span>
    </div>
    <p className="text-xs leading-relaxed" style={{color:'var(--hk-muted)'}}>
      {mac?'此开关仅影响当前 Mac 用户。退出个人管家后，后台任务会暂停，直到再次启动。':'此开关仅影响当前 Windows 用户。彻底退出个人管家后，后台任务会暂停，直到再次启动。'}
    </p>
    {failed&&<p role="alert">{mac?'未能确认登录项，请在「系统设置」中核对后重新打开本页。':'未能确认启动项，请检查 Windows 启动应用后重新打开本页。'}</p>}
  </section>;
}
