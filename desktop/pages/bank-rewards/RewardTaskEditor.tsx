import React,{useRef,useState} from 'react';
import {Plus,Trash2} from 'lucide-react';
import type {User} from '../../types';
import {rewardRepository} from '../../services/bank-rewards/repository';
import type {RewardOffer,RewardTask,RewardState,TaskStage,TaskKind} from '../../services/bank-rewards/types';
import {taskView} from '../../services/bank-rewards/tasks';
import SettingsSelect from '../../components/SettingsSelect';
import {DateField,Field,NumberField,ErrorNote,Modal} from './ui';
import {kinds,language,taskKindLabel,settlement} from './RewardTaskLabels';

type Props={offer:RewardOffer;user:User;onSaved:(s:RewardState,id?:string)=>void;onClose:()=>void};
function AccountSelect({user,value,placeholder,onChange,label,disabled}:{
  user:User;value?:string;placeholder:string;onChange:(id?:string)=>void;label:string;disabled?:boolean
}){
  const accounts=user.financeAccounts||[];
  const unavailable=value&&!accounts.some(a=>a.id===value);
  return <Field label={label}><SettingsSelect aria-label={label} disabled={disabled} value={value||''} onChange={e=>onChange(e.target.value||undefined)}>
    <option value="">{placeholder}</option>
    {unavailable&&<option value={value} disabled>{language(user.language==='en')('原账户已停用','Previous account unavailable')}</option>}
    {accounts.filter(a=>a.id===value||(!a.deleted&&a.active)).map(a=>
      <option value={a.id} key={a.id} disabled={a.deleted||!a.active}>{a.name}</option>)}
  </SettingsSelect></Field>;
}
function useSave(onSaved:Props['onSaved']){
  const saving=useRef(false), [busy,setBusy]=useState(false), [error,setError]=useState('');
  async function save(commit:()=>Promise<RewardState>,selected?:(state:RewardState)=>string|undefined){
    if(saving.current)return;
    saving.current=true;
    setBusy(true);
    setError('');
    try {const s=await commit();onSaved(s,selected?.(s));}
    catch(e){setError((e as Error).message);}
    finally {setBusy(false);saving.current=false;}
  }
  return {busy,error,save};
}
export function PayoutDialog({offer,user,onSaved,onClose,task}:Props&{task?:RewardTask}){
  const t=language(user.language==='en');
  const [value,setValue]=useState((task||offer).payoutAccountId);
  const {busy,error,save}=useSave(onSaved);
  const parent=user.financeAccounts?.find(a=>a.id===offer.payoutAccountId);
  return <Modal title={(task?.title||offer.bankName)+' · '+t('收款账户','Payout account')} onClose={onClose}>
    <form onSubmit={e=>{
      e.preventDefault();
      save(()=>task?rewardRepository.saveTask(user.id,{...task,payoutAccountId:value}):
        rewardRepository.mutate(user.id,s=>{
          const o=s.offers.find(x=>x.id===offer.id&&x.userId===user.id);
          if(!o||o.payoutAccountId!==offer.payoutAccountId)throw Error(t('收款账户已变化，请刷新后重试。','Account changed. Refresh and try again.'));
          o.payoutAccountId=value;
          o.updatedAt=new Date().toISOString();
        }));
    }}>
      <ErrorNote error={error}/>
      <AccountSelect user={user} value={value} placeholder={task&&parent?t('沿用平台 · ','Use platform · ')+parent.name:t('待设置','Not set')} onChange={setValue}
        label={task?t('本笔收款账户','Account for this payout'):t('默认收款账户','Default payout account')}/>
      <footer className="br-modal-footer"><button type="button" onClick={onClose}>{t('取消','Cancel')}</button>
        <button className="br-primary" disabled={busy}>{t('保存','Save')}</button></footer>
    </form>
  </Modal>;
}
export function emptyTask(offer:RewardOffer,today:string,kind:TaskKind):RewardTask{
  return {id:'',userId:offer.userId,offerId:offer.id,title:'',kind,status:'active',startedOn:today,
    expectedCents:null,costCents:null,feeCents:null,stages:[],createdAt:'',updatedAt:''};
}
export function RewardTaskEditor({task,offer,user,onSaved,onClose,today}:Props&{task:RewardTask;today:string}){
  const en=user.language==='en',t=language(en);
  const [row,setRow]=useState(task);
  const {busy,error,save}=useSave(onSaved);
  const patch=(data:Partial<RewardTask>)=>setRow(r=>({...r,...data}));
  const stage=(idx:number,s:Partial<TaskStage>)=>patch({stages:row.stages.map((v,i)=>i===idx?{...v,...s}:v)});
  const sale=row.kind==='resale',trial=row.kind==='subscription',rebate=row.kind==='cashback';
  const linked=!!row.links?.length,paid=!!task.id&&taskView(task,today).received;
  const account=user.financeAccounts?.find(a=>a.id===offer.payoutAccountId);
  const cc=' ('+offer.currency+')';
  return <Modal title={offer.bankName+' · '+(task.id?t('编辑项目','Edit project'):t('新增项目','Add project'))} onClose={onClose}>
    <form className="gft-editor" onSubmit={e=>{
      e.preventDefault();
      save(()=>rewardRepository.saveTask(user.id,{...row,title:row.title.trim()}),s=>row.id||s.tasks?.slice().reverse().find(r=>r.offerId===offer.id&&r.title===row.title.trim()&&r.startedOn===row.startedOn&&r.kind===row.kind&&r.expectedCents===row.expectedCents)?.id);
    }}>
      <ErrorNote error={error}/>
      <div className="br-form-grid">
        <Field label={t('项目类型','Type')}><SettingsSelect aria-label={t('项目类型','Type')} value={row.kind} disabled={paid||linked}
          onChange={e=>patch({kind:e.target.value as TaskKind,periods:undefined,purchaseCents:undefined,faceValueCents:undefined,qualified:false})}>
          {kinds.map(k=><option key={k} value={k}>{taskKindLabel(k,en)}</option>)}
        </SettingsSelect></Field>
        <Field label={sale?t('礼品卡名称','Gift card name'):t('项目名称','Project name')}>
          <input required value={row.title} onChange={e=>patch({title:e.target.value})}/>
        </Field>
        {sale&&<NumberField label={t('面值','Face value')+cc} money value={row.faceValueCents??null} onChange={faceValueCents=>patch({faceValueCents})}/>}
        {rebate&&<NumberField label={t('消费金额','Purchase amount')+cc} money value={row.purchaseCents??null} onChange={purchaseCents=>patch({purchaseCents})}/>}
        {!rebate&&<NumberField label={(sale?t('买入价','Buy price'):trial?t('每期成本','Cost per period'):t('成本','Cost'))+cc}
          money value={row.costCents??null} onChange={costCents=>patch({costCents})}/>}
        <NumberField label={(sale?t('售出价','Sell price'):rebate?t('预计返现','Expected cash back'):t('预计奖励','Expected reward'))+cc}
          money value={row.expectedCents??null} onChange={expectedCents=>patch({expectedCents})}/>
        {trial&&<NumberField label={t('预计扣款期数','Billing periods')} min={1} value={row.periods??1} onChange={v=>patch({periods:v??undefined})}/>}
        <DateField label={sale?t('成交日','Sale date'):t('开始日期','Start date')} value={row.startedOn} onChange={date=>patch({startedOn:date||''})}/>
        {trial&&<DateField label={t('首次扣款','First charge')} value={row.costDate||null} onChange={v=>patch({costDate:v||undefined})}/>}
        <DateField label={t('预计到账','Expected payout')} value={row.payoutDate||null} onChange={v=>patch({payoutDate:v||undefined})}/>
        <AccountSelect user={user} value={row.payoutAccountId} placeholder={account?t('沿用平台 · ','Use platform · ')+account.name:t('待设置','Not set')}
          onChange={payoutAccountId=>patch({payoutAccountId})} disabled={paid} label={t('收款账户','Payout account')}/>
        {!sale&&!paid&&<Field label={t('奖励资格','Qualification')}><SettingsSelect aria-label={t('奖励资格','Qualification')} value={row.qualified?'yes':'no'} onChange={e=>patch({qualified:e.target.value==='yes'})}>
          <option value="no">{t('待确认','Pending')}</option><option value="yes">{t('已达标，待到账','Qualified, awaiting payment')}</option>
        </SettingsSelect></Field>}
      </div>
      <small className="br-hint">{settlement(offer,en)} · {offer.settlementMode==='quarterly'?t('相同收款账户、相同预计到账日的已达标项目合并确认。','Qualified items with the same account and payout date are settled together.'):t('日期不确定可以留空。','Leave unknown payout dates blank.')}</small>
      <details>
        <summary>{t('更多信息','More details')}</summary>
        <div className="br-form-grid">
          <NumberField label={t('手续费','Fees')+cc} money value={row.feeCents??null} onChange={feeCents=>patch({feeCents})}/>
          <Field label={t('订单号','Order reference')}><input value={row.reference||''} onChange={e=>patch({reference:e.target.value||undefined})}/></Field>
          {rebate&&<NumberField label={t('额外成本','Additional cost')+cc} money value={row.costCents??null} onChange={costCents=>patch({costCents})}/>}
          <Field label={t('收款关键字','Payout keyword')}><input value={row.payoutKeyword||''} placeholder={offer.payoutKeyword} onChange={e=>patch({payoutKeyword:e.target.value||undefined})}/></Field>
          <AccountSelect user={user} value={row.costAccountId} placeholder={t('待设置','Not set')} onChange={costAccountId=>patch({costAccountId})} label={t('支出账户','Cost account')}/>
          {!trial&&<DateField label={t('支出日期','Cost date')} value={row.costDate||null} onChange={v=>patch({costDate:v||undefined})}/>}
          <Field label={t('支出关键字','Cost keyword')}><input value={row.costKeyword||''} onChange={e=>patch({costKeyword:e.target.value||undefined})}/></Field>
          {!paid&&<Field label={t('项目状态','Project status')}><SettingsSelect aria-label={t('项目状态','Project status')} value={row.status} onChange={e=>patch({status:e.target.value as RewardTask['status']})}>
            <option value="active">{t('进行中','Active')}</option><option value="paused">{t('已暂停','Paused')}</option><option value="cancelled">{t('已取消','Cancelled')}</option>
          </SettingsSelect></Field>}
          <Field label={t('备注','Notes')}><textarea value={row.notes||''} onChange={e=>patch({notes:e.target.value})}/></Field>
        </div>
      </details>
      <details>
        <summary>{t('日期和提醒','Dates and reminders')} · {row.stages.length}</summary>
        {row.stages.map((s,i)=><div key={i} className="br-form-grid gft-stage">
          <Field label={t('提醒事项','Reminder')}><input value={s.title} required onChange={e=>stage(i,{title:e.target.value})}/></Field>
          <Field label={t('时间','Timing')}><SettingsSelect value={s.timing} onChange={e=>stage(i,{timing:e.target.value as TaskStage['timing'],date:undefined,endDate:undefined,afterDays:undefined})}>
            <option value="unknown">{t('待定','Unknown')}</option><option value="fixed">{t('指定日期','Specific date')}</option>
            <option value="range">{t('日期区间','Date range')}</option><option value="relative">{t('相对时间','Relative date')}</option>
          </SettingsSelect></Field>
          {(s.timing==='fixed'||s.timing==='range')&&<DateField label={t('日期','Date')} value={s.date||null} onChange={v=>stage(i,{date:v||undefined})}/>}
          {s.timing==='range'&&<DateField label={t('结束日期','End date')} value={s.endDate||null} onChange={v=>stage(i,{endDate:v||undefined})}/>}
          {s.timing==='relative'&&<NumberField label={t('间隔天数','Days after')} value={s.afterDays??null} onChange={v=>stage(i,{afterDays:v??undefined})}/>}
          <NumberField label={t('提前提醒天数','Alert days before')} value={s.remindDays??null} onChange={v=>stage(i,{remindDays:v??undefined})}/>
          <DateField label={t('完成日期','Completion date')} value={s.completedOn||null} onChange={v=>stage(i,{completedOn:v||undefined})}/>
          <button type="button" onClick={()=>patch({stages:row.stages.filter((_,j)=>i!==j)})}><Trash2 size={15}/>{t('删除提醒','Delete reminder')}</button>
        </div>)}
        <button type="button" onClick={()=>patch({stages:[...row.stages,{title:'',timing:'unknown'}]})}><Plus size={16}/>{t('添加提醒','Add reminder')}</button>
      </details>
      <footer className="br-modal-footer"><button type="button" onClick={onClose}>{t('取消','Cancel')}</button>
        <button disabled={busy} className="br-primary">{t('保存项目','Save project')}</button></footer>
    </form>
  </Modal>;
}
