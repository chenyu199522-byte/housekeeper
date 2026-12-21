import type {User} from '../types';
import {cardFlowStateOf,flowNodes,type FlowNode} from './cardFlowModel';
import {validDate} from './localDate';
import {isBusinessSapphire,assertWalletProductMatch} from './walletCardType';
import {walletProducts} from './walletProducts';

export type Term={id:string;title:string;sub?:string;detail:string;value?:string;icon?:string;uncertain?:boolean};
export type Credit=Term & {period:string;limit?:number;optional?:boolean;until?:string};
export interface WalletProduct {
  verified?:string;key:string;name:string;short:string;bank:string;type:'debit'|'credit';fee:string;foreign:string;plan:string;basis:string;note:string;
  rewards:string[][];credits:Credit[];perks:Term[];covers:Term[];sources:string[][];
}
export type Offer=import('./cardOffers').CardOffer;
export const uberTierNames={blue:'蓝／绿',gold:'金',platinum:'白金',diamond:'钻石'} as const;
export type UberTier=keyof typeof uberTierNames;
export const uberChargeRates:Record<UberTier,number>={blue:4,gold:6,platinum:8,diamond:12};
export function isUberTier(value:unknown):value is UberTier {
  return typeof value==='string'&&Object.hasOwn(uberTierNames,value);
}
export type ProfileFields={product?:string;opened?:string;last4?:string;kind?:string;limitCents?:number;
  expires?:string;due?:number;bill?:number;memo?:string;offers?:Offer[];uberTier?:UberTier};
