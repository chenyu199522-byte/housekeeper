import type { RewardTask, TaskKind, RewardOffer } from "../../services/bank-rewards/types";
import { taskView } from "../../services/bank-rewards/tasks";
import { daysBetween } from "../../services/bank-rewards/logic";

export const language = (en?: boolean) => (zh: string, english: string) => en ? english : zh;
export const kinds: TaskKind[] = ["subscription", "cashback", "resale", "referral", "other"];
export const taskKindLabel=(kind:TaskKind,en=false)=>{
  const t=language(en);
  return {subscription:t('订阅奖励','Subscription'),cashback:t('购物返现','Cash back'),referral:t('推荐奖励','Referral'),resale:t('礼品卡转售','Gift card sale'),other:t('其他','Other')}[kind];
};
export type TaskMoney = (amount:number,signed?:boolean)=>string;
export const shortDate=(s?:string)=>s?.replaceAll('-', '/') || "—";
export function settlement(offer:RewardOffer, en:boolean) {
  const t=language(en);
  return offer.settlementMode==='quarterly'?t('季度合并结算','Quarterly payout'):t('逐笔结算','Individual payouts');
}

export function taskSummary(task:RewardTask,today:string,en=false){
  const t=language(en);
  const v=taskView(task,today);
  const active=task.status==='active'&&!v.received;
  const trial=active&&!v.awaitingPayment&&task.kind==='subscription'&&!!task.costDate&&task.costDate>=today&&!task.links?.some(l=>l.role==='cost');
  const day=v.received?task.receivedOn:task.payoutDate;
  const remaining=active&&day?daysBetween(today,day):null;
  const overdue=active&&(v.overdue||remaining!=null&&remaining<0);
  const status=v.received?t('已到账','Received'):task.status==='paused'?t('已暂停','Paused'):task.status==='cancelled'?t('已取消','Cancelled')
    :task.status==='completed'?t('已完成','Completed'):overdue?t('待核对','Review due'):v.awaitingPayment?t('待到账','Awaiting payout')
    :trial?t('免费试用中','Free trial'):task.kind==='cashback'?t('返现确认中','Pending cash back'):t('待确认','Pending');
  const tone=v.received?'mint':!active?'muted':overdue?'negative':v.awaitingPayment?'gold':trial?'purple':'blue';
  const countdown=remaining==null?'':remaining===0?t('今天','Today'):remaining>0?t('还有 '+remaining+' 天',remaining+' days left'):t('已过 '+(-remaining)+' 天',(-remaining)+' days past');
  const eta=v.received?t('实际到账','Received'):!v.awaitingPayment&&task.payoutDate?t('达标后预计到账','If qualified'):t('预计到账','Expected payout');
  const stage=v.stage?.title;
  const reminder=stage&&v.date?shortDate(v.date)+(v.endDate&&v.date!==v.endDate?' – '+shortDate(v.endDate):'')+' '+stage:stage;
  return {...v,status,tone,day,countdown,eta,reminder,trial,active,overdue};
}

// A settlement date is required before items can be grouped. Unknown dates and
// separate payouts never join based solely on a matching amount.
export function payoutBatch(tasks:RewardTask[],task:RewardTask,offer:RewardOffer,today:string){
  const account=(r:RewardTask)=>r.payoutAccountId||offer.payoutAccountId;
  if(offer.settlementMode!=='quarterly'||!task.payoutDate||!taskView(task,today).awaitingPayment)return [task];
  return tasks.filter(r=>r.offerId===offer.id&&r.userId===offer.userId&&r.payoutDate===task.payoutDate&&
    account(r)===account(task)&&taskView(r,today).awaitingPayment);
}
