import type {Transaction,User} from '../types';
import {normalizeFinanceCatalog} from './financeCategories';
import {usdTransactionAmount} from './ub-ledger/financeSync';

const descriptors={
  maintenance_records:{category:'maintenance',day:'date',evidence:['odometer','notes']},
  tire_records:{category:'tires',day:'installDate',evidence:['quantity','brand','model','notes']},
  insurance_records:{category:'insurance',day:'paymentDate',evidence:['startDate','endDate','company','notes']},
  registration_records:{category:'registration',day:'paymentDate',evidence:['startDate','endDate','notes']},
  healthcare_subsidies:{category:'healthcare-subsidy',day:'receivedDate',evidence:['year','quarter','notes']},
} as const;
export const isOperatingCostTable=(table:string):table is keyof typeof descriptors=>Object.hasOwn(descriptors,table);

export function operatingCostRows(table:keyof typeof descriptors,user:User,transactions:Transaction[]) {
  const projectId=normalizeFinanceCatalog(user).uberProjectId, spec=descriptors[table];
  const subsidy=table==='healthcare_subsidies';
  return transactions.filter(t=>t.userId===user.id && t.projectId===projectId &&
    (subsidy ? t.type==='income'&&t.businessType==='healthcare_subsidy' : t.type==='expense'&&t.category===spec.category)).map(t=>{
    const details=t.sourceDetails as {table?:string;record?:Record<string,unknown>}|undefined;
    const raw=t.sourceType==='uber_import'&&details?.table===table?details.record:undefined;
    const evidence=Object.fromEntries(spec.evidence.filter(k=>raw?.[k]!==undefined).map(k=>[k,raw[k]]));
    const amount=usdTransactionAmount(t,user),date=t.date.slice(0,10);
    return {...evidence,id:t.id,transactionId:t.id,projectId:t.projectId,type:t.type,category:t.category,vehicleId:t.vehicleId,
      platform:t.platform,assetAccountId:t.assetAccountId,sourceType:t.sourceType||'manual',businessType:t.businessType,
      description:t.description,date,[spec.day]:date,amount,amountUsd:amount,ledgerAmount:t.amount,ledgerCurrency:user.currency||'USD',
      ...(table==='insurance_records'?{paymentAmount:amount}:{})};
  });
}
