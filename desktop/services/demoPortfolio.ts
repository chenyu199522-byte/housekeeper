import type {Transaction, User} from '../types'
import type {RewardState} from './bank-rewards/types'
import {defaults, type PlannerBook} from './cardPlanner'
import {profileNodeId} from './cardFlowModel'
import {editMember} from './pointsCenter'
import {blankMeta, yearRows} from './taxAnnual'
import {projectIncome, type TaxState} from './taxIncome'
import {driverJob, initialWork, workRows, type WorkState} from './workIncome'
import {workLinkIssue} from './workIncomeIntegrity'

type Day = (offset:number) => string

// The demo renderer imports this module only while seeding its fresh in-memory profile.
// All helpers operate on that object. None uses the live profile, APIs, or write queues.
function workExamples(day:Day, wage:Transaction):WorkState {
  const state = initialWork()
  state.jobs = [
    driverJob(),
    {id:'demo-salary',kind:'salary',name:'松林书店',config:{basis:'月薪',salary:'1500',cycle:'每月两次',payday:'15',hours:'20',leave:'8'}},
    {id:'demo-hourly',kind:'hourly',name:'展馆值班',config:{rate:'24',factor:'1.5',cycle:'每周'}},
    {id:'demo-studio',kind:'studio',name:'摄影工作室',config:{mode:'按项目'}},
    {id:'demo-business',kind:'business',name:'海风文创',config:{}},
    {id:'demo-sales',kind:'sales',name:'画廊销售',config:{base:'0',goal:'2500',cycle:'每月',basis:'已回款金额',percent:'12'}},
    {id:'demo-custom',kind:'custom',name:'摄影教学',config:{fields:'人数,学费,场地费',formula:'人数 × 学费 − 场地费'}},
  ]
  state.entries = [
    {id:'demo-work-pay',jobId:'demo-salary',title:'摄影兼职工资',date:wage.date,
      values:{gross:'750',tax:'125',deduction:'25',paid:'已到账'}},
    {id:'demo-work-hour',jobId:'demo-hourly',title:'摄影展 · 夜班',date:day(0),
      values:{start:'19:30',end:'00:30',break:'30',extra:'1',rate:'24',factor:'1.5',paid:'待收款'}},
    {id:'demo-work-project',jobId:'demo-studio',title:'海岸系列 · 展览照片',date:day(0),
      values:{client:'海风画廊',mode:'按项目',price:'950',deposit:'300',cost:'85',stage:'已交付',deadline:day(6)}},
    {id:'demo-work-stock',jobId:'demo-business',title:'海风市集 · 风景明信片 · 买入',date:day(-4),
      values:{kind:'买入',store:'海风市集',product:'风景明信片',quantity:'100',price:'0.75',fee:'5'}},
    {id:'demo-work-sale',jobId:'demo-business',title:'海风市集 · 风景明信片 · 卖出',date:day(0),
      values:{kind:'卖出',store:'海风市集',product:'风景明信片',lot:'demo-work-stock',quantity:'36',price:'3',fee:'2'}},
    {id:'demo-work-order',jobId:'demo-sales',title:'摄影装饰画',date:day(0),
      values:{kind:'订单',client:'云杉客栈',amount:'1380',percent:'12',stage:'已回款',paid:'待收款'}},
    {id:'demo-work-class',jobId:'demo-custom',title:'手机摄影体验课',date:day(0),
      values:{v0:'8',v1:'35',v2:'70',paid:'待收款'}},
  ]
  // Link the existing $600 receipt. Do not post a second salary or copy any driver records.
  state.links = [{id:wage.id,entryId:'demo-work-pay',type:'income',cents:60000,
    postedAccount:wage.assetAccountId,postedDate:wage.date}]
  workRows(state)
  const issue = workLinkIssue(state.links[0], wage)
  if (issue) throw Error(issue)
  return state
}

