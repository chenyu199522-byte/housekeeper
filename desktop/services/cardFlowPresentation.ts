import type {FinanceAssetAccount} from '../types';
import {accountCardDisplayName,cardDisplayName} from './cardDisplayName';
import type {FlowNode} from './cardFlowModel';

/** Short labels for the card workspace. Imported account names and historical records retain their original spelling. */
export function flowDisplayName(name: string): string {
  const value = name.trim();
  if (/^x\s*(?:money|钱包)$/i.test(value)) return 'XMoney';
  if (/^(?:walmart\s*(?:money\s*)?card|wmc|沃尔玛借记卡)$/i.test(value)) return 'Walmart Card';
  if (/^chase$/i.test(value)) return '大通';
  if (/^citi(?:bank)?$/i.test(value)) return '花旗';
  if (/^u\.?\s*s\.?\s*bank$/i.test(value)) return 'US BANK';
  return name;
}

/** Use only the already resolved product. An issuer and mask cannot identify a card product. */
export function walletDisplayName(node: Pick<FlowNode,'name'|'cardType'|'accountId'>, product?: string, manualLast4?: string): string {
  const name=cardDisplayName(node.name);
  const label=product==='sapphire' && node.accountId && node.cardType==='信用卡' && /^Chase [·-] CREDIT CARD$/i.test(name)
    ? 'Chase Sapphire Preferred' : flowDisplayName(name);
  return manualLast4 && /^\d{4}$/.test(manualLast4) ? label+' · '+manualLast4 : label;
}

/** Keep similarly named cards distinguishable in selectors without disclosing any bank digits. */
export function accountLabels(accounts:readonly Pick<FinanceAssetAccount,'id'|'name'|'bankSnapshots'>[]=[]):Map<string,string> {
  const counts=new Map<string,number>();
  const labels=new Map<string,string>();
  for(const account of accounts){
    const name=accountCardDisplayName(account);
    labels.set(account.id,name);
    counts.set(name,(counts.get(name)??0)+1);
  }
  const used=new Map<string,number>();
  for(const [id,name] of labels){
    if(counts.get(name)===1)continue;
    const ordinal=(used.get(name)??0)+1;
    used.set(name,ordinal);
    labels.set(id,name+' · 账户 '+ordinal);
  }
  return labels;
}
