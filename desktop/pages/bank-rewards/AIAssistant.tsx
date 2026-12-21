import SettingsSelect from "../../components/SettingsSelect";
import {defaultBankRewardsName} from "../../services/financeButtonAppearance";
import {useAIContext} from "../../services/aiContext";
import React,{useState} from 'react';
import {Field,ErrorNote} from './ui';
import type {RewardState,RewardOffer} from '../../services/bank-rewards/types';
import type {AIResult} from '../../services/bank-rewards/ai';
import {fieldLabels,offerFromAI,offerFromAIProposal,displayAIField,displayAIUncertainty} from '../../services/bank-rewards/ai';

const verdictLabels={supported:'找到支持线索',unsupported:'找到不支持线索',mixed:'资料存在分歧',unknown:'待核实'};
export default function AIAssistant({kind,pageName=defaultBankRewardsName,state,onDraft}:{kind:'offer'|'dd';pageName?:string;state:RewardState;onDraft?:(offer:RewardOffer)=>void}) {
  const [query,setQuery]=useState(''),[source,setSource]=useState(''),[eventId,setEventId]=useState('');
  const [offerId,setOfferId]=useState(''),[result,setResult]=useState<AIResult|null>(null),[error,setError]=useState('');
  const offer=state.offers.find(o=>o.id===offerId);
  const records=state.ddEvents.filter(e=>!e.kind||e.kind==='dd');
  const event=records.find(e=>e.id===eventId);
  const clear=()=>{setResult(null);setError('');};
  const run=useAIContext({
    id:state.userId,key:JSON.stringify([kind,eventId,query,source,offer?.requirements,event?.date]),
    label:pageName+(kind==='offer'?' · 活动草稿':' · DD 条件'),task:'rewards',
    rewards:()=>kind==='offer'?[{kind,query}]:[{kind,query,sourceNote:source,requirements:offer?.requirements,date:event?.date}],
    onRewards:([row])=>{
      setResult(row.result||null);setError(row.error||'');
      setQuery(row.input.query);if(kind==='dd')setSource(row.input.sourceNote||'');
    },
  });
  return <section className="br-ai">
    <div className="br-evidence-title"><h2>{kind==='offer'?'AI 填写活动':'AI 查询 DD 条件'}</h2></div>
    <p className="br-hint">{kind==='offer'?'粘贴公开活动链接，核对条件和出处后选择一档填入草稿。':'可带入一笔工资 DD 的银行和来源说明，也可手动填写。'}</p>
    <fieldset className="br-ai-fields"><div className="br-form-grid">
      {kind==='dd'&&<Field label="从已有 DD 带入"><SettingsSelect value={eventId} onChange={e=>{
        const id=e.target.value,event=state.ddEvents.find(x=>x.id===id),account=state.accounts.find(a=>a.id===event?.accountId),o=state.offers.find(o=>o.id===account?.offerId);
        setEventId(id);setOfferId(o?.id||'');setQuery(o?[o.bankName,o.productName].filter(Boolean).join(' · '):'');setSource(event?.sourceNote||'');clear();
      }}><option value="">手动填写</option>{records.map(e=>{const a=state.accounts.find(a=>a.id===e.accountId),o=state.offers.find(o=>o.id===a?.offerId);return <option key={e.id} value={e.id}>{o?.bankName} · {e.date} · {e.sourceNote||'未填写来源'}</option>;})}</SettingsSelect></Field>}
      <Field label={kind==='offer'?'银行活动链接':'银行 / 活动'}><input maxLength={2000} type={kind==='offer'?'url':'text'} value={query} onChange={e=>{setQuery(e.target.value);setOfferId('');clear();}} placeholder={kind==='offer'?'https://bank.example/offer':'例如 Stanford FCU 开户奖励'}/></Field>
      {kind==='dd'&&<Field label="DD 来源 / 备注"><textarea maxLength={1000} value={source} onChange={e=>{setSource(e.target.value);clear();}} placeholder="例如发起银行、工资平台、转账方式、push / pull"/></Field>}
    </div></fieldset>
    <div className="br-actions"><button className="br-primary" disabled={!query.trim()||(kind==='dd'&&!source.trim())} onClick={run}>查看发送内容</button></div>
    <ErrorNote error={error}/>
    {result&&<div className="br-ai-result" aria-live="polite"><header><h3>{kind==='dd'?verdictLabels[result.verdict]:'查询结果 · 待确认草稿'}</h3><small>{result.provider} · {new Date(result.checkedAt).toLocaleString()}</small></header>
      <p className="br-ai-summary">{result.summary}</p>
      {!!result.proposals?.length&&<div className="br-ai-proposals">{result.proposals.map((proposal,i)=><section className="br-section" key={i}><h3>{proposal.name}</h3><p>{proposal.summary}</p>
        <dl className="br-ai-values">{Object.entries(proposal.fields).map(([field,value])=><div key={field}><dt>{fieldLabels[field]||field}</dt><dd>{displayAIField(field,value,proposal.fields.currency)}</dd></div>)}</dl>
        <ul>{proposal.uncertainties.map((t,j)=><li key={j}>{displayAIUncertainty(t)}</li>)}</ul>
        <details><summary>查看这档活动的原文依据（{proposal.citations.length}）</summary>{proposal.citations.map((c,j)=><blockquote key={j}><b>{fieldLabels[c.field||'']}</b><p>{c.quote}</p><a href={c.url} target="_blank" rel="noreferrer">{c.title}</a></blockquote>)}</details>
        <button className="br-primary" disabled={!proposal.citations.length||!Object.keys(proposal.fields).length} onClick={()=>{try{onDraft?.(offerFromAIProposal(result,proposal,state.userId));}catch(e){setError('草稿条件需要核实：'+e.message);}}}>填写此活动：{proposal.name}</button>
      </section>)}</div>}
      {kind==='offer'&&!result.proposals&&<dl className="br-ai-values">{Object.entries(result.fields).map(([field,value])=><div key={field}><dt>{fieldLabels[field]||field}</dt><dd>{displayAIField(field,value,result.fields.currency)}</dd></div>)}</dl>}
      {!!result.uncertainties.length&&<ul>{result.uncertainties.map((text,i)=><li key={i}>{displayAIUncertainty(text)}</li>)}</ul>}
      {!!result.citations.length&&<details open><summary>可核对的原文依据（{result.citations.length}）</summary>{result.citations.map((c,i)=><blockquote key={i}><p>{c.field&&<b>{fieldLabels[c.field]||c.field} · </b>}{c.quote}</p><a href={c.url} target="_blank" rel="noreferrer">{c.title}</a></blockquote>)}</details>}
      {result.pageText&&<details><summary>查看读取的网页原文（所有奖励档位）</summary><p className="br-ai-summary">{result.pageText}</p></details>}
      <details><summary>检索范围与未读到的网页</summary><ul>{result.sources.map((s,i)=><li key={i}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> · {s.retrieval}</li>)}{result.failures.map((f,i)=><li key={'f'+i}>{f}</li>)}</ul></details>
      {kind==='offer'&&!result.proposals&&<div className="br-actions"><button className="br-primary" disabled={!result.citations.length||!Object.keys(result.fields).length} onClick={()=>{try{onDraft?.(offerFromAI(result,state.userId));}catch(e){setError('草稿中有不适用的条件：'+e.message+' 请重新查询，或手动填写。');}}}>填入新增活动表单</button></div>}
    </div>}
  </section>;
}
