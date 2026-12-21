import type { StatementLine, Transaction, User } from '../types';
import type { AssetExpense, AssetExpenseItem } from './assetFlow';
import type { BankSpendingRow } from './financeBankSpending';
import { cardFlowStateOf, flowNodes, profileNodeId } from './cardFlowModel';
import { profileOf, walletProduct, type WalletProfile } from './walletBenefits';
import { getFinanceCategoryLabel, isInstantPayoutFeeCategory } from './financeCategories';
import { validDate } from './localDate';
import type { CardOffer } from './cardOffers';
import { offerHistory, validateOfferUses } from './offerUsage';
import { offerUsageRule } from './offerUsageRule';

export type PointsProduct = 'sapphire' | 'sapphireBusiness' | 'amex';
export interface FlowPoints {
  program: 'UR' | 'MR';
  estimated: number;
  partial: boolean;
  multiplier?: number;
}
type Card = { product: PointsProduct } & Pick<WalletProfile,'opened'|'bill'|'usage'>;
type Posting = Transaction | StatementLine;
type Split = (row: Transaction, emit: (cents:number, account:string|undefined, date:string, merchant?:string, line?:StatementLine)=>void)=>void;
type Purchase = {row:Transaction; ref:Posting; cents:number; account:string; date:string; merchant:string; key?:string};
type Award = {units:number; multiplier?:number; excludedCents?:number};
type OfferAward = {id:string; name:string; date:string; points:number; estimated:boolean};
const programOf=(card:Card)=>card.product==='amex'?'MR':'UR';

