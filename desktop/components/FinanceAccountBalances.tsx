import {accountLabels} from '../services/cardFlowPresentation';
import React, {useId, useRef, useState} from 'react';
import type {FinanceAssetAccount, FinanceDebt} from '../types';
import {accountSyncState, type accountBankState, type accountReport} from '../services/financeAccounts';
import {ChevronDown, CreditCard, Info} from 'lucide-react';
import {accountNode,profileNodeId,type FlowNode} from '../services/cardFlowModel';
import {FinanceArtwork} from './FinanceArtwork';
import {bankMark} from './FinanceCardMark';
import FinanceWalletPicture, {walletPictureFor} from './FinanceWalletPicture';
import {Modal} from './ub/UI';
import './finance-account-balances.css';

type Card = ReturnType<typeof accountReport>['cards'][number];
type Bank = ReturnType<typeof accountBankState>;
type Format = (amount: number) => string;
const localTime = new Intl.DateTimeFormat('zh-CN', {
  year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false,
});

function sourceLabel(account: FinanceAssetAccount, bank: Bank, status: string, short: boolean) {
  if (status === 'failed') return '同步失败';
  if (status === 'waiting') return '等待首次同步';
  if (status === 'incomplete') return '部分来源未同步';
  if (status === 'disconnected') return '未连接';
  if (bank?.currentCents == null || bank.previousCurrent) {
    const field = account.accountType === 'credit' ? '欠款' : '余额';
    return short ? field + '缺失' : '已同步 · 来源未提供' + field;
  }
  return '已同步';
}

function SyncTimes({account,lastSuccessAt,multiple,failed}:{
  account:FinanceAssetAccount;lastSuccessAt?:string;multiple:boolean;failed:boolean;
}) {
  const attemptedAt=account.bankSyncAttemptedAt;
  const hasAttempt=attemptedAt&&Number.isFinite(Date.parse(attemptedAt));
  return <>
    {lastSuccessAt ? <small>{multiple?'最近来源成功':'上次成功'} <time data-sync-time="success" dateTime={lastSuccessAt}>{localTime.format(new Date(lastSuccessAt))}</time></small>
      : failed ? <small>暂无成功记录</small> : null}
    {hasAttempt ? <small>最近尝试 <time data-sync-time="attempt" dateTime={attemptedAt}>{localTime.format(new Date(attemptedAt))}</time></small>
      : (lastSuccessAt||failed) && <small>未记录尝试时间</small>}
    {failed&&<small>{account.bankSyncError||'请在银行自动导入中核对来源、绑定和失败回执。'}</small>}
  </>;
}

export function AccountSyncStatus({account, bank, short = false}: {
  account: FinanceAssetAccount; bank: Bank; short?: boolean;
}) {
  const {status,lastSuccessAt} = accountSyncState(account,bank);
  const label = sourceLabel(account,bank,status,short);
  if (short) return <span data-sync={status}>{label}</span>;
  return <div className="account-sync-status" data-sync={status}>
    <span>{label}</span>
    <SyncTimes account={account} lastSuccessAt={lastSuccessAt} multiple={(bank?.snapshots.length || 0)>1} failed={status==='failed'}/>
  </div>;
}

function AccountFace({node}: {node: FlowNode}) {
  const mark = bankMark(node.name);
  const type = node.cardType === '借记卡' ? 'debit' : node.cardType === '信用卡' ? 'credit' : undefined;
  const artwork = walletPictureFor(mark.key,type,node.name);
  return <span className="cfl-thumbnail" aria-hidden="true" style={{'--cfl-color':node.color} as React.CSSProperties}>
    {artwork ? <FinanceWalletPicture artwork={artwork}/> :
      <FinanceArtwork slot={mark.slot}><CreditCard size={20} strokeWidth={1.6}/></FinanceArtwork>}
  </span>;
}

const debitColumns = ['当前余额','可用金额'];
const creditColumns = ['当前欠款','账单总额','剩余应还','可用额度'];

