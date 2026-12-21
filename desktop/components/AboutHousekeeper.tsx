/// <reference types="vite/client" />
import React, { useState } from 'react';
import { ArrowUpRight, ChevronDown, FileText, Heart, House, Sparkles, UserRound } from 'lucide-react';
import { SponsorCard } from './SponsorDialog';
import { version } from '../package.json';
import rules from '../LICENSE?raw';
import apache from '../LICENSE-KatanOS?raw';
import sqlLicense from '../vendor/sql.js/LICENSE?raw';
import sqlAuthors from '../vendor/sql.js/AUTHORS?raw';
import sqlTypesLicense from '../vendor/sql.js/LICENSE-types-sql.js.txt?raw';
import bankLicense from '../docs/bank-rewards/Bank-Bonus-Tracker-LICENSE?raw';
import driverLicense from '../docs/distribution-licenses/other/paodan-ledger-MIT.txt?raw';
import notice from '../NOTICE?raw';
import changes from '../HOUSEKEEPER-CHANGES.txt?raw';
import thirdParty from '../THIRD_PARTY_NOTICES.md?raw';
import './aboutHousekeeper.css';

const credits = [
  thirdParty, 'Bank Bonus Tracker', bankLicense, driverLicense,
  'sql.js 1.14.1', sqlLicense, sqlAuthors, '@types/sql.js 1.4.11', sqlTypesLicense,
].join('\n\n');

const documents = [
  ['使用守则与许可', 'Housekeeper', rules],
  ['原作者声明', 'NOTICE', notice],
  ['KatanOS 许可', 'Apache 2.0', apache],
  ['本版修改说明', 'Housekeeper', changes],
  ['第三方组件与素材', '致谢与许可', credits],
] as const;

function Credits() {
  const [expanded, setExpanded] = useState('');
  return <section aria-label="关于作者" className="hk-about-content">
    <div className="hk-about-card hk-about-authors">
      <div className="hk-about-row">
        <b className="hk-author-mark" aria-hidden="true"><UserRound size={22}/></b>
        <div><h3>YU</h3><p>联合作者</p></div>
      </div>
      <div className="hk-about-row">
        <b className="hk-author-mark" aria-hidden="true"><Sparkles size={20}/></b>
        <div><h3>OpenAI Codex</h3><p>联合作者（AI）</p></div>
      </div>
    </div>
    <div>
      <h3 className="hk-about-label">项目来源</h3>
      <div className="hk-about-card">
        <div className="hk-about-row">
          <div><h3>KatanOS</h3><p>原作者 Kevin Ricchiuto（Katania91）</p></div>
          <a href="https://github.com/Katania91/KatanOS" target="_blank" rel="noopener noreferrer">原项目 <ArrowUpRight size={16} aria-hidden/></a>
        </div>
        <p>个人管家基于 KatanOS 1.0.9 独立开发，扩展了工作收入、财务、卡夹、布局和助手功能。此版本由 YU 发布，与原项目独立维护。</p>
        <small>KatanOS © 2020–2026 Kevin Ricchiuto</small>
      </div>
    </div>
    <div>
      <h3 className="hk-about-label">许可与声明</h3>
      <div className="hk-about-docs">
        {documents.map(([name, summary, text], i) =>
          <div key={name}>
            <button type="button" aria-controls={'hk-about-doc-'+i} aria-expanded={expanded===name}
              onClick={e=>{
                if (expanded && expanded!==name) {
                  const target=e.currentTarget;
                  requestAnimationFrame(()=>target.isConnected && target.scrollIntoView({block:'nearest'}));
                }
                setExpanded(expanded===name?'':name);
              }}>
              <FileText size={17} aria-hidden/><span>{name}</span><small>{summary}</small><ChevronDown size={16} aria-hidden/>
            </button>
            <div id={'hk-about-doc-'+i} hidden={expanded!==name}>
              {expanded===name && <pre translate="no" lang={text===rules ? undefined : "en"}>{text.trim()}</pre>}
            </div>
          </div>)}
      </div>
    </div>
  </section>;
}

export default function AboutHousekeeper(){
  const [showSupport,setShowSupport]=useState(false);
  return <div className="hk-about">
    <header className="hk-about-row">
      <span aria-hidden="true"><House size={26} strokeWidth={1.8}/></span>
      <div><h2>Housekeeper</h2><p>个人管家 · v{version} · <span>正式版</span></p></div>
    </header>
    <nav aria-label="关于与赞助">
      <button type="button" aria-current={!showSupport?'page':undefined} onClick={()=>setShowSupport(false)}>关于作者</button>
      <button type="button" aria-current={showSupport?'page':undefined} onClick={()=>setShowSupport(true)}>
        <Heart size={15} aria-hidden/>赞助开发
      </button>
    </nav>
    {showSupport ? <SponsorCard/> : <Credits/>}
  </div>;
}
