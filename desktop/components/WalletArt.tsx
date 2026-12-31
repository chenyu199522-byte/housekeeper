import React from 'react';
import {Metal} from './asset-metal/Metal';
import {isBusinessSapphire} from '../services/walletCardType';
import {productFaces} from './financeCardArtwork';
import FinanceWalletPicture, {walletPictureFor} from './FinanceWalletPicture';
import {FinanceArtwork} from './FinanceArtwork';
import {bankMark} from './FinanceCardMark';
import {CreditCard} from 'lucide-react';
import './wallet-art.css';

export function WalletArt({product,small=false,name='',credit=false}:{product?:string;small?:boolean;name?:string;credit?:boolean}) {
  const cls = 'wallet-art'+(small?' is-mini':'');
  if(product==='sapphireBusiness'||(credit||product==='sapphire')&&isBusinessSapphire(name))return <FinanceArtwork className={cls} slot="card.sapphireBusiness"><span aria-hidden="true" className={cls}><Metal name={name||'Sapphire Business'} theme="navy" credit/></span></FinanceArtwork>;
  if(product==='amex'||product==='sapphire') {
    const className=cls+(product==='sapphire'?' is-sapphire':'');
    return <FinanceArtwork slot={'card.'+product} className={className}>
      <img className={className} src={productFaces[product]} alt=""/>
    </FinanceArtwork>;
  }
  const mark=bankMark(name);
  const art=walletPictureFor(mark.key,credit?'credit':'debit',name,product);
  return <span aria-hidden="true" className={cls}>{art?<FinanceWalletPicture artwork={art}/>:
    <FinanceArtwork slot={mark.slot}><CreditCard/></FinanceArtwork>}</span>;
}
