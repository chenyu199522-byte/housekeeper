import {cardDisplayName} from '../services/cardDisplayName';
import React,{useState} from 'react';
import {bankReviewGroupLabels,type bankReviewDiagnostics} from '../services/bankReviewDiagnostics';
import type {BankImportState,BankRecord} from '../services/bankImportState';
import SettingsSelect from './SettingsSelect';
import {Button} from './ub/UI';

const origins={record:'原记录',receipt:'导入回执',derived:'按已有凭据判断',unavailable:'缺少说明'};
const amount=(r:BankRecord)=> (r.source.direction==='outflow'?'−':'+')+'$'+(r.source.cents/100).toFixed(2);

export function BankReviewPanel({state,diagnostics,selected,onSelect,children,busy}:{
  state:BankImportState;diagnostics:ReturnType<typeof bankReviewDiagnostics>;selected:BankRecord|null;
  onSelect:(record:BankRecord|null)=>void;children:React.ReactNode;busy:boolean;
}) {
  const [scope,setScope]=useState('all'),[group,setGroup]=useState(''),[limit,setLimit]=useState(40);
  const {summary,rows}=diagnostics;
  const accounts=new Map(state.accounts.map(a=>[a.id,cardDisplayName(a.name)]));
  // Keep each observation with its own diagnostic, even for a corrupt duplicate key.
  const sources=state.records.filter(r=>r.state==='review'||r.ignoredEvidenceConflict);
  const items=rows.map((info,index)=>({info,record:sources[index],index}));
  const active=selected&&items.find(x=>x.record===selected);
  const filtered=items.filter(({info,record})=>(scope==='all'||(scope==='owner'?info.needsOwner:
    scope==='formal'?record.state==='review':record.state!=='review'))&&(!group||info.group===group));
  const counts=new Map<string,number>();
  for(const {info,record} of items){
    if(scope==='all'||(scope==='owner'?info.needsOwner:scope==='formal'?record.state==='review':record.state!=='review'))
      counts.set(info.group,(counts.get(info.group)||0)+1);
  }
  if(selected){
    return <section className="bank-auto-card bank-auto-detail" aria-label="单笔核对证据">
      {active ? <>
        <strong>{selected.source.description} · {amount(selected)}</strong>
        <small>{selected.source.date} · {accounts.get(selected.source.accountId)||'来源账户未知'} · {active.info.label}</small>
        <div>来源原键 <code>{selected.key}</code></div>
        <div><strong>{origins[active.info.explanationSource]}</strong>{active.info.reason}</div>
        <ul>{active.info.evidence.map((s,i)=><li key={i}>{s}</li>)}</ul>
        <div><strong>下一步</strong>{active.info.nextStep}</div>
        {active.info.canReview && selected.state==='review' ? children :
          <p className="ub-note">此项仅供核对，保留原处置和账目。</p>}
      </> : <p role="status">资料已更新，请重新选择原记录。</p>}
      <Button disabled={busy} onClick={()=>onSelect(null)}>返回列表</Button>
    </section>;
  }
  return <section className="bank-auto-accounts" aria-label="核对清单">
    <p className="ub-note">正式待核对 {summary.formalReview} 条 · 另有证据冲突 {summary.extraConflicts} 条 · 合计 {summary.broadReview} 条</p>
    <p className="ub-note">待入账 {summary.pending} 条，单独暂计，银行提供正式凭据后再处理。</p>
    <div className="bank-review-filters">
      <label>查看范围<SettingsSelect value={scope} onChange={e=>{setScope(e.target.value);setGroup('');setLimit(40);}}>
        <option value="all">全部核对项 ({summary.broadReview})</option>
        <option value="formal">正式待核对 ({summary.formalReview})</option>
        <option value="extra">额外证据冲突 ({summary.extraConflicts})</option>
        <option value="owner">需本人确认 ({summary.needsOwner})</option>
      </SettingsSelect></label>
      <label>核对原因<SettingsSelect value={group} onChange={e=>{setGroup(e.target.value);setLimit(40);}}>
        <option value="">全部原因</option>
        {Object.entries(bankReviewGroupLabels).filter(([id])=>counts.has(id)||id===group)
          .map(([id,label])=><option key={id} value={id}>{label} ({counts.get(id)||0})</option>)}
      </SettingsSelect></label>
    </div>
    {scope==='owner'&&<small>仅列已核实原始凭据、仍需本人决定的项目。逐笔查看，不会自动入账。</small>}
    <div aria-live="polite">{filtered.length?'符合条件 '+filtered.length+' 条':'此范围暂无待核对记录'}</div>
    {filtered.slice(0,limit).map(({info,record:r,index})=><button type="button" className="bank-auto-card bank-auto-record"
      key={index} onClick={()=>onSelect(r)}><span><strong>{r.source.description}</strong>
      <small>{r.source.date} · {accounts.get(r.source.accountId)||'来源账户未知'}</small>
      <small>{info.label}{info.needsOwner?' · 需本人确认':''}</small></span>
      <b className={r.source.direction==='outflow'?'negative':'positive'}>{amount(r)}</b></button>)}
    {filtered.length>limit&&<Button onClick={()=>setLimit(n=>n+40)}>继续显示</Button>}
  </section>;
}
