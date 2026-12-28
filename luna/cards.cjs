'use strict';
// Normalize a single public product name, never the owner's financial details.
const {createHash} = require('node:crypto');
const check = (condition,message)=>{if(!condition)throw Error(message)};
const hint='请提供一张卡的名称和卡种 / Which card and type (credit or debit)?';
const norm=s=>s.replace(/[®℠™]/g,'').normalize('NFKC').toLowerCase().replace(/[\s._·-]/g,'');
function options(args) {
  const result = new Map();
  for(let i=0;i<args.length;i+=2) {
    const flag=args[i],value=args[i+1];
    check(['--source','--name','--type'].includes(flag)&&!result.has(flag)&&value?.trim()&&!value.startsWith('--'),
      'Use card add --source <id> --name <card> [--type credit|debit]');
    result.set(flag,value.trim());
  }
  const source=result.get('--source'),type=result.get('--type'),request=result.get('--name');
  check(source && source.length<=256&&!/[\x00-\x1f\x7f]/.test(source),'Use one stable --source for this request.');
  check(!type||['credit','debit'].includes(type),'--type credit|debit');
  check(request && request.length<=160,hint);
  return {source,type,request};
}
const kind=value=>/^(?:信用卡|credit(?:[ -]?card)?)$/i.test(value)?'credit':'debit';
// CLI input only. Never infer a product from an existing wallet nickname.
const mixedGold=name=>/^(?:amex\s*金卡|(?:美国)?运通\s*gold(?:\s*卡)?)$/i.test(name);
function identify(bridge,request,type,priorName) {
  const raw=request.replace(/[®℠™]/g,'').normalize('NFKC').trim();
  check(!/[\r\n?;，,、。]|不要|别加|不加|取消|删除|转账|还款|付款|额度|账单|余额|计划|然后|同时|或者|两张|多张|以及|和|与|或|开卡日|\b(?:and|or|not|never|don['’]t|remove|delete|cancel|balance|limit|payment|transfer|instead|two|opened)\b/i.test(raw.replace(/[.!。！]$/,'')),hint);
  check((raw.match(/\p{Nd}/gu)||[]).length<4 && !/卡号|尾号|密码|验证码|安全码|有效期|账号|\b(?:pin|cvv|cvc|password|ending|expiration|expires)\b/i.test(raw),
    '请仅提供公开卡名，不要输入卡号或凭据 / Use a public card name without private details.');
  let name=raw.replace(/[.!。！]$/,'').trim()
    .replace(/^(?:请|帮我|给我|麻烦|替我|再|在(?:我的)?卡夹里?|\s)*(?:新增|添加|新加|加入|加|登记|录入)\s*(?:一张|一個|一个|张)?\s*/,'')
    .replace(/^(?:please\s+)?(?:add|register|save)\s+(?:(?:my|a|an|the)\s+)?/i,'')
    .replace(/\s+to (?:my |the )?wallet$/i,'').trim();
  const typed=/信用卡|借记卡|储蓄卡|\b(?:debit|credit(?!\s+union\b))(?:[ -]?card)?\b/gi;
  const labels=name.match(typed)||[];
  const declared=new Set([type,...labels.map(kind)].filter(Boolean));
  check(declared.size<=1,'卡种不一致，请核对 / Credit or debit?');
  type=[...declared][0];
  const bare=name.replace(typed,' ').replace(/\s+/g,' ').trim();
  check(/^[\p{L}\p{M}\d &'’.·-]{1,72}$/u.test(name)&&/\p{L}/u.test(bare)&&!/帮我|添加|一张|卡夹|\b(?:add|card only)\b/i.test(bare),hint);
  const key=norm(bare);
  check(!/^(?:(?:大通(?:银行)?|大同|chase)?(?:蓝宝石卡?|sapphire(?:card)?))$/.test(key),
    /\p{Script=Han}/u.test(raw)?'蓝宝石是 Preferred、个人 Reserve 还是商业版？':
      'Which Sapphire version — Preferred, personal Reserve or Reserve for Business?');
  const brandOnly=/^(?:chase|大通(?:银行)?|大同|amex|americanexpress|美国运通|运通|paypal|venmo|apple|uber|x|苹果|citi|花旗|capitalone|boa|bofa|bankofamerica)$/.test(key);
  if(brandOnly&&!type)throw Error(hint);
  const alias=new Map([
    ['csp','sapphire'],['chasecsp','sapphire'],['大通csp','sapphire'],
    ['大通蓝宝石优先','sapphire'],['大通蓝宝石preferred卡','sapphire'],
    ['大同商业蓝宝石卡','sapphireBusiness'],['大通商业蓝宝石','sapphireBusiness'],
    ['大通蓝宝石商业','sapphireBusiness'],['运通金','amex'],['美国运通金','amex'],
    ['苹果现金','applecash'],['优步pro卡','uber'],['uberpro卡','uber'],
  ]);
  const matches=new Set();
  const allow=(product)=>{if(product)matches.add(product)};
  if(!brandOnly) {
    allow(alias.get(key));
    // A legacy --type request may have created this exact name without a product.
    if(bare!==priorName&&mixedGold(bare))allow('amex');
    for(const text of new Set([name,bare])){
      // Some internal keys ("amex", "sapphire") are ambiguous in conversation.
      if(!bridge.walletProducts.some(p=>p.key===text&&norm(p.name)!==norm(text)))allow(bridge.walletProductKey(text));
      for(const cardType of ['信用卡','借记卡'])allow(bridge.walletProduct({name:text,cardType})?.key);
    }
  } else if(type==='debit') {
    allow(bridge.walletProduct({name:bare,cardType:'借记卡'})?.key);
  } else if(key==='苹果'&&labels.includes('信用卡'))allow('apple');
  check(matches.size<=1,hint);
  const product=bridge.walletProducts.find(p=>matches.has(p.key));
  const inferred=!brandOnly&&bridge.inferWalletCardType(bare);
  const kinds=new Set([type,product?.type,inferred&&kind(inferred)].filter(Boolean));
  check(kinds.size===1,hint);
  type=[...kinds][0];
  name=product?.name||bare;
  check(name.length>=2,hint);
  return {name,type,product};
}

function summary(bridge,product,day,account,wallet) {
  const terms=bridge.termsForDate(product,day);
  const source=wallet?wallet.officialSources:terms?.sources.map(([title,url])=>({title,url}));
  const benefits=wallet?wallet.benefits:terms&&[...terms.credits,...terms.perks,...terms.covers];
  return {
    id:wallet?.id||'account:'+account.id,accountId:account.id,name:wallet?.name||account.name,
    type:account.accountType,openingDate:account.openingDate,opened:wallet?.opened??null,
    openingBalanceKnown:account.openingBalanceKnown,product:terms?.key??null,productName:terms?.name??null,
    rewardPlan:wallet?.rewardPlan??terms?.plan??null,verified:terms?(terms.verified||'2026-12-14'):null,
    officialSources:source||[],onlineLookup:false,benefits:(benefits||[]).map(b=>b.title),
    rewards:(terms?.rewards||[]).map(([rate,category,condition,details])=>({rate,category,condition,details})),
    note:terms?'随附资料库，未联网核实。请以发卡行条款为准。 / Offline catalog. Check issuer terms.':
      '未匹配资料库，仅登记卡片和本地账户。 / No catalog match. Local card and account only.',
  };
}

async function addCard(rt,args,apply) {
  const {source,type,request}=options(args);
  const batchId='luna-'+createHash('sha256').update(source).digest('hex');
  const id='assistant:'+batchId+':1';
  const {localDate}=await rt.send('status');
  // On retries reconstruct the original ledger start even if today has changed.
  const prior=await rt.query('accounts',{id});
  const intent=identify(rt.bridge,request,type,prior[0]?.name);
  if(!prior.length&&intent.product?.key==='amex'){
    for(const module of ['flowNodes','archivedFlowNodes']){
      const cards=await rt.query(module);
      check(!cards.some(c=>c.cardType==='信用卡'&&mixedGold(c.name)),
        '已有相似名称的卡片，请核对原卡和归档 / Check the existing or archived Gold card.');
    }
  }
  const data={name:intent.name,accountType:intent.type,openingDate:prior[0]?.openingDate||localDate,
    openingBalanceKnown:false,openingBalanceCents:0,...(intent.product&&{walletProduct:intent.product.key})};
  const operations=[{module:'accounts',action:'create',data}];
  const result=apply?await rt.post(batchId,operations):await rt.send('preview',{raw:{version:1,batchId,operations}});
  if(!apply&&!result.alreadyApplied){
    const account=result.operations[0].after;
    check(account.id===id&&account.accountType===intent.type,'Card preview mismatch.');
    return {...result,card:summary(rt.bridge,intent.product,localDate,account)};
  }
  const accounts=await rt.query('accounts',{id}),cards=await rt.query('walletCards',{accountId:id});
  const account=accounts[0],card=cards[0];
  check(accounts.length===1&&cards.length===1&&account.active&&!account.deleted&&card.active&&
    card.id==='account:'+id&&account.accountType===intent.type&&card.cardType===(intent.type==='credit'?'信用卡':'借记卡')&&
    card.product===intent.product?.key,'卡片已变更、归档或未正确关联，请核对原卡 / Verify the original card and account.');
  return {...result,card:summary(rt.bridge,intent.product,localDate,account,card)};
}
module.exports={addCard};
