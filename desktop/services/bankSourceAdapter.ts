import {hasBankTestMarker} from './bankImportSafety';

export interface SourceAccount {
  plaid?: {itemId?:string; institutionId?:string};
  id: string; name: string; institution: string; type: string;
  raw: Record<string, unknown>;
  observedAt?: string;
}
export interface SourceTransaction {
  provider?: 'plaid';
  key: string; accountId: string; id: string; pendingId?: string;
  date: string; postedDate?: string; pending: boolean; cents: number;
  direction: 'inflow' | 'outflow'; description: string; category: string;
  kind: 'expense' | 'income' | 'interest' | 'transfer' | 'settlement' | 'unknown';
  raw: Record<string, unknown>;
}
export interface SourceBatch {
  batchId: string; source: 'finances'|'plaid'; fetchedAt: string;
  coverage: {from:string;to:string;complete:boolean;freshness:string};
  accounts: SourceAccount[]; transactions: SourceTransaction[];
}
const required = (x:any,label:string):string => {if(typeof x!=='string'||!x.trim()||x.length>2000)throw new Error(`${label}缺失或无效`);return x;};
const date=(x:any)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(`${x}T00:00:00Z`))&&new Date(`${x}T00:00:00Z`).toISOString().slice(0,10)===x;
export const validSourceDate=date;
export const sourceKey=(accountId:string,id:string)=>JSON.stringify(['finances',accountId,id]);
/** Convert decimal representation, never floating-point amount*100 rounding. */
export function sourceCents(amount:unknown) {
  if(typeof amount!=='number'||!Number.isFinite(amount))throw new Error('来源金额必须是有限数字');
  const match=String(Math.abs(amount)).match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if(!match)throw new Error('来源金额不是精确到分的金额');
  const cents=BigInt(match[1])*100n+BigInt((match[2]||'').padEnd(2,'0'));
  if(cents>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('来源金额超出安全范围');
  return Number(cents);
}

/** Both Finances projections are supported. Never edit the provider's original record. */
export function financeCategory(raw:Record<string,unknown>,field:'primary'|'detailed'|'confidence_level') {
  const group=raw.personal_finance_category;
  const nested=group && typeof group==='object'?(group as Record<string,unknown>)[field]:undefined;
  const flat=raw['personal_finance_category_'+field];
  if(flat!=null&&nested!=null&&flat!==nested)throw Error('来源分类字段不一致，请核对原始流水');
  const value=flat??nested;
  if(value!=null&&typeof value!=='string')throw Error('无效的来源分类');
  return value as string|undefined;
}
function normalizeTransaction(t:any,accountId:string,id:string,key:string,oldProjection=false):SourceTransaction {
    if(t.iso_currency_code!=='USD')throw new Error('当前自动导入仅接受 USD，其他币种须单独核对');
    const cents=sourceCents(t.amount);
    if(t.normalized_amount!=null&&(sourceCents(t.normalized_amount)!==cents||t.normalized_amount!==-t.amount))throw new Error('来源金额方向矛盾');
    const posted=t.posted_datetime;
    if(posted!=null&&(!date(String(posted).slice(0,10))||(String(posted).length>10&&!Number.isFinite(Date.parse(posted)))))throw new Error('来源入账日期无效');
    const category=(oldProjection?t.personal_finance_category_detailed:financeCategory(t,'detailed'))||'';
    const primary=(oldProjection?t.personal_finance_category_primary:financeCategory(t,'primary'))||'';
    if(!oldProjection)financeCategory(t,'confidence_level');
    const description=String(t.merchant_name||t.name||'未提供说明');
    const settlement=/\b(?:uber|lyft)\b/i.test(String(t.name||'')+' '+description)&&t.amount<0;
    const transfer=primary==='transfers'||!!t.transfer_transaction_id||!!t.transfer_to_account_id;
    const expenseCategories=['dining_drinks','entertainment','financial','gifts_donations','services','shopping','transportation','food_and_drink','general_merchandise','travel','rent_and_utilities','home_improvement','medical','personal_care'];
    const kind:SourceTransaction['kind']=settlement?'settlement':transfer?'transfer':t.amount<0&&category==='income_interest_earned'?'interest':t.amount>0&&expenseCategories.includes(primary)?'expense':t.amount<0&&primary==='income'?'income':'unknown';
    if(t.pending_transaction_id!=null&&typeof t.pending_transaction_id!=='string')throw new Error('待入账前身ID无效');
    return {key,accountId,id,pendingId:t.pending_transaction_id||undefined,date:t.date,postedDate:posted?String(posted).slice(0,10):undefined,
      pending:t.pending,cents,direction:t.amount<0?'inflow':'outflow',description,category,kind,raw:structuredClone(t)};
}

/** Plaid uses uppercase PFC values and the posted transaction's date is its
 * posting day. Never alter the evidence or infer a UTC instant from that day. */
export function normalizePlaidTransaction(t:any):SourceTransaction {
  const account=required(t.account_id,'账户'),id=required(t.transaction_id,'交易编号');
  const primary=financeCategory(t,'primary')?.toLowerCase();
  const detailed=financeCategory(t,'detailed')?.toLowerCase();
  const confidence_level=financeCategory(t,'confidence_level');
  const projection={...t,posted_datetime:t.pending?undefined:t.date,
    personal_finance_category_primary:undefined,personal_finance_category_detailed:undefined,
    personal_finance_category:{primary:primary==='transfer_in'||primary==='transfer_out'?'transfers':primary,
      detailed,confidence_level}};
  const row=normalizeTransaction(projection,account,id,sourceKey(account,id));
  return {...row,provider:'plaid',raw:structuredClone(t)};
}

/** Re-read saved evidence through the same normalizer used by incoming bank files. */
export function normalizedSavedSource(source:SourceTransaction):SourceTransaction|undefined {
  try {
    const raw=source.raw;
    if (!raw || hasBankTestMarker(raw) || !date(raw.date) || typeof raw.pending !== 'boolean' || raw.amount===0) return;
    const account=required(raw.account_id,'账户'), id=required(raw.transaction_id,'交易编号');
    const parsed=source.provider==='plaid'?normalizePlaidTransaction(raw):normalizeTransaction(raw,account,id,sourceKey(account,id));
    const exact=(candidate:SourceTransaction)=>(Object.keys(candidate) as (keyof SourceTransaction)[]).every(k=>k==='raw'||candidate[k]===source[k]);
    if(parsed.id===parsed.pendingId)return;
    if(exact(parsed)||!source.provider&&exact(normalizeTransaction(raw,account,id,sourceKey(account,id),true)))return parsed;
  } catch { return; }
}
export function matchesOriginalTransaction(source:SourceTransaction){
  const normalized=normalizedSavedSource(source);
  return !!normalized && normalized.category===source.category && normalized.kind===source.kind;
}

/** Adapter for the original DOT export supplied on 2026-10-19. No ledger writes. */
export function parseFinancesExport(input:any):SourceBatch {
  if(hasBankTestMarker(input)||input?.scope?.is_sample===true)throw new Error('脱敏、测试或抽样文件不可正式导入');
  if(input?.export_schema_version!=='1.0'||input?.source?.name!=='Finances'||input.source.dataset!=='transactions')throw new Error('请选择 Finances 原始 JSON 导出（export_schema_version=1.0）');
  if(!Array.isArray(input.accounts)||!Array.isArray(input.transactions)||input.transactions.length>10000)throw new Error('来源账户或交易列表无效');
  const fetchedAt=required(input.fetched_at,'抓取时间');
  if(!/T.*(?:Z|[+-]\d\d:\d\d)$/.test(fetchedAt)||!Number.isFinite(Date.parse(fetchedAt)))throw new Error('抓取时间必须包含时区');
  const scope=input.scope;
  if(!scope||!date(scope.start_date)||!date(scope.end_date)||scope.start_date>scope.end_date||scope.filter_field!=='date'||scope.inclusive!==true)throw new Error('来源日期范围不明确');
  if(scope.returned_rows!==input.transactions.length)throw new Error('来源行数与实际记录数不一致');
  const accountIds=new Set<string>();
  const accounts:SourceAccount[]=input.accounts.map((a:any)=>{
    const id=required(a.account_id,'源账户ID');if(accountIds.has(id))throw new Error('源账户ID重复');accountIds.add(id);
    return {id,name:required(a.name,'源账户名称'),institution:required(a.institution_name,'机构'),type:required(a.type,'账户类型'),raw:structuredClone(a)};
  });
  const ids=new Set<string>();
  const transactions:SourceTransaction[]=input.transactions.map((t:any)=>{
    const accountId=required(t.account_id,'交易源账户'),id=required(t.transaction_id,'来源交易ID'),key=sourceKey(accountId,id);
    if(!accountIds.has(accountId)||ids.has(key))throw new Error('交易账户未返回或同账户交易ID重复');ids.add(key);
    if(typeof t.pending!=='boolean'||!date(t.date)||t.date<scope.start_date||t.date>scope.end_date)throw new Error('来源交易状态或日期无效');
    return normalizeTransaction(t,accountId,id,key);
  });
  const coverage=input.source.coverage||{};
  const postedIds = new Set(transactions.filter(row => !row.pending).map(row => row.key));
  const replacements=new Set<string>();
  for(const row of transactions)if(row.pendingId&&!row.pending){
    const predecessor=sourceKey(row.accountId,row.pendingId);
    if(predecessor===row.key||replacements.has(predecessor)||postedIds.has(predecessor))throw new Error('待入账前身关联存在歧义');
    replacements.add(predecessor);
  }
  return {batchId:`finances:${fetchedAt}:${scope.start_date}:${scope.end_date}`,source:'finances',fetchedAt,
    coverage:{from:scope.start_date,to:scope.end_date,complete:coverage.is_complete_for_query===true&&scope.has_more===false,freshness:String(coverage.freshness||'unknown')},accounts,transactions};
}
