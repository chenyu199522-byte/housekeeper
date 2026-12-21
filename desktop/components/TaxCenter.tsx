import React,{useMemo,useRef,useState} from 'react';
import {AlertCircle,ArrowDownLeft,BadgeDollarSign,BriefcaseBusiness,ChevronDown,ChevronRight,Coins,Gift,Info,Landmark,Link2,Plus,ReceiptText,RefreshCw,Trash2,Wallet} from 'lucide-react';
import type {User,Transaction} from '../types';
import {bankRewardsName} from '../services/financeButtonAppearance';
import {projectIncome,taxKey,type IncomePosting,type IncomeRewards,type TaxKind,type TaxMeta,type TaxState,type TaxQuestion,type Treatment} from '../services/taxIncome';
import {blankMeta,defaults,maxTaxCents,sumCents,taxDuplicate,taxForms as forms,taxStatuses,taxYears,yearRows,type TaxRow} from '../services/taxAnnual';
import {Button,ErrorNote,Field,Modal} from './ub/UI';
import './tax-center.css';

type Props={user:User;transactions:Transaction[];rewards?:IncomeRewards|null;today:string;hidden:boolean;state:TaxState;save:(next:TaxState)=>Promise<void>};
type Money=(cents:number)=>string;
const tones:Record<Treatment,[string,string]>={report:['通常需申报','blue'],review:['待核实','gold'],rebate:['通常不计收入','mint']};
const statusColors={'已收到':'mint','未收到':'gold','待核对':'blue','不适用':'muted'};
const kinds=Object.keys(defaults) as TaxKind[];
const labels:Record<TaxKind,string>={'银行奖励':'银行奖励','工资':'工资薪金','平台收入':'平台收入','利息':'银行利息','活动奖励':'其他奖励','返现':'消费返现','其他收入':'其他收入'};
const hints:Record<TaxKind,string>={
 '银行奖励':'按实际到账奖励核对。请根据开户活动条款和银行提供的税表确认分类。',
 '工资':'核对 W-2 第 1 栏。银行实收工资可能已扣除税款或保险。',
 '平台收入':'平台年度明细和多张税表可能包含同一笔收入，请勿重复录入。费用另行核算。',
 '利息':'普通存款利息通常需要申报，即使没有收到 1099-INT。',
 '活动奖励':'推荐或无消费要求的奖励请结合活动条款和税表核对。',
 '返现':'与个人实际消费挂钩的返现通常视为折扣。经营用途、推荐和无消费要求的奖励请另行核实。',
 '其他收入':'请核对收入性质及付款方提供的文件。'
};
const total=(a:TaxRow[])=>a.reduce((s,r)=>s+r.value,0);
const categories:[string,string,typeof Coins,TaxKind[],string,string][]=[
 ['bank','银行奖励',Landmark,['银行奖励'],'银行','年度奖励'],
 ['work','工资与平台收入',BriefcaseBusiness,['工资','平台收入'],'雇主 / 平台','年度收入'],
 ['misc','利息与其他收入',Coins,['利息','活动奖励','其他收入'],'来源','年度收入'],
 ['cash','消费返现',ArrowDownLeft,['返现'],'账户','年度返现']
];
const icons=[Landmark,BriefcaseBusiness,Wallet,Coins,Gift,ArrowDownLeft,BadgeDollarSign];
function entryLabel(r:IncomePosting,rewardName:string){
 const label=r.origin==='金羊毛'?rewardName:r.owner.brand;
 return [label,r.description===label?r.branch:r.description,r.legacyMismatch?'历史金额有差异，按实收计入':r.linked?'已关联流水':''].filter(Boolean).join(' · ');
}
type Saving={busy:boolean;error:string;close:()=>void};
function Edit({row,year,all,save,close,busy,error,money,rewardName,currency}:Saving & {
 row?:TaxRow;year:string;all:TaxRow[];save:(r:TaxMeta|null)=>void;money:Money;rewardName:string;currency:string;
}){
 const [v,change]=useState<TaxMeta>(row||blankMeta('银行奖励',year));
 const [amount,setAmount]=useState(v.amount==null?'':String(v.amount/100));
 const [remove,ask]=useState(false);
 const byName=taxKey(year,v.kind,v.name);
 const id=row?.linked?row.id:byName;
 const duplicate=!row?.linked&&taxDuplicate(all,byName,row?.id);
 const cents=amount===''?null:Math.round(Number(amount)*100);
 const invalid=duplicate||!v.name.trim()||(!v.linked&&cents===null)||(cents!=null&&(!Number.isSafeInteger(cents)||cents<0));
 const difference=row&&cents!=null?cents-row.actual:0;
 function update(patch:Partial<TaxMeta>){change({...v,...patch});ask(false)}
 function submit(e:React.FormEvent){
   e.preventDefault();
   if(invalid||busy)return;
   save({id,name:v.name.trim(),year,kind:v.kind,amount:cents,form:v.form,status:v.status,treatment:v.treatment,
     note:v.note.trim(),linked:v.linked,basis:v.linked?row.signature:undefined,...(row?.assistantId?{assistantId:row.assistantId}:{})});
 }
 return <Modal title={row?'核对年度收入':'补录未关联收入'} onClose={close}>
  <form className="hk-tax-dialog tx-form" onSubmit={submit}>
   <fieldset disabled={busy} className="tx-fields">
    <Field label="收入类别"><select name="kind" value={v.kind} disabled={v.linked} onChange={e=>{
      const kind=e.target.value as TaxKind;
      update({ ...blankMeta(kind,year,v.name),note:v.note,...(kind==='返现'?{treatment:'review'}:{})});
    }}>{kinds.map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></Field>
    <Field label="机构或来源"><input name="name" required maxLength={90} readOnly={v.linked} placeholder="银行、雇主或平台" value={v.name} onChange={e=>update({name:e.target.value})}/></Field>
    {!row&&<small className="tx-wide">仅补录系统内没有的年度收入。已有到账记录请在原行核对。</small>}
    {row?.changed&&<small className="gold tx-wide">来源流水已变化，请核对金额和分类。</small>}
    {row?.linked&&<details className="tx-linked"><summary>{year} 年自动汇总 · {row.entries.length} 笔 <b>{money(row.actual)}</b><ChevronDown/></summary>
      {row.entries.map(r=><div key={r.id}><span>{r.date.replaceAll('-','/')}</span><b>{entryLabel(r,rewardName)}</b><span>{money(r.cents)}</span></div>)}
     </details>}
    <Field label="税表类型"><select name="form" value={v.form} onChange={e=>update({form:e.target.value})}>{forms.map(x=><option key={x}>{x}</option>)}</select></Field>
    <Field label="收件状态"><select name="status" value={v.status} onChange={e=>update({status:e.target.value})}>{taxStatuses.map(x=><option key={x}>{x}</option>)}</select></Field>
    <Field label={year+' 年核对金额（'+currency+'）'}><input type="number" name="amount" min="0" max={maxTaxCents/100} step="0.01" required={!v.linked} placeholder={v.linked?money(row.actual):'0.00'} value={amount} onChange={e=>{setAmount(e.target.value);ask(false)}}/></Field>
    <Field label="联邦申报分类"><select name="treatment" value={v.treatment} onChange={e=>update({treatment:e.target.value as Treatment})}>{Object.entries(tones).map(([k,[x]])=><option value={k} key={k}>{x}</option>)}</select></Field>
    {v.linked&&<small className="tx-wide">{cents==null?'留空时自动汇总。填写后只按核对金额统计，原流水不变。':(difference===0?'与流水金额一致':'与流水相差 '+money(difference))+'，仅按核对金额汇总。'}</small>}
    <div className="tx-wide"><Field label="备注（选填）"><input name="note" maxLength={200} value={v.note} onChange={e=>update({note:e.target.value})}/></Field></div>
   </fieldset>
   <div className={'tx-guidance '+tones[v.treatment][1]}><Info/><span>{hints[v.kind]}</span></div>
   <ErrorNote message={duplicate?'该来源已有同类记录，请直接核对现有行。':error}/>
   <div className="tx-actions">
    {row?.saved&&<Button danger disabled={busy} style={{marginRight:'auto'}} onClick={()=>remove?save(null):ask(true)}>{v.linked?<RefreshCw/>:<Trash2/>}{remove?'确认'+(v.linked?'还原':'移除'):v.linked?'还原为流水':'移除'}</Button>}
    <Button disabled={busy} onClick={close}>取消</Button><Button type="submit" primary disabled={busy||invalid}>保存</Button>
   </div>
  </form>
 </Modal>
}
const groups=[['金羊毛',Landmark,'blue'],['工作收入',BriefcaseBusiness,'violet'],['银行利息',Coins,'gold'],['其他流水',ArrowDownLeft,'mint']] as const;
type Projection=ReturnType<typeof projectIncome>;
function Sources({year,projection,money,rewardName,choose,busy,error,close}:Saving & {
 year:string;projection:Projection;money:Money;rewardName:string;choose:(q:TaxQuestion,c?:'same'|'separate')=>void;
}){
 const {income,questions,resolved}=projection;
 const [limit,raise]=useState<Record<string,number>>({});
 function pair(q:TaxQuestion){
   const {left,right,choice}=q;
   return <div className="ix-pair" key={q.id}>
    <div><b>{right.name}</b><span>{right.date.replaceAll('-','/')}</span><strong>{money(right.cents)}</strong></div>
    <p>{entryLabel(left,rewardName)}　/　{entryLabel(right,rewardName)}</p>
    <small>{choice?(choice==='same'?'按同一笔计算':'已分别计入'):'可能重复，暂计一笔。'}</small>
    <div className="ix-choices">{choice?<Button disabled={busy} onClick={()=>choose(q)}>重新核对</Button>:<>
     <Button disabled={busy} onClick={()=>choose(q,'separate')}>两笔收入</Button><Button disabled={busy} primary onClick={()=>choose(q,'same')}>同一笔</Button></>}</div>
   </div>
 }
 const linked=income.filter(r=>r.linked).length;
 return <Modal title={year+' 年 · 自动汇总'} onClose={close}>
  <div className="hk-tax-dialog ix"><ErrorNote message={error}/>
   {questions.length>0&&<section className="ix-question"><b className="gold"><AlertCircle/>疑似重复 · {questions.length} 项</b>{questions.map(pair)}</section>}
   <div className="ix-intro"><b>已汇总 {income.length} 笔收入</b><span className="mint"><Link2/>已关联 {linked} 笔奖励</span></div>
   <p>已关联的奖励只计一次。这里显示原始收入，税表中手动核对的金额另行保留。</p>
   <div className="ix-list">
   {groups.map(([key,Icon,tone])=>{
      const group=income.filter(r=>r.origin===key).sort((a,b)=>b.date.localeCompare(a.date));
      if(!group.length)return null;
      const n=limit[key]||25;
      return <details className="ix-group" key={key} open={key==='金羊毛'}>
        <summary><span className={'ix-symbol '+tone}><Icon/></span><b>{key==='金羊毛'?rewardName:key}</b><small>{group.length} 笔</small><strong>{money(sumCents(group))}</strong><ChevronDown/></summary>
        {group.slice(0,n).map(r=><div key={r.id} className="ix-line">
          <small>{r.date.slice(5).replace('-','/')}</small><b>{r.workPayee?.name||r.name}</b><span className={r.legacyMismatch?'gold':''}>{r.description}{r.legacyMismatch?' · 历史金额有差异，按实收计入':r.linked?' · 已关联流水':''}</span><strong>{money(r.cents)}</strong>
        </div>)}
        {n<group.length&&<Button onClick={()=>raise({...limit,[key]:n+50})}>查看更多 · 剩余 {group.length-n} 笔</Button>}
      </details>
   })}
   </div>
   {resolved.length>0&&<details className="ix-decisions"><summary>已核对 {resolved.length} 项</summary>{resolved.map(pair)}</details>}
   <div className="tx-actions"><Button disabled={busy} onClick={close}>完成</Button></div>
  </div>
 </Modal>
}

export function TaxCenter(props:Props){return <AnnualCenter key={props.user.id} {...props}/>}
function AnnualCenter({user,transactions,rewards,today,hidden,state,save}:Props&{key?:string}){
 const now=today.slice(0,4),[year,setYear]=useState(now);
 const [type,filter]=useState(''),[editor,edit]=useState<{row?:TaxRow}>(null),[fold,flip]=useState<string[]>([]),[guide,explain]=useState(false);
 const [sources,display]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),saving=useRef(false);
 const currency=user.currency||'USD',rewardName=bankRewardsName(user);
 const projection=useMemo(()=>projectIncome(user,transactions,rewards,year+'-01-01',year===now?today:year+'-12-31',state.matches),[user,transactions,rewards,year,now,today,state.matches]);
 const all=useMemo(()=>yearRows(projection.income,state.taxes,year),[projection,state.taxes,year]);
 const listing=all.filter(r=>!type||r.treatment===type);
 const formatter=new Intl.NumberFormat('en-US',{style:'currency',currency,minimumFractionDigits:0,maximumFractionDigits:2});
 const centsFormatter=new Intl.NumberFormat('en-US',{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2});
 const money=(n:number)=>hidden?'••••':(n%100===0?formatter:centsFormatter).format(n/100);
 const years=useMemo(()=>taxYears(now,user.id,transactions,rewards,state.taxes),[now,transactions,rewards,state.taxes,user.id]);
 const {questions,excludedCurrencyCount}=projection;
 function close(){if(saving.current)return;edit(null);display(false);setError('')}
 async function commit(next:TaxState,finish=false){
   if(saving.current)return;
   saving.current=true;setBusy(true);setError('');
   try{await save(next);if(finish){edit(null);filter('');flip([])}}
   catch(e){setError(e instanceof Error?e.message:'保存失败，请重试。')}
   finally{saving.current=false;setBusy(false)}
 }
 function changeRecord(meta:TaxMeta|null){
   const old=editor.row;
   const current=old&&all.find(r=>r.id===old.id);
   if(old&&(!current||old.signature!==current.signature)){setError('收入来源已变化，请重新打开核对。');return}
   const taxes=state.taxes.filter(t=>t.id!==old?.id&&t.id!==meta?.id);
   if(meta)taxes.push(meta);
   void commit({...state,taxes},true);
 }
 function choose(q:TaxQuestion,value?:'same'|'separate'){
   const matches={...state.matches};
   if(value)matches[q.id]=value;else delete matches[q.id];
   void commit({...state,matches});
 }
 return <aside className="hk-tax tx-center">
 <div className="tx-title"><h2><ReceiptText/>税表管理中心</h2>
 <select aria-label="纳税年度" value={year} onChange={e=>{setYear(e.target.value);filter('');flip([])}}>{years.map(x=><option value={x} key={x}>{x}{user.language==='en'?'':' 年'}</option>)}</select>
 <button className="tx-add" onClick={()=>edit({})} disabled={hidden}><Plus/>补录</button></div>
 <div className="tx-body">
  <div className="tx-top"><b>美国联邦税 · 年度收入</b>
    <button disabled={hidden} className={'tx-sources '+(questions.length?'gold':'mint')} onClick={()=>display(true)}><RefreshCw/>{questions.length?questions.length+' 项待核对':'自动汇总'}<ChevronRight/></button>
    <button onClick={()=>explain(true)}><Info/>分类说明</button></div>
  <div className="tx-totals">{Object.entries(tones).map(([id,[title,tone]])=>
    <button key={id} className={tone} aria-pressed={type===id} onClick={()=>{filter(type===id?'':id);flip([])}}>
     <small><i className="tx-dot"/>{title}</small><strong>{money(total(all.filter(a=>a.treatment===id)))}</strong>
    </button>)}</div>
  {type&&<button className="tx-all" onClick={()=>filter('')}>查看全部收入 <ChevronRight/></button>}
  {categories.map(([key,caption,Icon,subset,col1,col2])=>{
    const rows=listing.filter(r=>subset.includes(r.kind));
    if(!rows.length)return null;
    const collapsed=fold.includes(key);
    return <section key={key} className={'tx-section tx-'+key}>
    <button className="tx-group" aria-expanded={!collapsed} onClick={()=>flip(collapsed?fold.filter(x=>x!==key):[...fold,key])}>
     <Icon/><b>{caption}</b><small>{rows.length} 项</small><strong>{money(total(rows))}</strong><ChevronDown/></button>
    {!collapsed&&<>
     <div className="tx-row tx-caption"><span>{col1}</span><span>{col2}</span>{key==='cash'?<span className="tx-summary">申报分类</span>:<><span>税表类型</span><span>状态</span></>}</div>
     {rows.map(a=><button key={a.id} className="tx-row tx-item" disabled={hidden} onClick={()=>edit({row:a})} title={tones[a.treatment][0]+' · '+a.name}>
      <span><i className={'tx-dot '+tones[a.treatment][1]}/><b>{a.name}{['misc','work'].includes(key)&&<small className="tx-kind">{a.kind}</small>}</b>{a.changed&&<Info className="gold" aria-label="流水已变化"/>}</span>
      <strong>{money(a.value)}</strong>{key==='cash'?<span className={'tx-summary tx-'+a.treatment}>{tones[a.treatment][0]}</span>:<><span>{a.form}</span><span className={statusColors[a.status]}>{a.status}</span></>}
     </button>)}</>}
    </section>
  })}
  {!listing.length&&<p className="tx-empty">{type?'此分类暂无记录':'本年度暂无收入记录'}</p>}
  <small className="tx-bottom">{hidden?'显示金额后可核对收入。':'金额为年度收入记录。未收到税表也可能需要申报。'}{excludedCurrencyCount>0&&' 已排除 '+excludedCurrencyCount+' 笔异币种奖励。'}{currency!=='USD'&&' 当前币种 '+currency+'，请另行核对美元金额。'}</small>
 </div>
 {editor&&!hidden&&<Edit {...editor} {...{year,all,close,error,busy,money,rewardName,currency}} save={changeRecord}/>}
 {sources&&!hidden&&<Sources {...{year,projection,money,rewardName,close,error,busy,choose}}/>}
 {guide&&<Modal title="美国联邦税 · 分类说明" onClose={()=>explain(false)}>
  <div className="hk-tax-dialog tx-guide"><p>金额用于核对全年收入，不代表应缴税额。申报分类与收件状态分别记录，申报以适用年度的实际资料为准。</p>
  {kinds.map((kind,i)=>{const Icon=icons[i];return <div key={kind}><b><Icon/>{labels[kind]}</b><p>{hints[kind]}</p></div>})}
  <small>参考 IRS Publication 525、Publication 550 及 Gig Economy Tax Center。仅作个人联邦税整理。</small>
  </div></Modal>}
 </aside>
}
