import React, {useState} from 'react';
import type {RewardOffer, RewardAccount} from '../../services/bank-rewards/types';
import {ddProgress,feeProgress,money,depositProgress,transactionProgress,addDays,countdown,daysBetween, type rewardComponentProgress} from '../../services/bank-rewards/logic';

export function hasMultipleConditions(o:RewardOffer) {
  return [o.ddAmountCents || o.ddCount,o.cycleDebitCents,o.cycleCreditCents,o.depositGoalCents,o.transactionGoal,o.additionalConditions].filter(Boolean).length > 1 || (o.rewardCycleCount ?? 0) > 1 || (o.transactionMode==='periodic' && !!o.transactionGoal);
}

function Meter({label,amount,goal,currency,amountOnly=false,inactive=false}:{label:string;amount:number|null;goal:number;currency:string;amountOnly?:boolean;inactive?:boolean}) {
  if(inactive)return <div className="br-condition-meter">
    <div><span>{label}</span><strong>— / {money(goal,currency)}</strong></div>
    <progress aria-label={label} aria-valuetext="尚未开始" max={goal} value={0}/>
  </div>;
  if (amount===null) return <div className="br-condition-meter">
    <div><span>{label}</span><strong>未记录 / {money(goal,currency)}</strong></div>
    <progress aria-label={label} aria-valuetext="未记录余额" max={goal} value={0}/>
  </div>;
  const remaining=Math.max(0,goal-amount);
  return <div className="br-condition-meter" data-met={remaining===0}>
    <div><span>{label}</span><strong>{money(amount,currency)} / {money(goal,currency)}</strong></div>
    <progress aria-label={label} max={goal} value={Math.min(amount,goal)} />
    <small>{remaining ? `还差 ${money(remaining,currency)}` : amountOnly ? '金额已足' : '✓ 已达标'}</small>
  </div>;
}

type SummaryProps = {offer:RewardOffer;account:RewardAccount;dd:ReturnType<typeof ddProgress>;today:string};

function SummaryMeter({label,ratio,caption,title,inlineCaption=false}:{label:string;ratio:number|null;caption:string;title:string;inlineCaption?:boolean}) {
  return <div className="br-summary-meter" title={title}><div className="br-summary-heading"><b>{label}</b>{inlineCaption && <span>{caption}</span>}</div>
    {ratio===null ? <progress aria-label={label} aria-valuetext={caption} max={1} value={0} data-pending="true"/> :
      <progress aria-label={label} max={1} value={Math.max(0,Math.min(1,ratio))}/>}
    {!inlineCaption && <small>{caption}</small>}</div>;
}

export function hasFeeRequirement(o:RewardOffer) {
  return !!(o.feeGoalCents || o.feeFreeCycles);
}

