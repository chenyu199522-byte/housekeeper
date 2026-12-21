import type {User} from '../types'
import {validDate} from './localDate'
import {annualTaxSnapshot,annualTaxView} from './assistantFinanceViews'
import {blankMeta,defaults,maxTaxCents,taxDuplicate,taxForms,taxStatuses,taxTreatments,taxYears,yearRows} from './taxAnnual'
import {taxKey,type TaxKind,type TaxMeta,type TaxState} from './taxIncome'

type Row=Record<string,any>
const text=(limit:number)=>(v:unknown)=>typeof v==='string'&&v.length<=limit&&!/[\p{Cc}\p{Cf}]/u.test(v)
const oneOf=(values:string[])=>(v:unknown)=>typeof v==='string'&&values.includes(v)
export const taxAnnualSchema={
  fields:{
    date:validDate,kind:oneOf(Object.keys(defaults)),name:(v:unknown)=>text(90)(v)&&!!String(v).trim(),
    amountCents:(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=maxTaxCents,
    currency:(v:unknown)=>typeof v==='string'&&/^[A-Z]{3}$/.test(v),
    form:oneOf(taxForms),status:oneOf(taxStatuses),treatment:oneOf(taxTreatments),note:text(200),
    ownerConfirmed:(v:unknown)=>v===true
  },
  required:['date','kind','name','amountCents','currency','ownerConfirmed']
}

function requireTaxState(user:User){
  const module=user.financeModules?.tax
  const state=module?.data as TaxState|undefined
  if(module&&(!Number.isSafeInteger(module.revision)||module.revision<0||module.revision>=Number.MAX_SAFE_INTEGER||
      !Array.isArray(state?.taxes)||!state.matches||typeof state.matches!=='object'||Array.isArray(state.matches)))
    throw Error('税表数据格式异常，请先在税表管理中心核对。')
  return state
}

// Use the UI's projected receipts and reconciliations. A supplement never
// changes the ledger or creates a second record for a linked source.
export function supplementTax(user:User,collections:Record<string,Row[]>,data:Row,batchDigest:string){
  requireTaxState(user)
  if(data.currency!==(user.currency||'USD'))throw Error('币种与当前账本不符，请核对年度金额。')
  const own=(key:string)=>collections[key==='bank_rewards'?'bankRewards':key].filter(r=>r.userId===user.id)
  const {state,rows,tx,rewards,now,year}=annualTaxSnapshot(user,own,data.date)
  if(year>now.slice(0,4)||!taxYears(now.slice(0,4),user.id,tx,rewards,state.taxes).includes(year))
    throw Error('请选择税表管理中心可用的纳税年度。')
  const kind=data.kind as TaxKind
  const base=blankMeta(kind,year,data.name.trim())
  const id='tax:'+year+':a'+batchDigest.slice(0,32)
  if(taxDuplicate(rows,base.id)||state.taxes.some(t=>t.assistantId===id||t.id===base.id||taxKey(t.year,t.kind,t.name)===base.id))
    throw Error('该年度同一来源已有同类收入，请在税表管理中心核对原行，不能重复补录。')
  const item:TaxMeta={...base,assistantId:id,amount:data.amountCents,form:data.form??base.form,
    status:data.status??base.status,treatment:data.treatment??(kind==='返现'?'review':base.treatment),
    note:data.note?.trim()??''}
  const next={...state,taxes:[...state.taxes,item]}
  // Adding a name must not silently capture existing salary receipts keyed
  // by job ID, even if a job has since been renamed.
  const checked=yearRows(rows.flatMap(r=>r.entries),next.taxes,year)
  const inserted=checked.find(r=>r.assistantId===id)
  if(!inserted||inserted.linked||inserted.value!==item.amount||checked.length!==rows.length+1)
    throw Error('该来源与自动汇总冲突，请在税表管理中心核对。')
  user.financeModules={...user.financeModules,tax:{revision:(user.financeModules?.tax?.revision??0)+1,data:next}}
  return {module:'taxAnnual',action:'create',id,label:'年度税表补录',after:annualTaxView(user,inserted,data.date,checked.indexOf(inserted))}
}

// Only the new opaque ID belongs in the undo receipt. Never copy tax notes,
// payees, matches, or other years into assistant history.
export function taxChange(before:User,after:User) {
  const prior=before.financeModules?.tax,current=after.financeModules?.tax
  if(prior?.revision===current?.revision)return
  const state=requireTaxState(after)
  const id=state?.taxes.at(-1)?.assistantId
  if(!id||!current||current.revision!==(prior?.revision??0)+1)throw Error('税表补录记录未能核对。')
  return {profile:true,collection:'financeTax',id,before:prior?{revision:prior.revision}:null,after:{revision:current.revision}}
}

export function undoTax(user:User,id:string,revision:number,createdModule:boolean) {
  const state=requireTaxState(user)
  const taxes=state?.taxes.filter(t=>t.assistantId!==id)
  if(!state||!taxes||taxes.length!==state.taxes.length-1||user.financeModules?.tax?.revision!==revision)
    throw Error('年度税表已变化，不能撤回原补录。')
  if(createdModule&&!taxes.length&&!Object.keys(state.matches).length)delete user.financeModules.tax
  else user.financeModules.tax={revision:revision+1,data:{...state,taxes}}
}
