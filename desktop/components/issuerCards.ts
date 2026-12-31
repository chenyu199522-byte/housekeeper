import catalog from '../assets/cards/catalog.json';
import {isBusinessSapphire,walletProductKey} from '../services/walletCardType';
import './issuer-cards.css';

// These are display slots only. No bank, card type, rewards or payout ID
// is ever written back from an image match.
const products:Readonly<Record<string,string>>={
  chasedebit:'lion-red',apple:'lion-gold',applecash:'lion-purple',uber:'lion-black',x:'lion-silver',
  amex:'amex',sapphire:'sapphire',sapphireBusiness:'sapphireBusiness',
  current:'issuer-current',venmo:'issuer-venmo',paypal:'issuer-paypal',onepay:'issuer-onepay',
  walmart:'issuer-walmart',varo:'issuer-varo',spruce:'issuer-spruce',
};
export function productPicture(name:string,credit:boolean,product?:string) {
  const key=product || walletProductKey(name);
  if(key && Object.hasOwn(products,key) && credit===['amex','sapphire','sapphireBusiness'].includes(key))return products[key];
  if(!credit)return;
  if(isBusinessSapphire(name))return 'sapphireBusiness';
  const label=name.replace(/[®™℠]/g,'').trim();
  if(/^(?:chase\s+)?sapphire reserve(?: card)?$/i.test(label))return 'sapphireReserve';
  if(/^chase freedom(?: card)?$/i.test(label))return 'freedom';
  if(/^(?:(?:american express|amex) (?:personal )?gold(?: card)?|(?:美国)?运通(?:个人)?金卡)$/i.test(label))return 'amex';
}

export function issuerURL(slot?:string) {
  const key=slot?.startsWith('card.')?slot.slice(5):'';
  if(Object.hasOwn(catalog,key))return './assets/cards/'+catalog[key as keyof typeof catalog].file;
}
