import React,{createContext,useContext,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Check,FolderOpen,LockKeyhole,ShieldCheck,Shield,UnlockKeyhole,X,Minus} from 'lucide-react'
import {isMacDesktop} from './layout/desktopPlatform'
import {MacWindowControls} from './layout/MacWindowControls'
import './protection.css'

const modes=[
  ['free','自由模式','打开即用，本机业务资料和新备份不加密。',UnlockKeyhole],
  ['standard','标准保护','启动需要密码，新备份加密。本机业务资料仍为明文。',Shield],
  ['advanced','高级保护','同时加密本机业务数据库、资料镜像和新备份。',ShieldCheck],
] as const
const Access=createContext<ProtectionState|undefined>(undefined)
export const useProtection=()=>useContext(Access)
export const useTimersAllowed=()=>{
  const s=useProtection()
  return !s||(!s.migrating&&(!s.locked||s.allowTimers))
}
let migration:Promise<ProtectionState>|undefined
function resume(){
  if(!migration)migration=(async()=>{
    const current=await window.katanos!.lockStatus!()
    if(!current.migrating||current.locked)return current
    const {db}=await import('../services/db')
    await db.init()
    const {migrateStorageProtection}=await import('../services/storage')
    await migrateStorageProtection(current.advanced)
    return window.katanos!.finishProtection!()
  })().finally(()=>{migration=undefined})
  return migration
}

function Curtain({state,retry,failure}:{state:ProtectionState;retry:()=>void;failure:boolean}){
  const dialog=useRef<HTMLDialogElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const api=window.katanos!
  useLayoutEffect(()=>{
    const node=dialog.current!
    const block=(e:KeyboardEvent)=>{if(e.key==='Escape')e.preventDefault();e.stopPropagation()}
    document.documentElement.setAttribute('data-hk-locked','')
    window.addEventListener('keydown',block,true)
    window.addEventListener('keyup',block,true)
    node.showModal()
    input.current?.focus()
    void api.signalReady?.().catch(()=>{})
    const off=state.cold?api.onRequestClose?.(()=>void api.confirmClose?.('quit')):undefined
    return ()=>{
      off?.()
      window.removeEventListener('keydown',block,true)
      window.removeEventListener('keyup',block,true)
      document.documentElement.removeAttribute('data-hk-locked')
      node.close()
    }
  },[state.cold])
  async function submit(e:React.FormEvent){
    e.preventDefault()
    if(!input.current||busy||!input.current.value)return
    setBusy(true);setError('')
    const password=input.current.value;input.current.value=''
    try {await api.unlock!(password)}
    catch {setError('未解锁。请检查密码，连续出错时请稍等再试。');input.current?.focus()}
    finally{setBusy(false)}
  }
  const minimize=()=>void api.minimize()
  const close=()=>state.cold?void api.confirmClose?.('quit'):window.dispatchEvent(new Event('katanos:openExitPrompt'))
  const closeDisabled=state.migrating&&!state.cold
  const mac=isMacDesktop()
  return createPortal(<dialog className="hk-curtain" aria-label="管家保护" ref={dialog} onCancel={e=>e.preventDefault()}>
    <header>
      {mac&&<MacWindowControls close={close} minimize={minimize} closeDisabled={closeDisabled}/>}
      <span>Housekeeper</span>
      {!mac&&<>
        <button aria-label="最小化" onClick={minimize}><Minus size={18}/></button>
        <button aria-label="关闭管家" disabled={closeDisabled} onClick={close}><X size={18}/></button>
      </>}
    </header>
    <form onSubmit={submit} className="hk-protection">
      <LockKeyhole size={32} aria-hidden/>
      <h1>{state.damaged?'保护设置无法读取':state.locked?'解锁个人管家':'正在转换资料'}</h1>
      {state.damaged?<p role="alert">已停止载入。请保留资料和保护配置，检查本机存储。</p>:state.locked?
        <><p>{state.cold?'输入本机密码后才能载入资料。':state.allowExternal?'锁定期间，已授权的外部助手仍可工作。':'已暂停外部助手访问。'}</p>
        <input type="password" ref={input} autoComplete="off" aria-label="解锁密码" placeholder="输入密码" maxLength={256} required/>
        <button type="submit" disabled={busy} className="hk-protect-primary">{busy?'正在验证…':'解锁'}</button>
        {error&&<p role="alert">{error}</p>}</>:failure?<><p role="alert">转换还未完成。请检查存储空间和文件权限，保留资料目录后重试。</p><button type="button" onClick={retry}>重试转换</button></>:<p role="status">正在核对业务数据库和本机镜像，请保持窗口开启。</p>}
    </form>
  </dialog>,document.body)
}

