import type { User } from '../types';
import {
  commitBankClassification,
  getBankClassificationSettings,
  previewBankClassification,
  type BankClassificationChange,
} from './bankClassificationAdmin';
import { BANK_CLASSIFICATION_PRESETS, classificationAnchor } from './bankClassificationRules';
import { parseFinancesExport } from './bankSourceAdapter';

interface ClassificationCommand {
  id: string;
  action: 'classification-status' | 'classification-preview' | 'classification-commit';
  payload: {
    userId: string;
    change?: BankClassificationChange;
    raw?: unknown;
    sourceKey?: string;
    expectedRevision?: string;
    planDigest?: string;
  };
}

/** The bank control queue uses the same trial and write transaction as the desktop settings. */
export async function handleBankClassificationControl(user: User, command: ClassificationCommand, digest: string) {
  const payload = command.payload;
  if (payload?.userId !== user.id) throw new Error('银行规则的目标资料与当前资料不一致');
  if (command.action === 'classification-status') {
    const key = payload.sourceKey;
    let inspected;
    if (key !== undefined) {
      if (typeof key !== 'string' || !key) throw new Error('请输入准确的银行来源键');
      const source = payload.raw === undefined
        ? user.bankImport?.records.find(record => record.key === key)?.source
        : parseFinancesExport(payload.raw).transactions.find(row => row.key === key);
      if (!source) throw new Error('在指定资料中找不到该来源键');
      inspected = { sourceAccountId: source.accountId, description: source.description, direction: source.direction,
        pending: source.pending, date: source.date, anchor: classificationAnchor(source),
        name: source.raw.name, merchant_name: source.raw.merchant_name, kind:source.kind };
    }
    return {
      userId: user.id,
      ...getBankClassificationSettings(user),
      presets: BANK_CLASSIFICATION_PRESETS,
      compatibility:{historical:'retain-existing-review',unmatched:'legacy',evidenceFailure:'review',legacyRuleCount:user.bankImport?.rules.length??0},
      merchantExpense:{direction:'outflow',fields:['name','merchant_name'],requires:['category','projectId','example'],
        example:'Use inspected.anchor from a saved posted expense',exact:true},
      bindings: user.bankImport?.bindings ?? [],
      ...(inspected ? { inspected } : {}),
      categories: user.financeCategoryDefinitions?.filter(item => item.active) ?? [],
      projects: user.financeProjects?.filter(item => item.active) ?? [],
      ledgerChanged: false,
    };
  }
  if (!payload.change || !['replace', 'disable', 'rollback'].includes(payload.change.action)) {
    throw new Error('请指定规则变更方式 replace、disable 或 rollback');
  }
  if (command.action === 'classification-preview') {
    return previewBankClassification(user.id, payload.change, payload.raw);
  }
  if (command.action !== 'classification-commit' || !payload.expectedRevision || !payload.planDigest) {
    throw new Error('请先试跑规则，然后提交同一方案及试跑回执中的 revision 和 planDigest');
  }
  return commitBankClassification(user.id, payload.change, payload.expectedRevision, payload.planDigest,
    { id: command.id, digest }, payload.raw);
}
