import type {User} from '../types';
import {financeChanged,readCollection} from './financeCatalog';
import {financeWrite} from './financeWriteQueue';
import {storageSetBatch} from './storage';
import {db} from './db';
import {cardFlowStateOf,flowNodes} from './cardFlowModel';
import {applyBenefit,setWalletProfile,type BenefitInput,type ProfileFields} from './walletBenefits';

// Wallet metadata shares the normal serialized profile writer. It must not
// materialize a template, create transactions, or persist a stale User snapshot.
export function changeWallet(id:string,edit:(next:User)=>void){
  return financeWrite(async()=>{
    const users=readCollection<User>('chronos_users');
    const user=users.find(u=>u.id===id);
    if(!user||db.profile.getCurrentUser()?.id!==id)throw Error('个人资料已切换。请重新打开卡片。');
    const next={...user};
    edit(next);
    if(next.cardFlow===user.cardFlow)return;
    await storageSetBatch([
      ['chronos_users',JSON.stringify(users.map(u=>u===user?next:u))],
      ['chronos_current_user',JSON.stringify(next)]
    ]);
    financeChanged();
    db.autosave(id);
  });
}
export const walletWrite={
  profile:(id:string,nodeId:string,patch:ProfileFields,revision:number)=>changeWallet(id,user=>setWalletProfile(user,nodeId,patch,revision)),
  benefit:(id:string,nodeId:string,input:BenefitInput,date:string)=>changeWallet(id,user=>applyBenefit(user,nodeId,input,date,'manual')),
  deleted:(id:string,nodeId:string,deleted:boolean)=>changeWallet(id,user=>{
    const state=cardFlowStateOf(user);
    if(flowNodes(user,state).filter(n=>n.id===nodeId&&n.inLibrary!==false).length!==1)throw Error('找不到唯一的卡片。');
    const ids=state.libraryDeletedIds??[];
    if(ids.includes(nodeId)===deleted)return;
    state.libraryDeletedIds=deleted?[...ids,nodeId]:ids.filter(n=>n!==nodeId);
    if(!state.libraryDeletedIds.length)delete state.libraryDeletedIds;
    if(state.libraryArchivedIds?.includes(nodeId)){
      state.libraryArchivedIds=state.libraryArchivedIds.filter(n=>n!==nodeId);
      if(!state.libraryArchivedIds.length)delete state.libraryArchivedIds;
    }
    user.cardFlow=state;
  })
};
