import WheelInput from './date/WheelInput';
import {accountLabels} from '../services/cardFlowPresentation';
import {cardDisplayName} from '../services/cardDisplayName';
import SettingsSelect from "./SettingsSelect";
import React,{useEffect,useMemo,useState} from 'react';
import { RefreshCw } from 'lucide-react';
import type {User,Transaction} from '../types';
import {Button,Modal,ErrorNote} from './ub/UI';
import {parseFinancesExport,type SourceAccount} from '../services/bankSourceAdapter';
import {bankImportState,bankConfigRevision,configureBankImport,decideBankRecord} from '../services/bankImport';
import {bankFetchPlan,bankFetchSettings,validBankFetchSettings} from '../services/bankFetchPlan';
import type {BankBinding,BankRecord} from '../services/bankImportState';
import {currentFinanceUser,readCollection} from '../services/financeCatalog';
import {localToday} from '../services/ub-ledger/state';
import './bank-auto-import.css';
import BankClassificationSettings from './BankClassificationSettings';
import {bankReviewDiagnostics} from '../services/bankReviewDiagnostics';
import {BankReviewPanel} from './BankReviewPanel';
import {BankOperationStatus} from './BankOperationStatus';
import BankImportHistory from './BankImportHistory';

const fetchReasons={initial:'首次拉取',monthly:'月度对账',catch_up:'断线补拉',rolling:'日常拉取'};

