import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {usePageOverlays} from './layout/pageOverlays';
import {startActivity,finishActivity} from '../services/assistantActivity';
import {getCurrentUserSettings} from '../services/currentUser';
import {ArrowUpRight, Bot, Check, Copy, LoaderCircle, RotateCcw, Upload, X} from 'lucide-react';
import type {User} from '../types';
import AIExportButton from './AIExportButton';
import {getLastAssistantEntry} from '../services/assistantProfile';
import type {AssistantEntryReceipt, AssistantEntryPreview} from '../services/assistantEntry';
import EntryMatches from './EntryMatches';
import {ASSISTANT_ENTRY_PROTOCOL, ASSISTANT_ENTRY_EXAMPLE} from '../electron/assistant-protocol.mjs';
import './ai-exchange.css';
import {assistantReceiptItems} from '../services/assistantReceipt';
import {openSearchTarget} from '../services/globalSearch';
import {modulesService} from '../services/modules';
import type {Language} from '../services/translations';

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const pretty = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value, null, 2);
const fieldNames: Record<string, string> = {
  text:'内容',title:'标题',name:'名称',description:'说明',content:'正文',notes:'备注',date:'日期',start:'开始时间',end:'结束时间',location:'地点',
  amount:'金额',amountCents:'金额（分）',type:'类型',category:'类别',projectId:'所属项目',assetAccountId:'收付款卡片',paymentAccountId:'付款卡片',assetDate:'到账日期',
  color:'颜色',isCompleted:'已完成',isChecked:'已勾选',items:'清单条目',status:'状态',author:'作者',rating:'评分',pageCount:'总页数',currentPage:'已读页数',
  phone:'电话',email:'邮箱',groupId:'分组',mood:'心情',logs:'已完成日期',skips:'跳过日期',misses:'未完成日期',frequency:'重复周期',nextDate:'下次日期',startDate:'首次日期',
  accountType:'卡片类型',openingBalanceCents:'期初金额（分）',openingDate:'期初日期',creditLimitCents:'信用额度（分）',repaymentDay:'每月还款日',active:'启用',inFoldedGroup:'放入折叠组',completedAt:'完成时间',
  targetAmount:'目标金额',currentAmount:'当前金额',targetDate:'目标日期',balance:'余额',rate:'利率',minPayment:'最低还款额',dueDay:'每月到期日',
  totalIncome:'平台收入（美元，含平台小费及奖励）',income:'收入兼容值（美元）',baseIncome:'基础收入（美元）',tipIncome:'APP 内小费（美元）',cashTipIncome:'现金小费（美元）',bonusIncome:'奖励（美元）',tripCount:'今日订单数',points:'今日积分数',
  platform:'平台',vehicleId:'车辆',isRestDay:'休息日',workMinutes:'工时（分钟）',drivingMiles:'载客里程（英里）',emptyMiles:'空跑里程（英里）',personalMiles:'私人里程（英里）',
  bankName:'机构',productName:'活动',bonusCents:'奖励（分）',offerId:'关联活动',accountId:'关联账户',openedOn:'开户日期',sourceNote:'来源备注',kind:'类型',
};
const valueNames: Record<string,string> = {income:'收入',expense:'支出',weekly:'每周',monthly:'每月',yearly:'每年',credit:'信用卡',debit:'借记卡',yellow:'黄色',blue:'蓝色',green:'绿色',pink:'粉色',purple:'紫色',tobuy:'想买',toread:'待读',read:'已读',earning:'收益',deposit:'存入',withdrawal:'提取'};
function EntryValues({value,previous,user,preview}: {value:Record<string,unknown>;previous?:Record<string,unknown>;user:User;preview:AssistantEntryPreview}) {
  const catalogs = [...(user.financeAccounts||[]),...(user.financeCategoryDefinitions||[]),...(user.financeProjects||[]),...preview.operations.map(op=>op.after).filter(Boolean)];
  const visible = Object.entries(value).filter(([key,content]) => !['id','userId','createdAt','updatedAt','addedAt','sourceType','x','y','rotation','order'].includes(key) && (!previous || JSON.stringify(previous[key]) !== JSON.stringify(content)));
  const render = (key:string,content:unknown):React.ReactNode => {
    if (typeof content === 'boolean') return content ? '是' : '否';
    if (content === null || content === undefined || content === '') return '未填写';
    if (key==='items' && Array.isArray(content)) return content.map((item:any,index)=> <div key={index}>{item.isChecked?'✓':'○'} {item.text}</div>);
    if (typeof content === 'string') {
      if (key.endsWith('Id') || key==='category') return catalogs.find(item=>item.id===content)?.name || content;
      if (key==='content') { const doc=new DOMParser().parseFromString(content,'text/html'); return doc.body.textContent || content; }
      return ['type','frequency','accountType','color','status','kind'].includes(key) ? valueNames[content] || content : content;
    }
    if (Array.isArray(content)) return content.join('、') || '无';
    return typeof content === 'object' ? pretty(content) : String(content);
  };
  return <dl className="ai-entry-values">{visible.map(([key,content])=><React.Fragment key={key}><dt>{fieldNames[key]||key}</dt><dd>{previous&&<del>{render(key,previous[key])}</del>}{render(key,content)}</dd></React.Fragment>)}</dl>;
}
async function copyText(text: string) {
  if (window.katanos?.copyText) { if (!await window.katanos.copyText(text)) throw new Error('复制失败，请重试。'); }
  else await navigator.clipboard.writeText(text);
}