export function SplitProgress({offer:o,account,dd,today,feeOnly=false}:SummaryProps & {feeOnly?:boolean}) {
  const fee=feeProgress(account,o,dd.all,today);
  const period=dd.periods.find(p=>p.start && p.start<=today && today<=p.end);
  const moneyHere=(amount:number)=>money(amount,o.currency);
  const depositRatio=dd.periods.length ? (period && o.ddAmountCents ? period.deposits/o.ddAmountCents : null) : o.ddCount ? Math.min(dd.count/o.ddCount, o.ddAmountMode==='total' && o.ddAmountCents ? dd.totalCents/o.ddAmountCents : 1) : dd.known && o.ddAmountCents ? Math.min(1,dd.totalCents/o.ddAmountCents) : null;
  const depositCaption=dd.periods.length ? (period ? moneyHere(period.deposits)+' / '+moneyHere(o.ddAmountCents ?? 0) : '当前无考核期') :
    o.ddCount ? `${o.ddAmountMode==='total' ? moneyHere(dd.totalCents)+' / '+moneyHere(o.ddAmountCents??0)+' · ' : ''}${dd.count}/${o.ddCount} 笔` : dd.known ? moneyHere(dd.totalCents)+' / '+moneyHere(o.ddAmountCents ?? 0) : '要求待核对';
  let feeRatio:number|null=null;
  let feeCaption=`开户前 ${o.feeFreeCycles || 0} 期免月费`;
  // With no usable cycle, show recorded amounts only; never infer monthly qualification.
  if (!fee && o.feeGoalCents) {
    const until=account.closedOn && account.closedOn<today ? account.closedOn : today;
    const recorded=dd.all.filter(e=>e.accountId===account.id && e.date>=account.openedOn && e.date<=until &&
      (e.kind || 'dd')===(o.feeMetric || 'dd')).reduce((sum,e)=>sum+e.amountCents,0);
    feeRatio=recorded/o.feeGoalCents;
    feeCaption=`已记录 ${moneyHere(recorded)} / ${moneyHere(o.feeGoalCents)}`;
  }
  if (fee?.free) {feeRatio=1; feeCaption='本期自动免';}
  else if (fee && o.feeGoalCents) {feeRatio=fee.amount/o.feeGoalCents; feeCaption=feeRatio>=1?'✓ 本期已达标':moneyHere(fee.amount)+' / '+moneyHere(o.feeGoalCents);}
  else if (fee) feeCaption='免费期已结束';
  const feeTitle=[!fee && '显示开户以来已记录金额；设置计算周期后按期统计，当前不判定本期免月费。',o.feeNote, fee && `${fee.start} 至 ${fee.end}`,o.feeGoalCents && `门槛 ${moneyHere(o.feeGoalCents)}`,feeCaption].filter(Boolean).join(' · ');
  return <div className={feeOnly?"br-fee-progress":"br-split-progress"}>{!feeOnly && <SummaryMeter label="DD 进度" ratio={depositRatio} caption={depositCaption} title={`${depositCaption} · DD 门槛 ${moneyHere(o.ddAmountCents??0)}`}/> }
    <div className="br-fee-meter"><SummaryMeter label="免月费进度" ratio={feeRatio} caption={feeCaption} title={feeTitle} inlineCaption={!!fee?.free}/></div></div>;
}

export function CycleCompletion({periods}:{periods:ReturnType<typeof ddProgress>['periods']}) {
  const complete=periods.filter(p=>p.metOn).length;
  return <div className="br-cycle-completion" aria-label={`已完成 ${complete}/${periods.length} 期`}>
    <b className="br-cycle-label">DD 进度</b><span className="br-cycle-dots">{periods.map((p,i)=><i key={i} className="br-cycle-dot" data-complete={!!p.metOn} title={`第 ${i+1} 期${p.metOn?'已完成':'未完成'}`}/>)}</span>
    <strong>{complete}/{periods.length}</strong>
  </div>;
}

/** Until the first qualifying month, render slots only. Calculated periods stay empty. */
function AllyPeriods({offer,dd,today,summary}:Pick<SummaryProps,'offer'|'dd'|'today'> & {summary:boolean}) {
  const ally=dd.ally300;
  if(!ally)return null;
  const goal=offer.ddAmountCents!;
  if(!ally.anchorMonth) return <>{Array.from({length:dd.required},(_,i)=>{
    const first=i===0;
    const status=dd.late ? (first?'资格已截止':'已失去资格') :
      first ? (today===ally.firstDeadline?'今天截止':countdown(ally.firstDeadline,today)) : '月份待定';
    return <section key={i} className="br-condition-period" aria-label={first?'第 1 期资格':`第 ${i+1} 期条件`}
      data-status={dd.late?'broken':first?'current':'other'}>
      <header><b>第 {i+1} 期</b><span>{status}</span></header>
      {!dd.late && <Meter label={first?'本月合格直存':'合格直存'} inactive={!first}
        amount={first?ally.thisMonthCents:null} goal={goal} currency={offer.currency}/>}
      {first && !summary && <>
        <div className="br-condition-date">首期资格截止 {ally.firstDeadline}（含）</div>
        {!dd.late && <div className="br-condition-date">按自然月累计，跨月不合并</div>}
      </>}
    </section>;
  })}</>;
  return <>{ally.periods.map((period,i)=>{
    const lost=ally.brokenIndex!==null && i>=ally.brokenIndex;
    const current=!lost && !period.metOn && period.start<=today && today<=period.end;
    const status=lost ? (i===ally.brokenIndex?'未达标 · 已中断':'已失去资格') :
      period.metOn ? '✓ 直存达标' : current ? countdown(period.end,today) : '未开始';
    return <section key={period.start} className="br-condition-period" aria-label={`第 ${i+1} 期条件`}
      data-status={lost?'broken':period.metOn?'met':current?'current':'other'}>
      <header><b>第 {i+1} 期 · {period.start.slice(0,7)}</b><span>{status}</span></header>
      {(lost || period.metOn || current) ? <Meter label="合格直存" amount={period.deposits} goal={goal} currency={offer.currency} amountOnly/> :
        <div className="br-condition-date">合格直存目标 {money(goal,offer.currency)}</div>}
      {period.metOn ? <>
        <div className="br-condition-date">达标日 {period.metOn}</div>
        <div className="br-condition-reward">{money(5000,offer.currency)} 预计发放期限 {period.payoutBy}</div>
        {ally.otherConditionsPending && <div className="br-condition-date">其他资格待核对</div>}
      </> : lost ? <div className="br-condition-date">{i===ally.brokenIndex ? `截至 ${period.end} 未达标` : '后续月份不再奖励'}</div> :
      <>
        <div className="br-condition-date">{period.start} 至 {period.end}</div>
      </>}
    </section>;
  })}</>;
}

