import {accountLabels} from '../services/cardFlowPresentation';
import {cardDisplayName} from '../services/cardDisplayName';
import React, {useMemo, useRef, useState} from 'react';
import type {User} from '../types';
import {emptyBankState} from '../services/bankImportState';
import {parseFinancesExport, type SourceTransaction} from '../services/bankSourceAdapter';
import {classificationAnchor, classificationDescription, validBankClassificationRule, BANK_CLASSIFICATION_PRESETS, type BankClassificationRule} from '../services/bankClassificationRules';
import {classificationBindings, commitBankClassification, getBankClassificationSettings, previewBankClassification, recentClassificationSources, type BankClassificationChange} from '../services/bankClassificationAdmin';
import SettingsSelect from './SettingsSelect';
import {Button, ErrorNote} from './ub/UI';
import './bank-classification.css';

const resultNames: Record<string, string> = {added:'新增', updated:'更新', skipped:'保留原状', review:'待核对', pending:'待入账', failed:'失败'};
type Plan = Awaited<ReturnType<typeof previewBankClassification>>;

export default function BankClassificationSettings({user}: {user: User}) {
  const state = user.bankImport || emptyBankState();
  const {current, previous} = getBankClassificationSettings(user);
  const [baseRevision, setBaseRevision] = useState(current.revision);
  const [rules, setRules] = useState(current.rules);
  const [sourceId, setSourceId] = useState(''), [presetId, setPresetId] = useState(''), [description, setDescription] = useState('');
  const [sourceKey, setSourceKey] = useState(''), [category, setCategory] = useState(''), [project, setProject] = useState('');
  const [field, setField] = useState<NonNullable<BankClassificationRule['descriptionField']>>('description');
  const [file, setFile] = useState<{name:string; raw:unknown; sources:SourceTransaction[]}>();
  const [plan, setPlan] = useState<{requestId:string; result:Plan; change:BankClassificationChange}>();
  const [busy, setBusy] = useState(false), lock = useRef(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const preset = BANK_CLASSIFICATION_PRESETS.find(p => p.id === presetId);
  const bindingChoices = classificationBindings(user);
  const binding = bindingChoices.find(b => b.sourceAccountId === sourceId);
  const names=accountLabels(user.financeAccounts);
  const bindingLabel = (id: string) => {
    const source = state.accounts.find(a => a.id === id);
    const target = user.financeAccounts?.find(a => a.id === state.bindings.find(b => b.sourceAccountId === id)?.accountId);
    return source ? `${source.institution} · ${cardDisplayName(source.name)} (…${source.id.slice(-6)}) → ${names.get(target?.id||'') || '未知账户'}` : '原绑定已移除';
  };
  const sources = useMemo(() => file?.sources || recentClassificationSources(state).map(r => r.source), [file, state]);
  const merchant = preset?.id === 'merchant-expense';
  const candidates = preset ? sources.filter(s => s.accountId === sourceId && !s.pending && s.postedDate && s.direction === preset.direction && (!merchant || s.kind === 'expense')) : [];
  const source = candidates.find(s => s.key === sourceKey);
  const descriptions = source ? [classificationDescription(source, field)].filter(Boolean) : (preset?.descriptions || []);
  const changed = JSON.stringify(rules) !== JSON.stringify(current.rules);
  const stale = current.revision !== baseRevision;
  const clearPlan = () => {setPlan(undefined); setNotice(''); setError('');};
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice(''); setError('');
    try {await fn();} catch (e) {setError(e instanceof Error ? e.message : String(e));}
    finally {lock.current = false; setBusy(false);}
  };
  const resetForm = () => {setSourceId(''); setPresetId(''); setSourceKey(''); setDescription(''); setField('description'); setCategory(''); setProject(''); setAdding(false);};
  const append = () => {
    clearPlan();
    if (!binding || !preset || !description) {setError('请选择来源绑定、规则用途和精确描述'); return;}
    const rule: BankClassificationRule = {id: crypto.randomUUID(), enabled:true, sourceAccountId:binding.sourceAccountId, accountId:binding.accountId,
      preset:preset.id, description, descriptionField:field, ...(category ? {category} : {}), ...(project ? {projectId:project} : {}), ...(source ? merchant ? {example:classificationAnchor(source)} : {anchor:classificationAnchor(source)} : {})};
    if (!validBankClassificationRule(rule)) {setError('该描述需要逐笔确认，或与所选用途不符'); return;}
    setRules([...rules, rule]); resetForm(); setNotice('已加入草稿，试跑后可保存。');
  };
  const simulate = (change: BankClassificationChange) => void run(async () => {
    setPlan(undefined);
    const result = await previewBankClassification(user.id, change, file?.raw);
    if (result.config.revision !== baseRevision + 1) throw new Error('规则已有新版本，请重新载入');
    setPlan({requestId:crypto.randomUUID(), change, result});
  });
  const apply = () => plan && void run(async () => {
    const {result, change} = plan;
    const receipt = await commitBankClassification(user.id, change, result.revision, result.planDigest,
      {id:plan.requestId, digest:result.planDigest}, file?.raw);
    setBaseRevision(receipt.classificationRevision); setRules(result.config.rules); setPlan(undefined); resetForm();
    setNotice(`规则 v${receipt.classificationRevision} 已保存，将用于后续导入。`);
  });
  return <section className="bank-classification" aria-label="银行分类规则">
    <header><h3>分类规则</h3><span>v{current.revision} · {current.rules.filter(r => r.enabled).length} 条启用</span></header>
    <p>未命中精确规则时，继续使用原有的 {user.bankImport?.rules.length ?? 0} 条账户分类规则。证据不足或规则冲突时保留待核对。已有待核对在重复导入时仍保留，只有按原来源逐笔预览并确认才会补记。</p>
    <ErrorNote message={error}/>{notice && <p role="status">{notice}</p>}
    {stale && <div role="status">规则版本已变化。 <Button disabled={busy} onClick={() => {setRules(current.rules); setBaseRevision(current.revision); clearPlan(); resetForm();}}>重新载入</Button></div>}
    <fieldset disabled={busy || stale}>
      <div className="bank-cls-toolbar"><strong>匹配条件</strong><Button aria-expanded={adding} onClick={() => {clearPlan(); setAdding(!adding);}} disabled={!bindingChoices.length}>添加规则</Button></div>
      {!bindingChoices.length && <p>先在「账户与设置」中保存来源账户绑定。</p>}
      {!adding && !rules.length && <p>尚未配置规则</p>}
      {adding && <div className="bank-cls-editor">
        <label>银行来源与软件账户<SettingsSelect value={sourceId} onChange={e => {setSourceId(e.target.value); setSourceKey(''); setDescription('');}}>
          <option value="">选择已绑定账户</option>{bindingChoices.map(b => <option key={b.sourceAccountId} value={b.sourceAccountId}>{bindingLabel(b.sourceAccountId)}</option>)}
        </SettingsSelect></label>
        <label>规则用途<SettingsSelect value={presetId} onChange={e => {setPresetId(e.target.value); setField(e.target.value === 'merchant-expense' ? 'name' : 'description'); setSourceKey(''); setDescription(''); setCategory(''); setProject('');}}>
          <option value="">选择用途</option>{BANK_CLASSIFICATION_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </SettingsSelect></label>
        {preset && <><label>银行原始记录<SettingsSelect value={sourceKey} onChange={e => {setSourceKey(e.target.value); setDescription('');}}>
          <option value="">{(merchant || preset.requiresAnchor) ? '选择一笔已确认的记录' : '匹配此账户的精确描述'}</option>
          {candidates.map(s => <option key={s.key} value={s.key}>{s.date} · {s.description} · ${(s.cents/100).toFixed(2)} · …{s.id.slice(-6)}</option>)}
        </SettingsSelect></label>
        <label>匹配字段<SettingsSelect value={field} onChange={e => {setField(e.target.value as typeof field); setDescription('');}}>
          {!merchant && <option value="description">交易显示说明</option>}<option value="name">银行原始说明</option><option value="merchant_name">银行原始商户名</option>
        </SettingsSelect></label>
        {merchant && <p>请选择一笔正式支出、分类和项目。仅同账户、同方向且原文完全一致的新支出适用。转账和未知性质仍须核对。</p>}
        <label>精确描述 · {preset.direction === 'inflow' ? '流入' : '流出'}<SettingsSelect value={description} onChange={e => setDescription(e.target.value)}>
          <option value="">选择银行描述</option>{[...descriptions].map(d => <option key={d}>{d}</option>)}
        </SettingsSelect></label>
        {['income','expense'].includes(preset.action) && <>
          <label>入账分类<SettingsSelect value={category} onChange={e => setCategory(e.target.value)}><option value="">按规则用途</option>
            {user.financeCategoryDefinitions?.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SettingsSelect></label>
          <label>归属项目<SettingsSelect value={project} onChange={e => setProject(e.target.value)}><option value="">按规则用途</option>
            {user.financeProjects?.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SettingsSelect></label>
        </>}
        </>}
        <div className="bank-cls-actions"><Button onClick={resetForm}>取消</Button><Button primary disabled={!binding || !preset || !description || (preset.requiresAnchor && !source) || (merchant && (!source || !category || !project))} onClick={append}>加入草稿</Button></div>
      </div>}
      {rules.map(rule => <div className="bank-cls-row" key={rule.id}><div><strong>{BANK_CLASSIFICATION_PRESETS.find(p => p.id === rule.preset)?.label}</strong>
        <span>{rule.description}{rule.anchor && ' · 仅本笔'}{rule.example && ' · 同账户精确原文'}</span><small>{bindingLabel(rule.sourceAccountId)}</small></div>
        <label className="bank-auto-switch"><input aria-label={`启用 ${rule.description}`} type="checkbox" checked={rule.enabled} onChange={e => {clearPlan(); setRules(rules.map(r => r.id === rule.id ? {...r,enabled:e.target.checked} : r));}}/>启用</label>
        <Button aria-label={`移除 ${rule.description}`} onClick={() => {clearPlan(); setRules(rules.filter(r => r.id !== rule.id));}}>移除</Button>
      </div>)}
      <div className="bank-cls-source"><strong>试跑来源</strong><span>{file ? file.name : `近期银行原始记录 · ${sources.length} 笔`}</span>
        {!file && <p>复查最近 200 笔来源的匹配与保护状态。选择完整银行导出文件，可预览该批次预计新增和待核对的记录。</p>}
        <label>选择原始 JSON<input type="file" accept=".json" onChange={e => {const f = e.target.files?.[0]; e.target.value=''; if (f) void run(async () => {
          if (f.size > 20*1024*1024) throw new Error('文件不能超过 20 MB');
          const raw = JSON.parse((await f.text()).replace(/^\uFEFF/, '')); const batch = parseFinancesExport(raw);
          setFile({name:f.name, raw, sources:batch.transactions}); setSourceKey(''); setDescription(''); clearPlan();
        });}}/></label>{file && <Button onClick={() => {setFile(undefined); setSourceKey(''); setDescription(''); clearPlan();}}>使用近期记录</Button>}
      </div>
      <div className="bank-cls-actions"><Button primary onClick={() => simulate({action:'replace',rules})}>试跑{changed ? '草稿' : '当前规则'}</Button>
        {current.rules.some(r => r.enabled) && <Button onClick={() => simulate({action:'disable'})}>试跑全部停用</Button>}
        {previous && <Button onClick={() => simulate({action:'rollback'})}>试跑撤回至 v{previous.revision}</Button>}
      </div>
      {plan && <div className="bank-cls-plan" role="region" aria-label="试跑结果">
        <h4>试跑结果 <small>{plan.result.scanned} 笔</small></h4>
        {plan.change.action === 'disable' && <p>全部停用后，后续批次沿用原有的导入分类设置。</p>}
        <div className="bank-cls-counts">{Object.entries(plan.result.counts).map(([key,value]) => <span key={key}>{resultNames[key]} <b>{value}</b></span>)}</div>
        {plan.result.historicalHeld > 0 && <p>其中 {plan.result.historicalHeld} 笔为已保留的历史待核对，不会自动补记。</p>}
        {plan.result.byRule.map(rule => <details key={rule.id}><summary>{BANK_CLASSIFICATION_PRESETS.find(p => p.id === rule.preset)?.label} · {rules.find(r => r.id === rule.id)?.description || plan.result.config.rules.find(r => r.id === rule.id)?.description} · {rule.count} 笔</summary>
          {rule.examples.map(ex => <p key={ex.key}>{ex.date} · {ex.description} · {resultNames[ex.result]} · {[...new Set([ex.matchReason, ex.reason].filter(Boolean))].join(' · ')}</p>)}
        </details>)}
        {!!plan.result.examples.length && <details><summary>待核对示例</summary>{plan.result.examples.map(ex => <p key={ex.key}>{ex.date} · {ex.description} · {ex.reason}</p>)}</details>}
        {(plan.change.action !== 'replace' || changed) && <Button primary onClick={apply}>{plan.change.action === 'rollback' ? '确认撤回' : plan.change.action === 'disable' ? '确认停用' : '保存规则'}</Button>}
      </div>}
    </fieldset>
  </section>;
}
