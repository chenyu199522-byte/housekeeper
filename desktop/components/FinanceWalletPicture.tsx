import React, {useLayoutEffect, useRef, useState} from 'react';
import type {FinanceAssetAccount, User} from '../types';
import {FinanceArtwork} from './FinanceArtwork';
import {bankMark} from './FinanceCardMark';
import {walletFaces,productFaces} from './financeCardArtwork';
import {productPicture} from './issuerCards';
const sources={...walletFaces,...productFaces,sapphireBusiness:walletFaces['lion-blue'],sapphireReserve:walletFaces['lion-blue'],freedom:walletFaces['lion-blue']};
type Artwork = keyof typeof sources;
const artworkByBank: Record<string, Partial<Record<'debit' | 'credit', Artwork>>> = {
  chase:{debit:'lion-red', credit:'lion-blue'},
  apple:{debit:'lion-purple', credit:'lion-gold'},
  x:{debit:'lion-silver'},
  uber:{debit:'lion-black'},
  current:{debit:'issuer-current'},
  paypal:{debit:'issuer-paypal'},
  venmo:{debit:'issuer-venmo'},
  onepay:{debit:'issuer-onepay'},
  walmartcard:{debit:'issuer-walmart'},
  pnc:{debit:'issuer-pnc'},
  usbank:{debit:'issuer-usbank'},
  varo:{debit:'issuer-varo'},
  citi:{debit:'issuer-citi'},
  spruce:{debit:'issuer-spruce'},
};

export function walletPictureFor(bank:string,type?:FinanceAssetAccount['accountType']|'',name='',product?:string):Artwork|undefined {
  if(!type)return;
  const exact=productPicture(name,type==='credit',product);
  return exact&&Object.hasOwn(sources,exact)?exact as Artwork:artworkByBank[bank]?.[type];
}

// Suppress only the fixed labels already printed on the generated artwork.
const printedNames: Partial<Record<Artwork, RegExp>> = {
  'issuer-current': /\bcurrent\b/i,
  'issuer-paypal': /\bpay\s*pal\b|贝宝/i,
  'issuer-venmo': /\bvenmo\b/i,
  'issuer-onepay': /\bone[\s-]*pay\b/i,
  'issuer-citi': /\bciti(?:bank)?\b|花旗(?:银行)?/i,
  'issuer-pnc': /\bpnc(?:\s+bank)?\b/i,
  'issuer-usbank': /\bu[.\s]*s[.\s-]*bank\b|美国合众(?:银行)?/i,
  'issuer-varo': /\bvaro\b/i,
  'issuer-spruce': /\bspruce\b/i,
};

/** Keep the user's distinguishing account text, including suffixes and card numbers. */
export function walletFaceCaption(artwork: Artwork | undefined, name: string) {
  const printed = artwork && printedNames[artwork];
  if (!printed || !printed.test(name)) return name;
  return name.replace(printed,'').replace(/\s{2,}/g,' ').replace(/^[\s·/|:：–—-]+|[\s·/|:：–—-]+$/g,'');
}

const pictures = new Map<Artwork,HTMLImageElement>();

function picture(artwork:Artwork) {
  const existing = pictures.get(artwork);
  if (existing) return existing;
  const image = new Image();
  image.src = sources[artwork];
  pictures.set(artwork,image);
  void image.decode?.().catch(()=>{ if (!image.naturalWidth && pictures.get(artwork)===image) pictures.delete(artwork); });
  return image;
}

export function prepareWalletPictures(accounts:User['financeAccounts']) {
  for (const account of accounts ?? []) {
    if (account.deleted || account.inFoldedGroup) continue;
    const artwork = walletPictureFor(bankMark(account.name).key, account.accountType,account.name);
    if (artwork) picture(artwork);
  }
}

export default function FinanceWalletPicture({artwork}:{artwork:Artwork}) {
  return <FinanceArtwork slot={'card.'+artwork} className="fo-wallet-picture" artwork={artwork}>
    <React.Fragment key={artwork}><WalletCanvas artwork={artwork}/></React.Fragment>
  </FinanceArtwork>;
}

function WalletCanvas({artwork}:{artwork:Artwork}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed,setFailed] = useState<Artwork>();
  useLayoutEffect(()=>{
    const canvas = ref.current;
    if (!canvas) return;
    const image = picture(artwork);
    const fail = () => {
      if (pictures.get(artwork) === image) pictures.delete(artwork);
      setFailed(artwork);
    };
    const paint = () => {
      try {
        canvas.width=image.naturalWidth;
        canvas.height=image.naturalHeight;
        const context=canvas.getContext('2d');
        if (context) context.drawImage(image,0,0); else fail();
      } catch { fail(); }
    };
    if (image.complete) { if(image.naturalWidth) paint(); else fail(); }
    else { image.addEventListener('load',paint,{once:true});image.addEventListener('error',fail,{once:true}); }
    return ()=>{image.removeEventListener('load',paint);image.removeEventListener('error',fail);};
  },[artwork]);
  if(failed===artwork) {
    const issuer:Partial<Record<Artwork,string>>={'issuer-current':'Current','issuer-paypal':'PayPal','issuer-venmo':'Venmo','issuer-onepay':'OnePay','issuer-pnc':'PNC','issuer-usbank':'U.S. Bank','issuer-varo':'Varo','issuer-citi':'Citi','issuer-spruce':'Spruce'};
    return <svg aria-hidden="true" className="fo-wallet-picture" data-artwork={artwork} data-artwork-fallback="" viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice">
      <rect width="160" height="100" fill="#263749"/>
      {issuer[artwork] ? <text x="12" y="44" fontFamily="system-ui,sans-serif" fontWeight="650" fontSize="29" fill="#f4f7fb">{issuer[artwork]}</text>
        : <g stroke="#e3ebf2" strokeWidth="3" fill="none"><rect x="14" y="18" width="35" height="24" rx="4"/><path d="M14 26h35"/></g>}
    </svg>;
  }
  return <canvas key={artwork} ref={ref} className="fo-wallet-picture" data-artwork={artwork} aria-hidden="true"/>;
}
