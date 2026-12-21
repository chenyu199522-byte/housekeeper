import React from 'react';
import {ArrowRight, Check, GitCommitHorizontal, Inbox} from 'lucide-react';
import type {FlowActivityItem} from '../services/cardFlowActivity';
import './card-flow-inbox.css';

export type CardFlowInboxProps = {
  pending:readonly FlowActivityItem[];
  inTransit:readonly FlowActivityItem[];
  onComplete:(row:FlowActivityItem)=>void;
  onReceive?:(row:FlowActivityItem)=>void;
  money:(cents:number)=>string;
};

function dateLabel(row:FlowActivityItem) {
  return row.date.replaceAll('-','/')+(row.time?' · '+row.time:'');
}

function EvidenceRow({row,onComplete,money}:{key?:string;row:FlowActivityItem} & Pick<CardFlowInboxProps,'onComplete'|'money'>){
  const deposit=row.evidenceType==='check-deposit';
  const action=deposit?'确认来源':'确认去向';
  const title=deposit?'支票入账':row.merchantName || '支付记录';
  const account=deposit?row.toName:row.fromName;
  return <li className="cfi-item" data-evidence={row.evidenceType}>
    <div className="cfi-first"><time dateTime={row.date}>{dateLabel(row)}</time><small>{row.sourceLabel || '银行记录'}</small></div>
    <div className="cfi-name"><strong>{title}</strong><b>{money(row.amountCents)}</b></div>
    <div className="cfi-last"><span>{account && <><small>{deposit?'入账账户':'付款账户'}</small>{account}</>}</span>
      <button type="button" onClick={()=>onComplete(row)} aria-label={action+' '+title+' '+money(row.amountCents)}>{action}<ArrowRight size={13}/></button>
    </div>
  </li>;
}

export default function CardFlowInbox({pending,inTransit,onComplete,onReceive,money}:CardFlowInboxProps) {
  return <section className="cfi-panel" aria-label="资金待办">
    <header className="cfi-header"><h3><Inbox size={18} strokeWidth={1.8}/>待确认</h3><span>{pending.length} 笔</span></header>
    {pending.length>0?<ul className="cfi-pending">{pending.map(row=><EvidenceRow key={row.id} row={row} money={money} onComplete={onComplete}/>)}</ul>:
      <p className="cfi-empty"><Check size={16}/>目前没有待确认的流水</p>}
    {inTransit.length>0 && <section className="cfi-transit" aria-label="在途本金"><header className="cfi-header"><h4><GitCommitHorizontal size={18}/>在途本金</h4><span>{inTransit.length} 笔</span></header>
      <ul>{inTransit.map(row=><li key={row.id} className="cfi-inflight">
        <time dateTime={row.date}>{dateLabel(row)} 转出</time>
        <div><span>{row.fromName}{row.fromName && row.toName && <ArrowRight size={13}/>} {row.toName}</span><strong>{money(row.amountCents)}</strong></div>
        {onReceive && row.source==='manual' && row.phase==='sent' && row.recordId && row.groupId && <div className="cfi-last"><button type="button" aria-label={'确认到账 '+(row.toName || '')+' '+money(row.amountCents)} onClick={()=>onReceive(row)}><Check size={13}/>确认到账</button></div>}
      </li>)}</ul>
    </section>}
  </section>;
}