type RewardParts = NonNullable<ReturnType<typeof rewardComponentProgress>>;
function RewardResult({part,currency}:{part:RewardParts['dd']|RewardParts['deposit'];currency:string}) {
  return <p className="br-condition-reward">
    {part.receipt ? `已到账 ${money(part.receipt.cents,currency)} · ${part.receipt.date}` + (part.bonusCents!=null && part.bonusCents>part.receipt.cents?' · 待到账 '+money(part.bonusCents-part.receipt.cents,currency):'')
      : part.qualified ? `已达标 ${part.qualifiedOn||''} · 待到账` : '未到账'}
  </p>;
}

export default function ConditionProgress({offer,account,dd,parts,today,detail=false,inline=false,summary=false,onDepositAction,onEditAccount}:{
  key?:string;offer:RewardOffer;account:RewardAccount;dd:ReturnType<typeof ddProgress>;parts?:RewardParts|null;today:string;detail?:boolean;inline?:boolean;summary?:boolean;onDepositAction?:(edit:boolean)=>void;onEditAccount?:()=>void
}) {
  const [offset,setOffset]=useState(0);
  const fee=detail ? feeProgress(account,offer,dd.all,today,offset) : null;
  const deposit=depositProgress(account,offer,today),transactions=transactionProgress(account,offer,today);
  const activeTransaction=Math.min(transactions.currentIndex,transactions.periods.length-1);
  const compact=inline || (!detail && hasMultipleConditions(offer));
  const target=offer.ddTargetDays!=null ? parts?.dd.targetOn ?? addDays(account.openedOn,offer.ddTargetDays) : null;
  const showDd=!dd.ally300 && (parts || (compact && !dd.periods.length && (!!offer.ddAmountCents || !!offer.ddCount)));
  const byRedemption=offer.depositDeadlineAnchor==='redemption';
  const holdLabel=offer.depositHoldBasis==='opening'?'持有倒计时':offer.depositHoldMonths?`持有 ${offer.depositHoldMonths} 个月`:offer.depositHoldDays!=null?`持有 ${offer.depositHoldDays} 天`:'持有倒计时';
  const reminders=[
    offer.promoCode && ['优惠码',offer.promoCode],
    !compact && !parts && deposit?.fundingDeadline && ['存入截止',deposit.fundingDeadline+' · '+countdown(deposit.fundingDeadline,today)],
    !compact && transactions.deadline && ['交易截止',transactions.deadline+' · '+countdown(transactions.deadline,today)],
    !dd.ally300 && offer.expiresOn && ['活动截止',offer.expiresOn],
    offer.feeNote && ['免月费',offer.feeNote],
    offer.earlyClosePenalty && ['提前关户',offer.earlyClosePenalty],
  ].filter(Boolean) as string[][];
  return <div className="br-condition-layout" data-compact={compact} data-separate={!!parts}><div className="br-condition-board" data-ally={dd.ally300?true:undefined}>
    {showDd && <section className="br-condition-period" aria-label="工资 DD 条件" data-status={parts?.dd.qualified?'met':parts?.dd.late?'broken':undefined}>
      <header><b>{parts ? `DD 奖励 · ${money(parts.dd.bonusCents,offer.currency)}` : '工资 DD'}</b>
        {parts && <span>{parts.dd.qualified?'✓ 已达标':parts.dd.late?'已过官方期限':'待达标'}</span>}</header>
      {!dd.periods.length && !!offer.ddAmountCents && (!!offer.ddCount && offer.ddAmountMode!=='total' ?
        <div className="br-condition-date">每笔 DD ≥ {money(offer.ddAmountCents,offer.currency)}</div> :
        <Meter label="累计 DD" amount={dd.totalCents} goal={offer.ddAmountCents} currency={offer.currency} amountOnly={!!parts||!!offer.ddCount}/>)}
      {!dd.periods.length && !!offer.ddCount && <div className="br-condition-date">合格笔数 {dd.count} / {offer.ddCount}</div>}
      {dd.deadline && <div className="br-condition-date">{(parts || target) && offer.deadlineDays!=null && !dd.periods.length ? `官方截止 · 开户后 ${offer.deadlineDays} 天 · ${dd.deadline}` : `DD 截止 ${dd.deadline} · ${countdown(dd.deadline,today)}`}</div>}
      {target && <div className="br-condition-date">内部目标 · {offer.ddTargetDays} 天 · {target}</div>}
      {parts && <RewardResult part={parts.dd} currency={offer.currency}/>}
    </section>}
    {dd.ally300 ? <AllyPeriods offer={offer} dd={dd} today={today} summary={summary}/> : dd.periods.map((p,i)=><section key={i} aria-label={`第 ${i+1} 期条件`} className="br-condition-period" data-status={p.metOn?'met':p.end&&today>p.end?'broken':p.start && p.start<=today && today<=p.end?'current':'other'}>
      <header><b>第 {i+1} 期{p.start && p.start<=today && today<=p.end && <em className="br-period-remaining"> · {today===p.end?"今天截止":`剩 ${daysBetween(today,p.end)} 天`}</em>}</b><span>{p.metOn?'✓ 本期已达标':!p.start?'待填日期':today<p.start?'未开始':today>p.end?'本期未达标':'本期进行中'}</span></header>
      <div className="br-condition-date">{detail ? `第 ${i+1} 期 · ` : ''}{p.start ? p.start+' 至 '+p.end : '待填日期（编辑账户）'}</div>
      {!!offer.ddAmountCents && <Meter inactive={!p.start || today<p.start} label="工资 DD" amount={p.deposits} goal={offer.ddAmountCents} currency={offer.currency}/>}
      {!!offer.cycleDebitCents && <Meter inactive={!p.start || today<p.start} label="借记卡消费" amount={p.spending} goal={offer.cycleDebitCents} currency={offer.currency}/>}
      {!!offer.cycleCreditCents && <Meter inactive={!p.start || today<p.start} label="信用卡消费" amount={p.creditSpending} goal={offer.cycleCreditCents} currency={offer.currency}/>}
    </section>)}
    {!dd.periods.length && !!offer.cycleDebitCents && <section className="br-condition-period"><header><b>借记卡消费条件</b></header><Meter label="借记卡消费" amount={dd.all.filter(e=>e.kind==="debit" && e.date>=account.openedOn && e.date<=today && (!dd.deadline || e.date<=dd.deadline)).reduce((sum,e)=>sum+e.amountCents,0)} goal={offer.cycleDebitCents} currency={offer.currency}/></section>}
    {!dd.periods.length && !!offer.cycleCreditCents && <section className="br-condition-period"><header><b>信用卡消费条件</b></header><Meter label="信用卡消费" amount={dd.all.filter(e=>e.kind==="credit" && e.date>=account.openedOn && e.date<=today && (!dd.deadline || e.date<=dd.deadline)).reduce((sum,e)=>sum+e.amountCents,0)} goal={offer.cycleCreditCents} currency={offer.currency}/></section>}
    {deposit && <section className="br-condition-period br-deposit-condition" aria-label="存款与持有条件" data-status={deposit.broken?'broken':(parts?parts.deposit.qualified:deposit.done)?'met':deposit.missingAnchor?'other':'current'}>
      <header><b>{parts ? `存款奖励 · ${money(parts.deposit.bonusCents,offer.currency)}` : '存款与持有时间'}</b>
        <span>{deposit.missingAnchor?'待补兑用日':deposit.broken?'余额 / 期限待核对':parts?.deposit.qualified?'✓ 已达标':deposit.done&&parts?.deposit.blockedByDd?'待 DD 达标':deposit.done?'✓ 持有期已完成':deposit.start?'持有中':'等待存入'}</span></header>
      <Meter label={parts?"合格余额":"已存金额"} amount={deposit.amountCents} goal={deposit.goal} currency={offer.currency} amountOnly={!!parts||deposit.missingAnchor}/>
      {byRedemption && offer.depositDeadlineDays!=null && <div className="br-condition-date">兑用后 {offer.depositDeadlineDays} 天内存足{account.promoRedeemedOn && ` · 兑用 ${account.promoRedeemedOn}`}</div>}
      {deposit.missingAnchor && <div className="br-condition-date">兑用日期未知，存入截止和资格待核对</div>}
      {(compact||parts) && deposit.fundingDeadline && <div className="br-condition-date">存入截止 {deposit.fundingDeadline}{!deposit.start && ` · ${countdown(deposit.fundingDeadline,today)}`}</div>}
      <div className="br-condition-meter">
        <div><span>{parts?holdLabel:'持有倒计时'}</span><strong>{deposit.missingAnchor?'待核对':deposit.broken?'条件中断':deposit.known?deposit.done?'已完成':`还剩 ${deposit.remaining} 天`:'尚未起算'}</strong></div>
        <progress aria-label="持有倒计时" max={1} value={deposit.broken?0:deposit.ratio}/>
      </div>
      {parts && offer.depositRequiresDd && <div className="br-condition-date">另需 DD 达标，无需等 DD 奖励到账</div>}
      {parts && <RewardResult part={parts.deposit} currency={offer.currency}/>}
      {(detail||inline) && <div className="br-condition-date">{deposit.start&&deposit.end?`${deposit.start} 至 ${deposit.end}`:offer.depositHoldBasis==='opening'?(offer.depositEndOffsetDays!=null?`保持至 ${addDays(account.openedOn,offer.depositEndOffsetDays)}`:'持有完成时间待填写'):`余额达标后保持 ${offer.depositHoldMonths?`${offer.depositHoldMonths} 个月`:`${offer.depositHoldDays??'—'} 天`}`}</div>}
      {inline && offer.depositRestart && <small>余额不足后可重新起算持有期</small>}
      {detail && <small className="br-balance-caption">按余额记录推算 · {account.depositBalances?.length?'最新记录 '+[...account.depositBalances].map(r=>r.date).sort().at(-1):'尚未记录余额'}</small>}
      {onDepositAction && <div className="br-deposit-actions"><button type="button" onClick={e=>{e.stopPropagation();onDepositAction(false);}}>添加存款记录</button><button type="button" disabled={!account.depositBalances?.length} onClick={e=>{e.stopPropagation();onDepositAction(true);}}>修改金额</button></div>}
      {deposit.missingAnchor && onEditAccount && <div className="br-deposit-actions"><button type="button" onClick={onEditAccount}>补充优惠码兑用日期</button></div>}
    </section>}
    {transactions.periods.map((p,i)=>((!summary && !!offer.transactionCycleCount) || i===activeTransaction) && <section key={'transaction-'+i} className="br-condition-period" aria-label={`合格交易第 ${i+1} 期`} data-status={p.done?'met':p.late?'broken':p.start<=today&&today<=p.end?'current':'other'}>
      <header><b>{offer.transactionCycleBasis==='statement'?'账单期':offer.transactionCycleBasis==='calendar'?'自然月':'开户月'}交易 · 第 {i+1} 期</b><span>{p.done?'✓ 本期已达标':today<p.start?'未开始':p.late?'本期未达标':'本期进行中'}</span></header>
      <div className="br-condition-date">{p.start} 至 {p.end}</div>
      <div className="br-condition-meter" data-met={p.done}><div><span>已确认交易</span><strong>{p.count} / {transactions.goal} 笔</strong></div><progress aria-label={`合格交易第 ${i+1} 期进度`} max={transactions.goal} value={Math.min(p.count,transactions.goal)}/></div>
      {!p.done&&today>=p.start&&today<=p.end&&<div className="br-condition-date">还差 {transactions.goal-p.count} 笔 · {countdown(p.end,today)}</div>}
      {summary && transactions.periods.length>1 && <small>{transactions.late?'有未达标的往期交易 · ':''}已完成 {transactions.completedPeriods} / {transactions.periods.length} 期</small>}
    </section>)}
    {!!transactions.goal && !transactions.periods.length && <section className="br-condition-period" data-status={transactions.done?'met':transactions.late?'broken':'other'}>
      <header><b>{offer.transactionMode==='periodic'?'每期合格交易':'合格交易'}</b><span>{transactions.done?'✓ 已完成':transactions.late?'已过截止日':'待完成'}</span></header>
      <div className="br-condition-meter" data-met={transactions.done}><div><span>已确认交易</span><strong>{transactions.count} / {transactions.goal} 笔</strong></div><progress aria-label="合格交易" max={transactions.goal} value={Math.min(transactions.count,transactions.goal)}/></div>
      <div className="br-condition-date">{offer.transactionMode==='periodic'?offer.transactionCycleBasis==='statement'&&!offer.transactionStatementDay?'请补充账单结账日':'请核对交易周期':transactions.deadline?(compact?'交易截止 '+transactions.deadline+' · '+countdown(transactions.deadline,today):'截止 '+transactions.deadline):'按活动条款确认每笔是否合格'}</div>
    </section>}
    {detail && (!!offer.feeGoalCents || !!offer.feeFreeCycles) && <section className="br-condition-period br-waiver" data-status={fee && (fee.free || !!offer.feeGoalCents && fee.amount>=offer.feeGoalCents)?'met':'other'} aria-label="免月费条件">
      <header><b>免月费{offer.monthlyFee ? ' · '+offer.monthlyFee : ''}</b><span>{fee?.free?'✓ 开户免月费':fee && !!offer.feeGoalCents && fee.amount>=offer.feeGoalCents?'✓ 条件已满足':'每期单独累计'}</span></header>
      {fee ? <><div className="br-fee-dates"><button type="button" aria-label="上一个免月费周期" disabled={!fee.index} onClick={()=>setOffset(fee.index-fee.current-1)}>‹</button><span>{fee.start} 至 {fee.end}</span><button type="button" aria-label="下一个免月费周期" disabled={fee.index>=fee.current} onClick={()=>setOffset(fee.index-fee.current+1)}>›</button></div>
        {fee.free && <p>第 {fee.index+1} / {offer.feeFreeCycles} 个免费周期 · 本期无需达到金额门槛</p>}
        {!fee.free && !!offer.feeGoalCents && <Meter label={offer.feeMetric==='credit'?'免月费信用卡消费':offer.feeMetric==='debit'?'免月费借记卡消费':'免月费工资 DD'} amount={fee.amount} goal={offer.feeGoalCents} currency={offer.currency}/>}{!fee.free && !offer.feeGoalCents && <p>免费期已结束，后续豁免条件待填写。</p>}</>
        : <p>{!!offer.feeFreeCycles && `开户前 ${offer.feeFreeCycles} 期免月费。`}{!!offer.feeGoalCents && <>每期{offer.feeMetric==='credit'?'信用卡消费':offer.feeMetric==='debit'?'借记卡消费':'工资 DD'} ≥ {money(offer.feeGoalCents,offer.currency)}。</>}{offer.feeBasis==='statement'?'待填写账单结账日。':'待确认计算周期。'}</p>}
    </section>}
  </div>
    {detail && (reminders.length>0||offer.requirements||offer.additionalConditions) && <aside className="br-condition-reminders" aria-label="规则与提醒">
      <h3>规则与提醒</h3>
      {reminders.map(([label,value])=><div className="br-reminder-line" key={label}><span>{label}</span><strong>{value}</strong></div>)}
      {offer.additionalConditions && <div className="br-extra-conditions"><span>{account.additionalConditionsMetOn?'✓ 已核对 '+account.additionalConditionsMetOn:'待核对'}</span><p>{offer.additionalConditions}</p></div>}
      {offer.requirements&&<details><summary>展开活动细则</summary><p>{offer.requirements}</p></details>}
    </aside>}
  </div>;
}
