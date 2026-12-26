import React,{useEffect,useRef,useState} from 'react';
import {Check,ImagePlus,Layers,Trash2} from 'lucide-react';
import {cancelArtwork,changeArtwork,previewArtwork,useArtworkLibrary,type PackInfo,type Preview} from '../services/artwork';
import {financeArtworkSlots} from './financeArtworkSlots';
import defaultLogo from '../assets/yu/home.svg';
import {isMacDesktop} from './layout/desktopPlatform';
import './artwork-settings.css';

const labels:Record<string,string>={'app.logo':'侧栏标志','app.tray':isMacDesktop()?'菜单栏图标':'托盘图标',...financeArtworkSlots};
function Summary({item}:{item:PackInfo}){
  return <span className="art-summary"><strong>{item.name}</strong><small>v{item.version} · {item.count} 张</small></span>;
}
export default function ArtworkSettings(){
  const {packs,active,assets,warning}=useArtworkLibrary();
  const [preview,setPreview]=useState<Preview|null>(null);
  const [removing,setRemoving]=useState<string|null>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const alive=useRef(true);
  const title=useRef<HTMLHeadingElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const removingPack=packs.find(p=>p.key===removing);
  const current=packs.find(p=>p.key===active);
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[]);
  useEffect(()=>{
    if(!preview)return;
    title.current?.focus();
    return ()=>cancelArtwork(preview.token);
  },[preview]);
  function end(message=''){
    setPreview(null);setRemoving(null);setError('');setNotice(message);
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  }
  async function run(fn:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{await fn()}
    catch(e){setError(e instanceof Error?e.message:'素材操作失败，请重试。')}
    finally{if(alive.current)setBusy(false)}
  }
  async function pick(key:string|null){
    const p=await previewArtwork(key);
    if(!p)return;
    if(!alive.current){cancelArtwork(p.token);return}
    if(key){try{await changeArtwork('confirm',p.token);end('已启用「'+p.info.name+'」')}finally{cancelArtwork(p.token)}}
    else setPreview(p);
  }
  const entries=Object.keys(preview?.assets||{});
  const supported=entries.filter(k=>Object.hasOwn(labels,k));
  const cards=supported.filter(k=>k.startsWith('card.'));
  const icons=supported.filter(k=>!k.startsWith('card.'));
  const samples=icons.filter(k=>k!=='app.tray'||!icons.includes('app.logo'));
  return <section data-artwork-panel="" className="art-panel" aria-labelledby="art-heading" aria-busy={busy}>
    <header><h3 id="art-heading"><Layers size={17} aria-hidden/>素材包</h3>
      {!preview&&!removingPack&&<button className="art-action" type="button" ref={trigger} disabled={busy} onClick={()=>run(()=>pick(null))}>
        <ImagePlus size={15} aria-hidden/>导入素材包</button>}
    </header>
    {preview?<div className="art-preview" data-artwork-preview="">
      <h4 ref={title} tabIndex={-1}>导入预览 · 尚未启用</h4>
      <Summary item={preview.info}/>
      <div className="art-samples">
        {[...cards.slice(0,3),...samples.slice(0,5)].map(k=><img key={k} src={preview.assets[k]} alt={labels[k]}
          title={labels[k]} className={k.startsWith('card.')?'art-face':''}/>)}
      </div>
      <p>卡面 {cards.length} 张 · 图标 {icons.length} 枚{supported.length<entries.length?' · 当前版本忽略 '+(entries.length-supported.length)+' 项':''}</p>
      <p>未提供的图案沿用默认。确认后立即生效，可随时切回。</p>
      <div className="art-actions">
        <button type="button" disabled={busy} onClick={()=>end()}>取消</button>
        <button className="art-primary" type="button" disabled={busy||!supported.length}
          onClick={()=>run(async()=>{await changeArtwork('confirm',preview.token);end('已启用「'+preview.info.name+'」')})}>确认并启用</button>
      </div>
    </div>:removingPack?<div className="art-preview">
      <h4>移除「{removingPack.name}」v{removingPack.version}？</h4>
      <p>仅移除本机导入的这一版，保留原素材文件。</p>
      <div className="art-actions"><button type="button" disabled={busy} onClick={()=>end()}>取消</button>
        <button type="button" disabled={busy} onClick={()=>run(async()=>{await changeArtwork('remove',removingPack.key);end('已移除所选版本')})}>确认移除</button></div>
    </div>:<>
      <div className="art-list">
        <div className="art-row">
          <img width="32" height="32" alt="" src={defaultLogo}/>
          <span className="art-summary"><strong>内置默认</strong><small>原创卡面与图标</small></span>
          {current?<button type="button" disabled={busy} onClick={()=>run(async()=>{await changeArtwork('defaults');end('已恢复默认图案，导入的素材包仍保留')})}>使用默认</button>
            :<span className="art-active"><Check size={15} aria-hidden/>使用中</span>}
        </div>
        {packs.map(item=><div className="art-row" key={item.key}>
          {item.key===active&&assets['app.logo']?<img src={assets['app.logo']} width="32" height="32" alt=""/>:<Layers aria-hidden size={22}/>}
          <Summary item={item}/>
          {item.key===active?<span className="art-active"><Check size={15} aria-hidden/>使用中</span>:<div className="art-actions">
            <button type="button" disabled={busy} onClick={()=>run(()=>pick(item.key))}>启用</button>
            <button type="button" disabled={busy} aria-label={'移除 '+item.name+' '+item.version} onClick={()=>{setRemoving(item.key);setNotice('');setError('')}}><Trash2 size={15}/></button></div>}
        </div>)}
      </div>
      <p>{isMacDesktop()?'导入 .hkassets 文件后可预览。启用后立即生效，当前 Mac 用户共用，更新软件时保留。':'导入 .hkassets 文件后可预览。启用后立即生效，当前 Windows 用户共用，更新软件时保留。'}</p>
    </>}
    {(error||warning)&&<p className="art-error" role="alert">{error||warning}</p>}
    {(notice||busy)&&<p role="status">{busy?'正在处理素材…':notice}</p>}
  </section>
}