function AccountDetails({card,format,node,name}: {key?: string; name:string; card: Card; format: Format; node?: FlowNode}) {
  const [open,setOpen] = useState(false);
  const moreId = useId();
  const {account,bank,amounts} = card;
  const {status,lastSuccessAt} = accountSyncState(account,bank);
  const credit = account.accountType === 'credit';
  const failed = status === 'failed';
  const current = credit ? amounts.debtCents : amounts.balanceCents;
  const columns = credit ? creditColumns : debitColumns;
  const snapshots = credit && !failed ? bank?.snapshots ?? [] : [];
  const multiple = snapshots.length > 1;
  const showMore = credit || !!lastSuccessAt || !!account.bankSyncAttemptedAt || failed;
  const field = (label:string, cents?:number|null, missing='未提供', note?:string) =>
    <div><dt>{label}</dt><dd data-missing={cents == null}>
      {cents == null ? missing : format(cents/100)}{cents != null && note && <small>{note}</small>}
    </dd></div>;
  const dueField = (label:string, cents?:number|null) =>
    field(label,cents,failed?'未知':'未提供',cents != null && cents < 0 ? '银行原值' : undefined);
  const sourceName = (index:number) => '来源 ' + (index+1);
  const bill = (snapshot?: typeof snapshots[number]) => <>
    {field(creditColumns[1],snapshot?.statement?.statementBalanceCents,failed?'未知':'未提供')}
    {dueField(creditColumns[2],snapshot?.statement?.remainingDueCents)}
  </>;
  return <section className="account-balance-row" aria-label={name} data-open={open}>
    <header>
      <AccountFace node={node ?? accountNode(account)}/>
      <div>
        <h3>{name}</h3>
        <div className="account-sync-status" data-sync={status}>
          <span>{sourceLabel(account,bank,status,false)}</span>
          {!bank && current != null && <span> · 本地账本</span>}
        </div>
      </div>
    </header>
    <dl className={'account-amounts'+(credit?' account-statement':'')}>
      {field(columns[0],current,'未知',bank && bank.currentCents == null ? '手填' : undefined)}
      {credit && (multiple
        ? <div className="account-bill-sources"><dt>分来源账单</dt><dd>
          {snapshots.map((snapshot,index)=><div key={snapshot.sourceAccountId}>
            <span>{sourceName(index)}</span>
            <dl>{bill(snapshot)}</dl>
          </div>)}
        </dd></div>
        : bill(snapshots[0]))}
      {field(credit ? creditColumns[3] : debitColumns[1],failed || (!credit && !bank) ? null : amounts.availableCents,
        failed ? '未知' : '未提供',bank && bank.availableCents == null ? '手填' : undefined)}
    </dl>
    {showMore && <button type="button" className="account-expand" aria-expanded={open} aria-controls={moreId}
      aria-label={(open?'收起':'展开')+name+'明细'} onClick={()=>setOpen(!open)}>
      <ChevronDown size={16} aria-hidden="true"/>
    </button>}
    {showMore && <div id={moreId} className="account-more" hidden={!open}>
      {credit && <dl className="account-statement">
        {field('总额度',failed ? null : amounts.limitCents,failed ? '未知' : '未提供',bank && bank.limitCents == null ? '手填' : undefined)}
        {bank && amounts.balanceCents != null && amounts.balanceCents < 0 && field('银行当前余额',amounts.balanceCents)}
        {snapshots.map(({statement,sourceAccountId},index)=>statement &&
          <div key={sourceAccountId} className="account-cycle">
            {multiple ? <dt>{sourceName(index)}</dt> : <dt className="sr-only">信用卡账单</dt>}
            <dd><dl>
              <div><dt>还款日</dt><dd>{statement.dueDate || '未提供'}</dd></div>
              {dueField('最低还款额',statement.minimumDueCents)}
            </dl></dd>
          </div>)}
      </dl>}
      <span className="account-sync-times"><SyncTimes account={account} lastSuccessAt={lastSuccessAt} multiple={multiple} failed={failed}/></span>
    </div>}
  </section>;
}

export function FinanceAccountBalances({cards,debts,format,onClose,nodes}: {
  cards: Card[]; debts: FinanceDebt[]; format: Format; onClose: () => void; nodes: FlowNode[];
}) {
  const list=useRef<HTMLDivElement>(null);
  const [filter,setFilter]=useState('all');
  const names=accountLabels(cards.map(card=>card.account));
  const faces=new Map(nodes.filter(n=>n.accountId && n.inLibrary!==false && n.id===profileNodeId(n.accountId)).map(n=>[n.accountId,n]));
  const groups=[
    {kind:'debit',label:'借记卡',columns:debitColumns,items:cards.filter(c=>c.account.accountType==='debit')},
    {kind:'credit',label:'信用卡',columns:creditColumns,items:cards.filter(c=>c.account.accountType==='credit')},
    {kind:'other',label:'其他账户',columns:debitColumns,items:cards.filter(c=>!c.account.accountType)},
  ].filter(g=>g.items.length);
  const choices=groups.map(({kind,label,items})=>({kind,label,count:items.length}));
  if (debts.length) choices.push({kind:'debt',label:'登记债务',count:debts.length});
  const selected=choices.length>1 && choices.some(g=>g.kind===filter) ? filter : 'all';
  return <Modal title="账户明细" wide onClose={onClose}>
    <div className="account-balances">
      <div className="account-controls">
        {choices.length>1 && <div role="group" aria-label="筛选账户" className="af-period account-balance-tabs">
          {[{kind:'all',label:'全部',count:cards.length+debts.length},...choices].map(({kind,label,count})=>
            <button key={kind} type="button" aria-label={label} aria-pressed={selected===kind} onClick={()=>{
              setFilter(kind);
              if (list.current) list.current.scrollTop=0;
            }}>{label}<span>{count}</span></button>)}
        </div>}
        <p title="资产按当前余额统计，负债按当前欠款和登记债务统计。"><Info size={14} aria-hidden="true"/>缺失金额不计入小计</p>
      </div>
      <div ref={list} className="account-balance-list" role="region" aria-label="账户列表" tabIndex={0} data-filter={selected}>
        {groups.filter(g=>selected==='all' || g.kind===selected).map(({kind,label,items,columns})=>
          <div key={kind} className="account-balance-group" data-kind={kind}>
            <div className="account-group-header">
              <h3>{label}</h3>
              <div aria-hidden="true">{columns.map(c=><span key={c}>{c}</span>)}</div>
            </div>
            {items.map(card=><AccountDetails card={card} name={names.get(card.account.id)!} format={format} node={faces.get(card.account.id)} key={card.account.id}/>)}
          </div>)}
        {debts.length>0 && (selected==='all' || selected==='debt') && <section className="account-balance-group" data-kind="debt" aria-label="登记债务">
          <div className="account-group-header"><h3>登记债务</h3></div>
          <dl className="account-registered-debt">{debts.map(debt=><div key={debt.id}><dt>{debt.name}</dt><dd>{format(debt.balance)}</dd></div>)}</dl>
        </section>}
        {!choices.length && <p>暂无账户或登记债务</p>}
      </div>
    </div>
  </Modal>;
}
