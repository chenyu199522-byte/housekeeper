import WheelInput from './date/WheelInput';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChartNoAxesCombined, ChevronLeft, ChevronRight, Coins, CreditCard, Inbox, Plus, Workflow } from 'lucide-react';
import type { FinanceDebt, FinanceRecurring, Transaction, User } from '../types';
import { cardFlow, readCardFlow, type FlowRecord, type FlowStage } from '../services/cardFlow';
import { readCardFlowInTransit, readCardFlowPending, readPostedFlowActivity, type FlowActivityItem } from '../services/cardFlowActivity';
import { useLocalToday } from '../services/useLocalToday';
import { accountReport } from '../services/financeAccounts';
import { assetFlowPeriod, buildAssetFlow, type AssetFlowMode } from '../services/assetFlow';
import { rewardRows } from '../services/rewardAssets';
import type {BankSpendingRow} from '../services/financeBankSpending';
import { rewardRepository } from '../services/bank-rewards/repository';
import { ubRepository } from '../services/ub-ledger/repository';
import { UB_EVENT } from '../services/ub-ledger/state';
import { dateShift, shiftMonth } from '../services/ub-ledger/view';
import {CalendarCheck,Layers,Eye,EyeOff,ReceiptText,Settings2} from 'lucide-react';
import {IncomeCurves} from './IncomeCurves';
import {TaxCenter} from './TaxCenter';
import {emptyTaxState} from '../services/taxIncome';
import {useFinanceModule} from '../services/useFinanceModule';
import {CardPlanner,CardArchive,WalletInsights,useClosedCardIds} from './card-planner';
import {PointsCenter} from './points-center';
import {linkedPointRows,isCashUnit} from '../services/pointsCenter';
import {overviewCard,postedMovements} from '../services/assetOverview';
import {AccountActivity} from './AccountActivity';

import { RewardAssets } from './RewardAssets';
import { FinanceAccountManager } from './FinanceAssets';
import { FinanceAccountBalances } from './FinanceAccountBalances';
import FinanceAccountTransfers from './FinanceAccountTransfers';
import CardFlowInbox from './CardFlowInbox';
import { CardFlowEditor, CardFlowConnections } from './CardFlowLibrary';
import {walletQueue} from '../services/walletBenefits';
import {WalletAccountDialog} from './WalletAccountDialog';
import {WalletDetail} from './WalletDetail';
import {BestCardView} from './WalletOffers';
import {WalletCollection,walletGroups,walletOverview} from './WalletCollection';
import CardFlowPayoutChannels from './CardFlowPayoutChannels';
import { CardFlowHistory, CardFlowMovementForm } from './CardFlowMovements';
import { Button, ErrorNote, Field, Modal } from './ub/UI';
import DatePicker from './DatePicker';
import {validDate} from '../services/ub-ledger/state';
import './card-flow-workspace.css';
import './asset-flow-surface.css';
import './asset-wallet.css';
import './finance-hub.css';

type Dialog = { kind: 'card'; id?: string; stage?:FlowStage; fromLinks?:boolean; fromPayout?:boolean } |
  { kind:'payout'; merchantId?:string; newCard?:boolean } |
  { kind: 'financeAccount'; id:string; direct?:boolean } |
  { kind: 'record'; date: string; editing?: FlowRecord[]; pending?: FlowActivityItem; evidenceTime?: string; fromInbox?: boolean; merchantId?:string } |
  { kind: 'receive'; expected:FlowRecord } |
  {kind:'transfer';id?:string} | { kind: 'links' | 'history' | 'inbox' | 'balances' | 'walletAccounts' };

