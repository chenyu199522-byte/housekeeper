import { workPlatformLabel } from "./ub-ledger/types";
import type { AssistantEntryReceipt } from './assistantEntry';
import type { NavigationRequest } from './navigation';
import type { FinanceAssetAccount } from '../types';
import { searchPlainText } from './globalSearch';
import { describeTimerStep } from './assistantTimeUsage';

export interface AssistantReceiptItem {
  id: string;
  label: string;
  action: '新增' | '修改' | '移除';
  title: string;
  detail: string;
  target?: NavigationRequest;
}
type Row = Record<string, any>;
const labels: Record<string,string> = {todos:'看板便签',checklists:'清单',events:'日程',journal:'日记',books:'书架',archives:'档案',habits:'习惯',transactions:'财务记录',financeRecurring:'长期订阅',financeBudgets:'预算',financeGoals:'目标',financeDebts:'债务',financeAccounts:'资产卡片',financeReminders:'提醒事项',financeCategoryDefinitions:'财务类别',financeProjects:'财务项目',dailyRecords:'工作收入',offers:'奖励活动',accounts:'奖励账户',ddEvents:'DD 记录',entries:'活动明细'};
Object.assign(labels, {countdowns:'倒计时', flowNodes:'卡片节点', flowRecords:'卡片流水', financeAccountTransfers:'账户转账', weeklyCardIncome:'本周入卡'});
function targetFor(collection:string, row:Row, state?:Row):NavigationRequest|undefined {
  const id=String(row.id);
  switch(collection) {
    case 'todos':return {page:'todo',recordId:id};
    case 'checklists':return {page:'todo',checklistId:id};
    case 'countdowns':return {page:'todo',countdownId:id};
    case 'events':return {page:'agenda',recordId:id};
    case 'journal':return {page:'journal',recordId:id};
    case 'books':return {page:'bookshelf',recordId:id};
    case 'archives':return {page:'archives',recordId:id};
    case 'financeReminders':return {page:'todo',reminderId:id};
    case 'habits':return {page:'habits',recordId:id};
    case 'transactions':return {page:'finance',transactionId:id};
    case 'financeRecurring':return {page:'finance',recurringId:id};
    case 'financeBudgets':return {page:'finance',budgetId:id};
    case 'financeGoals':return {page:'finance',goalId:id};
    case 'financeAccounts':return {page:'finance',assetAccountId:id};
    case 'dailyRecords':return {page:'ubLedger',dailyId:Number(row.id)};
    case 'offers':return {page:'finance',rewardOfferId:id};
    case 'accounts':return {page:'finance',rewardOfferId:row.offerId,rewardAccountId:id};
    case 'ddEvents': {
      const account=state?.accounts?.find((item:Row)=>item.id===row.accountId);
      return account ? {page:'finance',rewardOfferId:account.offerId,rewardAccountId:account.id}:undefined;
    }
    case 'entries':return {page:'finance',rewardOfferId:row.offerId};
  }
}
/** Read the durable receipt, including derived ledger rows; never reapply its payload. */
export function assistantReceiptItems(receipt:AssistantEntryReceipt|null, currency='USD', accounts:readonly Pick<FinanceAssetAccount,'id'|'name'>[]=[]):AssistantReceiptItem[] {
  if (!receipt || receipt.undoneAt) return [];
  const result:AssistantReceiptItem[]=[];
  for(const [index,step] of (receipt.timeUsage || []).entries()) {
    const phaseLabel={ready:'已起床或待出门',working:'工作中',home:'在家',sleeping:'睡眠中'};
    result.push({id:`timeUsage:${step.record.id}:${index}`,label:'时间使用',action:['update','rescheduleArrival','cancelArrival'].includes(step.action)?'修改':'新增',
      title:describeTimerStep(step),detail:phaseLabel[step.phase]});
  }
  const accountNames=new Map(accounts.map(a=>[a.id,a.name]));
  for(const item of receipt.targets||[]) {
    if(item.module==='flowNodes'&&item.offerUse){
      const name=item.id.startsWith('account:')?accountNames.get(item.id.slice('account:'.length)):undefined;
      const {usedOn,spendCents,factOnly,reviewReason}=item.offerUse;
      result.push({id:'walletCards:'+item.id,label:'专属优惠',action:'修改',title:name||'卡片优惠',
        detail:[usedOn,'本人确认已用',spendCents===undefined?'':'消费 $'+(spendCents/100).toFixed(2),
          factOnly?reviewReason:'','未确认到账'].filter(Boolean).join(' · ')});
      continue;
    }
    if(item.module==='flowNodes'&&item.offerReview) {
      const name=item.id.startsWith('account:')?accountNames.get(item.id.slice('account:'.length)):undefined;
      result.push({id:'walletCards:'+item.id,label:'专属优惠',action:'修改',title:name||'卡片优惠',
        detail:'核对 '+item.offerReview.reviewed+' 项，更新 '+item.offerReview.changed+' 项译文或渠道'});
      continue;
    }
    if(item.module==='flowNodes'&&item.wallet&&item.action!=='create') {
      const w=item.wallet;
      const name=item.id.startsWith('account:')?accountNames.get(item.id.slice('account:'.length)):undefined;
      const status=w.amountCents!==undefined?'USD '+(w.amountCents/100).toFixed(2):
        w.used!==undefined?(w.used?'已使用':'未使用'):w.benefitId?'已清空':w.opened;
      result.push({id:'walletCards:'+item.id,label:w.benefitId?'卡片权益':'卡片资料',action:'修改',
        title:[name||item.id,w.title||w.product].filter(Boolean).join(' · '),
        detail:[w.date,status,item.unchanged?'未变更':w.evidence==='bank'?'银行入账核验':'本人确认'].filter(Boolean).join(' · ')});
      continue;
    }
    if(item.module!=='flowNodes'||item.action!=='setLibraryArchived'||typeof item.libraryArchived!=='boolean') continue;
    const name=item.id.startsWith('account:')?accountNames.get(item.id.slice('account:'.length)):undefined;
    const status=item.libraryArchived ? '卡片已归档' : '卡片已恢复到卡夹';
    result.push({id:'walletCards:'+item.id,label:'我的卡夹',action:'修改',title:name||item.id,
      detail:item.unchanged?'卡夹状态未变':status});
  }
  const add=(collection:string,before:Row|null,after:Row|null,state?:Row)=>{
    const row=after||before;
    if(!row || !labels[collection])return;
    const movement = collection==='flowRecords'
      ? [row.fromName, row.merchantId && row.merchantId!==row.to && row.merchantName, row.toName].filter(Boolean).join(' → ') : '';
    const transfer=collection==='financeAccountTransfers' ? [row.fromAccountId,row.toAccountId].map(id=>accountNames.get(id)||id).join(' → ') : '';
    const work = ['dailyRecords','weeklyCardIncome'].includes(collection) && row.platform ? workPlatformLabel(row.platform) + ' '+labels[collection] : '';
    const title=String(transfer||movement||work||row.title||row.name||row.text||row.description||row.productName||row.bankName||
      (collection==='journal'?searchPlainText(row.content||'').slice(0,80):'')||row.date||row.category||labels[collection]);
    const amount=collection==='dailyRecords'?row.totalIncome:typeof row.amountCents==='number'?row.amountCents/100:row.amount;
    const rewardAccount=collection==='ddEvents'?state?.accounts?.find((item:Row)=>item.id===row.accountId):undefined;
    const rewardOffer=state?.offers?.find((item:Row)=>item.id===(rewardAccount?.offerId||row.offerId));
    const money=typeof amount==='number'&&Number.isFinite(amount)?`${['dailyRecords','weeklyCardIncome'].includes(collection)?'USD':row.currency||rewardOffer?.currency||currency} ${amount.toFixed(2)}`:'';
    const status = collection==='flowRecords' ? row.arrivedDate ? row.arrivedDate+' 到账' : row.status==='in-transit' ? '在途' : '' : '';
    const counts = collection==='dailyRecords' ? [
      Number.isSafeInteger(row.tripCount) ? row.tripCount+' 单' : '',
      Number.isSafeInteger(row.points) ? row.points+' 积分' : '',
    ] : [];
    result.push({id:`${collection}:${row.id}`,label:labels[collection],action:after?(before?'修改':'新增'):'移除',title,
      detail:[row.date||row.nextDate||row.start||'',row.time,money,...counts,status].filter(Boolean).join(' · '),target:after?targetFor(collection,row,state):undefined});
  };
  const nestedFields:Record<string, Record<string,string>> = {
    ubLedger: {dailyRecords:'daily',weeklyCardIncome:'weeklyCardIncome'}, bankRewards:{offers:'offers',accounts:'accounts',ddEvents:'ddEvents',entries:'entries'},
    countdowns:{countdowns:'items'}, cardFlow:{flowNodes:'nodes',flowRecords:'records'},
  };
  for(const change of receipt.changes||[]) {
    if(nestedFields[change.collection]) {
      for(const [collection,field] of Object.entries(nestedFields[change.collection])) {
        const index=(state:Row|null)=>new Map<string,Row>((state?.[field]??state?.[collection]??[]).map((row:Row)=>[String(row.id),row]));
        const before=index(change.before),after=index(change.after);
        for(const id of new Set([...before.keys(),...after.keys()])) {
          if(JSON.stringify(before.get(id))!==JSON.stringify(after.get(id))) add(collection,before.get(id)||null,after.get(id)||null,change.after||undefined);
        }
      }
    } else add(change.collection,change.before,change.after);
  }
  return result;
}
