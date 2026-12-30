import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import { Pencil, Trash2, Zap, Droplets, Coffee, Sandwich, ShoppingCart, Utensils, ScrollText, SoapDispenserDroplet, Ticket, ShoppingBag, Car, BriefcaseBusiness } from 'lucide-react';
import type { FinanceRecurring, Transaction, User } from '../types';
import {displayCandidates, planDisplay, saveTransactionDisplay, transactionDisplay, type TransactionDisplayIcon} from '../services/transactionDisplay';
import { bankSpendingLabels, type BankSpendingRow } from '../services/financeBankSpending';
import { classifyIncome, incomeLabel, ledgerDescription, sourceLabel } from '../services/financeIncome';
import {FinanceArtwork} from './FinanceArtwork';
import { legacyRepayment } from '../services/debtPayments';
import FinanceCardMark, { expenseMark, incomeMark, financeCardStyle } from './FinanceCardMark';
import {Button, Modal} from './ub/UI';
import './finance-transaction-ledger.css';

// Pick a picture for display. The saved category and its label always remain authoritative.
const pictures: [RegExp,string][] = [
  [/充电|电费|energy-electric|evgo|electrify|supercharg|charging/i,'charge'],
  [/洗车|car[ -]?wash/i,'wash'], [/咖啡|拿铁|星巴克|coffee|starbucks|latte/i,'coffee'],
  [/汉堡|burger/i,'burger'], [/食品杂货|杂货|超市|grocery|groceries|trader joe|whole foods/i,'grocery'],
  [/餐饮|餐厅|早餐|午餐|晚餐|餐馆|restaurant|dining|breakfast|noodle/i,'dining'],
  [/生活日用|卫生纸|日用品|household|toilet paper/i,'paper'],
  [/个人护理|清洁用品|香皂|personal care|soap|shampoo/i,'soap'],
  [/休闲娱乐|电影|影院|entertainment|cinema|movie/i,'ticket'],
  [/购物|服装|服饰|衣物|优衣库|shopping|clothing|apparel|uniqlo/i,'shopping'],
  [/车辆服务|维修保养|轮胎|交通|运输|路桥|停车|加油|maintenance|transport|parking|toll|energy-gas/i,'car'],
];
function pictureFor(tx:Transaction, label:string) {
  if (tx.type === 'income') {
    const income = classifyIncome(tx);
    if (income.incomeClass === 'labor' || /工作收入|工资|跑单|salary|uber-income/i.test(tx.category)) return 'work';
    return undefined;
  }
  const text = tx.description + ' ' + tx.category + ' ' + label;
  return pictures.find(([pattern]) => pattern.test(text))?.[1];
}

const ledgerIcons:Record<string,typeof Zap>={
  charge:Zap, wash:Droplets, coffee:Coffee, burger:Sandwich, grocery:ShoppingCart, dining:Utensils,
  paper:ScrollText, soap:SoapDispenserDroplet, ticket:Ticket, shopping:ShoppingBag, car:Car, work:BriefcaseBusiness,
};

function LedgerIcon({picture,mark}:{picture?:string;mark:ReturnType<typeof expenseMark>}) {
  const Icon=picture && ledgerIcons[picture];
  return Icon ? <FinanceArtwork slot={picture==='work'?'income.work':'expense.'+picture}>
    <Icon aria-hidden="true" size={23} strokeWidth={1.8}/>
  </FinanceArtwork> : <FinanceCardMark mark={mark}/>;
}

