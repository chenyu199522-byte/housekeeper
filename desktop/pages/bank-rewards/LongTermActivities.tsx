import EvidenceImages from "./EvidenceImages";
import SettingsSelect from "../../components/SettingsSelect";
import React, {useEffect, useMemo, useRef, useState} from "react";
import {
  ArrowDownLeft, ArrowLeft, BriefcaseBusiness, ChevronRight, ChevronsUpDown, ChevronsDownUp, CornerDownLeft,
  Ellipsis, ExternalLink, History, Info, Landmark, PencilLine, Plus, Search, Trash2, X
} from "lucide-react";
import "./GoldenLong.css";
import "./RewardTasks.css";
import type { User } from "../../types";
import type { ActivityEntry, EntryKind, RewardOffer, RewardState, RewardTask } from "../../services/bank-rewards/types";
import { activityTotals } from "../../services/bank-rewards/logic";
import { isJobOffer } from "../../services/bank-rewards/tasks";
import { rewardRepository } from "../../services/bank-rewards/repository";
import { BankMark, currencies, DateField, ErrorNote, Field, Modal, NumberField } from "./ui";
import {language, settlement, shortDate, taskSummary, type TaskMoney} from './RewardTaskLabels';
import {TaskPanel, TaskRow} from './RewardTaskPanel';
import {PayoutDialog, RewardTaskEditor, emptyTask} from './RewardTaskEditor';

const kinds:Record<EntryKind,string>={earning:'收益',deposit:'存入',withdrawal:'提取'};
const enKinds:Record<EntryKind,string>={earning:'Earnings',deposit:'Deposit',withdrawal:'Withdrawal'};
function makeEntry(offer:RewardOffer,kind:EntryKind,today:string):ActivityEntry{
  return {id:crypto.randomUUID(),userId:offer.userId,offerId:offer.id,kind,date:today,amountCents:0,title:'',notes:'',createdAt:'',updatedAt:''};
}
function QuickEntry({offer,today,onSaved,onClose,english}:{
  key?:string;offer:RewardOffer;today:string;onSaved:(state:RewardState)=>void;onClose:()=>void;english:boolean;
}){
  const t=language(english),submitting=useRef(false);
  const [entry]=useState(()=>makeEntry(offer,'earning',today));
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  return <form className="gfl-quick-box" aria-label={t('快速新增收益','Quick earnings')}
    onKeyDown={e=>{if(e.key==='Escape'&&!busy)onClose();}}
    onSubmit={async e=>{
      e.preventDefault();
      if(submitting.current)return;
      const amount=String(new FormData(e.currentTarget).get('amount')||'').trim();
      const cents=Math.round(Number(amount)*100);
      if(!/^[+-]?\d+(?:\.\d{1,2})?$/.test(amount)||!Number.isSafeInteger(cents)||cents===0){
        setError(t('请输入非零金额，最多两位小数。','Enter a non-zero amount with up to two decimals.'));return;
      }
      submitting.current=true;setBusy(true);setError('');
      try{
        const state=await rewardRepository.saveEntry(offer.userId,{...entry,date:today,amountCents:cents});
        onSaved(state);onClose();
      }catch(e){setError((e as Error).message);}
      finally{submitting.current=false;setBusy(false);}
    }}>
    <div><strong>{offer.bankName}</strong><small>{t('今天到账','Received today')}</small></div>
    <label>{offer.currency==='USD'?'$':offer.currency}
      <input autoFocus required inputMode="decimal" name="amount" placeholder="0.00" autoComplete="off" aria-label={t('到账金额','Amount received')}/>
    </label>
    <ErrorNote error={error}/>
    <div className="gfl-actions">
      <button disabled={busy} type="button" onClick={onClose}>{t('取消','Cancel')}</button>
      <button disabled={busy} type="submit" className="gft-receive">{t('确认','Confirm')}<CornerDownLeft size={15}/></button>
    </div>
  </form>;
}
function HistoryRows({rows,english,cash,open}:{rows:ActivityEntry[];english:boolean;cash:TaskMoney;open:(entry:ActivityEntry)=>void}){
  const [more,setMore]=useState(false);
  const t=language(english);
  const rest=rows.slice(3);
  if(!rows.length)return null;
  return <div className="gfl-history">
    {(more?rows:rows.slice(0,3)).map(e=><button type="button" key={e.id} className="gfl-record"
      onClick={()=>open(e)} aria-label={t('查看记录 ','View entry ')+shortDate(e.date)+' '+cash(e.amountCents)}>
      <span className="gfl-in">{e.kind==='earning'?<ArrowDownLeft size={16}/>:<History size={16}/>}</span>
      <time>{shortDate(e.date)}</time>
      <span>{e.kind==='earning'?'':(english?enKinds:kinds)[e.kind]}</span>
      <strong data-tone={e.kind!=='earning'?'muted':e.amountCents<0?'negative':'mint'}>{cash(e.amountCents,e.kind==='earning')}</strong>
      <Ellipsis size={17}/>
    </button>)}
    {!!rest.length&&<button type="button" className="gfl-earlier" onClick={()=>setMore(!more)} aria-expanded={more}><History size={15}/>
      {more?t('收起历史记录','Show less'):t('更早的 '+rest.length+' 笔',rest.length+' earlier entries')}
      <ChevronRight size={16}/></button>}
  </div>;
}
type Props={key?:string;
  user: User; state:RewardState; today:string; jobs:boolean;currency:string;setCurrency:(c:string)=>void;
  focus?: { offerId?: string; taskId?: string; nonce: number };
  onFocusHandled?: () => void;
  onSaved: (s: RewardState) => void;
  onEdit: (o: RewardOffer) => void;
  onDelete: (o: RewardOffer) => void;
};
type Dialog={action:'platform';offer:RewardOffer}|{action:'entry'|'removeEntry';entry:ActivityEntry}|
 {action:'account';offer:RewardOffer;task?:RewardTask}|{action:'project'|'remove'|'revoke';offer:RewardOffer;task:RewardTask};