export default function BankAutoImport({user}:{user:User}) {
  const [open,setOpen]=useState(false),[tab,setTab]=useState<'setup'|'classification'|'review'|'history'>('setup');
  const [state,setState]=useState(()=>bankImportState(user.id));
  const [accounts,setAccounts]=useState<SourceAccount[]>(state.accounts),[bindings,setBindings]=useState<BankBinding[]>(state.bindings);
  const [enabled,setEnabled]=useState(state.enabled),[error,setError]=useState(''),[busy,setBusy]=useState(false),[path,setPath]=useState('');
  const [selected,setSelected]=useState<BankRecord|null>(null),[category,setCategory]=useState('other'),[project,setProject]=useState('project:personal');
  const [learn,setLearn]=useState(false),[link,setLink]=useState(''),[note,setNote]=useState('');
  const [settingsRevision,setSettingsRevision]=useState('');
  const [days,setDays]=useState(()=>String(bankFetchSettings(state).windowDays));
  const [monthly,setMonthly]=useState(()=>bankFetchSettings(state).monthlyReconciliation);
  const fetchSettings={windowDays:Number(days),monthlyReconciliation:monthly};
  const validDays=validBankFetchSettings(fetchSettings);
  const plan=open&&tab==='setup'&&validDays?bankFetchPlan({...state,bindings,fetchSettings}):null;
  const refresh=()=>setState(bankImportState(user.id));
  useEffect(()=>{window.addEventListener('katanos:finance-changed',refresh);return()=>window.removeEventListener('katanos:finance-changed',refresh);},[user.id]);
  const task=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();refresh();}catch(e){setError(String(e.message||e));}finally{setBusy(false);}};
  const {profile,rows,diagnostics}=useMemo(()=>{
    const profile=open?currentFinanceUser(user.id):user;
    const rows=open&&tab==='review'?readCollection<Transaction>('chronos_transactions').filter(t=>t.userId===user.id):[];
    return {profile,rows,diagnostics:open&&tab==='review'?bankReviewDiagnostics({...profile,bankImport:state},rows):null};
  },[open,tab,user,state]);
  const names=accountLabels(profile.financeAccounts);
  const show=()=>{const current=bankImportState(user.id),settings=bankFetchSettings(current);
    setDays(String(settings.windowDays));setMonthly(settings.monthlyReconciliation);
    setState(current);setAccounts(current.accounts);setBindings(current.bindings);setEnabled(current.enabled);setOpen(true);setError('');setSelected(null);setSettingsRevision('');void bankConfigRevision(currentFinanceUser(user.id)).then(setSettingsRevision).catch(e=>setError(String(e)));};
  const choose=(record:BankRecord)=>{setSelected(record);setLearn(false);setLink('');setCategory(record.applied?.category||'other');setProject(record.applied?.projectId||'project:personal');};
  const decide=(action:'apply'|'link'|'ignore')=>task(async()=>{
    if(!selected)return;
    const result=await decideBankRecord(user.id,{key:selected.key,action,category,projectId:project,learn,transactionId:link},selected);
    setNote(`新增 ${result.added} · 更新 ${result.updated} · 跳过 ${result.skipped} · 待核对 ${result.review}`);
    if(result.review)setError(result.details?.[0]?.reason||'该记录仍需核对');else setSelected(null);
  });
  return <div className="ub"><Button onClick={show}><RefreshCw size={14} aria-hidden="true"/>自动导入{state.enabled&&<span className="finance-import-enabled">已开启</span>}</Button>
    {open&&<Modal title="银行自动导入" wide onClose={()=>{if(!busy)setOpen(false);}}><div className="bank-auto">
      <div className="bank-auto-tabs">{([['setup','账户与设置'],['classification','分类规则'],['review','待核对'],['history','导入记录']] as const).map(([id,label])=><Button key={id} primary={tab===id} aria-pressed={tab===id} onClick={()=>{setTab(id);setSelected(null);}}>{label}{id==='review'?` ${state.records.filter(r=>r.state==='review').length}`:''}</Button>)}</div>
      <BankOperationStatus userId={user.id} key={user.id} state={state} onPath={setPath}/>
      <ErrorNote message={error}/>{note&&<p className="ub-note" role="status">{note}</p>}
      {state.autoDiscover&&<p className="ub-note">自动建卡已开启 · Dot 更新账户后，银行卡、余额和已提供的信用卡账单会同步更新。</p>}
      {!!state.accountSync?.issues.length&&<div className="bank-auto-card" role="status"><strong>账户同步需要核对</strong>{state.accountSync.issues.map(issue=><p key={issue.sourceAccountId}>{cardDisplayName(state.accounts.find(account=>account.id===issue.sourceAccountId)?.name||'')||'来源账户'}：{issue.message}</p>)}</div>}
      {tab==='classification' && <BankClassificationSettings user={profile}/>}
      {tab==='setup'&&<>
        <section className="bank-run bank-fetch" aria-label="银行拉取范围">
          <div><strong>银行拉取范围</strong><small>按加州日期，含今天</small></div>
          <div className="bank-fetch-controls">
            <label>日常回看天数<input type="number" inputMode="numeric" min={1} max={365} step={1} required
              disabled={busy} value={days} aria-invalid={!validDays} aria-describedby="bank-fetch-summary"
              onChange={e=>setDays(e.target.value)}/></label>
            <label className="bank-auto-switch"><input type="checkbox" checked={monthly} disabled={busy}
              onChange={e=>setMonthly(e.target.checked)}/>每月从最早记录开始对账</label>
          </div>
          <small id="bank-fetch-summary" role="status">{plan?<>{fetchReasons[plan.reason]} · {plan.startDate||'全部可用历史'} – {plan.endDate}</>:'请输入 1 至 365 之间的整数。'}</small>
          <small>断线后自动补拉。较早的待入账流水按银行编号另查，本机历史仍可完整查询。</small>
        </section>
        <div className="bank-auto-card"><strong>固定收件目录</strong><code>{path?`${path}\\inbox`:'仅桌面版可用'}</code><p>DOT 写完文件后放入此目录。软件运行时每 30 秒检查，重新打开时补跑。</p><Button onClick={()=>void window.katanos?.bankImportOpenFolder?.()}>打开目录</Button></div>
        <label className="bank-auto-file">读取原始 JSON 配置账户（不入账）<input type="file" accept=".json" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void task(async()=>{
          if(file.size>20*1024*1024)throw new Error('文件不能超过20MB');
          const batch=parseFinancesExport(JSON.parse((await file.text()).replace(/^\uFEFF/,'')));
          const merged=new Map(accounts.map(a=>[a.id,a]));batch.accounts.forEach(a=>merged.set(a.id,a));setAccounts([...merged.values()]);
          setNote(`已只读检查 ${batch.transactions.length} 条、${batch.accounts.length} 个来源账户；没有入账。`);
        });}}/></label>
        <p className="ub-note">{state.autoDiscover?'可靠的新账户会自动建卡；已有绑定可在这里核对。':'为每个来源选择软件账户，可选择同一个账户。'}各来源独立设置自动起始日期，此前的历史先核对。</p>
        <div className="bank-auto-accounts">{accounts.map(a=>{
          const sourceName=cardDisplayName(a.name)||'来源账户';
          const binding=bindings.find(b=>b.sourceAccountId===a.id);
          const update=(patch:Partial<BankBinding>)=>setBindings(old=>{const next={sourceAccountId:a.id,accountId:'',startDate:localToday(),...old.find(b=>b.sourceAccountId===a.id),...patch};return [...old.filter(b=>b.sourceAccountId!==a.id),next].filter(b=>b.accountId);});
          return <div className="bank-auto-card bank-auto-account" key={a.id}><div><strong>{a.institution} · {sourceName}</strong><small>{a.type==='credit'?'信用账户':'存款账户'} · ID …{a.id.slice(-8)}</small></div>
            <label>软件账户<SettingsSelect aria-label={`${sourceName}对应账户`} value={binding?.accountId||''} onChange={e=>update({accountId:e.target.value})}>
              <option value="">暂不绑定</option>
              {profile.financeAccounts?.filter(account => account.deleted
                ? account.id === binding?.accountId
                : (account.accountType === 'credit') === (a.type === 'credit')
              ).map(account => <option key={account.id} value={account.id} disabled={account.deleted}>{names.get(account.id)}{account.deleted ? '（已删除）' : ''}</option>)}
            </SettingsSelect></label>
            <label>自动起始日期<WheelInput type="date" value={binding?.startDate||localToday()} disabled={!binding} onChange={e=>update({startDate:e.target.value})}/></label></div>;
        })}</div>
        <p className="ub-note">{!accounts.length&&'先选择 DOT 导出的原始 JSON。'}X Money 的主号利息、日常消费、固定扣款、收款可选择同一个现有 X Money 账户；每个来源的交易仍分别识别。Apple Card 与 Apple Cash 按各自账户类型绑定。</p>
        <label className="bank-auto-switch"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> 开启自动读取和按已确认规则记账</label>
        <p className="ub-note">新分类先核对一次。转账、还款、退款和 UB 到账不会按金额方向直接计入收支。抓取时间不代表银行数据已实时更新。</p>
        <Button primary disabled={busy||!validDays||!settingsRevision||!window.katanos?.bankImportScan} onClick={()=>void task(async()=>{await configureBankImport(user.id,{enabled,bindings,accounts,fetchSettings},undefined,settingsRevision);setSettingsRevision(await bankConfigRevision(currentFinanceUser(user.id)));setNote(enabled?'设置已保存，自动导入已开启。':'设置已保存，自动导入已暂停。');window.dispatchEvent(new Event('katanos:bank-import-scan'));})}>保存设置</Button>
      </>}
      {tab==='review'&&<>
        {!selected && state.records.some(r=>r.state==='pending') && <details>
          <summary>查看待银行确认的暂计分类</summary>
          {state.records.filter(r=>r.state==='pending').map(r=><div key={r.key} className="bank-auto-card">
            <strong>{r.source.description}</strong> · {r.source.date} · {r.source.direction==='outflow'?'流出':'流入'} ${(r.source.cents/100).toFixed(2)}
            <div>待入账 · {profile.financeCategoryDefinitions?.find(c=>c.id===r.pendingSuggestion?.category)?.name || '分类待确认'} · {r.pendingSuggestion?.reason || r.reason || '仍需银行确认'}</div>
          </div>)}
        </details>}
        {diagnostics&&<BankReviewPanel state={state} diagnostics={diagnostics} selected={selected} busy={busy}
          onSelect={r=>r?choose(r):setSelected(null)}>
        {selected&&<>
          <label>类别<SettingsSelect aria-label="导入类别" value={category} onChange={e=>setCategory(e.target.value)}>{profile.financeCategoryDefinitions?.filter(c=>c.active).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</SettingsSelect></label>
          <label>项目<SettingsSelect aria-label="导入项目" value={project} onChange={e=>setProject(e.target.value)}>{profile.financeProjects?.filter(p=>p.active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</SettingsSelect></label>
          <label className="bank-auto-switch"><input type="checkbox" checked={learn} onChange={e=>setLearn(e.target.checked)}/> 同账户、同来源分类今后使用此规则</label>
          <Button primary disabled={busy||['transfer','settlement','unknown'].includes(selected.source.kind)} onClick={()=>void decide('apply')}>确认新增 / 更新收支</Button>
          <label>关联已有账目<SettingsSelect aria-label="关联已有账目" value={link} onChange={e=>setLink(e.target.value)}><option value="">选择已经记录的收支</option>{rows.filter(t=>t.type===(selected.source.direction==='inflow'?'income':'expense')&&Math.round(t.amount*100)>=selected.source.cents).slice().sort((a,b)=>b.date.localeCompare(a.date)).map(t=><option key={t.id} value={t.id}>{t.date.slice(0,10)} · {t.description} · ${t.amount.toFixed(2)}</option>)}</SettingsSelect></label>
          <Button disabled={busy||!link} onClick={()=>void decide('link')}>仅关联，不重复记账</Button>
          <Button disabled={busy} onClick={()=>void decide('ignore')}>确认仅保留来源，不入账</Button>
        </>}
        </BankReviewPanel>}
      </>}
      {tab==='history'&&<BankImportHistory state={state}/>}
    </div></Modal>}
  </div>;
}