/** Local file handoff stays separate from the API request and its editable scope. */
export default function AIExchangeActions({user,onNavigate}: {user: User;onNavigate:()=>void}) {
  const pageTarget = usePageOverlays();
  const [mode, setMode] = useState<'entry'|null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState<AssistantEntryPreview|null>(null);
  const [reviewed, setReviewed] = useState<Record<number,boolean>>({});
  const reviewDone = !!preview && preview.operations.every((op,index)=>!op.matches?.length || reviewed[index]);
  const [receipt, setReceipt] = useState<AssistantEntryReceipt|null>(null);
  const receiptItems = useMemo(()=>assistantReceiptItems(receipt,user.currency,user.financeAccounts),[receipt,user.currency,user.financeAccounts]);
  const enabledPages = new Set(modulesService.getNavItems(user,(user.language||'zh') as Language).map(item=>item.id));
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (mode && dialog && !dialog.open) dialog.showModal();
    if (!mode && dialog?.open) dialog.close();
  }, [mode]);
  const run = async (label: string, task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(label); setError(''); setMessage('');
    try {
      if (getCurrentUserSettings()?.id !== user.id) throw new Error('当前个人资料已切换，请重新打开助手。');
      const actions:Record<string,string>={'正在检查记录和关联…':'预览外部录入','正在备份并保存…':'确认外部录入','正在撤销上一批录入…':'撤销上一批录入','正在复制…':'复制助手协议','正在读取文件…':'读取本机录入文件','正在打开记录…':'打开记录'};
      const event=await startActivity(user.id,{source:'user',module:'助手文件',action:'本机操作',summary:actions[label]||'助手文件操作',risk:false,details:label==='正在备份并保存…'?'本人确认 '+(preview?.operations.length||0)+' 项':undefined});
      try{
        if(getCurrentUserSettings()?.id!==user.id)throw Error('当前个人资料已切换。');
        await task();
      } catch (error){await finishActivity(user.id,event,{status:'failed'});throw error;}
      await finishActivity(user.id,event,{status:'ok'});
    }
    catch (failure) { setError(errorText(failure)); }
    finally { lock.current = false; setBusy(''); }
  };
  const close = () => { if (!lock.current) setMode(null); };
  const openEntry = () => {
    if (lock.current) return;
    setReviewed({});
    setReceipt(null);
    setMode('entry');
    setError('');
    setMessage('');
    try { setReceipt(getLastAssistantEntry(user.id)); }
    catch (failure) { setError(errorText(failure)); }
  };
  const inspect = () => void run('正在检查记录和关联…', async () => {
    setPreview(null);
    setReviewed({});
    const {previewAssistantImport} = await import('../services/assistantEntry');
    const next = await previewAssistantImport(user.id, raw);
    if(next.operations.some(op=>op.matches?.length&&!enabledPages.has(op.module==='archives'?'archives':'todo')))
      throw new Error('检测到可能重复的记录，请先开启对应模块再核对。');
    setPreview(next);
    if (next.alreadyApplied) setMessage('这批内容已经录入，无需重复保存。');
  });
  const commit = () => void run('正在备份并保存…', async () => {
    if (!preview) return;
    const {commitAssistantEntry} = await import('../services/assistantEntry');
    const result = await commitAssistantEntry(user.id, preview, reviewDone);
    setPreview(null); setRaw(''); setReceipt(getLastAssistantEntry(user.id));
    setMessage(`已保存 ${result.applied} 项，跳过 ${result.skipped} 项。${result.warnings?.join(' ') || ''}`);
  });
  const undo = () => void run('正在撤销上一批录入…', async () => {
    const {undoLastAssistantEntry} = await import('../services/assistantEntry');
    const result = await undoLastAssistantEntry(user.id);
    setPreview(null); setReceipt(getLastAssistantEntry(user.id)); setMessage(`上一批助手录入已撤销。${result.warnings?.join(' ') || ''}`);
  });
  return <>
    <AIExportButton user={user} disabled={!!busy}/>
    <button type="button" className="ai-toolbar-action" onClick={openEntry} disabled={!!busy}><Bot size={16}/>助手录入</button>
    {createPortal(<dialog ref={dialogRef} className="ai-exchange-dialog" aria-labelledby="ai-exchange-title" onCancel={event => {event.preventDefault(); event.stopPropagation(); close();}} onClose={event => {event.stopPropagation(); if (!dialogRef.current?.open) setMode(null);}}>
      <div className="ai-exchange-header">
        <div><h2 id="ai-exchange-title">助手录入</h2><p>把助手整理的录入文件放进来，检查后一次保存。</p></div>
        <button type="button" className="ai-icon-action" aria-label="关闭助手窗口" onClick={close} disabled={!!busy}><X size={20}/></button>
      </div>
      <div className="ai-exchange-body">
        {mode === 'entry' && <>
          <div className="ai-entry-steps"><span>1　助手整理</span><span>2　检查内容</span><span>3　确认录入</span></div>
          <div className="ai-exchange-actions">
            <button type="button" className="ai-primary-action" disabled={!!busy} onClick={() => fileRef.current?.click()}><Upload size={16}/>选择录入文件</button>
            <button type="button" className="ai-toolbar-action" disabled={!!busy} onClick={() => void run('正在复制…', async () => {await copyText(ASSISTANT_ENTRY_PROTOCOL); setMessage('录入说明已复制，可以发给助手生成文件。');})}><Copy size={16}/>复制给助手的说明</button>
          </div>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={event => {
            const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
            void run('正在读取文件…', async () => { if (file.size > 4 * 1024 * 1024) throw new Error('录入文件超过 4 MB，请分批处理。'); setPreview(null); setRaw(await file.text()); });
          }}/>
          <label className="ai-entry-label" htmlFor="assistant-entry-input">或者粘贴助手提供的录入内容</label>
          <textarea id="assistant-entry-input" value={raw} onChange={event => {setRaw(event.target.value); setPreview(null); setError(''); setMessage('');}} disabled={!!busy} spellCheck={false} placeholder="粘贴 JSON 录入内容；不会立即写入记录。"/>
          <details><summary>查看录入格式示例</summary><pre>{pretty(ASSISTANT_ENTRY_EXAMPLE)}</pre></details>
          <div className="ai-exchange-actions"><button type="button" className="ai-primary-action" onClick={inspect} disabled={!!busy || !raw.trim()}>检查并预览</button></div>
          {preview && <section aria-label="录入预览" className="ai-entry-preview">
            <h3>{preview.alreadyApplied ? '这批已经录入' : `即将保存 ${preview.operations.length} 项`}</h3>
            {preview.warnings?.map((warning, index) => <p className="ai-help" key={index}>{warning}</p>)}
            {preview.operations.map((operation, index) => <details key={`${operation.id}-${index}`} open={preview.operations.length < 4 || !!operation.matches?.length}>
              <summary><span>{operation.action === 'create' ? '新增' : '修改'}</span> {operation.label}</summary>
              <EntryValues value={operation.after||{}} previous={operation.before} user={user} preview={preview}/>
              {!!operation.matches?.length && <>
                <EntryMatches matches={operation.matches} busy={!!busy} onOpen={id=>void run('正在打开记录…',async()=>{
                  await openSearchTarget(operation.module==='archives'?{page:'archives',recordId:id}:{page:'todo',reminderId:id});
                  setMode(null);onNavigate();
                })}/>
                <label className="hk-entry-confirm"><input type="checkbox" disabled={!!busy} checked={!!reviewed[index]}
                  onChange={event=>{const checked=event.currentTarget.checked;setReviewed(prev=>({...prev,[index]:checked}));}}/>
                  {operation.action==='create'?'保留原记录，仍然新建':'保留两条记录，继续修改当前记录'}
                </label>
              </>}
            </details>)}
            {!preview.alreadyApplied && preview.operations.length > 0 && <button type="button" className="ai-primary-action" onClick={commit} disabled={!!busy||!reviewDone}><Check size={16}/>确认录入</button>}
          </section>}
          {!!receiptItems.length && <section className="ai-entry-receipt" aria-label="最近录入结果">
            <h3>最近录入的记录</h3>
            <p className="ai-help">已保存 {receipt?.applied} 项操作。下方包含同步产生的账本明细，可打开核对。</p>
            <ul>{receiptItems.map(item=><li key={item.id}>
              <div><span className="ai-help">{item.action} · {item.label}</span><strong>{item.title}</strong>{item.detail&&<small>{item.detail}</small>}</div>
              {item.target&&enabledPages.has(item.target.page)&&<button type="button" className="ai-toolbar-action" disabled={!!busy} aria-label={`查看${item.title}`} onClick={()=>void run('正在打开记录…',async()=>{await openSearchTarget(item.target!);setMode(null);onNavigate();})}>查看<ArrowUpRight size={15}/></button>}
            </li>)}</ul>
          </section>}
          {receipt && !receipt.undoneAt && <div className="ai-last-entry"><p>录入前会自动备份；同一批文件重复提交会跳过。</p><button type="button" className="ai-toolbar-action" onClick={undo} disabled={!!busy}><RotateCcw size={15}/>撤销上一批助手录入</button></div>}
        </>}
        {busy && <p role="status" className="ai-exchange-status"><LoaderCircle size={16} className="animate-spin"/>{busy}</p>}
        {message && <p role="status" className="ai-exchange-status">{message}</p>}
        {error && <p role="alert" className="ai-exchange-error">{error}</p>}
      </div>
    </dialog>,pageTarget)}
  </>;
}
