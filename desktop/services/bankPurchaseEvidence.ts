import type {FinanceRecurring,User} from '../types';
import {financeCategory,matchesOriginalTransaction,type SourceTransaction} from './bankSourceAdapter';
import {PERSONAL_PROJECT} from './financeCategories';

const dining = new Set([
  'dining_drinks_restaurants','dining_drinks_fast_food','dining_drinks_delivery',
  'food_and_drink_restaurants','food_and_drink_fast_food','food_and_drink_delivery',
]);
const confidence = new Set(['MEDIUM','HIGH','VERY_HIGH']);
const autoServices = 'transportation_auto_services';
const wash = /\b(?:car|auto)[\s-]*wash\b|洗车/i;
const exclusions = ['transfer_transaction_id','transfer_to_account_id','transfer_counterparty_entity_id',
  'reversal_of_transaction_id','refund_of_transaction_id','original_transaction_id'];

export function nonPurchase(s:SourceTransaction) {
  return exclusions.some(k=>!!s.raw[k]) ||
    /credit.card.payment|card repayment|balance transfer|cash advance|gift card|reload|\brefund\b|\breversal\b/i.test(String(s.raw.name || ''));
}

function purchaseType(s:SourceTransaction) {
  if (s.kind!=='expense'||s.direction!=='outflow'||typeof s.raw.merchant_name!=='string'||!s.raw.merchant_name.trim()||nonPurchase(s)||
      !confidence.has(String(financeCategory(s.raw,'confidence_level')).toUpperCase())) return;
  if (dining.has(s.category)) return 'dining';
  if (s.category===autoServices) return wash.test(String(s.raw.name)+' '+String(s.raw.merchant_name))?'wash':'vehicle';
}

/** Same categories for temporary display and a verified bank transition. An
 * ambiguous vehicle service never implies charging, insurance or a plan. */
export function purchaseCategory(user:User,s:SourceTransaction,hold?:SourceTransaction) {
  const type=purchaseType(s);
  if(!type)return;
  const prior=hold&&purchaseType(hold);
  if(hold && (!prior || (type==='dining')!==(prior==='dining')))return;
  const names=type==='dining'?['餐饮','dining']:type==='wash'||prior==='wash'?['洗车','car wash']:['车辆服务','auto services'];
  const definitions=user.financeCategoryDefinitions||[];
  const labels=definitions.filter(c=>names.includes(c.name.trim().toLowerCase()));
  // New profiles have the built-in Food category but no separate Dining category.
  // Never bypass a renamed, disabled or ambiguous category chosen by the owner.
  const categories=type==='dining'&&!labels.length
    ? definitions.filter(c=>c.system&&c.active&&c.id==='food'&&['食品及杂货','Food & Groceries'].includes(c.name))
    : labels.filter(c=>c.active);
  const personal=user.financeProjects?.filter(p=>p.active&&(p.role==='personal'||p.id===PERSONAL_PROJECT));
  if(categories?.length===1 && personal?.length===1)return {category:categories[0].id,projectId:personal[0].id};
}

export function verifiedPostedPurchase(user:User,s:SourceTransaction,hold:SourceTransaction) {
  if(s.pending||!s.postedDate||!hold.pending||hold.accountId!==s.accountId||
      (s.pendingId??s.id)!==hold.id||!matchesOriginalTransaction(s)||!matchesOriginalTransaction(hold))return;
  const sameMerchant=s.raw.merchant_name===hold.raw.merchant_name;
  // A bank may replace the merchant descriptor when settling. In that case
  // require the same authorization day and amount, in addition to both IDs.
  if(!sameMerchant && (s.cents!==hold.cents||s.date!==hold.date))return;
  return purchaseCategory(user,s,hold);
}

export function overlapsPlan(plans:readonly FinanceRecurring[],userId:string,accountId:string,s:SourceTransaction,
    rule:{category:string;projectId:string}) {
  return plans.some(p=>p.userId===userId&&p.type==='expense'&&
    (!p.paymentAccountId||p.paymentAccountId===accountId)&&(p.startDate||p.nextDate||'')<=s.date&&
    p.category===rule.category&&((p.projectId||PERSONAL_PROJECT)===rule.projectId||
      // A work plan can cover the same vehicle service even though a bank
      // has no project metadata. A matching amount alone is never enough.
      (s.category===autoServices&&p.paymentAccountId===accountId&&Math.round(p.amount*100)===s.cents)));
}
