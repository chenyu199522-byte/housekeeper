import type {Transaction, User} from '../types';
import {paymentTarget, paymentView} from './assistantExpensePayment';
import {isInstantPayoutFeeCategory} from './financeCategories';

export function migratedCorrectionTarget(rows: Transaction[], user: User, id: string) {
  // Verify the original migration identity, owner and absence of bank allocations.
  const row = paymentTarget(rows,user,id);
  if (row.sourceType !== 'uber_import' || row.ubDailyExpense)
    throw new Error('请选择原迁移运营费用。');
  return row;
}

export function correctMigratedExpense(row: Transaction, user: User, data: Record<string, unknown>): Transaction {
  if (data.ownerConfirmed !== true || data.expectedCategory !== row.category ||
      data.expectedDate !== row.date.slice(0,10) || data.expectedAmountCents !== Math.round(row.amount*100))
    throw new Error('请核对原交易的类别、日期和账本金额，并由本人确认。');
  const table = row.sourceDetails?.table;
  const toll = table === 'daily-toll' && row.category === 'toll';
  const maintenance = table === 'maintenance_records' && row.category === 'maintenance';
  if ((!toll && !maintenance) || row.migratedExpenseCorrection)
    throw new Error('仅支持将原迁移路桥费更正为平台即时提现手续费，或将原迁移保养费更正为洗车。');
  const matches = (user.financeCategoryDefinitions || []).filter(c=>c.id===data.category);
  const target = matches.length===1 && matches[0].active ? matches[0] : undefined;
  if (toll && (!target || target.system || !isInstantPayoutFeeCategory(target.name)))
    throw new Error('请选择已启用的专用即时提现手续费类别 ID；缺少时可经本人确认，用 categories/create 建立“平台即时提现手续费”，再查询 categories。');
  if (maintenance && target?.id!=='car-wash')
    throw new Error('请选择已启用的洗车类别 ID，可查询 categories 中的 car-wash。');
  const displayName = typeof data.displayName==='string' ? data.displayName.trim() : undefined;
  return {...row,category:target!.id,...(displayName && {description:displayName}),
    migratedExpenseCorrection:displayName?'category-and-name':'category'};
}

export function correctionView(row: Transaction) {
  return {...paymentView(row),displayName:row.description};
}

export interface ExpenseCorrectionEvidence {
  id:string; sourceId:string; date:string; amountCents:number;
  previousCategory:string; correctedCategory:string; previousDisplayName:string; correctedDisplayName:string;
  beforeHash:string; afterHash:string;
}

// Re-reading the same migration refreshes its bookkeeping timestamp. Keep that timestamp on undo.
const correctionSnapshot = ({updatedAt:_, ...data}:Transaction) => data;

export async function correctionEvidence(before:Transaction,after:Transaction,digest:(v:unknown)=>Promise<string>): Promise<ExpenseCorrectionEvidence> {
  const {id,sourceId,date}=before;
  const expected={...before,category:after.category,description:after.description,migratedExpenseCorrection:after.migratedExpenseCorrection};
  if (!sourceId || !after.migratedExpenseCorrection || await digest(expected)!==await digest(after))
    throw new Error('分类更正包含非预期的交易字段变更。');
  return {id,sourceId,date,amountCents:Math.round(before.amount*100),previousCategory:before.category,
    correctedCategory:after.category,previousDisplayName:before.description,correctedDisplayName:after.description,
    beforeHash:await digest(correctionSnapshot(before)),afterHash:await digest(correctionSnapshot(after))};
}

export async function undoCorrection(current:Transaction,proof:ExpenseCorrectionEvidence,digest:(v:unknown)=>Promise<string>) {
  if (await digest(correctionSnapshot(current))!==proof.afterHash) throw new Error('原迁移费用在更正后已变化，不能覆盖后续修改。');
  const {migratedExpenseCorrection:_,...prior}=current;
  const previous={...prior,category:proof.previousCategory,description:proof.previousDisplayName};
  if (await digest(correctionSnapshot(previous))!==proof.beforeHash) throw new Error('原费用快照校验失败，不能撤回。');
  return previous;
}
