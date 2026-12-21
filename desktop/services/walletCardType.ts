import {canonicalCardType} from './cardFlowModel';
import {walletProducts} from './walletProducts';

type Kind='信用卡'|'借记卡';
const key=(s:string)=>s.replace(/[®™℠]/g,'').normalize('NFKC').toLowerCase().replace(/[\s·.（）()_-]+/g,'');
// Exact, complete product names only. Reserve alone is a different card.
// Keep the user's original spelling for display and receipts.
const business=/^(?:(?:大通(?:银行)?|chase)?(?:(?:商业蓝宝石|蓝宝石商业)(?:卡|信用卡)?|(?:sapphirereserveforbusiness|sapphirebusiness)(?:card|creditcard)?)|大同商业蓝宝石卡)$/;
const preferred=/^(?:chase|大通(?:银行)?)?(?:sapphirepreferred(?:card)?|蓝宝石优先卡|蓝宝石preferred)$/;
export const isBusinessSapphire=(name:string):boolean=>business.test(key(name));
export const walletCardNameKey=(name:string):string=>isBusinessSapphire(name)?'商业蓝宝石':key(name);

/** Resolve only public product names. A wallet nickname never chooses a product. */
export function walletProductKey(label:string):string|undefined {
  if(walletProducts.some(p=>p.key===label))return label;
  const s=key(label);
  if(business.test(s))return 'sapphireBusiness';
  if(preferred.test(s))return 'sapphire';
  const matches=walletProducts.filter(p=>key(p.name)===s||key(p.short)===s);
  return matches.length===1?matches[0].key:undefined;
}

export function assertWalletProductMatch(name:string,product?:string) {
  if(!product)return;
  if(isBusinessSapphire(name)&&product!=='sapphireBusiness')
    throw Error('商业蓝宝石不能套用个人蓝宝石或其他卡片的权益产品。');
  if(product==='sapphireBusiness'&&(preferred.test(key(name))||/^(?:chase)?sapphirereserve(?:card)?$/.test(key(name))))
    throw Error('个人蓝宝石不能套用商业蓝宝石的权益产品。');
}

export function declaredCardType(type:string):Kind|undefined {
  const value=canonicalCardType(type);
  return value==='信用卡'||value==='借记卡'?value:undefined;
}

/** Do not infer the type from the issuer, payment platform or bank name alone. */
export function inferWalletCardType(name:string):Kind|undefined {
  const s=key(name);
  if(business.test(s))return '信用卡';
  const credit=/信用卡|creditcard/.test(s),debit=/借记卡|储蓄卡|debitcard/.test(s);
  if(credit||debit)return credit&&debit?undefined:credit?'信用卡':'借记卡';
  if(preferred.test(s)||/^(?:(?:americanexpress|amex)(?:personal)?gold(?:card)?|(?:美国)?运通(?:个人)?金卡)$/.test(s))
    return '信用卡';
  const known=walletProducts.find(p=>key(p.name)===s||key(p.short)===s);
  return known?(known.type==='credit'?'信用卡':'借记卡'):undefined;
}

export function resolveNewCardType(name:string,declared?:string,product?:string) {
  const inferred=inferWalletCardType(name);
  const kind=declaredCardType(declared??'');
  const template=product&&walletProducts.find(p=>p.key===product);
  const templateType=template?(template.type==='credit'?'信用卡':'借记卡'):undefined;
  if(new Set([inferred,kind,templateType].filter(Boolean)).size>1)
    throw Error('卡名、卡种与指定产品不一致，请核对信用卡或借记卡。');
  assertWalletProductMatch(name,product);
  return kind||declared||inferred||templateType;
}