export function ProtectionGate({children}:{children:React.ReactNode}){
  const api=window.katanos
  const [state,setState]=useState<ProtectionState>()
  const [failure,setFailure]=useState(false),[retry,setRetry]=useState(0)
  useEffect(()=>{
    if(!api?.lockStatus)return
    let alive=true
    const accept=(next:ProtectionState)=>{if(alive)setState(old=>old&&old.revision>next.revision?old:next)}
    const off=api.onLockChange?.(accept)
    void api.lockStatus().then(accept).catch(()=>{if(alive){setFailure(true);void api.signalReady?.()}})
    return ()=>{alive=false;off?.()}
  },[api])
  useEffect(()=>{
    if(!state?.migrating||state.locked)return
    setFailure(false)
    void resume().catch(()=>setFailure(true))
  },[state?.migrating,state?.locked,retry])
  if(!api?.lockStatus)return <>{children}</>
  if(!state)return <p className="p-6 text-white" role="status">{failure?'保护状态无法确认，已停止载入。':'正在启动个人管家…'}</p>
  return <Access.Provider value={state}>
    {!state.cold&&children}
    {(state.locked||state.migrating)&&<Curtain state={state} retry={()=>setRetry(i=>i+1)} failure={failure}/>}
  </Access.Provider>
}

export function ProtectionSettings(){
  const state=useProtection()
  if(!state)return <p>请在桌面版中设置保护。</p>
  return <SettingsForm state={state} key={state.revision}/>
}
function SettingsForm({state}:{state:ProtectionState;key?:number}){
  const [draft,set]=useState(state),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const api=window.katanos!
  const update=(change:Partial<ProtectionState>)=>set(d=>({...d,...change}))
  const free=draft.level==='free'
  const save=async(e:React.FormEvent<HTMLFormElement>)=>{
    e.preventDefault()
    if(busy||state.locked)return
    const data=new FormData(e.currentTarget)
    const password=String(data.get('next')||''),current=String(data.get('current')||'')
    if(!free&&password!==data.get('repeat'))return setError('两次密码不一致。')
    if(!free&&(state.level==='free'||password)&&password.trim().length<8)return setError('密码至少需要 8 位。')
    setError('');setBusy(true)
    try{
      const {flushPendingEdits}=await import('../services/pendingEdits')
      await flushPendingEdits()
      const {flushStorage}=await import('../services/storage')
      await flushStorage()
      await api.configureLock!({...draft,password:free?'':password,current})
    }catch{setError('未能应用设置。请核对当前密码、锁定时间和本机存储。')}
    finally{setBusy(false)}
  }
  return <section className="hk-protection">
    <h2>安全与接入</h2>
    <p role="status">当前使用{modes.find(m=>m[0]===state.level)?.[1]} · 仅在本机生效</p>
    <form onSubmit={save}>
      <fieldset disabled={busy||state.locked}>
        <legend>资料保护</legend>
        {modes.map(([id,title,caption,Icon])=><label key={id} className="hk-protect-choice">
          <input aria-label={title} type="radio" name="protection-level" checked={draft.level===id} onChange={()=>update({level:id,mode:id==='free'?'off':draft.mode==='off'?'startup':draft.mode})}/>
          <Icon size={20}/><span><strong>{title}</strong><small>{caption}</small></span>{state.level===id&&<Check size={17} aria-label="已启用"/>}
        </label>)}
        {!free&&<div className="hk-protect-group">
          <label className="hk-protect-row">登录后<select aria-label="登录后" value={draft.mode} onChange={e=>update({mode:e.target.value as ProtectionState['mode']})}>
            <option value="startup">本次运行保持解锁</option><option value="idle">空闲后自动锁定</option>
          </select></label>
          {draft.mode==='idle'&&<label className="hk-protect-row">空闲分钟数<input type="number" min={1} max={1440} required value={draft.minutes||''} onChange={e=>update({minutes:Number(e.target.value)})}/></label>}
          <label><input type="checkbox" checked={draft.allowExternal} onChange={e=>update({allowExternal:e.target.checked})}/>锁定时允许已授权助手继续工作</label>
          <label><input type="checkbox" checked={draft.allowTimers} onChange={e=>update({allowTimers:e.target.checked})}/>锁定时允许运行定时任务</label>
          <small>每次启动需先解锁一次。再次锁定后按上方选择运行，后台仅在本次会话中保留解密能力。已开始的任务会正常收尾。</small>
        </div>}
        {(state.level!=='free'||!free)&&<div className="hk-protect-group">
          {state.level!=='free'&&<label className="hk-protect-row">当前密码<input type="password" name="current" autoComplete="off" maxLength={256} required/></label>}
          {!free&&<><label className="hk-protect-row">新密码<input type="password" name="next" autoComplete="new-password" maxLength={256} placeholder={state.level==='free'?'至少 8 位':'不改密码可留空'} required={state.level==='free'}/></label>
          <label className="hk-protect-row">确认密码<input type="password" name="repeat" autoComplete="new-password" maxLength={256}/></label></>}
        </div>}
        {!free&&<small>请妥善保管密码。旧备份仍需原密码，忘记后无法找回。已有历史副本、手动导出的报表、外部助手交接文件和缓存不随模式转换。</small>}
        {state.level==='advanced'&&draft.level!=='advanced'&&<p role="alert">应用后，本机业务数据库和资料镜像将恢复为明文。</p>}
        {error&&<p role="alert">{error}</p>}
        <div className="hk-protect-actions">
          <button type="submit" className="hk-protect-primary" disabled={free&&state.level==='free'}>{busy?'正在应用…':'应用保护设置'}</button>
          {state.level!=='free'&&<button type="button" onClick={()=>void api.lockNow!()}>立即锁定</button>}
        </div>
      </fieldset>
    </form>
    <h3>Dot 和 Codex</h3>
    {isMacDesktop()?<>
      <p>请先安装 Node.js，再从下方打开接入文件夹。在终端中切换到这个文件夹，运行以下命令查看可用功能。</p>
      <code>node scripts/housekeeper.cjs capabilities --start</code>
      <p>使用 Codex 时，可在同一文件夹运行以下命令安装接入说明。</p>
      <code>node scripts/install-housekeeper-skill.cjs</code>
    </>:<p>把文件夹中的 housekeeper.cmd 路径交给本机助手。Codex 用户也可以双击 install-skill.cmd 安装接入说明。无需另外安装 Node。</p>}
    <button type="button" onClick={()=>void api.externalAccessFolder?.().catch(()=>setError(isMacDesktop()?'请在访达中右键点按应用并选择「显示包内容」，然后打开 Contents/Resources/assistant。':'请从完整解压的程序目录打开 assistant 文件夹。'))}><FolderOpen size={16}/>打开接入文件夹</button>
  </section>
}

