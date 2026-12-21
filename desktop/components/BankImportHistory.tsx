import { useState } from 'react';
import type { BankImportState, BankImportDetail } from '../services/bankImportState';

const effects={added:'新增账目',updated:'更新账目',linked:'仅关联',none:'保留来源'} as const;
const outcomes: Record<string,string>={added:'新增',updated:'更新',skipped:'跳过',pending:'待入账',review:'待核对',failed:'失败'};
const accountingLabels={added:'新增账目',updated:'更新账目',linked:'仅关联',duplicate:'已有去重',excluded:'规则排除',
  pending:'待银行入账',identity_hold:'身份待确认',failed:'失败',review:'待核对',skipped:'跳过'} as const;
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});

function detailLabel(detail:BankImportDetail) {
  if (detail.accountingOutcome) return accountingLabels[detail.accountingOutcome];
  if (detail.ledgerEffect && detail.ledgerEffect!=='none') return effects[detail.ledgerEffect];
  if (detail.classificationAction==='preserve' && detail.result==='skipped') return effects.none;
  return outcomes[detail.result] || detail.result;
}

export default function BankImportHistory({state}:{state:BankImportState}) {
  const [expanded,setExpanded]=useState(''), [limit,setLimit]=useState(40);
  return <section className="bank-auto-accounts" aria-label="批次处理结果">
    <p className="ub-note">正式待核对 {state.records.filter(r=>r.state==='review').length} 笔 · 额外证据冲突 {state.records.filter(r=>r.state!=='review'&&r.ignoredEvidenceConflict).length} 笔 · 待入账 {state.records.filter(r=>r.state==='pending').length} 笔</p>
    {state.jobs.slice().reverse().map(job=>{
      const result=job.result,details=result.details || [],open=expanded===job.key;
      return <article className="bank-auto-card" key={job.key}>
        <strong>{new Date(job.at).toLocaleString()} · {result.status==='completed'?'处理完成':'含待入账 / 待核对'}</strong>
        <p>本批当时 · {result.outcomeCounts
          ? Object.entries(accountingLabels).flatMap(([key,label])=>{
              const count=result.outcomeCounts![key as keyof typeof accountingLabels];
              return count||key==='added'?[label+' '+count]:[];
            }).join(' · ')
          : `新增 ${result.added} · 更新或关联 ${result.updated} · 跳过 ${result.skipped} · 失败 ${result.failed} · 待入账 ${result.pending} · 待核对 ${result.review}`}</p>
        {result.uberDeposits&&<div className="bank-uber-status">
          <strong>Uber 入卡核对 · {result.uberDeposits.weekStart} 当周</strong>
          <p>{result.uberDeposits.weekEntries===null?'缺少可核实的工作资料':
            `该周已有入卡 ${result.uberDeposits.weekEntries} 笔 · 已核实 ${result.uberDeposits.weekMatched} 笔`}</p>
          <p>本批关联 {result.uberDeposits.linked} · 已有关联 {result.uberDeposits.retained} · 待核对 {result.uberDeposits.review} · 待银行确认 {result.uberDeposits.pending}</p>
          <small>仅核对已有工作入卡，不另记工资。充电返现单独处理。</small>
        </div>}
        {result.settlement && <p>当时存量 · 待银行确认 {result.settlement.after.pending} · 待核对 {result.settlement.after.review} · 重连隔离 {result.settlement.after.identityHold} · 分类未定 {result.settlement.after.unclassified} · {result.settlement.closed?'本批核对完成':'尚有待确认事项'}</p>}
        {!!details.length && <button type="button" className="bank-batch-toggle" aria-expanded={open}
          onClick={()=>{setExpanded(open?'':job.key);setLimit(40);}}>{open?'收起':`查看本批 ${details.length} 条`}</button>}
        {open && <><ul className="bank-batch-detail">{details.slice(0,limit).map((d,i)=><li key={i}>
          <span>{d.description || d.key} <small>{[d.date,detailLabel(d),d.pendingReplaced?'已由待入账转正式':undefined,d.classificationReason,d.reason!==d.classificationReason?d.reason:undefined].filter(Boolean).join(' · ')}</small></span>
          {d.amountCents!==undefined && <b>{d.direction==='outflow'?'−':'+'}{usd.format(d.amountCents/100)}</b>}
        </li>)}</ul>{details.length>limit && <button type="button" className="bank-batch-toggle" onClick={()=>setLimit(n=>n+40)}>继续显示</button>}</>}
      </article>;
    })}
    {!state.jobs.length && <p className="ub-note">暂无导入记录</p>}
  </section>;
}
