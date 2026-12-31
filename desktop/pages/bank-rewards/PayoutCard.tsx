import React, {useId, useMemo, useState} from 'react';
import {CreditCard} from 'lucide-react';
import type {User} from '../../types';
import {accountCardDisplayName, accountNode, cardDisplayName, cardFlowStateOf, flowNodes} from '../../services/cardFlowModel';
import {profileOf, walletProduct} from '../../services/walletBenefits';
import {accountLast4} from '../../components/asset-metal/CardLast4';
import {WalletFace, walletIdentity} from '../../components/WalletFace';
import FinanceFilterMenu from '../../components/FinanceFilterMenu';
import {language} from './RewardTaskLabels';
import {Field} from './ui';
import './PayoutCard.css';

// Resolve by the bound asset ID. Never pick a card by issuer, name or suffix.
function cardResolver(user:User) {
  const t=language(user.language==='en');
  const accounts=new Map(user.financeAccounts?.map(a=>[a.id,a]));
  const nodes=new Map(flowNodes(user,cardFlowStateOf(user)).map(n=>[n.accountId,n]));
  return (id?:string)=>{
    const account=accounts.get(id);
    const node=account&&(nodes.get(id)||accountNode(account));
    const identity=node&&walletIdentity(user,node,walletProduct(node,profileOf(user,node.id)));
    const last4=account&&accountLast4(user,account.id);
    const accountName=account ? accountCardDisplayName(account) : id?t('原账户已停用','Account unavailable'):t('待设置','Not set');
    const alias=cardDisplayName(identity?.face.alias||'');
    const name=alias&&alias!==accountName?alias+' · '+accountName:accountName;
    const status=account&&(account.deleted||account.active===false)?t('已停用','Inactive'):'';
    const label=[name,last4&&'••'+last4,status].filter(Boolean).join(' · ');
    // The suffix sits next to the picture where it remains legible at small sizes.
    const icon=identity
      ? <span className="br-pay-face"><WalletFace identity={{...identity,last4:undefined}} small/></span>
      : <CreditCard size={17} aria-hidden/>;
    return {name,label,icon,last4,status};
  };
}

export function PayoutCard({user,accountId,caption,compact=false}:{
  user:User;accountId?:string;caption?:string;compact?:boolean;
}) {
  const card=useMemo(()=>cardResolver(user)(accountId),[user,accountId]);
  return <span className="br-pay-card" data-mini={compact||undefined} title={card.label}>
    {card.icon}
    <span className="br-pay-text">
      {caption&&<span className="br-pay-caption">{caption}</span>}
      <span className="br-pay-name">{card.name}</span>
      {card.last4&&<span className="br-pay-tail">••{card.last4}</span>}
      {card.status&&<span className="br-pay-caption">{card.status}</span>}
    </span>
  </span>;
}

type PickerProps={
  user:User;value?:string;inherited?:string;onChange:(id?:string)=>void;label:string;
  disabled?:boolean;expanded?:boolean;offerField?:boolean;
};
export function AccountSelect({user,value,inherited,onChange,label,disabled,expanded,offerField}:PickerProps) {
  const t=language(user.language==='en');
  const [search,setSearch]=useState('');
  const name=useId();
  const options=useMemo(()=>{
    const resolve=cardResolver(user);
    const card=resolve(inherited);
    const choices=[{value:'',label:(inherited?t('沿用平台 · ','Use platform · '):'')+card.label,icon:card.icon,disabled:false}];
    const accounts=user.financeAccounts||[];
    if(value&&!accounts.some(a=>a.id===value))choices.push({...resolve(value),value,disabled:true});
    for(const account of accounts){
      // Preserve the two editors' existing legacy-account eligibility.
      const inactive=!!account.deleted||(offerField?account.active===false:!account.active);
      if(!inactive||account.id===value)choices.push({...resolve(account.id),value:account.id,disabled:inactive});
    }
    return choices;
  },[user,inherited,value,offerField]);

  if(!expanded)return <Field label={label}>
    <FinanceFilterMenu buttonClassName="br-pay-picker" options={options} label={label} value={value||''}
      disabled={disabled} searchable={options.length>10} onChange={id=>onChange(id||undefined)}/>
  </Field>;

  const query=search.trim().toLocaleLowerCase();
  const visible=options.filter(o=>o.label.toLocaleLowerCase().includes(query));
  return <fieldset className="br-pay-list" disabled={disabled}>
    <legend>{label}</legend>
    {options.length>10&&<input type="search" aria-label={t('搜索账户','Search accounts')} placeholder={t('搜索账户或尾号','Search account or last four')}
      value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>}
    <div>
      {visible.map(o=><label key={o.value} data-selected={o.value===(value||'')} data-inactive={o.disabled}>
        {o.icon}<span>{o.label}</span>
        <input type="radio" name={name} value={o.value} checked={o.value===(value||'')} disabled={o.disabled}
          onChange={()=>onChange(o.value||undefined)}/>
      </label>)}
      {!visible.length&&<p role="status">{t('无匹配账户','No matching accounts')}</p>}
    </div>
  </fieldset>;
}