/** Restore uses the password set when that specific backup was made. It does
 * not change this machine's settings or grant an assistant access. */
export async function readProtectedBackup(data:any):Promise<any|undefined>{
  if(!data||typeof data!=='object'||!Object.hasOwn(data,'housekeeperEncryption'))return data
  const en=document.documentElement.lang.startsWith('en')
  const api=window.katanos
  if(!api?.openProtectedBackup||data.kind!=='backup')throw Error(en?'Select a complete encrypted backup.':'请选择完整的加密备份。')
  return new Promise((resolve)=>{
    const dialog=document.createElement('dialog')
    dialog.className='hk-backup-password hk-protection'
    dialog.setAttribute('aria-label',en?'Unlock backup':'解密备份')
    const form=document.createElement('form'),title=document.createElement('h2'),hint=document.createElement('p')
    title.textContent=en?'Unlock backup':'解密备份'
    hint.textContent=en?'Enter the password used when this backup was created.':'请使用创建这份备份时设置的密码。'
    const pwd=document.createElement('input')
    pwd.type='password';pwd.autocomplete='off';pwd.maxLength=256;pwd.required=true
    pwd.setAttribute('aria-label',en?'Backup password':'备份密码')
    const cancel=document.createElement('button'),ok=document.createElement('button')
    cancel.type='button';cancel.textContent=en?'Cancel':'取消'
    ok.type='submit';ok.className='hk-protect-primary';ok.textContent=en?'Unlock and review':'解密并查看'
    const actions=document.createElement('div')
    actions.className='hk-protect-actions'
    actions.append(cancel,ok);form.append(title,hint,pwd,actions)
    dialog.append(form);document.body.append(dialog)
    let closed=false
    function finish(value?:any){
      if(closed)return
      closed=true;pwd.value='';off?.();dialog.close();dialog.remove();resolve(value)
    }
    const off=api.onLockChange?.(s=>{if(s.locked)finish()})
    cancel.onclick=()=>finish()
    dialog.oncancel=()=>finish()
    form.onsubmit=async e=>{
      e.preventDefault()
      if(closed||ok.disabled)return
      ok.disabled=true
      const credential=pwd.value;pwd.value=''
      try{finish(await api.openProtectedBackup!(data,credential))}
      catch{hint.setAttribute('role','alert');hint.textContent=en?'Incorrect password or damaged backup. Your data is unchanged.':'密码不正确或备份损坏，未修改当前资料。';pwd.focus()}
      finally{ok.disabled=false}
    }
    dialog.showModal();pwd.focus()
  })
}
