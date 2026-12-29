import {syncStatus,syncDevices,setPrimaryDevice,changeSync,syncReady} from './deviceSync';

type Selection={space:string;target:string;revision:string;confirm:boolean};
// Only reachable through the unlocked desktop assistant. No credentials,
// paths, account changes, pairing or ledger writes cross this command.
export async function readOrSelectPrimary(userId:string, selection?:Selection){
  const state=await syncStatus(userId);
  if(selection!==undefined && (!selection||typeof selection!=='object'||selection.confirm!==true||
      typeof selection.target!=='string'||Object.keys(selection).sort().join(',')!=='confirm,revision,space,target'))
    throw Error('Review the primary device first');
  if(!state.accountId&&!state.spaceId&&!state.enabled&&!state.loggedIn){
    const revision=state.localPrimary?'local-on':'local-off';
    let preferred=!!state.localPrimary;
    if(selection){
      if(selection.space!=='local'||selection.revision!==revision||!['self','off'].includes(selection.target))
        throw Error('Check the current profile and preference');
      preferred=selection.target==='self';
      await changeSync(userId,'local-primary',{confirm:true,localPrimary:preferred});
      const check=await syncStatus(userId);
      if(check.accountId||check.spaceId||check.enabled||!!check.localPrimary!==preferred)
        throw Error('Local preference changed');
    }
    return {userId,paired:false,localPrimary:preferred,automatic:false,spaceId:'local',
      priority:{deviceId:preferred?'self':null,conflicts:0,revision:preferred?'local-on':'local-off'},
      route:{execution:preferred?'local':'pause',recorded:false}};
  }
  if(!syncReady(state)||state.mirror)throw Error('A signed-in two-way space is required');
  let info=await syncDevices(userId,state);
  if(selection){
    const target=selection.target==='self'?info.deviceId:selection.target;
    if(selection.space!==state.spaceId||selection.revision!==info.priority.revision||
       !(target==='off'||info.devices.includes(target)))throw Error('Refresh the space and primary device');
    info=await setPrimaryDevice(userId,state,info,target);
  }
  const selected=info.priority.deviceId;
  const execution=(!selected||info.priority.conflicts)?'pause':selected===info.deviceId?'local':'remote';
  return {userId,paired:true,automatic:state.automatic,accountId:state.accountId,spaceId:state.spaceId,
    scope:state.scope,...info,route:{execution,deviceId:selected,
      kind:selected?info.deviceKinds[selected]??null:null,recorded:false}};
}
