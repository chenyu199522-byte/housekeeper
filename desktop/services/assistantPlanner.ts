import type { User } from '../types'
import {
  amountKinds, applyPlannerOpenDates, conversions, derive, historyWarning, plannerBook, plannerCards,
  saveFile, type CardEvent, type Inquiry, type Plan, type PlannerCard,
} from './cardPlanner'
import { financeViewRows } from './assistantFinanceViews'
import { localDateKey, validDate } from './localDate'

export const plannerLabels = { cardPlans:'申请规划', cardInquiries:'查询记录', cardHistory:'信用卡历史' }
export const isPlanner = (module:string):module is keyof typeof plannerLabels => Object.hasOwn(plannerLabels,module)
type Row=Record<string,any>
type Module=keyof typeof plannerLabels
const oneOf=(...options:string[])=>(v:unknown)=>typeof v==='string'&&options.includes(v)
const label=(v:unknown)=>typeof v==='string'&&v===v.trim()&&!!v&&v.length<=60&&
  !/[@<>:/\\=\p{C}]|(?:\p{Nd}\D*){4}|密码|卡号|验证码|token|bearer|password|api.?key|sk-/iu.test(v.normalize('NFKC'))
const day=(v:unknown)=>validDate(v)&&v>='1900-01-01'&&v<='2099-12-31'
const actual=(v:unknown)=>day(v)&&String(v)<=localDateKey()
const bureaus={credit:['Experian','Equifax','TransUnion'],bank:['ChexSystems','Early Warning Services']}
const base={ownerConfirmed:(v:unknown)=>v===true}
const modules={
  cardPlans:{fields:{name:label,bank:label,date:day,status:oneOf('plan','pending','approved','declined'),resultDate:actual},required:['date','name','status']},
  cardInquiries:{fields:{name:label,date:actual,kind:oneOf('credit','bank'),method:oneOf('hard','soft','unknown'),
    bureau:oneOf(...bureaus.credit,...bureaus.bank,'其他','待核实')},required:['date','name','kind']},
  cardHistory:{fields:{date:actual,kind:oneOf('apply','approve','decline','open','close','replace',...amountKinds,...conversions),
    product:label,amount:(v:unknown)=>typeof v==='number'&&v>=0&&v<=999999999&&Math.abs(v*100-Math.round(v*100))<1e-6,
    cardId:(v:unknown)=>typeof v==='string'&&/^[\w:.-]{1,180}$/.test(v)},required:['date','kind','cardId']},
}
export function plannerSchema(module:Module,action:string) {
  const {fields,required}=modules[module]
  if(action==='create')return {fields:{...base,...fields},required:['ownerConfirmed',...required]}
  if(action==='update')return {fields:{...base,...fields,expectedDate:day},
    required:['ownerConfirmed','expectedDate',...(module==='cardHistory'?['cardId','kind']:[])]}
}
const same=(a:string,b:string)=>a.normalize('NFKC').toLowerCase().replace(/\s/g,'')===b.normalize('NFKC').toLowerCase().replace(/\s/g,'')
// The timeline also shows filed plans. Do not insert a second copy under
// the linked credit card when the same application is already visible.
function overlaps(plan:Plan,card:PlannerCard,event:CardEvent) {
  if(!plan.status||plan.status==='plan'||![card.name,card.product].some(n=>same(n,plan.name)))return false
  return event.kind==='apply'&&event.date===plan.date||
    ['approve','decline'].includes(event.kind)&&event.date===plan.resultDate
}
function unique<T extends {id:string}>(items:T[],next:T,duplicate:(row:T)=>boolean){
  if(items.some(row=>row.id!==next.id&&duplicate(row)))throw Error('已有相同记录，请先查询原记录并核对。')
  return items.some(row=>row.id===next.id)?items.map(row=>row.id===next.id?next:row):[...items,next]
}