export default function LongTermActivities({user,state,today,jobs,currency,setCurrency,focus,onFocusHandled,onSaved,onEdit,onDelete}:Props){
  const english=user.language==='en',t=language(english);
  const [query,setQuery]=useState(''),[status,setStatus]=useState('all');
  const [selected,setSelected]=useState<string>(),[taskId,setTaskId]=useState<string>();
  const [quick,setQuick]=useState<string>(),[dialog,setDialog]=useState<Dialog>();
  const [collapsed,setCollapsed]=useState<Set<string>>(new Set());
  const [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const submitting=useRef(false), listRef=useRef<HTMLDivElement>(null),detailRef=useRef<HTMLElement>(null);
  const formatter=useMemo(()=>new Intl.NumberFormat(english||currency==='USD'?'en-US':'zh-CN',{style:'currency',currency,currencyDisplay:'narrowSymbol',minimumFractionDigits:2,maximumFractionDigits:2}),[currency,english]);
  const cash:TaskMoney=(cents,signed=false)=>(cents<0?'−':signed&&cents>0?'+':'')+formatter.format(Math.abs(cents)/100);
  const title=jobs?t('兼职','Side jobs'):t('长期活动','Ongoing activities');
  const common={today,cash,english};
  const filters:Record<string,string>=jobs?{
    all:t('全部','All'),due:t('待到账','Awaiting payout'),pending:t('待确认','Pending'),trial:t('试用中','Trial')
  }:{all:t('全部状态','All statuses'),active:t('持续中','Active'),paused:t('已暂停','Paused'),ended:t('已结束','Ended')};
  const groups=useMemo(()=>{
    const offers=state.offers.filter(o=>o.userId===user.id&&o.activityType==='long_term'&&o.currency===currency&&!o.archived&&isJobOffer(state,o)===jobs);
    const records=new Map(offers.map(o=>[o.id, {o,entries:[] as ActivityEntry[],tasks:[] as RewardTask[]}]));
    for(const e of state.entries||[])if(e.userId===user.id)records.get(e.offerId)?.entries.push(e);
    for(const r of state.tasks||[])if(r.userId===user.id)records.get(r.offerId)?.tasks.push(r);
    return Array.from(records.values(),({o,entries,tasks})=>{
      entries.sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id));
      tasks.sort((a,b)=>Number(a.status!=='active')-Number(b.status!=='active')||(a.payoutDate||'9999').localeCompare(b.payoutDate||'9999')||b.startedOn.localeCompare(a.startedOn));
      const totals=activityTotals({...state,entries},[o.id],today);
      const counts={due:0,pending:0,trial:0};
      let amount=0,unknown=false;
      for(const r of tasks){
        const v=taskSummary(r,today,english);
        if(!v.active)continue;
        if(v.awaitingPayment){
          counts.due++;
          if(r.expectedCents==null)unknown=true;else amount+=r.expectedCents;
        }else if(v.trial)counts.trial++;
        else counts.pending++;
      }
      const remaining=counts.due+counts.pending+counts.trial;
      const terms=[o.bankName,o.productName,o.notes,...tasks.flatMap(r=>[r.title,r.reference,r.notes])].join(' ').toLowerCase();
      return {o,entries,tasks,counts,remaining,totals,amount:unknown?null:amount,terms};
    }).sort((a,b)=>(jobs?Number(!a.remaining)-Number(!b.remaining)||(a.tasks[0]?.payoutDate||'9999').localeCompare(b.tasks[0]?.payoutDate||'9999'):0)||b.o.updatedAt.localeCompare(a.o.updatedAt));
  },[user.id,state,currency,jobs,today,english]);
  const match=(r:typeof groups[number],filter:string)=>filter==='all'||(jobs?r.counts[filter]>0:(r.o.activityStatus||'active')===filter);
  const term=query.trim().toLowerCase();
  const visible=groups.filter(r=>match(r,status)&&r.terms.includes(term)).map(r=>{
    if(!jobs||(!term&&status==='all'))return {...r,shown:r.tasks};
    const platformMatch=[r.o.bankName,r.o.productName,r.o.notes].join(' ').toLowerCase().includes(term);
    const shown=r.tasks.filter(task=>{
      const v=taskSummary(task,today,english);
      return (status==='all'||(v.active&&status===(v.awaitingPayment?'due':v.trial?'trial':'pending')))&&
        (platformMatch||[task.title,task.reference,task.notes].join(' ').toLowerCase().includes(term));
    });
    return {...r,shown};
  }).filter(r=>!jobs||r.shown.length||(!r.tasks.length&&status==='all'));
  const current=visible.find(g=>g.o.id===selected)??visible[0];
  const item=current?.shown.find(r=>r.id===taskId)??current?.shown[0];
  const allOpen=visible.length>0&&visible.every(g=>!collapsed.has(g.o.id));
  function expand(id:string,open:boolean){
    setCollapsed(ids=>{const n=new Set(ids);if(open)n.delete(id);else n.add(id);return n;});
  }
  function choose(id:string,task?:string,bringIntoView=false){
    setSelected(id);setTaskId(task);setError('');expand(id,true);
    requestAnimationFrame(()=>{
      const picked=listRef.current?.querySelector<HTMLElement>('[data-current="true"]');
      const child=listRef.current?.querySelector<HTMLElement>('.gft-child[aria-pressed="true"]');
      (child||picked)?.scrollIntoView?.({block:'nearest'});
      const detail=detailRef.current;
      if(bringIntoView&&detail?.querySelector<HTMLElement>('.gfl-back')?.offsetWidth){
        detail.focus({preventScroll:true});detail.scrollIntoView?.({block:'nearest'});
      }
    });
  }
  useEffect(()=>{
    if(!focus?.offerId)return;
    const o=state.offers.find(o=>o.id===focus.offerId&&o.userId===user.id);
    if(!o)return;
    setCurrency(o.currency);setQuery('');setStatus('all');choose(o.id,focus.taskId,true);onFocusHandled?.();
  },[focus]);
  function show(d?:Dialog){setDialog(d);setError('');}
  function newJob(o:RewardOffer,previous?:RewardTask){
    show({action:'project',offer:o,task:emptyTask(o,today,previous?.kind||'cashback')});
  }
  function saved(s:RewardState,id?:string){
    onSaved(s);
    if(dialog&&'offer' in dialog){
      const offerId=dialog.offer.id;
      if(dialog.action==='project'){setStatus('all');setQuery('');}
      choose(offerId,id||taskId);
    }
    show();
  }
  async function commit(write:()=>Promise<RewardState>){
    if(submitting.current)return;
    setError('');submitting.current=true;setBusy(true);
    try{const s=await write();onSaved(s);show();}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);submitting.current=false;}
  }
  const accountName=(id?:string)=>user.financeAccounts?.find(a=>a.id===id)?.name||t('待设置','Not set');
  const close=()=>show();
  const scopeTitle=jobs?t('全部兼职','Side jobs'):title;
  const empty=t('暂无匹配的活动','No matching activities');
  const labels=[t('平台','Platform'),t('累计收益','Total earnings'),t('本月收益','This month'),
    jobs?t('待到账','Awaiting payout'):t('最近到账','Last received'),t('收款账户','Payout account'),t('操作','Actions')];
  return <section className="gfl-workspace" data-jobs={jobs} aria-label={title}>
    <div className="gfl-board">
      <section className="gfl-panel gfl-platforms">
        <div className="gfl-toolbar">
          <h2>{scopeTitle}<span>{groups.length} {t('个平台','platforms')}</span></h2>
          {jobs&&<div className="gfl-filters" role="group" aria-label={t('筛选兼职','Filter side jobs')}>
            {Object.entries(filters).map(([key,text])=><button type="button" key={key} aria-pressed={status===key}
              onClick={()=>{setStatus(key);setCollapsed(new Set());}}>{text} {groups.filter(r=>match(r,key)).length}</button>)}
          </div>}
          {!jobs&&groups.some(g=>g.o.activityStatus&&g.o.activityStatus!=='active')&&
            <SettingsSelect className="gfl-currency" aria-label={t('活动状态','Status')} value={status} onChange={e=>setStatus(e.target.value)}>
              {Object.entries(filters).map(([key,text])=><option key={key} value={key}>{text}</option>)}
            </SettingsSelect>}
          <label className="gfl-search"><Search size={16}/>
            <input type="search" aria-label={t('搜索平台','Search platforms')} value={query} onChange={e=>{setQuery(e.target.value);setCollapsed(new Set());}}
              placeholder={jobs?t('搜索平台或项目','Platform or project'):t('搜索平台','Search platforms')}/>
            {!!query&&<button type="button" className="gfl-icon" aria-label={t('清空搜索','Clear search')} onClick={()=>setQuery('')}><X size={16}/></button>}
          </label>
          <SettingsSelect className="gfl-currency" aria-label={t('活动币种','Currency')} value={currency} onChange={e=>{setCurrency(e.target.value);setSelected(undefined);setStatus('all');setQuick(undefined);}}>
            {currencies.map(c=><option key={c}>{c}</option>)}
          </SettingsSelect>
          <button type="button" className="gft-expand-all" aria-expanded={allOpen} disabled={!visible.length} onClick={()=>{
            const next=new Set(collapsed);visible.forEach(({o})=>allOpen?next.add(o.id):next.delete(o.id));setCollapsed(next);
          }}>{allOpen?<ChevronsDownUp size={16}/>:<ChevronsUpDown size={16}/>}{allOpen?t('全部收起','Collapse all'):t('全部展开','Expand all')}</button>
        </div>
        <div className="gfl-cols gfl-head" aria-hidden>{labels.map(s=><span key={s}>{s}</span>)}</div>
        <div className="gfl-scroll gfl-list" ref={listRef}>
          {visible.map(({o,entries,tasks,shown,totals,counts,amount})=>{
            const picked=o.id===current?.o.id,open=!collapsed.has(o.id);
            const showQuick=quick===o.id&&!jobs;
            const recent=entries.find(e=>e.kind==='earning');
            const pending=counts.due?t(counts.due+' 笔待到账',counts.due+' pending payouts'):counts.pending?t(counts.pending+' 笔待确认',counts.pending+' unconfirmed'):counts.trial?t('试用中','In trial'):'';
            const received=t(totals.count+' 笔到账',totals.count+' receipts');
            const stateTag=o.activityStatus&&o.activityStatus!=='active'?t(o.activityStatus==='paused'?'已暂停':'已结束',o.activityStatus==='paused'?'Paused':'Ended'):null;
            const hint=jobs?[settlement(o,english),pending||received,stateTag]:[received,stateTag];
            const paidIds=new Set(tasks.map(r=>r.entryId).filter(Boolean));
            const platformEntries=jobs&&status!=='all'?[]:entries.filter(e=>!paidIds.has(e.id));
            const platformAction=()=>show({action:'platform',offer:o});
            return <article key={o.id} className="gfl-platform">
              <div className="gfl-cols gfl-item" data-current={jobs?picked:showQuick||(!quick&&selected===o.id)}>
                <button type="button" className="gfl-brand" aria-expanded={open}
                  onClick={()=>{setSelected(o.id);setTaskId(undefined);expand(o.id,!open);}}>
                  <ChevronRight size={17}/><BankMark name={o.bankName}/>
                  <span><strong>{o.bankName}</strong><small>{hint.filter(Boolean).join(' · ')}</small></span>
                </button>
                {[totals.total,totals.month].map((n,i)=><strong key={i} className="gfl-amount" data-tone={n<0?'negative':i===1?(n?'mint':'muted'):undefined}>
                  <span>{labels[i+1]}</span>{cash(n,i===1)}
                </strong>)}
                <strong className="gfl-amount" data-tone={jobs&&counts.due?'gold':undefined}>
                  <span>{labels[3]}</span>
                  {jobs?(counts.due?(amount==null?t('待定','TBD'):cash(amount)):'—'):shortDate(recent?.date)}
                </strong>
                <button type="button" className="gfl-account" title={t('修改收款账户','Change payout account')}
                  aria-label={t('收款账户 ','Payout account ')+o.bankName} onClick={()=>show({action:'account',offer:o})}>
                  {!jobs&&<Landmark size={15}/>}{accountName(o.payoutAccountId)}
                </button>
                <div className="gfl-row-actions">
                  <button type="button" className="gfl-icon gfl-quick" aria-label={(jobs?t('新增项目 ','Add project '):t('新增收益 ','Add earnings '))+o.bankName}
                    title={jobs?t('新增项目','Add project'):t('新增收益','Add earnings')} onClick={()=>{
                      if(jobs){newJob(o,tasks[0]);return;}
                      setQuick(o.id);setSelected(o.id);expand(o.id,true);
                      requestAnimationFrame(()=>listRef.current?.querySelector<HTMLInputElement>('.gfl-quick-box input')?.focus());
                    }}><Plus size={20}/></button>
                  <button type="button" className="gfl-icon" aria-label={t('更多操作 ','More actions ')+o.bankName} onClick={platformAction}><Ellipsis size={20}/></button>
                </div>
              </div>
              {open&&<div className="gfl-body">
                {jobs&&shown.map(r=><TaskRow key={r.id} task={r} selected={picked&&r.id===item?.id} {...common} onChoose={()=>choose(o.id,r.id,true)}/>)}
                <div className="gfl-inline">
                  <HistoryRows rows={platformEntries} cash={cash} english={english} open={entry=>show({action:'entry',entry})}/>
                  {!platformEntries.length&&!tasks.length&&<p className="gfl-empty">{jobs?t('点「＋」添加项目','Use + to add a project'):t('点「＋」记录到账收益','Use + to record earnings')}</p>}
                  {showQuick&&<QuickEntry key={o.id} offer={o} today={today} onSaved={onSaved} onClose={()=>setQuick(undefined)} english={english}/>}
                </div>
              </div>}
            </article>;
          })}
          {!visible.length&&<div className="gfl-empty">{groups.length?<>{empty}
            <button type="button" onClick={()=>{setStatus('all');setQuery('');}}>{t('清除筛选','Clear filters')}</button></>:t('暂时没有此币种的平台，点击「新增平台」开始记录。','No platforms for this currency. Select Add platform to begin.')}</div>}
        </div>
        <div className="gfl-foot"><Info size={16}/>
          {jobs?t('到账后只计净收益，待确认和试用中的奖励单独显示。','Only received profit counts. Unconfirmed rewards and trials are shown separately.'):t('点平台旁的「＋」，填入实际到账的收益即可。','Select + beside a platform to record earnings received.')}
          <time>{t('今天','Today')} · {shortDate(today)}</time>
        </div>
      </section>
      {jobs&&<aside className="gfl-panel gfl-detail" ref={detailRef} tabIndex={-1} aria-label={t('活动明细','Activity details')}>
        <div className="gfl-title"><BriefcaseBusiness size={18}/><h2>{t('活动明细','Activity details')}</h2>
          <button type="button" className="gfl-back" onClick={()=>listRef.current?.querySelector<HTMLButtonElement>('[data-current="true"] button')?.focus()}><ArrowLeft size={16}/>{t('返回列表','Back')}</button>
          {current&&<button type="button" className="gfl-icon" aria-label={t('平台选项','Platform settings')} onClick={()=>show({action:'platform',offer:current.o})}><Ellipsis size={20}/></button>}
        </div>
        {current&&<div className="gfl-identity"><BankMark name={current.o.bankName}/><div><h3>{current.o.bankName}</h3><small>{settlement(current.o,english)}</small></div></div>}
        {!dialog&&<ErrorNote error={error}/>}
        {current&&item?<TaskPanel key={item.id} task={item} tasks={current.tasks} user={user} offer={current.o} busy={busy} {...common}
          onEdit={()=>show({action:'project',task:item,offer:current.o})} onRemove={()=>show({action:'remove',task:item,offer:current.o})}
          onRevoke={()=>show({action:'revoke',task:item,offer:current.o})} onAccount={()=>show({action:'account',offer:current.o,task:item})}
          onReceive={items=>commit(()=>rewardRepository.confirmTask(user.id,items.length===1?items[0].id:items.map(r=>r.id),today))}/>
          :current?<div className="gfl-empty"><button type="button" className="gfl-link" onClick={()=>newJob(current.o)}><Plus size={17}/>{t('新增项目','Add project')}</button></div>:<div className="gfl-empty">{empty}</div>}
      </aside>}
    </div>
    {dialog?.action==='project'&&<RewardTaskEditor {...dialog} user={user} today={today} onClose={close} onSaved={saved}/>}
    {dialog?.action==='account'&&<PayoutDialog {...dialog} user={user} onClose={close} onSaved={saved}/>}
    {dialog?.action==='platform'&&<Modal title={dialog.offer.bankName} onClose={close}>
      <div className="gfl-options">
        {dialog.offer.productName&&<strong>{dialog.offer.productName}</strong>}
        {(dialog.offer.startsOn||dialog.offer.expiresOn)&&<p>{shortDate(dialog.offer.startsOn||undefined)} – {shortDate(dialog.offer.expiresOn||undefined)}</p>}
        {dialog.offer.notes&&<p>{dialog.offer.notes}</p>}
        {!!dialog.offer.images?.length&&<EvidenceImages items={dialog.offer.images}/>}
        {dialog.offer.sourceUrl&&<a href={dialog.offer.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink size={16}/>{t('活动链接','Offer link')}</a>}
        {dialog.offer.referralUrl&&<a href={dialog.offer.referralUrl} target="_blank" rel="noreferrer"><ExternalLink size={16}/>{t('推荐链接','Referral link')}</a>}
        <button type="button" onClick={()=>{close();onEdit(dialog.offer);}}><PencilLine size={16}/>{t('编辑平台','Edit platform')}</button>
        <button type="button" onClick={()=>show({action:'account',offer:dialog.offer})}><Landmark size={16}/>{t('收款账户','Payout account')} · {accountName(dialog.offer.payoutAccountId)}</button>
        <button type="button" onClick={()=>show({action:'entry',entry:makeEntry(dialog.offer,'earning',today)})}><History size={16}/>{t('补记历史记录','Add historical record')}</button>
        <button type="button" className="br-danger-button" onClick={()=>{close();onDelete(dialog.offer);}}><Trash2 size={16}/>{t('删除平台','Delete platform')}</button>
      </div>
    </Modal>}
    {dialog?.action==='entry'&&<EntryDialog entry={dialog.entry} currency={currency} english={english} onClose={close} onSaved={saved} onDelete={()=>show({action:'removeEntry',entry:dialog.entry})}/>}
    {dialog&&['removeEntry','revoke','remove'].includes(dialog.action)&&<Modal title={dialog.action==='revoke'?t('撤销到账','Undo receipt'):t('删除记录','Delete record')} onClose={close}>
      <p>{dialog.action==='revoke'?t('撤销后该项目恢复为待到账，相关收益将重新计算。','Undoing this receipt recalculates earnings and returns it to pending.'):t('删除后会重新计算活动统计，财务账目保持不变。','Earnings will be recalculated. The financial ledger will not change.')}</p>
      <ErrorNote error={error}/>
      <footer className="br-modal-footer">
        <button type="button" onClick={close}>{t('取消','Cancel')}</button>
        <button type="button" className="br-danger-button" disabled={busy} onClick={()=>{
          if(dialog.action==='removeEntry')commit(()=>rewardRepository.deleteEntry(user.id,dialog.entry.id));
          if(dialog.action==='remove')commit(()=>rewardRepository.deleteTask(user.id,dialog.task.id));
          if(dialog.action==='revoke')commit(()=>rewardRepository.revokeTask(user.id,dialog.task.id));
        }}>{dialog.action==='revoke'?t('撤销到账','Undo receipt'):t('确认删除','Delete')}</button>
      </footer>
    </Modal>}
  </section>;
}
function EntryDialog({
  entry, english, onDelete,
  currency,
  onClose,
  onSaved,
}: {
  entry: ActivityEntry; english:boolean; onDelete:()=>void;
  currency: string;
  onClose: () => void;
  onSaved: (s: RewardState) => void;
}) {
  const t=language(english);
  const [value, setValue] = useState({ ...entry }),
    [amount, setAmount] = useState<number | null>(entry.amountCents || null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  return (
    <Modal
      title={entry.createdAt ? t("编辑活动记录","Edit entry") : t("补记历史记录","Add historical record")}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (submitting.current) return;
          submitting.current = true;
          setBusy(true);
          setError("");
          try {
            onSaved(
              await rewardRepository.saveEntry(entry.userId, {
                ...value,
                amountCents: amount ?? 0,
              }),
            );
          } catch (err) {
            setError((err as Error).message);
          } finally {
            submitting.current = false;
            setBusy(false);
          }
        }}
      >
        <ErrorNote error={error} />
        <div className="br-form-grid">
          <Field label={t("记录类型","Type")}>
            <SettingsSelect
              value={value.kind}
              onChange={(e) =>
                setValue({ ...value, kind: e.target.value as EntryKind })
              }
            >
              {Object.entries(english?enKinds:kinds).map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </SettingsSelect>
          </Field>
          <DateField
            label={t("记录日期","Date")}
            value={value.date}
            onChange={(date) => setValue({ ...value, date: date || "" })}
          />
          <NumberField
            label={t("金额","Amount")+" ("+currency+")"}
            value={amount}
            onChange={setAmount}
            money
            min={value.kind === "earning" ? -Number.MAX_SAFE_INTEGER : 0.01}
          />
          <Field label={t("活动 / 记录名称","Name")}>
            <input
              value={value.title}
              onChange={(e) => setValue({ ...value, title: e.target.value })}
            />
          </Field>
          <Field label={t("记录备注","Notes")}>
            <textarea
              value={value.notes}
              onChange={(e) => setValue({ ...value, notes: e.target.value })}
            />
          </Field>
        </div>
        <p className="br-hint">
          {value.kind === "earning"
            ? t("每次填写本笔收益，亏损或收益冲正填负数。","Use negative amounts for losses or reversals.")
            : t("填写本次存入或提取的金额，不会计入收益。","Deposits and withdrawals do not count as earnings.")}
        </p>
        <footer className="br-modal-footer">
          {entry.createdAt&&<button type="button" className="br-danger-button" onClick={onDelete} disabled={busy}>{t("删除记录","Delete entry")}</button>}
          <button type="button" onClick={onClose}>
            {t("取消","Cancel")}
          </button>
          <button className="br-primary" disabled={busy}>
            {busy ? t("保存中…","Saving…") : t("保存记录","Save entry")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