function ReceiveMovementForm({userId, expected, today, money, onClose, onSaved}:{
  userId:string; expected:FlowRecord; today:string; money:(cents:number)=>string; onClose:()=>void; onSaved:(day:string)=>void;
}) {
  const [arrival,setArrival]=useState(today);
  const [problem,setProblem]=useState('');
  const [busy,setBusy]=useState(false);
  const saving=useRef(false);
  async function confirm(event:React.FormEvent) {
    event.preventDefault();
    if (saving.current) return;
    if (!validDate(arrival) || arrival<expected.date || arrival>today) {
      setProblem('到账日期须在发出日与今天之间。'); return;
    }
    saving.current=true; setBusy(true); setProblem('');
    try {
      await cardFlow.receiveMovement(userId,expected.id,arrival,expected);
      onSaved(arrival);
    } catch (e) { setProblem(e instanceof Error ? e.message : '到账确认保存失败，请重试。'); }
    finally { saving.current=false; setBusy(false); }
  }
  return <Modal title="确认到账" onClose={()=>{if(!saving.current)onClose();}}>
    <form className="cf-movement-form" onSubmit={confirm}>
      <fieldset disabled={busy}>
        <div className="cf-evidence"><strong>{expected.fromName} 至 {expected.toName}</strong><p>{expected.date} 转出 · {money(expected.amountCents)}</p></div>
        <Field label="实际到账日期"><DatePicker value={arrival} lang="zh" allowClear={false} disabled={busy} onChange={setArrival}/></Field>
        <ErrorNote message={problem}/>
        <div className="cf-modal-actions"><Button onClick={onClose} disabled={busy}>取消</Button><Button type="submit" primary disabled={busy}>{busy?'正在保存…':'确认到账'}</Button></div>
      </fieldset>
    </form>
  </Modal>;
}

export type AssetView='flow'|'wallet'|'rewards'|'points'|'planner'|'best';

function AssetNavigation({view,onChange,children}:{
  view:AssetView;onChange:(to:AssetView)=>void;children?:React.ReactNode
}){
  return <header className="cf-workspace-heading">
    <div className="af-view-tabs" role="group" aria-label="资产视图">
      {([['flow','收支流向',ChartNoAxesCombined],['wallet','我的卡夹',CreditCard],['best','最佳用卡',Layers],
        ['points','积分与里程',Coins],['planner','申请规划',CalendarCheck]] as const).map(([id,label,Icon])=>
        <button type="button" key={id} data-asset-tab={id} aria-pressed={view===id} onClick={()=>onChange(id)}>
          <Icon size={16} aria-hidden="true"/>{label}
        </button>)}
    </div>
    {children}
  </header>;
}

interface WorkspaceProps {
  key?: string; user: User; transactions: Transaction[]; plans:FinanceRecurring[]; debts:FinanceDebt[];
  bankSpending?:readonly BankSpendingRow[];
  expenseBreakdown?: React.ReactNode;
  previewFocus?: {view:AssetView;nonce:number};
}

// Keep exactly one visited wallet per mounted finance page. Its subscriptions
// stay live while hidden. An overlay is a portal outside the inert subtree.
export default function CardFlowWorkspace({visible=true,...props}:WorkspaceProps & {visible?:boolean}) {
  const [visited,setVisited]=useState(visible);
  const [dialog,setDialog]=useState<Dialog | null>(null);
  useEffect(()=>{
    if(visited || !window.requestIdleCallback || document.hidden) return;
    // Let the visible ledger and initial interactions finish first. Never
    // prepare a wallet from a background-only launch or an abandoned route.
    let idle:number | undefined;
    const timer=window.setTimeout(()=>{
      if(document.hidden)return;
      idle=window.requestIdleCallback(()=>{
        if(!document.hidden)React.startTransition(()=>setVisited(true));
      });
    },240);
    return ()=>{
      window.clearTimeout(timer);
      if(idle!==undefined)window.cancelIdleCallback(idle);
    };
  },[visited]);
  if(visible && !visited)setVisited(true);
  if(!visible && dialog)setDialog(null);
  if(!visible && !visited)return null;
  return <div data-asset-pane="" hidden={!visible} inert={!visible} aria-hidden={!visible || undefined}
      style={{display:visible?'contents':'none'}}>
    <Wallet key={props.user.id} {...props} dialog={dialog} setDialog={setDialog}/>
  </div>;
}