function applications(day:Day):PlannerBook {
  const rule = (index:number, months:number) => ({
    ...defaults(index), months, source:'示例规则，仅用于演示', verified:day(-1),
  })
  const cards = [
    ['demo-gold','American Express Gold',-135],
    ['demo-travel','Chase Sapphire Preferred',-216],
    ['demo-preview-apple','Apple Card',-56],
  ] as const
  const profiles:PlannerBook['profiles'] = cards.map(([id,name,opened]) => ({
    id, nodeId:profileNodeId(id), name, originalProduct:name,
    history:[
      {id:id+'-apply',kind:'apply',date:day(opened-5),note:'线上申请（模拟）'},
      {id:id+'-approve',kind:'approve',date:day(opened-2),note:'审批通过'},
      {id:id+'-open',kind:'open',date:day(opened),note:'收到卡片并激活'},
    ],
    rules:[rule(0,12), {...rule(1,24),start:'open'}],
  }))
  // A historical card has no active asset, account balance or rewards ledger.
  profiles.push({
    id:'demo-retired',nodeId:'demo-retired',name:'海岬旅行卡',originalProduct:'海岬旅行卡',
    history:[
      {id:'demo-retired-open',kind:'open',date:day(-800),note:'旧卡（示例）'},
      {id:'demo-retired-bonus',kind:'bonus',date:day(-708),note:'开卡奖励已收到'},
      {id:'demo-retired-up',kind:'upgrade',date:day(-420),product:'海岬旅行金卡',note:'升级'},
      {id:'demo-retired-down',kind:'downgrade',date:day(-240),product:'海岬旅行卡',note:'降级'},
      {id:'demo-retired-close',kind:'close',date:day(-135),note:'已结清并关卡'},
    ],
    rules:[rule(0,12),rule(1,24)],
  })
  return {
    profiles,skip524:[],
    plans:[
      {id:'demo-plan-travel',name:'海岬旅行卡',bank:'海岬银行',date:day(42),status:'plan',note:'核对奖励资格后再申请（示例）'},
      {id:'demo-plan-dining',name:'花园餐饮卡',bank:'林间银行',date:day(-3),status:'pending',note:'等待审核（示例）'},
    ],
    inquiries:[
      {id:'demo-ask-credit',kind:'credit',name:'林间银行',bureau:'Experian',method:'hard',date:day(-3),note:'花园餐饮卡（示例）'},
      {id:'demo-ask-bank',kind:'bank',name:'青禾银行',bureau:'ChexSystems',method:'soft',date:day(-18),note:'开户查询（示例）'},
    ],
  }
}

export function enrichPortfolio(user:User, transactions:Transaction[], rewards:RewardState, day:Day) {
  const wage = transactions.find(t=>t.id==='demo-wages' && t.userId===user.id)
  if(!wage) throw Error('演示资料缺少工资记录')
  user.workIncome=workExamples(day,wage)
  if(user.financeAccounts?.length!==13)return
  const book=user.rewardAssets!
  editMember(book,'program:demo-hotel',{code:'hyatt',name:'World of Hyatt',group:'hotel',unit:'积分',
    tier:'探索者',last4:'HW36',points:36500,expires:day(52)},day(0),true)
  editMember(book,'program:demo-air',{code:'united',name:'MileagePlus',group:'air',unit:'里程',
    last4:'UA26',points:25750},day(0),true)

  // Reconcile documents against the very same projected sources used by the tax center.
  // No hand-entered annual amount and no duplicate income transaction.
  const year=day(0).slice(0,4)
  const {income}=projectIncome(user,transactions,rewards,year+'-01-01',day(0))
  const taxes:TaxState['taxes']=yearRows(income,[],year)
    .filter(row=>row.kind==='工资'||row.kind==='利息'||row.kind==='银行奖励')
    .map(row=>({...blankMeta(row.kind,year,row.name),id:row.id,basis:row.signature,linked:true,
      status:row.kind==='银行奖励'?'未收到':'已收到',note:'模拟税表，按已记录的收入汇总'}))
  user.financeModules={
    ...user.financeModules,
    planner:{revision:1,data:applications(day)},
    tax:{revision:1,data:{taxes,matches:{}} satisfies TaxState},
  }
}