function SubscriptionDisplayEditor({tx,plans,display,hasOverride}:{tx:Transaction;plans:FinanceRecurring[];display:ReturnType<typeof transactionDisplay>;hasOverride:boolean}) {
  const [planId,setPlanId]=useState(display?.planId||'');
  const [name,setName]=useState(display?.name||'');
  const [icon,setIcon]=useState<TransactionDisplayIcon>(display?.icon||'category');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const choose=(id:string)=>{
    const plan=plans.find(row=>row.id===id);
    setPlanId(id);setName(plan?.description||'');setIcon(plan?planDisplay(plan).icon:'category');setMessage('');
  };
  const save=async(reset:boolean)=>{
    setBusy(true);
    try { await saveTransactionDisplay(tx,reset?null:{planId,name,icon});setMessage(reset?'已恢复默认显示':'显示已保存'); }
    catch (error) {setMessage(error instanceof Error?error.message:'保存失败');}
    finally {setBusy(false);}
  };
  return <details className="ledger-display-editor"><summary>订阅显示</summary>
    <form onSubmit={event=>{event.preventDefault();void save(false);}}>
      <label>确认整笔扣款对应订阅<select value={planId} onChange={e=>choose(e.target.value)} required><option value="">选择订阅</option>
        {plans.map(plan=><option key={plan.id} value={plan.id}>{plan.description}</option>)}</select></label>
      {planId && <><label>显示名称<input value={name} maxLength={80} required onChange={e=>setName(e.target.value)}/></label>
        <label>图标<select value={icon} onChange={e=>setIcon(e.target.value as TransactionDisplayIcon)}>
          <option value="category">类别图标</option><option value="openai">OpenAI</option><option value="apple">Apple</option><option value="tesla">Tesla</option>
        </select></label></>}
      <div className="ub-actions">{hasOverride && <button type="button" className="ub-button" disabled={busy} onClick={()=>void save(true)}>恢复默认</button>}
        <button type="submit" className="ub-button" disabled={busy||!planId||!name.trim()}>保存显示</button></div>
      {message && <small role="status">{message}</small>}
    </form></details>;
}

const weekday = new Intl.DateTimeFormat('zh-CN', {weekday:'short',timeZone:'UTC'});
function groupDays(rows:Transaction[]) {
  const groups: {day:string; entries:Transaction[]}[] = [];
  for (const tx of rows) {
    const day = tx.date.slice(0,10);
    const last = groups[groups.length-1];
    if (last?.day === day) last.entries.push(tx);
    else groups.push({day, entries:[tx]});
  }
  return groups;
}

function ledgerColumns(rows:Transaction[], capacity:number) {
  const days = groupDays(rows);
  if (capacity === 1) return [days];
  // Normal days are indivisible. Offer a balanced break inside an unusually busy day.
  const targetSize = Math.ceil(rows.length / capacity);
  const maxDaySize = Math.max(8, Math.ceil(targetSize * 1.35));
  const breaks = [0];
  for (const {entries} of days) {
    const start = breaks[breaks.length-1];
    const parts = entries.length > maxDaySize ? Math.min(capacity, Math.ceil(entries.length / targetSize)) : 1;
    for (let part = 1; part <= parts; part++) {
      breaks.push(start + Math.round(entries.length * part / parts));
    }
  }
  const columns: ReturnType<typeof groupDays>[] = [];
  let first = 0;
  for (let remaining = Math.min(capacity, breaks.length-1); remaining > 0; remaining--) {
    const target = breaks[first] + (rows.length - breaks[first]) / remaining;
    let end = first + 1;
    while (end < breaks.length - remaining && Math.abs(breaks[end+1]-target) <= Math.abs(breaks[end]-target)) end++;
    columns.push(groupDays(rows.slice(breaks[first],breaks[end])));
    first = end;
  }
  return columns;
}