const Wallet=React.memo(function Wallet({user,transactions,plans,debts,bankSpending,expenseBreakdown,previewFocus,dialog,setDialog}:WorkspaceProps & {
  dialog:Dialog | null; setDialog:React.Dispatch<React.SetStateAction<Dialog | null>>;
}) {
  const today = useLocalToday();
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const day = pickedDay || today;
  const pickDay = (value: string) => setPickedDay(value === today ? null : value);
  const [mode,setMode]=useState<AssetFlowMode>(()=>window.katanos?.demoMode?'month':'day');
  const [taxState,saveTaxState]=useFinanceModule(user.id,'tax',emptyTaxState);
  const closed=useClosedCardIds(user);
  const [cash,setCash]=useState(false),[cashAccount,setCashAccount]=useState('');
  const [origin,setOrigin]=useState<AssetView>('wallet');
  const [startOnFlow,setStartOnFlow]=useState(false);
  const [singleCash,setSingleCash]=useState(false);
  const lastCard=useRef<string|undefined>(undefined);
  const keepFlow=useRef(false);
  const [hideAmounts,setHideAmounts]=useState(false);
  const [assetKey,resetAssets]=useState(0);
  const [rewardFocus,setRewardFocus]=useState<string>();
  const [view,setView]=useState<AssetView>(previewFocus?.view==='rewards'?'wallet':previewFocus?.view??'flow');
  const [rewards,setRewards]=useState(()=>rewardRepository.read(user.id));
  const [weekStart,setWeekStart]=useState(()=>ubRepository.read(user.id).getSettings().weekStartsOn);
  useEffect(()=>{
    const updateRewards=()=>setRewards(rewardRepository.read(user.id));
    const updateWeek=()=>setWeekStart(ubRepository.read(user.id).getSettings().weekStartsOn);
    window.addEventListener('katanos:bank-rewards-changed',updateRewards);
    window.addEventListener(UB_EVENT,updateWeek);
    return ()=>{window.removeEventListener('katanos:bank-rewards-changed',updateRewards);window.removeEventListener(UB_EVENT,updateWeek);};
  },[user.id]);
  const {start,end:rangeEnd}=assetFlowPeriod(day,mode,weekStart);
  const end=rangeEnd>today && start<=today?today:rangeEnd;
  const model=useMemo(()=>buildAssetFlow(user,transactions,plans,rewards,start,end,today,mode,bankSpending,taxState.matches),
    [user,transactions,plans,rewards,start,end,today,mode,bankSpending,taxState.matches]);
  function moveDate(direction:number) {
    const next = mode==='year' ? shiftMonth(start,12*direction)
      : mode==='month' ? shiftMonth(day,direction)
      : dateShift(day,(mode==='week'?7:1)*direction);
    if(validDate(next))pickDay(next>today?today:next);
  }
  const { nodes, edges, records } = useMemo(() => readCardFlow(user), [user]);
  const queue=useMemo(()=>walletQueue(user,nodes),[user,nodes]);
  const walletNodes=useMemo(()=>nodes.filter(n=>!queue.pending.includes(n)),[nodes,queue]);
  const periodRows = useMemo(() => records.filter(row => row.date >= start && row.date <= end), [records, start, end]);
  const {cards} = useMemo(() => accountReport(user, transactions, debts, today),
    [user, transactions, debts, today]);
  const accounts = useMemo(() => new Map(cards.map(card => [card.account.id, card])), [cards]);
  const ownDebts = useMemo(() => debts.filter(debt => debt.userId === user.id), [debts,user.id]);
  const pending = useMemo(() => readCardFlowPending(user, transactions), [user, transactions]);
  const inTransit = useMemo(() => readCardFlowInTransit(user, today), [user, today]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = nodes.find(node => node.id === selectedId);
  const [initialOffer,setInitialOffer]=useState<string>();
  const [openedId,setOpenedId]=useState<string>();
  const pinned=useMemo(()=>new Set(user.rewardAssets?.accounts.filter(a=>a.pinned).map(a=>a.accountId)),[user.rewardAssets]);
  const balances=useMemo(()=>new Map(linkedPointRows(user,rewardRows(user,transactions,start,end,today,bankSpending)).map(row=>[row.accountId,row])),
    [user,transactions,start,end,today,bankSpending]);
  const groups=useMemo(()=>view==='wallet'?walletGroups(user,walletNodes,pinned,balances):[],[view,user,walletNodes,pinned,balances,!!openedId]);
  const opened=view==='wallet'&&openedId?walletNodes.find(n=>n.id===openedId&&n.inLibrary!==false):undefined;
  const focused=opened?.accountId?accounts.get(opened.accountId):undefined;
  const activeCard=useMemo(()=>focused?overviewCard(focused,balances.get(focused.account.id),today,
    postedMovements(user,transactions,today).get(focused.account.id)):undefined,[focused,user,transactions,today,balances]);
  const closeDetail=()=>{keepFlow.current=false;setSingleCash(false);setOpenedId(undefined);setInitialOffer(undefined);setSelectedId(null);setStartOnFlow(false);setView(origin);};
  function showWallet(id?:string,offer?:string){
    if(!opened){setOrigin(view);keepFlow.current=false;setSingleCash(false);}
    if(id)lastCard.current=id;
    setStartOnFlow(false);setError('');setOpenedId(id);setInitialOffer(offer);setSelectedId(null);setView('wallet');
  }
  React.useLayoutEffect(()=>{
    if(!previewFocus)return;
    nav(previewFocus.view);
  },[previewFocus?.nonce,previewFocus?.view]);
  function nav(next:AssetView){
    setError('');setRewardFocus(undefined);setOpenedId(undefined);setInitialOffer(undefined);
    setSelectedId(null);setStartOnFlow(false);keepFlow.current=false;setSingleCash(false);setCash(false);setCashAccount('');
    resetAssets(n=>n+1);setView(next==='rewards'?'wallet':next);
  }
  function openRewards(id?:string){
    const row=id?balances.get(id):undefined;
    if(id&&row&&isCashUnit(row.unit))return cashback(id);
    nav('points');setRewardFocus(id);
  }
  function cashback(id:string){
    nav('flow');setCash(true);setCashAccount(id);setMode('year');pickDay(today);
  }
  function openAccount(id:string,fromFlow=false){
    const node=walletNodes.find(n=>n.accountId===id&&n.inLibrary!==false);
    if(!node){
      if(view!=='wallet'&&accounts.has(id)){nav('wallet');setRewardFocus('fund:'+id);}
      else if(!accounts.has(id))setError('该账户已归档，请在卡片管理中查看。');
      return false;
    }
    showWallet(node.id);setStartOnFlow(fromFlow);if(fromFlow)setSingleCash(cash);return true;
  }
  const editCard=(id:string)=>setDialog({kind:'financeAccount',id,direct:true});
  const {hiddenCards,standaloneCards}=useMemo(()=>walletOverview(groups,accounts),[groups,accounts]);
  const plannerProps={user,today,hidden:hideAmounts,onOpen:(id:string)=>{openAccount(id)}};
  const columns=useRef<HTMLDivElement>(null);
  const lastOpen=useRef(opened?.id);
  React.useLayoutEffect(()=>{
    const container=columns.current;
    if(lastOpen.current===opened?.id) return;
    lastOpen.current=opened?.id;
    // On stacked layouts the newly opened pane can sit entirely below the fold.
    if(!container?.clientWidth || container.clientWidth>820) return;
    const pane=container.querySelector<HTMLElement>(opened ? '.wallet-detail' : '.af-main');
    pane?.querySelector<HTMLElement>('.wallet-return,.af-period [aria-pressed=true]')?.focus({preventScroll:true});
    pane?.scrollIntoView?.({block:'start',inline:'nearest'});
  },[opened?.id]);
  const [error, setError] = useState('');
  const applying = useRef(false);
  const [busy, setBusy] = useState(false);
  const formatter = useMemo(() => new Intl.NumberFormat(user.currency === 'USD' ? 'en-US' : user.language || 'zh-CN',
    { style:'currency', currency:user.currency || 'USD', minimumFractionDigits:!user.currency||user.currency==='USD'?2:0, maximumFractionDigits:2 }), [user.currency, user.language]);
  const money = (cents: number) => formatter.format(cents / 100);
  const openAdd = () => setDialog({kind:'payout',newCard:true});
  function manageCards(){
    const list=groups.flatMap(g=>g.cards);
    const current=list.find(c=>c.node.id===lastCard.current)??list[0];
    if(current)showWallet(current.node.id);
    else if(queue.pending.length)setDialog({kind:'walletAccounts'});
    else openAdd();
  }
  const select = setSelectedId;
  const closeCard = () => setDialog(dialog?.kind==='card' && dialog.fromLinks?{kind:'links'}:
    dialog?.kind==='card' && dialog.fromPayout?{kind:'payout'}:null);
  const review = (row:FlowActivityItem, fromInbox=false) => {
    const original = row.groupId ? records.filter(r=>r.source==='manual' && r.groupId===row.groupId && r.bankActivityId===row.id) : undefined;
    setDialog({kind:'record', pending:row, editing:original, date:row.date, evidenceTime:row.time, fromInbox});
  };
  const edit = (rows:FlowRecord[]) => {
    if (!rows.length) return;
    const receiptId=rows[0].bankActivityId;
    const evidence=receiptId ? readPostedFlowActivity(user,transactions).find(row=>row.id===receiptId) : undefined;
    setDialog({kind:'record', editing:rows, pending:evidence, evidenceTime:evidence?.time, date:evidence?.date||rows[0].date});
  };
  const receive = (row:FlowActivityItem) => {
    const expected=records.find(item=>item.id===row.recordId && item.groupId===row.groupId && item.source==='manual' && item.status==='in-transit' && !item.arrivedDate);
    if (expected) setDialog({kind:'receive', expected:{...expected}});
  };
  const saved = (_id: string, savedDate?: string) => {
    if (dialog?.kind === 'record') pickDay(savedDate || dialog.date);
    setDialog(null);
  };
  async function applyTemplate() {
    if (applying.current) return;
    applying.current = true; setBusy(true); setError('');
    try { await cardFlow.addWalletTemplate(user.id); }
    catch (e) { setError(e instanceof Error ? e.message : '流程未能保存。'); }
    finally { applying.current = false; setBusy(false); }
  }

  const periodTitle=start<=today&&today<=end
    ? {day:'今日',week:'本周',month:'本月',year:'本年'}[mode]
    : {day:'当日',week:'该周',month:'该月',year:'该年'}[mode];
  // Reuse the same diagram for both scopes. A card's cashback toggle never
  // clears the account previously selected on the full cash-flow screen.
  function flowPane(accountId?:string,ledger?:()=>void){
    const scoped=!!accountId;
    const onlyCash=scoped?singleCash:cash;
    const toggle=(next:boolean)=>{
      if(scoped)setSingleCash(next);
      else {setCash(next);setCashAccount('');}
    };
    return <section className="nf">
    <div className="af-toolbar">
    {!scoped&&<h2>收支流向</h2>}
    <div className="af-period fm-flow-mode">
     <button type="button" aria-pressed={!onlyCash} onClick={()=>toggle(false)}>全部收支</button>
     <button type="button" aria-pressed={onlyCash} onClick={()=>toggle(true)}>消费返现</button>
    </div>
    {scoped&&ledger&&<button className="fm-detail-open" type="button" aria-haspopup="dialog" onClick={ledger}>
      <ReceiptText size={15}/>交易明细
    </button>}
    {!scoped&&cash&&<select value={cashAccount} aria-label="返现账户" onChange={e=>setCashAccount(e.target.value)}>
      <option value="">全部账户</option>
      {cards.map(c=><option key={c.account.id} value={c.account.id}>{balances.get(c.account.id)?.name||c.account.name}</option>)}
    </select>}
    <div className="af-toolbar-controls">
      <div className="af-period" role="group" aria-label="统计期间">
        {([['day','日明细'],['week','周总结'],['month','月总结'],['year','年总结']] as const).map(([value,title])=>
          <button type="button" key={value} aria-pressed={mode===value} onClick={()=>setMode(value)}>{title}</button>)}
      </div>
      <div className="af-date">
        <button type="button" aria-label="上一期" disabled={start<='0001-01-01'} onClick={()=>moveDate(-1)}><ChevronLeft size={15}/></button>
        <WheelInput type="date" aria-label="选择收支日期" required value={day} min="0001-01-01" max={today} onChange={e=>{if(validDate(e.target.value)&&e.target.value<=today)pickDay(e.target.value);}}/>
        <button type="button" aria-label="下一期" disabled={rangeEnd>=today} onClick={()=>moveDate(1)}><ChevronRight size={15}/></button>
        {(!scoped||day!==today)&&<button type="button" disabled={day===today} onClick={()=>pickDay(today)}>今天</button>}
      </div>
      {(!scoped||mode!=='day')&&<small className="af-period-range" aria-hidden={mode==='day'||undefined}>{start} 至 {end}</small>}
    </div>
    </div>
      <IncomeCurves user={user} balances={balances} key={JSON.stringify([accountId,mode,day,onlyCash,scoped?'':cashAccount])} model={model}
        money={money} hidden={hideAmounts} range={periodTitle} cash={onlyCash} account={scoped?'':cashAccount}
        filterAccountId={accountId} nameFor={id=>balances.get(id)?.name}
        onAccount={id=>ledger?ledger():openAccount(id,true)}/>
      {!scoped&&!onlyCash&&expenseBreakdown&&!hideAmounts&&<details className="fm-breakdown"><summary>支出构成</summary>{expenseBreakdown}</details>}
    </section>;
  }
  return <section className="cf-workspace af-workspace" aria-label="资产" data-asset-view={view}>
    <AssetNavigation view={view} onChange={nav}>
      {<div className="cf-workspace-tools">
      {(!opened&&view==='wallet')&&<button type="button" onClick={manageCards}><Settings2 size={15}/>卡片管理</button>}
      {(view!=='wallet'||opened)&&<button aria-label={hideAmounts?'显示金额':'隐藏金额'} onClick={()=>setHideAmounts(!hideAmounts)}>{hideAmounts?<EyeOff size={15}/>:<Eye size={15}/>}</button>}
      {view==='flow'&&!user.cardFlow?.templateAdded && <button type="button" className="cf-template" disabled={busy}
        aria-label={busy?'正在添加…':'添加常用钱包与渠道'} title="添加常用钱包与渠道"
        onClick={() => void applyTemplate()}><Workflow size={16}/>{busy ? '正在添加…' : user.language==='en'?'Add common wallets & channels':<span>添加<span>常用</span>钱包<span>与渠道</span></span>}</button>}
      {view==='wallet'&&queue.pending.length>0&&<button type="button" aria-haspopup="dialog" onClick={()=>setDialog({kind:'walletAccounts'})}>
        待关联账户 <span className="cf-review-count">{queue.pending.length}</span>
      </button>}
      {view==='flow'&&<><button type="button" aria-haspopup="dialog" onClick={()=>setDialog({kind:'payout'})}><Workflow size={16}/>收款渠道</button>
      <button type="button" aria-haspopup="dialog" onClick={()=>setDialog({kind:'inbox'})}><Inbox size={16}/>待确认与在途
        {(pending.length+inTransit.length)>0&&<span className="cf-review-count">{pending.length+inTransit.length}</span>}
      </button></>}
      {view==='flow'&&<button type="button" className="cf-add-card" onClick={openAdd}><Plus size={16}/>添加卡片</button>}
    </div>}</AssetNavigation>
    <ErrorNote message={error}/>
    {!hideAmounts&&(view==='best'||(opened&&origin==='best'))&&
      <div className="fm-scroll fm-best" hidden={view!=='best'}>
        <BestCardView key={user.id} user={user} today={today} onCard={showWallet} onCompare={()=>nav('wallet')}/>
      </div>}
    {view==='best'?(hideAmounts?<div className="fm-protected">
      <EyeOff size={24}/><p>用卡比较会显示消费金额和预计返现</p>
      <button type="button" onClick={()=>setHideAmounts(false)}>显示金额并继续</button>
    </div>:null):view==='planner'?<div key={view} className="fm-scroll"><CardPlanner {...plannerProps} onBack={()=>nav('wallet')}/></div>:
    view==='points'?<div key={view} className="fm-scroll"><PointsCenter user={user} transactions={transactions} bankSpending={bankSpending} today={today} hidden={hideAmounts} focusId={rewardFocus} onSelect={id=>{openAccount(id)}}/></div>:
    view==='flow'?<div key={view} className="fm-scroll fm-flow" ref={columns}>
      <TaxCenter user={user} transactions={transactions} rewards={rewards} today={today} hidden={hideAmounts} state={taxState} save={saveTaxState}/>
      {flowPane()}
    </div>:hideAmounts&&opened?<div className="fm-protected">
      <EyeOff size={24}/><p>卡片详情含金额</p>
      <button onClick={()=>setHideAmounts(false)}>显示金额并继续</button>
      <button onClick={closeDetail}>返回</button>
    </div>:opened?<div className="aw-wallet-grid" ref={columns}>
      <WalletCollection user={user} accounts={accounts} groups={groups} selectedId={opened.id} onSelect={showWallet} onAdd={openAdd}/>
      <WalletDetail key={opened.id} node={opened} user={user} today={today} initialOffer={initialOffer}
        onOfferCard={showWallet} onClose={closeDetail} collection={{transactions,bankSpending,balance:opened.accountId?balances.get(opened.accountId):undefined,
          initialTab:activeCard&&(startOnFlow||keepFlow.current)?'flow':undefined,
          flow:activeCard?<AccountActivity card={activeCard} start={start} end={end}
              cashback={singleCash} hidden={hideAmounts} money={money}>
            {show=><div className="fm-flow fm-single-card">{flowPane(activeCard.id,show)}</div>}
          </AccountActivity>:undefined,
          onFlowChange:visible=>{keepFlow.current=visible;},
          editChannels:()=>setDialog({kind:'card',id:opened.id}),
          transfer:activeCard&&!hiddenCards.has(activeCard.id)?()=>setDialog({kind:'transfer',id:activeCard.id}):undefined,
          backLabel:origin==='best'?'返回最佳用卡':origin==='flow'?'返回收支流向':origin==='planner'?'返回申请规划':origin==='points'?'返回积分与里程':'返回卡夹',
          archive:activeCard?.credit?<CardArchive {...plannerProps} accountId={activeCard.id}/>:undefined,
          editAccount:activeCard?()=>editCard(activeCard.id):undefined,
          financialSummary:activeCard?<><div><dt>{activeCard.credit?'当前欠款':'可用金额'}</dt><dd>{hideAmounts?'••••':(activeCard.credit?activeCard.amounts.debtCents:activeCard.amounts.availableCents)==null?'待补':money((activeCard.credit?activeCard.amounts.debtCents:activeCard.amounts.availableCents)!)}</dd></div>
            {activeCard.credit&&!hideAmounts&&<div className="aw-statement" data-outstanding={!!activeCard.due}>
              <dt>账单剩余应还</dt>
              <dd>{activeCard.due==null?activeCard.billNote:money(activeCard.due)}</dd>
              {activeCard.date&&activeCard.due!==0&&<time dateTime={activeCard.date}>
                {activeCard.bills.length>1?'最近还款日':'还款日'} {activeCard.date}</time>}
            </div>}</>:null,
          onRewards:()=>openRewards(opened.accountId)}}/>
    </div>:<div className="af-rewards">
      <RewardAssets key={assetKey} toolbar={null} cards={cards} hidden={hideAmounts} onHide={setHideAmounts} money={money}
        integrated={{closed,hiddenCards,walletNodes,side:<WalletInsights {...plannerProps}/>,open:id=>openAccount(id),points:openRewards,cashback,
          standaloneCards,openStandalone:showWallet}}
        onManage={editCard} onTransfer={id=>setDialog({kind:'transfer',id})}
        onBalances={()=>setDialog({kind:'balances'})} onAdd={openAdd} user={user} transactions={transactions} start={start} end={end} today={today} mode={mode} bankSpending={bankSpending} onSelect={id=>{openAccount(id)}} focusId={rewardFocus}/>
    </div>}
    {dialog?.kind==='walletAccounts'&&<WalletAccountDialog user={user} queue={queue} onClose={()=>setDialog(null)}/>}
    {dialog?.kind === 'inbox' && <Modal title="待确认与在途" onClose={()=>setDialog(null)}>
      <div className="cf-review-dialog"><CardFlowInbox pending={pending} inTransit={inTransit} onComplete={row=>review(row,true)} onReceive={receive} money={money}/></div>
      <div className="cf-modal-actions">
        <Button onClick={()=>setDialog({kind:'links'})}>管理渠道</Button>
        <Button onClick={()=>setDialog({kind:'history'})}>本期记录</Button>
        <Button onClick={()=>setDialog({kind:'record',date:day,fromInbox:true})}>手动记录</Button>
      </div>
    </Modal>}
    {dialog?.kind === 'payout' && <CardFlowPayoutChannels userId={user.id} nodes={nodes} edges={edges}
      initialMerchant={dialog.merchantId} newCard={dialog.newCard} onClose={()=>setDialog(null)}
      onOtherCard={()=>setDialog({kind:'card'})} onAddMerchant={()=>setDialog({kind:'card',stage:'merchant',fromPayout:true})}
      onRecord={merchantId=>setDialog({kind:'record',date:day,merchantId})}/>}
    {dialog?.kind === 'card' && <CardFlowEditor userId={user.id} nodes={nodes} edges={edges} initialNode={nodes.find(node => node.id === dialog.id)}
      initialStage={dialog.stage} onClose={closeCard} onSaved={id => {
        if (id) select(id);
        if (id && dialog.fromPayout) setDialog({kind:'payout',merchantId:id});
        else closeCard();
      }}/>}
    {dialog?.kind === 'links' && <CardFlowConnections userId={user.id} nodes={nodes} edges={edges} initialNodeId={selected?.id}
      onClose={()=>setDialog({kind:'inbox'})} onAdd={stage=>setDialog({kind:'card',stage,fromLinks:true})} onEdit={id=>setDialog({kind:'card',id,fromLinks:true})}/>}
    {dialog?.kind === 'balances' && <FinanceAccountBalances nodes={nodes} cards={cards} debts={ownDebts}
      format={formatter.format} onClose={()=>setDialog(null)}/>}
    {dialog?.kind === 'financeAccount' && <FinanceAccountManager user={user} initialAccountId={dialog.id} direct={dialog.direct} onClose={()=>setDialog(null)}/>}
    {dialog?.kind === 'transfer' && <FinanceAccountTransfers user={user} fromId={dialog.id??selected?.accountId} onClose={()=>setDialog(null)}/>}
    {dialog?.kind === 'record' && <CardFlowMovementForm userId={user.id} nodes={nodes} edges={edges} initialDate={dialog.date} initialId={dialog.merchantId || selected?.id || null}
      initialKind={dialog.merchantId?'spend':undefined} initialSpendMode={dialog.merchantId?'channel':undefined} disabledPayoutChannels={user.cardFlow?.disabledPayoutChannels}
      editing={dialog.editing} pending={dialog.pending} evidenceTime={dialog.evidenceTime} money={money}
      onClose={() => setDialog(dialog.fromInbox ? {kind:'inbox'} : dialog.merchantId?{kind:'payout',merchantId:dialog.merchantId}:null)} onSaved={saved}/>}
    {dialog?.kind === 'receive' && <ReceiveMovementForm userId={user.id} expected={dialog.expected} today={today} money={money}
      onClose={()=>setDialog({kind:'inbox'})} onSaved={arrival=>{pickDay(arrival);setDialog(null);}}/>}
    {dialog?.kind === 'history' && <CardFlowHistory userId={user.id} records={periodRows} money={money} onClose={() => setDialog({kind:'inbox'})} onEdit={edit}/>}
  </section>;
});