// One planner record per confirmed batch. Never store the assistant prompt, restore a private
// note from a projection, or create an account, payment or rewards transaction from a history.
export function updatePlanner(user:User,module:Module,action:string,id:string,data:Row,digest:string) {
  const today=localDateKey(),bucket=user.financeModules?.planner
  const book=plannerBook(bucket?.data)
  const view=(key:string):Row|undefined=>{
    const matches=financeViewRows(user,module,()=>[],today).filter(row=>row.id===key)
    if(matches.length>1)throw Error('记录编号有冲突，请先核对。')
    return matches[0]
  }
  const creating=action==='create'
  // Deterministic across preview, commit and replay. Arbitrary batch IDs never become public IDs.
  const uuid=digest.slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5')
  const key=creating?(module==='cardHistory'?data.cardId+':':module==='cardPlans'?'plan-':'inquiry-')+uuid:id
  const before=view(key)
  if(creating?!!before:!before||before.date!==data.expectedDate)throw Error('记录已变化或不存在，请重新查询。')
  const {expectedDate,ownerConfirmed,cardId,...patch}=data
  let next={...book}
  if(module==='cardPlans'){
    const old=book.plans.find(row=>row.id===key)
    const p={id:key,note:'',status:'plan',...old,...patch} as Plan
    if(p.status!=='plan'&&p.date>today)throw Error('实际申请不能晚于今天，未来日期请登记为计划。')
    if(old&&(!old.status||old.status==='plan')&&p.status!=='plan'&&!patch.date)
      throw Error('请提供实际申请日期，不能用计划日期代替。')
    if(p.status!=='approved'&&p.status!=='declined'){
      if(patch.resultDate)throw Error('尚无审批结果，不能填写结果日期。')
      p.resultDate=''
    }else if(p.resultDate&&p.resultDate<p.date)throw Error('结果日不能早于申请日。')
    next.plans=unique(book.plans,p,row=>row.date===p.date&&same(row.name,p.name))
    if(plannerCards(user,book).some(card=>card.history.some(event=>overlaps(p,card,event))))
      throw Error('信用卡历史中已有该申请，请先核对。')
  }else if(module==='cardInquiries'){
    const old=book.inquiries.find(row=>row.id===key)
    const q={id:key,note:'',method:'unknown',bureau:'待核实',...old,...patch} as Inquiry
    if(q.kind==='bank'&&q.method!=='unknown')throw Error('银行查询不登记信用查询方式。')
    if(![...bureaus[q.kind],'待核实','其他'].includes(q.bureau))throw Error('查询机构与查询类型不符。')
    next.inquiries=unique(book.inquiries,q,row=>row.date===q.date&&row.kind===q.kind&&same(row.name,q.name)&&
      (q.bureau===row.bureau||[q.bureau,row.bureau].includes('待核实')))
  }else{
    const cards=plannerCards(user,book).filter(c=>c.id===cardId&&!c.archived)
    if(cards.length!==1||(!creating&&before?.cardId!==cardId))throw Error('请从申请资格中选择同一张未归档的信用卡。')
    const card=cards[0]
    const old=card.history.find(row=>cardId+':'+row.id===key)
    if(!creating&&old?.kind!==patch.kind)throw Error('历史事件类型不匹配，请核对原记录。')
    const event={id:uuid,note:'',...old,...patch} as CardEvent
    if(book.plans.some(p=>overlaps(p,card,event)))throw Error('申请记录中已有该事件，请先核对。')
    if(conversions.includes(event.kind)!==!!event.product)throw Error('仅转换、升降级时需要填写变更后的产品。')
    if(!amountKinds.includes(event.kind)&&event.amount!=null)throw Error('此类卡片历史不支持金额。')
    const history=unique(card.history,event,row=>row.date===event.date&&row.kind===event.kind)
    const result=derive(card,history),warning=historyWarning(result)
    if(warning)throw Error(warning)
    next=saveFile(book,card,result,uuid)
    applyPlannerOpenDates(user,book,next)
  }
  user.financeModules={...user.financeModules,planner:{revision:(bucket?.revision??0)+1,data:next}}
  const after=view(key)
  if(!after||after.name==='已隐藏'||after.product==='已隐藏'||after.bank==='已隐藏'||
    Object.entries(patch).some(([k,v])=>after[k]!==v))throw Error('无法完整核对变更，请在申请规划中检查。')
  if(!creating&&Object.keys(patch).every(k=>before?.[k]===after[k]))throw Error('没有需要修改的内容。')
  return {module,action,id:key,label:plannerLabels[module]+' · '+after.name,before,after}
}