function LedgerDate({day,withYear}:{day:string;withYear:boolean}) {
  const parsed = new Date(day+'T12:00:00Z');
  if (!Number.isFinite(parsed.getTime())) return <time>{day}</time>;
  return <time dateTime={day} title={day}>
    <span>{Number(day.slice(5,7))}月{Number(day.slice(8,10))}日</span>{' '}
    <small data-weekday={parsed.getUTCDay()}>
      {withYear && <span className="ledger-calendar-year">{day.slice(0,4)} · </span>}{weekday.format(parsed)}
    </small>
  </time>;
}
interface Props {
  rows:Transaction[];
  plans?: FinanceRecurring[];
  displayOverrides?:User['transactionDisplay'];
  bankRows?:readonly BankSpendingRow[];
  categoryLabel:(id:string)=>string;
  projectName:(id?:string)=>string;
  money:(amount:number)=>string;
  onEdit:(row:Transaction)=>void;
  onDelete:(row:Transaction)=>void;
}
const noPlans: FinanceRecurring[] = [];
const noOverrides: NonNullable<Props['displayOverrides']> = [];
export default function FinanceTransactionLedger({rows,plans=noPlans,displayOverrides=noOverrides,bankRows,categoryLabel,projectName,money,onEdit,onDelete}:Props) {
  const [detailId,setDetailId] = useState<string | null>(null);
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const booksRef = useRef<HTMLDivElement>(null);
  // Measure the empty grid first. The layout effect below mounts the final columns before paint.
  const [capacity,setCapacity] = useState(0);
  const hasRows = rows.length > 0;
  useLayoutEffect(() => {
    const element = booksRef.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      setCapacity(width >= 1200 ? 3 : width >= 1000 ? 2 : 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasRows]);
  const books = useMemo(() => capacity ? ledgerColumns(rows,capacity) : [], [rows,capacity]);
  const bankStatus = useMemo(() => new Map((bankRows||[]).map(row=>[row.id,row.bankSpendingStatus])), [bankRows]);
  const tables = useMemo(() => {
    if (!rows.length || !capacity) return null;
    const withYear = rows[0].date.slice(0,4) !== rows[rows.length-1].date.slice(0,4);
    return books.map((days,column) =>
      <table key={column} className="ledger-table" aria-label={column ? '交易明细第'+(column+1)+'栏' : '交易明细'}>
      <colgroup><col/><col className="ledger-type-col"/><col className="ledger-money-col"/></colgroup>
      <thead className="ledger-column-labels"><tr>{['名称','类型','金额'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      {days.map(({day,entries}) => <tbody key={day} data-date={day} className="ledger-date-group">
          <tr className="ledger-day-heading"><th scope="rowgroup" colSpan={3} data-ledger-font-column="0"><LedgerDate day={day} withYear={withYear}/></th></tr>
          {entries.map(tx => {
            const category = categoryLabel(tx.category);
            const income = tx.type === 'income';
            const status = bankStatus.get(tx.id);
            const description = ledgerDescription(tx);
            const generated = description !== (tx.description || '');
            const label = income ? (generated ? '跑单收入' : incomeLabel(tx)) : category || '其他支出';
            const display = !status && transactionDisplay(tx,plans,displayOverrides);
            const icon = display && display.icon!=='category' && display.icon;
            const mark = income ? incomeMark(classifyIncome(tx).incomeType) : expenseMark(icon || category);
            const picture = icon ? undefined : pictureFor(tx,category);
            const title = display && display.name || description || category || label;
            return <tr key={tx.id} data-transaction-id={tx.id} data-transaction-type={tx.type} className="finance-transaction-row ledger-row" data-bank-spending-status={status}>
              <td className="ledger-merchant" data-ledger-font-column="1">
                <button type="button" data-appearance-content="" className="ledger-open" aria-haspopup="dialog" onClick={event=>{detailTrigger.current=event.currentTarget;setDetailId(tx.id);}}>
                  <span className="finance-transaction-title" title={tx.description || title}>{title}{status && <small className="ledger-bank-status"> · {bankSpendingLabels[status]}</small>}</span>
                </button>
              </td>
              <td data-ledger-font-column="2"><span className="ledger-category" title={label} style={financeCardStyle(mark)}>
                <LedgerIcon picture={picture} mark={mark}/>
                <span>{label}</span>
              </span></td>
              <td className="ledger-amount" data-ledger-font-column="3"><strong className="finance-transaction-value">{income||tx.amount<0?'+':'−'}{money(Math.abs(tx.amount))}</strong></td>
            </tr>;
          })}
        </tbody>)}
    </table>);
  }, [books,rows,capacity,bankStatus,plans,displayOverrides,categoryLabel,money]);
  if (!hasRows) return <p className="finance-transactions-empty">当前筛选暂无交易</p>;
  const detail = detailId ? rows.find(tx => tx.id === detailId) : undefined;
  const detailStatus = detail && bankStatus.get(detail.id);
  const detailDisplay=detail && !detailStatus ? transactionDisplay(detail,plans,displayOverrides) : undefined;
  const choices=detail && !detailStatus ? displayCandidates(detail,plans) : [];
  const closeDetail = () => {
    // A resize can move this transaction to another table while its dialog is open.
    const original = detailTrigger.current;
    const trigger = original?.isConnected ? original : Array.from<HTMLButtonElement>(booksRef.current?.querySelectorAll<HTMLButtonElement>('.ledger-open') ?? [])
      .find(button=>button.closest('tr')?.dataset.transactionId===detailId);
    trigger?.focus({preventScroll:true});
    detailTrigger.current=null;
    setDetailId(null);
  };
  const openAction = (action: Props['onEdit']) => {
    if (!detail || detailStatus) return;
    setDetailId(null);
    action(detail);
  };
  return <><div className="ledger-scroll" tabIndex={0} role="region" aria-label="按日期排列的交易明细"
    onScroll={({currentTarget}) => currentTarget.toggleAttribute('data-scrolled',currentTarget.scrollTop > 0)}>
    <div ref={booksRef} className="ledger-books" style={{'--ledger-columns':capacity || 1} as React.CSSProperties}>{tables}</div>
  </div>
  {detail && <Modal title="交易详情" onClose={closeDetail}>
    <div className="ledger-detail-main">
      <strong>{detailDisplay?.name || detail.description || categoryLabel(detail.category) || '未命名交易'}</strong>
      <span className={'finance-transaction-value '+(detail.type === 'income' ? 'positive' : 'negative')}>
        {detail.type === 'income' || detail.amount<0 ? '+' : '−'}{money(Math.abs(detail.amount))}
      </span>
    </div>
    <dl className="ledger-detail-fields">
      {detail.liteNote && <div><dt>备注</dt><dd style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{detail.liteNote}</dd></div>}
      {detailDisplay && !detail.liteOrigin && detail.statementLines?.[0] && <>
        <div><dt>银行原始商户</dt><dd>{detail.statementLines[0].merchant || detail.description}</dd></div>
        <div><dt>银行来源编号</dt><dd>{detail.statementLines[0].key}</dd></div></>}
      <div><dt>日期</dt><dd><time dateTime={detail.date.slice(0,10)}>{detail.date.slice(0,10)}</time></dd></div>
      <div><dt>类别</dt><dd>{categoryLabel(detail.category) || '未分类'}</dd></div>
      {detail.type === 'income' && incomeLabel(detail) !== categoryLabel(detail.category) &&
        <div><dt>收入分类</dt><dd>{incomeLabel(detail)}</dd></div>}
      <div><dt>归属项目</dt><dd>{projectName(detail.projectId)}</dd></div>
      {detailStatus && <div><dt>状态</dt><dd>{bankSpendingLabels[detailStatus]}（仅用于支出统计，不修改正式账本）</dd></div>}
      <div><dt>来源</dt><dd>{detail.liteOrigin?.source==='work'?'工作收入 · 财务精简包':detail.liteOrigin?.source==='bank'?'银行流水 · 财务精简包':detailStatus ? '银行流水' : detail.repaymentDebtId ? '债务还款' : legacyRepayment(detail) ? '旧还款 · 未关联债务' : detail.type === 'expense' && detail.ubDailyExpense ? '工作收入 · 每日记录' : sourceLabel(detail)}</dd></div>
      {!!detail.tags?.length && <div><dt>标签</dt><dd>{detail.tags.map(tag=>'#'+tag).join(' · ')}</dd></div>}
    </dl>
    {choices.length>0 && <React.Fragment key={detail.id+'|'+(detailDisplay?.name||'')+'|'+(detailDisplay?.icon||'')}>
      <SubscriptionDisplayEditor tx={detail} plans={choices} display={detailDisplay} hasOverride={displayOverrides.some(row=>row.transactionId===detail.id)}/>
    </React.Fragment>}
    {!detailStatus && <div className="ledger-detail-actions ub-actions">
      {detail.sourceType !== 'uber_daily' && !legacyRepayment(detail) &&
        <Button danger onClick={()=>openAction(onDelete)}><Trash2 size={15} aria-hidden="true"/>删除交易</Button>}
      <Button primary onClick={()=>openAction(onEdit)}>
        {detail.sourceType === 'uber_daily' ? '查看来源说明' : <><Pencil size={15} aria-hidden="true"/>编辑交易</>}
      </Button>
    </div>}
  </Modal>}
  </>;
}