type Source={key:string;amountCents?:number};
type Usage={id:string;period:string;date:string;origin:'manual'|'assistant';amountCents?:number;used?:boolean;sources?:Source[]};
export type WalletProfile=ProfileFields & {nodeId:string;revision:number;usage?:Usage[]};
export type BenefitInput={product:string;benefitId:string;period:string;expectedRevision:number;amountCents?:number;used?:boolean;sourceKey?:string;clear?:boolean};
export type WalletItem=Term & Partial<Usage> & {period:string;kind:'amount'|'toggle';limitCents?:number};
const aliases:Record<string,RegExp>={
  sapphire:/^(?:(?:chase|大通银行|大通) )?(?:sapphire preferred(?: card)?|蓝宝石优先卡|蓝宝石preferred)$/,
  amex:/^(?:(?:american express|amex) (?:personal )?gold(?: card)?|(?:美国)?运通(?:个人)?金卡)$/,
  apple:/^(apple card|苹果信用卡)$/,applecash:/^(apple cash|苹果现金)$/,
  uber:/^uber pro(?: card)?$/,chasedebit:/^(chase|chase debit(?: card)?|大通(?:银行|借记卡)?)$/,
  x:/^x(?: ?money| 钱包)?$/,paypal:/^paypal(?: debit(?: card)?)?$/,venmo:/^venmo(?: debit(?: card)?)?$/,
  walmart:/^(?:walmart ?money ?card|wmc)$/,onepay:/^one ?pay(?: debit(?: card)?)?$/,
  current:/^current(?: debit(?: card)?)?$/,varo:/^varo(?: bank)?(?: debit(?: card)?)?$/,spruce:/^spruce(?: debit(?: card)?)?$/
};
export function termsForDate(product:WalletProduct|undefined,date:string){
  if(product?.key!=='sapphireBusiness')return product;
  const credits=product.credits.filter(c=>!c.until||date<=c.until).map(c=>c.id==='edit'&&date>='2027-01-01'?{...c,limit:1000}:c);
  return {...product,credits,rewards:date>'2027-09-30'?product.rewards.filter(r=>!r[1].includes('Lyft')):product.rewards};
}
export function walletProduct(node:FlowNode,profile?:WalletProfile) {
  const name=node.name.toLowerCase().replace(/[®™]/g,'').replace(/\s+/g,' ').trim();
  return walletProducts.find(p=>(p.type==='credit')===(node.cardType==='信用卡') &&
    (profile?.product?p.key===profile.product:p.key==='sapphireBusiness'?isBusinessSapphire(name):aliases[p.key]?.test(name)));
}
export const profileOf=(user:User,id:string)=>user.cardFlow?.walletProfiles?.find(w=>w.nodeId===id);
function lookup(user:User,id:string){
  const state=cardFlowStateOf(user);
  const nodes=flowNodes(user,state).filter(n=>n.id===id && n.inLibrary!==false);
  if(nodes.length!==1||state.archivedNodes?.some(n=>n.id===id))return;
  const profile=profileOf(user,id)??{nodeId:id,revision:0} as WalletProfile;
  return {node:nodes[0],profile,product:walletProduct(nodes[0],profile),state};
}
// Keep the bank account active for transactions and balances. Its wallet entry
// is a separate explicit choice. Also recognize older, unconfigured duplicates.
export function walletQueue(user:User,nodes=flowNodes(user,cardFlowStateOf(user))) {
  const state=cardFlowStateOf(user);
  const excluded=new Set([...(state.libraryDeletedIds||[]),...(state.libraryArchivedIds||[]),...(state.archivedNodes||[]).map(n=>n.id)]);
  const allowed=(n:FlowNode)=>!excluded.has(n.id)&&n.inLibrary!==false;
  const standalone=nodes.filter(n=>allowed(n)&&!n.accountId&&n.stage!=='merchant'&&n.stage!=='channel');
  const accounts=new Map(user.financeAccounts?.map(a=>[a.id,a]));
  const decided=new Set(state.walletConfirmedAccountIds);
  const pending=nodes.filter(n=>{
    if(!n.accountId||!allowed(n)||decided.has(n.accountId))return false;
    const a=accounts.get(n.accountId);
    if(!a?.bankSynced||a.deleted||!['credit','debit'].includes(a.accountType||''))return false;
    if(a.walletReviewRequested)return true;
    if(profileOf(user,n.id)||state.nodes.some(x=>x.id===n.id))return false;
    const product=walletProduct(n)?.key;
    return standalone.some(m=>m.cardType===n.cardType&&
      (m.name.trim().toLowerCase()===n.name.trim().toLowerCase()||!!product&&product===walletProduct(m,profileOf(user,m.id))?.key));
  });
  return {pending,standalone};
}
function current(user:User,id:string){
  if(walletQueue(user).pending.some(n=>n.id===id))throw Error('请先确认这个银行账户与卡夹的关联。');
  const item=lookup(user,id);
  if(!item||item.state.libraryDeletedIds?.includes(id))throw Error('卡片已删除或无法唯一定位，请先核对卡夹。');
  return item;
}
function save(user:User,profile:WalletProfile,expected:number) {
  if(!Number.isSafeInteger(expected)||expected!==profile.revision)throw Error('卡片资料已更新，请重新读取后再修改。');
  const state=cardFlowStateOf(user);
  state.walletProfiles=[...(state.walletProfiles??[]).filter(p=>p.nodeId!==profile.nodeId),{...profile,revision:expected+1}];
  user.cardFlow=state;
}
export function setWalletProfile(user:User,nodeId:string,patch:ProfileFields,expectedRevision:number) {
  const {node,profile}=current(user,nodeId);
  const editable=['product','last4','kind','limitCents','opened','expires','due','bill','memo','offers','uberTier'];
  if(Object.keys(patch).some(k=>!editable.includes(k)))throw Error('卡片资料字段不支持。');
  if(patch.product&&patch.product!==profile.product)assertWalletProductMatch(node.name,patch.product);
  const p={...profile,...patch};
  const product=walletProduct(node,p),previousProduct=walletProduct(node,profile);
  if(p.product&&!product)throw Error('请确认卡片类型与权益产品一致。');
  if((profile.usage?.length||previousProduct&&profile.offers?.some(o=>o.source||o.uses?.length||o.usedOn))&&previousProduct?.key!==product?.key)throw Error('该卡已有权益记录，不能直接更换产品。');
  if(patch.uberTier!==undefined&&(product?.key!=='uber'||!isUberTier(patch.uberTier)))throw Error('请核对 Uber Pro 卡片与等级。');
  if(product?.key!=='uber'||!isUberTier(p.uberTier))delete p.uberTier;
  if(p.opened&&!validDate(p.opened)||p.expires&&(!validDate(p.expires+'-01')||p.opened&&p.expires<p.opened.slice(0,7)))throw Error('请核对开卡日期与有效期。');
  if(p.opened&&(profile.usage?.some(r=>r.date<p.opened!)||profile.offers?.some(o=>o.usedOn&&o.usedOn<p.opened!||o.uses?.some(u=>u.usedOn<p.opened!))))throw Error('开卡日不能晚于已登记的权益。');
  if(p.last4&&!/^\d{4}$/.test(p.last4)||p.kind&&!['主卡','附属卡'].includes(p.kind)||
     p.limitCents!=null&&(!Number.isSafeInteger(p.limitCents)||p.limitCents<0||p.limitCents>9999999999)||
     [p.bill,p.due].some(n=>n!=null&&(!Number.isInteger(n)||n<1||n>31))||(p.memo?.length??0)>160)throw Error('请核对卡片尾号、额度和账单日期。');
  if(p.offers?.some(o=>!o.id||!o.title.trim()||o.title.length>100||o.end&&!validDate(o.end)))throw Error('请核对优惠名称和日期。');
  if(profile.revision!==expectedRevision)throw Error('卡片资料已更新，请刷新。');
  if(JSON.stringify(profile)!==JSON.stringify(p))save(user,p,expectedRevision);
}
function periodOf(t:Term,date:string){
  const year=date.slice(0,4);
  switch((t as Credit).period){
    case '月':return date.slice(0,7);
    case '半年':return year+(date.slice(5,7)<='06'?'-H1':'-H2');
    case '每次入住':return date;
    case '账户年':return 'account-cycle';
    case '4年':return 'application';
    default:return year;
  }
}
export function walletSnapshot(user:User,nodeId:string,date:string){
  if(!validDate(date))throw Error('请指定有效的权益日期。');
  const row=lookup(user,nodeId);
  if(!row?.product||row.state.libraryDeletedIds?.includes(nodeId))return;
  const {profile}=row;
  const product=termsForDate(row.product,date)!;
  const history=profile.usage||[];
  const items:WalletItem[]=[...product.credits,...product.perks,...product.covers].map(t=>{
    const period=periodOf(t,date);
    // An annual hotel credit resets at the statement after the anniversary.
    // Never infer that cutoff, or the four-year application date, from the calendar year.
    const record=history.find(r=>r.id===t.id&&r.period===period);
    const credit=product.credits.find(cr=>cr.id===t.id);
    return {...t,...record,period,kind:credit?'amount':'toggle',...(credit?.limit?{limitCents:credit.limit*100}:{})};
  });
  return {product:product.key,revision:profile.revision,opened:profile.opened,items};
}
function validAmount(value:number|undefined,max=999999999){
  if(value===undefined||!Number.isSafeInteger(value)||value<0||value>max)throw Error('请输入范围内的非负金额，精确到美分。');
}
export function applyBenefit(user:User,nodeId:string,input:BenefitInput,date:string,origin:Usage['origin']):boolean {
  const {profile,state}=current(user,nodeId);
  if(profile.revision!==input.expectedRevision)throw Error('卡片资料已更新，请重新读取后再修改。');
  const snap=walletSnapshot(user,nodeId,date);
  const item=snap?.items.find(t=>t.id===input.benefitId);
  if(!item||snap?.product!==input.product||item.uncertain||item.period!==input.period)throw Error('卡片产品、权益或周期不匹配。');
  if(profile.opened&&date<profile.opened)throw Error('权益日期早于开卡日。');
  const {amountCents,used,clear,sourceKey:key}=input;
  const monetary=item.kind==='amount';
  if(clear?amountCents!==undefined||used!==undefined:monetary?used!==undefined:typeof used!=='boolean'||amountCents!==undefined)
    throw Error('金额权益请填写金额，其他权益请明确已使用或未使用。');
  if(!clear&&monetary)validAmount(amountCents,item.limitCents);
  const usage=profile.usage??[], old=usage.find(r=>r.id===item.id&&r.period===item.period);
  const next:Usage={id:item.id,period:item.period,date,origin};
  if(key!==undefined){
    if(!key.trim()||origin!=='assistant')throw Error('凭据编号无效。');
    for(const p of state.walletProfiles??[])for(const r of p.usage??[]){
      if(r.sources?.some(s=>s.key===key)&&(p.nodeId!==nodeId||r!==old))throw Error('这笔来源已登记在另一张卡、权益或周期。');
    }
    if(old&&(old.origin==='manual'||!old.sources?.length||old.sources.some(s=>s.amountCents===undefined&&monetary)))
      throw Error('此项已有手动记录，请本人核对后修改。');
    const same=old?.sources?.find(s=>s.key===key);
    if(clear&&!same)throw Error('未找到该项的原始凭据。');
    if(!clear&&same&&same.amountCents===amountCents&&(monetary||used===old?.used))return false;
    next.sources=old?.sources?.filter(s=>s.key!==key)||[];
    if(!clear)next.sources.push(monetary?{key,amountCents}:{key});
    if(monetary){
      next.amountCents=next.sources.reduce((a,s)=>a+(s.amountCents??0),0);
      validAmount(next.amountCents,item.limitCents);
    }else next.used=clear?next.sources.length>0:used;
  }else{
    if(!clear&&monetary)next.amountCents=amountCents;
    if(!clear&&!monetary)next.used=used;
    if(!old&&clear)return false;
    // Personal corrections override the aggregate. Keep the original keys reserved.
    if(old?.sources?.length)next.sources=old.sources.map(s=>({key:s.key}));
    if(old&&old.origin===origin&&next.amountCents===old.amountCents&&next.used===old.used&&!old.sources?.length)return false;
  }
  const nextUsage=usage.filter(r=>r!==old);
  if(!clear||next.sources?.length||!key)nextUsage.push(next);
  save(user,{...profile,product:input.product,usage:nextUsage},input.expectedRevision);
  return true;
}
