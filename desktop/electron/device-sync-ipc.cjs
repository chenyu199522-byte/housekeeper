'use strict';

// Installed only in the main desktop window. A portable profile cannot choose
// a sync destination on behalf of this device.
function installDeviceSync({ipcMain,store,authorize,resolveFolder,select}) {
  const actions=new Set(['status','create','join','configure','disable','exchange','finish','export-key','restore-plan','forget',
    'devices','priority','local-primary']);
  const scopes=new Set(['finance','journal','all']);
  let selection, choosing=false,restorePlan,session=0;
  function checkSession(userId,current) {
    authorize(userId);
    if (current!==session) throw Error('Sync session changed');
  }
  async function pairedProfiles(userId,ids,current) {
    const paired=[];
    for (const id of ids) {
      checkSession(userId,current);
      const {accountId,spaceId,deviceId,folder,scope,needsScope}=await store.command(id,'status');
      if (spaceId) paired.push({id,accountId,spaceId,deviceId,folder,scope,needsScope});
    }
    checkSession(userId,current);
    return paired;
  }
  ipcMain.handle('katanos:chooseSyncFolder',async (event,userId)=>{
    const current=session;
    authorize(userId);
    if (choosing) throw Error('Folder picker already open');
    choosing=true;
    selection=undefined;
    try {
      const path=await select(event);
      if (!path) return null;
      const folder=await resolveFolder(path);
      checkSession(userId,current);
      selection={userId,folder};
      return folder;
    } finally {
      choosing=false;
    }
  });
  ipcMain.handle('katanos:deviceSync',async (_event,userId,action,payload)=>{
    const current=session;
    authorize(userId);
    if (!actions.has(action)) throw Error('Unknown sync operation');
    // A multi-profile restore can replace another profile on this machine.
    // Only a short-lived reviewed plan may detach those replicas. No secret
    // from an inactive profile crosses the IPC boundary.
    if (action==='restore-plan') {
      const ids=payload?.ids;
      if (!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!id.trim()||id.length>255))
        throw Error('Invalid restore profiles');
      const paired=await pairedProfiles(userId,[...new Set(ids)],current);
      const token=require('node:crypto').randomUUID();
      restorePlan={userId,token,ids:[...new Set(ids)],paired};
      return {token,paired:paired.map(({id,folder})=>({id,folder}))};
    }
    if (action==='forget') {
      const plan=restorePlan;
      restorePlan=undefined;
      if (!plan||plan.userId!==userId||plan.token!==payload?.token||
          JSON.stringify(await pairedProfiles(userId,plan.ids,current))!==JSON.stringify(plan.paired))
        throw Error('Review the restore again');
      for (const {id} of plan.paired) {
        checkSession(userId,current);
        await store.command(id,'forget');
      }
      checkSession(userId,current);
      return;
    }
    if (action==='create'||action==='join'||action==='configure') {
      if (typeof payload?.automatic!=='boolean') throw Error('Missing sync preference');
      if (Object.hasOwn(payload,'mirror')&&(action!=='join'||payload.mirror!==true))
        throw Error('Desktop can only join a mirror as a receiver');
      if (action==='configure') {
        if (Object.hasOwn(payload,'scope')) throw Error('Sync scope is fixed for this space');
        payload={automatic:payload.automatic};
      }
      else {
        if (!scopes.has(payload.scope)) throw Error('Choose the sync scope');
        const account=typeof payload.account==='string'?payload.account.normalize('NFKC').trim().toLowerCase():'';
        const password=payload.password;
        if (!/^[\p{L}\p{N}@.+_-]{3,80}$/u.test(account)||typeof password!=='string'||!password.trim()||
            [...password].length<12||[...password].length>128) throw Error('Invalid sync credentials');
        const granted=selection;
        if (!granted || granted.userId!==userId || granted.folder!==payload.folder ||
            await resolveFolder(granted.folder)!==granted.folder || granted!==selection)
          throw Error('Choose the sync folder again');
        const {folder,automatic,key,scope,mirror}=payload;
        if (action==='join' && (typeof key!=='string'||!key.trim()||key.length>1024)) throw Error('Invalid pairing key');
        if (action==='join'&&key.trim().startsWith('HKM1-')!==(mirror===true))
          throw Error('Mirror mode mismatch');
        payload={folder,automatic,scope,account,password,...(action==='join'?{key:key.trim()}:{}),
          ...(mirror?{mirror:true}:{})};
      }
    }
    if (action!=='status' && action!=='disable') {
      checkSession(userId,current);
      const state=await store.command(userId,'status');
      if (action==='local-primary') {
        if (state.enabled||state.loggedIn||state.accountId||state.spaceId||state.mirror||state.needsScope||
            payload?.confirm!==true||typeof payload.localPrimary!=='boolean')
          throw Error('Confirm the local preference on an unpaired profile');
        payload={confirm:true,localPrimary:payload.localPrimary};
      } else if (action==='create'||action==='join') {
        if (state.loggedIn||(state.accountId&&(action==='create'||payload.account!==state.account)))
          throw Error('Sign in to the linked account');
        if (state.accountId&&!!state.mirror!==!!payload.mirror) throw Error('Mirror mode mismatch');
        if (state.needsScope&&(action!=='join'||payload.scope!=='all')||
            state.scope!==undefined&&state.scope!==payload.scope)
          throw Error('Sync scope mismatch');
      } else if (!(action==='export-key'&&state.needsScope===true&&state.canExportKey===true)) {
        if (!state.loggedIn||!state.enabled||state.needsScope||!scopes.has(state.scope)) throw Error('Sync sign-in required');
        if (action==='devices'||action==='priority') {
          // Bind a selection to the profile, account and device that displayed it.
          if (state.mirror||!state.accountId||!state.spaceId||!state.deviceId||
              state.accountId!==payload?.accountId||state.spaceId!==payload.spaceId||state.deviceId!==payload.localDeviceId)
            throw Error('Sync account changed');
          if (action==='devices') payload={};
          else {
            const {deviceId,revision,confirm}=payload;
            if (typeof deviceId!=='string'||(deviceId!=='off'&&!/^[a-f0-9]{32}$/.test(deviceId))||
                typeof revision!=='string'||!/^[a-f0-9]{64}$/.test(revision)||confirm!==true)
              throw Error('Review the primary device again');
            payload={deviceId,revision,confirm};
          }
        }
        if (action==='exchange'&&payload?.scope!==state.scope) throw Error('Sync scope mismatch');
        if (action==='exchange'&&state.mirror) {
          if (state.role!=='receiver'||payload.resolveLocal||payload.resolution) throw Error('Receive only');
          if (payload.mirrorReviewId!==undefined&&
              (typeof payload.mirrorReviewId!=='string'||!payload.mirrorReviewId||
                payload.mirrorReviewId!==state.localReview?.reviewId)) throw Error('Review the local records again');
        }
      }
    }
    checkSession(userId,current);
    const result=await store.command(userId,action,payload);
    if (action==='create'||action==='join'||action==='disable') selection=restorePlan=undefined;
    // The session may have locked while filesystem or credential work ran.
    checkSession(userId,current);
    if (action==='create') {
      const {key,...status}=result;
      return status;
    }
    return result;
  });
  return ()=>{session++;selection=restorePlan=undefined;};
}
module.exports={installDeviceSync};