// An offer for unspecified points could be the store's own loyalty program.
// Ignore translated summaries, merchant names and ordinary card earning rates.
function identifiesBonus(o:CardOffer,program:FlowPoints['program'],perDollar:boolean){
  const normalize=(s:string)=>s.replace(/[®™]/g,'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
  const merchant=normalize(o.merchant??'');
  const lines=(o.terms??'').split(/\r?\n/).map(normalize).filter(Boolean);
  if(lines[0]===merchant)lines.shift();
  const title=normalize(o.title);
  const text=lines.join(' ')||(title!==merchant?title:'');
  const mr=/\b(?:membership rewards|mr)\b(?= *(?:points?\b|pts\b|积分))|运通会员奖励积分/.test(text);
  const ur=/\b(?:ultimate rewards|ur)\b(?= *(?:points?\b|pts\b|积分))|大通终极奖励积分/.test(text);
  if(mr===ur||mr!==(program==='MR')||/\bmiles?\b|里程|(?:not|no) (?:membership|ultimate) rewards/.test(text))return false;
  return !perDollar||/\+ *\d|\b(?:extra|additional|bonus) \d|\d (?:extra|bonus) |额外|加赠/.test(text);
}

// Read the wallet's validated per-use history, including yearly resets and cap
// clipping. A receipt replaces its estimate. No credit is inferred from a
// merchant match, enrollment, a cash offer or a projection in the ledger.
function offerAwards(user:User,id:string,card:Card,today:string):OfferAward[]{
  const profiles=user.cardFlow?.walletProfiles?.filter(p=>p.nodeId===profileNodeId(id));
  if(profiles?.length!==1||!Array.isArray(profiles[0].offers))return [];
  const offers=profiles[0].offers;
  const seen=new Set<string>(),conflicts=new Set<string>();
  const keys=(o:CardOffer)=>[o.id,...(o.source?['source:'+JSON.stringify([o.source.card,o.source.offer])]:[])];
  for(const o of offers)if(o?.id)for(const key of keys(o)){
    if(seen.has(key))conflicts.add(key);
    seen.add(key);
  }
  const awards:OfferAward[]=[];
  for(const o of offers){
    if(!o?.id||o.status!=='enrolled'||(!o.uses?.length&&!o.usedOn)||keys(o).some(key=>conflicts.has(key))||
       (o.start&&!validDate(o.start))||(o.end&&!validDate(o.end))||
       o.rateBps!=null||o.rewardCents!=null||o.capCents!=null)continue;
    try{
      const rule=offerUsageRule(o);
      if(!(rule.pointsPerDollar||rule.fixedPoints)||!identifiesBonus(o,programOf(card),!!rule.pointsPerDollar))continue;
      validateOfferUses(o,today,card.opened);
      for(const use of offerHistory(o)){
        if(!use.qualified||!Number.isSafeInteger(use.points)||use.points<=0||
           (!use.receivedOn&&rule.minCents&&!use.spendCents))continue;
        awards.push({id:JSON.stringify([id,o.id,use.id]),name:o.merchant||o.title,
          date:use.receivedOn||use.usedOn,points:use.points,estimated:!use.receivedOn});
      }
    }catch{
      // Invalid legacy data cannot establish an award; it must not hide the
      // other accounts, or turn a malformed use into an uncapped estimate.
      continue;
    }
  }
  return awards;
}

function pointCards(user:User) {
  const cards=new Map<string,Card>();
  if((user.currency||'USD')!=='USD')return cards;
  const state=cardFlowStateOf(user);
  for(const node of flowNodes(user,state)){
    const id=node.accountId;
    if(!id || node.id!==profileNodeId(id) || node.inLibrary===false || state.libraryDeletedIds?.includes(node.id) ||
       state.archivedNodes?.some(n=>n.id===node.id))continue;
    const accounts=user.financeAccounts?.filter(a=>a.id===id);
    if(accounts?.length!==1 || accounts[0].accountType!=='credit' || accounts[0].deleted)continue;
    const profile=profileOf(user,node.id);
    const product=walletProduct(node,profile)?.key;
    if(product==='sapphire'||product==='amex'||product==='sapphireBusiness')
      cards.set(id,{product,opened:profile?.opened,bill:profile?.bill,usage:profile?.usage});
  }
  return cards;
}

// Estimates follow the wallet catalog. Never infer an enhanced channel from a
// merchant substring alone, nor assume unclassified transactions earn 1×.
// A broad groceries bucket cannot establish a dining or supermarket multiplier.
// Refine only with one explicit transaction tag, never a guess from a merchant.
export function rewardCategory(user:User,row:Transaction) {
  const kind=(getFinanceCategoryLabel(row.category,'zh',user)||'').trim();
  if(row.category!=='food'||!Array.isArray(row.tags))return kind;
  const tags=new Set(row.tags.filter(t=>t==='餐饮'||t==='美国超市'));
  return tags.size===1?[...tags][0]:kind;
}
function rateFor(product:'sapphire'|'amex', kind:string, merchant:string, date:string) {
  const dining=/^(餐饮|餐厅|外卖|dining|restaurants?)$/i.test(kind);
  const excluded=/walmart|wal-mart|沃尔玛|target|塔吉特|costco|好市多|sam['’]?s club|山姆|批发|仓储|便利店|warehouse club/i.test(merchant);
  const charging=/^(充电|电动车充电|超级充电|加油|energy-gas|energy-electric|ev charging|gas station)$/i.test(kind);
  if(product==='sapphire'){
    if(dining || /^(精选流媒体|精选影音)$/.test(kind))return 3;
    if(kind==='线上超市'||kind==='线上杂货')return excluded?1:3;
    if(charging)return date>='2026-06-15'?3:1;
    if(/^(度假屋|民宿)$/.test(kind)&&/^(airbnb|vrbo)\b/i.test(merchant))return date>='2026-06-15'?3:2;
    // The hotel credit is non-earning. Without its allocation do not project the room.
    if(/chase travel|大通旅行/i.test(merchant+kind))return /^(机票|租车|邮轮|Chase Travel 机票)$/i.test(kind)?5:undefined;
    if(/^(酒店|机票|租车|邮轮|旅行|旅游|路桥|停车费|toll|travel|hotel|flights?)$/i.test(kind))return 2;
  }else{
    if(dining)return 'dining';
    if(/^(美国超市|us supermarkets?)$/i.test(kind))return excluded?1:'supermarket';
    const portal=/^amex travel\b/i.test(merchant);
    if(kind==='航空公司直购机票'||(kind==='机票'&&(portal||merchant==='航空公司直购')))return 3;
    if(portal&&kind==='预付酒店')return 5;
    if(portal&&/^(预付租车|预付邮轮|预付Airbnb)$/i.test(kind))return 2;
    if(charging||/^(酒店|租车|路桥|停车费|toll)$/i.test(kind))return 1;
  }
  if(/^(日用百货|日用品|购物|医疗|医保|保险|洗车|维修保养|轮胎|电子产品|自动驾驶订阅|shopping|medical|car-wash|insurance|maintenance|tires)$/i.test(kind))return 1;
}

// Chase Sapphire Reserve for Business, Offer Details:
// https://creditcards.chase.com/business-credit-cards/sapphire/reserve
// The first cycle includes the first statement AFTER the anniversary. A missing
// statement day must not reset an ad cap or carry a travel credit into a new year.
function accountCycle({opened,bill}:Card,date:string) {
  if(!validDate(opened)||!bill||!Number.isInteger(bill)||bill<1||bill>31||date<opened)return;
  const month=Number(opened.slice(5,7))-1+(Number(opened.slice(8))>=bill?1:0);
  const year=Number(date.slice(0,4));
  const closeMonth=month%12;
  const closeDay=Math.min(bill,new Date(Date.UTC(year,closeMonth+1,0)).getUTCDate());
  const after=Number(date.slice(5,7))>closeMonth+1||
    (Number(date.slice(5,7))===closeMonth+1&&Number(date.slice(8))>closeDay);
  return Math.max(Number(opened.slice(0,4))+1+Math.floor(month/12),year+Number(after));
}

// A benefit receipt identifies the incoming credit, not the original purchase.
// Only an earlier, fully used allowance in the same cycle proves no deduction
// remains. A purchase may also carry an explicit net amount or total credit tag.
function netAward(card:Card,part:Purchase,rate:number,benefit:'travel'|'edit'|'workspace',tags:string[]):Award|undefined {
  const {date,cents,row}=part;
  const credits=tags.filter(t=>/抵扣/.test(t));
  let excluded=0;
  if(credits.length){
    if(credits.length!==1)return;
    if(!/^(无抵扣|抵扣后净额)$/.test(credits[0])){
      const amount=/^抵扣:\s*\$?(\d+(?:\.\d{1,2})?)$/.exec(credits[0]);
      if(!amount||cents!==Math.round(row.amount*100))return;
      excluded=Math.round(Number(amount[1])*100);
      if(!Number.isSafeInteger(excluded)||excluded>=cents)return;
    }
  }else{
    const cycle=accountCycle(card,date);
    const used=(id:string,max:number)=>card.usage?.some(u=>u.id===id&&u.amountCents===max&&validDate(u.date)&&u.date<date&&
      (id==='travel'?cycle!==undefined&&accountCycle(card,u.date)===cycle:
        u.date.slice(0,4)===date.slice(0,4)));
    if(benefit==='workspace'){
      if(!used('workspace',20_000))return;
    }else if(!used('travel',30_000)||(benefit==='edit'&&!used('edit',date<'2027-01-01'?50_000:100_000)))return;
  }
  return excluded?{units:(cents-excluded)*rate,excludedCents:excluded}:{units:cents*rate,multiplier:rate};
}

function businessRate(card:Card,part:Purchase,kind:string) {
  const {merchant,date,row}=part;
  const tags=(Array.isArray(row.tags)?row.tags:[]).filter(t=>typeof t==='string').map(t=>t.normalize('NFKC').trim());
  const matches=(pattern:RegExp)=>pattern.test(kind)||tags.some(t=>pattern.test(t));
  const text=[kind,merchant,row.description,...tags].join(' ');
  if(row.repaymentDebtId||/还款|提现|转账|充值|礼品卡|手续费|年费|利息|博彩|彩票|虚拟货币|代金券|现金预借|退款|\b(?:transfers?|fees?|interest|cash advance|money order|crypto(?:currency)?|gift cards?|lottery|gambling|account funding)\b/i.test(text))return;
  // Require an identified sales channel or a specific classification. Generic
  // travel, advertising and payment intermediary names do not establish one.
  const portal=/^(?:Chase Travel|大通旅行|The Edit)(?:\s*(?:预订|机票|酒店|租车|邮轮))?$/i;
  const viaChase=matches(portal)||portal.test(merchant);
  const workspace=/\bgoogle[\s*._-]*workspace\b/i.test(text);
  const direct=matches(/^(?:航空公司直购机票|航司直订|机票直订|直订机票|酒店直订|直订酒店|酒店直购|direct (?:flights?|hotels?))$/i)||
    kind==='机票'&&merchant==='航空公司直购'||kind==='酒店'&&merchant==='酒店直订';
  const ad=matches(/^(?:社交媒体广告|搜索引擎广告|社交平台广告|(?:social media|search engine) advertising)$/i)||
    kind==='广告'&&/^(?:Google Ads|Meta Ads|Facebook Ads|Instagram Ads|Bing Ads)$/i.test(merchant);
  const lyft=/^lyft\s*(?:行程|打车|骑行|单车|滑板车|会员|订阅|rides?|bike|scooter|pink|membership)$/i;
  const ride=matches(lyft)||lyft.test(merchant)||/^lyft$/i.test(merchant)&&/^(?:打车|网约车|rideshare|骑行|单车|会员|订阅)$/i.test(kind);
  if([viaChase,direct,ad,ride,workspace].filter(Boolean).length>1)return;
  if(workspace)return date<='2029-12-31'?netAward(card,part,1,'workspace',tags):1;
  if(viaChase||direct){
    if(/frosch|valerie wilson|airbnb|vrbo|vacasa|旅行社|代理商|购[买入]?(?:里程|积分)|flight package/i.test(text))return;
    return netAward(card,part,viaChase?8:4,/the edit/i.test(text)?'edit':'travel',tags);
  }
  if(ad){
    if(/第三方|代理|agency|reseller|subscription|订阅/i.test(text))return;
    return date<'2026-11-15'?3:'advertising';
  }
  if(ride){
    if(/租车|维修|car rental|service center/i.test(text))return;
    const rate=date<='2027-09-30'?5:1;
    return /骑行|单车|滑板车|会员|订阅|bike|scooter|pink|membership/i.test(text)?rate:netAward(card,part,rate,'travel',tags);
  }
  if(/^(?:租车|邮轮|路桥|停车费|打车|网约车|toll|rideshare)$/i.test(kind))return netAward(card,part,1,'travel',tags);
  if(/^(?:餐饮|餐厅|外卖|食品及杂货|食品杂货|美国超市|超市|线上超市|线上杂货|线上购物|日用百货|日用品|购物|医疗|医保|保险|洗车|维修保养|轮胎|电子产品|自动驾驶订阅|数字服务|数字订阅|精选流媒体|精选影音|充电|加油|电动车充电|超级充电|办公用品|一般消费|普通消费|dining|restaurants?|food(?: (?:and|&) groceries)?|groceries|shopping|medical|insurance|car-wash|maintenance|tires|energy-gas|energy-electric|ev charging|gas station)$/i.test(kind))return 1;
}

function project(user:User,cards:Map<string,Card>,rows:readonly Transaction[],bank:readonly BankSpendingRow[],through:string,split:Split) {
  const awards=new Map<Posting,Award>();
  const preview=new Map<Posting,Award>();
  if(!cards.size)return {awards,preview};
  const ids=new Set<string>(), repeats=new Set<string>(), sources=new Set<string>(), collisions=new Set<string>();
  const spent=new Map<string,number>(), originals=new Map<string,Purchase>();
  const firstRefund=new Map<string,string>();
  for(const row of bank){
    if(row.userId!==user.id||row.bankSpendingStatus!=='refund'||!row.refundFor||row.date>through)continue;
    const key=row.refundFor.sourceKey;
    if(row.date<(firstRefund.get(key)||'9999-12-31'))firstRefund.set(key,row.date);
  }
  const refundDates=new Map<string,string>();
  // A hold can predate a posted payment or even reuse its bank identifier.
  // Reserve IDs and annual bonus room in settlement order. A lower-priority
  // row may use the remainder, never displace an already counted posting.
  function allocate(batch:readonly Transaction[],target:Map<Posting,Award>,pending=false) {
    const parts:Purchase[]=[];
    for(const row of batch){
      if(row.userId!==user.id)continue;
      if(ids.has(row.id))repeats.add(row.id);
      ids.add(row.id);
      if(row.type!=='expense'||row.amount<=0||row.date.slice(0,10)>through||row.sourceType==='bank_reward'||
         row.sourceId?.startsWith('bank-payout-fee:'))continue;
      const start=parts.length;
      let allocated=0;
      split(row,(cents,account,date,merchant,line)=>{
        if(line)allocated++;
        const key=line?.key??row.sourceId;
        if(key){
          if(sources.has(key))collisions.add(key);
          sources.add(key);
        }
        if(!account||!cards.has(account)||!validDate(date)||date>through||date<(cards.get(account)?.opened||'')||
           cents<=0||!Number.isSafeInteger(cents*8))return;
        parts.push({row,ref:line??row,cents,account,date,merchant:(merchant||row.description||'').trim(),key});
      });
      // A malformed split keeps its cash fallback, but has no reliable reward basis.
      if(allocated!==(row.statementLines?.length||0))parts.length=start;
    }
    // Work in hundredths of a point. Include earlier posted allocations outside
    // the displayed period so changing the view cannot reset a calendar-year cap.
    parts.sort((a,b)=>a.date.localeCompare(b.date)||a.row.id.localeCompare(b.row.id));
    for(const part of parts){
      const {row,ref,cents,account,date,key,merchant}=part;
      if(repeats.has(row.id)||(key&&collisions.has(key)))continue;
      const kind=rewardCategory(user,row);
      if(!kind||isInstantPayoutFeeCategory(kind)||
         /还款|转账|手续费|年费|礼品卡|提现|现金预借|退款|\b(?:refund|reversal|gift card|cash advance|annual fee|balance transfer|payment received)\b/i.test(merchant+' '+row.description))continue;
      const card=cards.get(account)!;
      const rate=card.product==='sapphireBusiness'?businessRate(card,part,kind):rateFor(card.product,kind,merchant,date);
      if(!rate)continue;
      if(typeof rate==='number')target.set(ref,{units:cents*rate,multiplier:rate});
      else if(typeof rate==='object')target.set(ref,rate);
      else{
        const ad=rate==='advertising';
        const cap=ad?100_000_000:rate==='dining'?5_000_000:2_500_000;
        const multiplier=ad?3:4;
        const bucket=JSON.stringify([account,ad?accountCycle(card,date):date.slice(0,4),rate]);
        const used=spent.get(bucket)||0;
        const bonus=Math.min(cents,Math.max(0,cap-used));
        spent.set(bucket,used+cents);
        const returned=key&&firstRefund.get(key);
        if(returned&&returned<(refundDates.get(bucket)||'9999-12-31'))refundDates.set(bucket,returned);
        // A return may restore bonus room. Don't claim a lower tier once the
        // gross amount crosses the cap and the issuer's remaining cap is unknown.
        if(bonus<cents && (refundDates.get(bucket)||'9999-12-31')<=date)continue;
        target.set(ref,{units:cents+bonus*(multiplier-1),multiplier:bonus===0?1:bonus===cents?multiplier:undefined});
      }
      if(key && !pending)originals.set(key,part);
    }
  }
  allocate(rows,awards);
  if(bank.length) {
    allocate(bank.filter(r=>r.bankSpendingStatus==='posted-review'),preview);
    allocate(bank.filter(r=>r.bankSpendingStatus==='pending'),preview,true);
  }
  const refunds=new Map<Purchase,BankSpendingRow[]>();
  const refundIds=new Set<string>(), duplicateRefunds=new Set<string>();
  for(const row of bank){
    if(row.userId!==user.id||row.bankSpendingStatus!=='refund'||!row.refundFor||!row.sourceId||row.date>through)continue;
    const original=originals.get(row.refundFor.sourceKey);
    if(!original||original.row.id!==row.refundFor.transactionId||original.account!==row.assetAccountId||
       row.date<original.date||row.amount>=0||!Number.isSafeInteger(Math.round(row.amount*100)))continue;
    if(refundIds.has(row.sourceId))duplicateRefunds.add(row.sourceId);
    refundIds.add(row.sourceId);
    const group=refunds.get(original)??[];
    group.push(row);
    refunds.set(original,group);
  }
  for(const [original,group] of refunds){
    if(group.some(r=>duplicateRefunds.has(r.sourceId!))||
       group.reduce((n,r)=>n-Math.round(r.amount*100),0)>original.cents)continue;
    const target=awards.has(original.ref)?awards:preview;
    const award=target.get(original.ref)!;
    let refunded=0;
    for(const row of group){
      const before=Math.round(award.units*refunded/original.cents);
      refunded-=Math.round(row.amount*100);
      target.set(row,{units:before-Math.round(award.units*refunded/original.cents),multiplier:award.multiplier});
    }
  }
  return {awards,preview};
}

export function estimateFlowPoints(user:User,rows:readonly Transaction[],bank:readonly BankSpendingRow[],through:string,split:Split){
  const cards=pointCards(user);
  const {awards,preview}=project(user,cards,rows,bank,through,split);
  const totals=new Map<AssetExpenseItem|AssetExpense,{units:number; partial:boolean; rated:boolean; multiplier?:number}>();
  return {
    program(accountId:string){const card=cards.get(accountId);return card?programOf(card):undefined},
    offers(accountId:string){const card=cards.get(accountId);return card?offerAwards(user,accountId,card,through):[]},
    displayAward(posting:Posting){return awards.get(posting)??preview.get(posting)},
    award(posting:Posting){return awards.get(posting)},
    units(posting:Posting){return awards.get(posting)?.units??0},
    add(row:AssetExpense,item:AssetExpenseItem,ref?:Posting){
      if(!row.accountId||!cards.has(row.accountId))return;
      const award=ref&&awards.get(ref);
      for(const target of [row,item]){
        const tally=totals.get(target)??{units:0,partial:false,rated:false,multiplier:undefined};
        if(!award)tally.partial=true;
        else{
          tally.units+=award.units;
          if(!tally.rated)tally.multiplier=award.multiplier;
          else if(tally.multiplier!==award.multiplier)tally.multiplier=undefined;
          tally.rated=true;
        }
        totals.set(target,tally);
      }
    },
    finish(expenses:AssetExpense[]){
      for(const row of expenses){
        const card=row.accountId&&cards.get(row.accountId);
        if(!card)continue;
        row.pointsProduct=card.product;
        for(const target of [row,...row.items]){
          const tally=totals.get(target);
          if(!tally?.rated)continue;
          const {units,partial,multiplier}=tally;
          target.points={program:programOf(card),partial,
            estimated:Math.sign(units)*Math.round(Math.abs(units)/100)||0,
            ...(target!==row&&multiplier?{multiplier}:{})};
        }
      }
    }
  };
}
