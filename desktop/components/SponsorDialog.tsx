/// <reference types="vite/client" />
import React, {useId, useState} from 'react';
import {ArrowUpRight, Heart, X} from 'lucide-react';
import ModalPortal from './ModalPortal';
import qrCode from '../assets/sponsor/ko-fi.webp';
import './SponsorDialog.css';

const recipient = 'https://ko-fi.com/chenyu2027';

// The image ships with the app. Only the user's link click can open Ko-fi.
export function SponsorCard({automatic = false, descriptionId}: {automatic?: boolean; descriptionId?: string}) {
  const [imageFailed, setImageFailed] = useState(false);
  return <section className="hk-sponsor-card" aria-label="赞助开发">
    <div className="hk-sponsor-body">
      <div className="hk-sponsor-copy">
        <span className="hk-sponsor-label"><Heart size={17} aria-hidden/>赞助开发</span>
        <h3>谢谢你使用个人管家</h3>
        <p>如果它帮你省下了一点时间，欢迎支持我继续开发和维护。</p>
        <p id={descriptionId} className="hk-sponsor-choice">赞助完全自愿，所有功能照常使用。</p>
        <a className="hk-sponsor-link" href={recipient} target="_blank" rel="noopener noreferrer">
          在 Ko-fi 上支持 YU <ArrowUpRight size={17} aria-hidden/>
        </a>
        <small className="hk-sponsor-host" translate="no">{recipient.slice('https://'.length)}</small>
      </div>
      {imageFailed ? <p className="hk-sponsor-fallback" role="status">二维码暂时无法显示，请使用链接。</p> :
        <figure>
          <img src={qrCode} alt="YU 的 Ko-fi 赞助二维码" width="164" height="164" onError={()=>setImageFailed(true)}/>
          <figcaption>扫码支持 YU</figcaption>
        </figure>}
    </div>
    <div className="hk-sponsor-notes">
      {automatic && <p>你已累计使用个人管家 2 小时。这是唯一一次自动提醒，之后可从侧栏打开赞助页。</p>}
      <p>赞助对象为个人管家开发者 YU，与 KatanOS 原作者无关。</p>
    </div>
  </section>;
}

export default function SponsorDialog({automatic, onClose}: {automatic: boolean; onClose: () => void}) {
  const descriptionId = useId();
  return <ModalPortal onEscape={onClose}>
    <div className="hk-sponsor-backdrop" onClick={e=>{ if(e.target === e.currentTarget) onClose(); }}>
      <div className="hk-sponsor-dialog" role="dialog" aria-modal="true" aria-label="赞助开发"
        aria-describedby={descriptionId} data-hk-modal-focus tabIndex={-1}
        onKeyDown={e=>{
          if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || e.repeat) return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}>
        <div className="hk-sponsor-scroll">
          <button type="button" className="hk-sponsor-close" aria-label="关闭赞助窗口" onClick={onClose}>
            <X size={19} aria-hidden/>
          </button>
          <SponsorCard automatic={automatic} descriptionId={descriptionId}/>
        </div>
        <button type="button" className="hk-sponsor-continue" onClick={onClose}>继续使用</button>
      </div>
    </div>
  </ModalPortal>;
}
