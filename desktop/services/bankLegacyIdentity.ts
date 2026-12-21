import type {StatementLine, Transaction, User} from '../types';
import {sourceKey, type SourceTransaction} from './bankSourceAdapter';

/** Old reviewed imports stored the provider transaction ID without an account namespace.
 * These are candidates only: the caller must verify the separately confirmed binding.
 * Never infer identity from merchant, date, amount, or a local bank name.
 */
export function legacySourceKeys(source:SourceTransaction):string[] {
  return [...new Set([source.id,source.pendingId].filter((id):id is string=>!!id)
    .flatMap(id=>[`provider-unverified:${id}`,sourceKey(source.accountId,id)]))];
}

export function legacyIdentityIndex(user:User,rows:readonly Transaction[], requested?:ReadonlySet<string>) {
  const index=new Map<string,{lines:{row:Transaction;line:StatementLine}[];fingerprints:Set<string>}>();
  const entry=(key:string)=>{
    if(!index.has(key))index.set(key,{lines:[],fingerprints:new Set()});
    return index.get(key)!;
  };
  for(const batch of user.financeStatementImports||[])
    for(const source of batch.sources)
      if(!requested || requested.has(source.key))entry(source.key).fingerprints.add(source.fingerprint);
  for(const row of rows) {
    if(row.userId!==user.id || !row.statementLines)continue;
    for(const line of row.statementLines)
      if(!requested || requested.has(line.key))entry(line.key).lines.push({row,line});
  }
  return (source:SourceTransaction)=>legacySourceKeys(source).filter(key=>index.has(key))
    .map(key=>({key,...index.get(key)!}));
}
