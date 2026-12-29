import {db} from './db';

export const syncScopes=['finance','journal','all'] as const;
export type SyncScope=typeof syncScopes[number];
export function isSyncScope(value:unknown):value is SyncScope {
  return syncScopes.some(scope=>scope===value);
}

export interface SyncStatus {
  enabled:boolean;
  loggedIn:boolean;
  scope?:SyncScope;
  needsScope?:boolean;
  canExportKey?:boolean;
  account?:string;
  accountId?:string;
  automatic:boolean;
  folder?:string;
  lastSuccess?:string;
  nextDue?:string;
  error?:string;
  conflicts?:number;
  details?:string[];
  sent?:number;
  received?:number;
  deviceId?:string;
  spaceId?:string;
  localPrimary?:boolean;
  mirror?:boolean;
  role?:'receiver'|'publisher';
  generation?:number;
  waiting?:boolean;
  noticePending?:boolean;
  lastReceivedAt?:string;
  localReview?:{count:number;reviewId:string;generation:number};
}
export function syncReady(state:SyncStatus) {
  return state.enabled&&state.loggedIn&&!state.needsScope&&isSyncScope(state.scope)&&
    (!state.mirror||state.role==='receiver');
}
type Action='create'|'join'|'configure'|'disable'|'sync'|'resolve'|'local-primary';
export const syncEvent='katanos:device-sync';
let busy=false;
export const deviceSyncBusy=()=>busy;
function announce(checkedProfile?:string) {
  window.dispatchEvent(new CustomEvent(syncEvent,{detail:{checkedProfile}}));
}

function checkOwner(userId:string) {
  const native=window.katanos;
  if (!native?.deviceSync || native.demoMode || db.profile.getCurrentUser()?.id!==userId)
    throw Error('Sync is unavailable for this profile');
  return native;
}
function invokeFor(userId:string) {
  return async (action:string,payload?:unknown)=>{
    const result=await checkOwner(userId).deviceSync!(userId,action,payload);
    checkOwner(userId);
    return result;
  };
}
export function syncStatus(userId:string):Promise<SyncStatus> {
  return invokeFor(userId)('status');
}
export function syncProfileName(userId:string) {
  const user=db.profile.getCurrentUser();
  return user?.id===userId&&typeof user.username==='string'?user.username:'';
}
export function suggestedSyncAccount(userId:string) {
  const name=syncProfileName(userId).normalize('NFKC').trim();
  return name&&/^[\p{L}\p{N}@.+_-]{3,80}$/u.test(name.toLowerCase())?name:'';
}
export interface SyncDevices {
  deviceId:string;
  devices:string[];
  deviceKinds:Record<string,'windows'|'mac'|'linux'|'luna'>;
  priority:{deviceId:string|null;conflicts:number;revision:string};
}
function binding(status:SyncStatus) {
  if (!syncReady(status)||status.mirror||!status.accountId||!status.spaceId||!status.deviceId)
    throw Error('A paired two-way sync account is required');
  return {accountId:status.accountId,spaceId:status.spaceId,localDeviceId:status.deviceId};
}
export async function syncDevices(userId:string,status:SyncStatus):Promise<SyncDevices> {
  const result=await invokeFor(userId)('devices',binding(status));
  if (result.deviceId!==status.deviceId||!result.devices?.includes(status.deviceId)||!result.priority?.revision)
    throw Error('Refresh paired devices');
  return result;
}
export function setPrimaryDevice(userId:string,status:SyncStatus,shown:SyncDevices,deviceId:string) {
  return exclusiveProfileOperation(async()=>{
    if (shown.deviceId!==status.deviceId||(deviceId!=='off'&&!shown.devices.includes(deviceId)))
      throw Error('Review the paired devices');
    const saved:SyncDevices=await invokeFor(userId)('priority',{...binding(status),deviceId,
      revision:shown.priority.revision,confirm:true});
    const verified=await syncDevices(userId,status);
    if (verified.priority.conflicts||verified.priority.deviceId!==(deviceId==='off'?null:deviceId)||
        verified.priority.revision!==saved.priority.revision) throw Error('Primary device changed');
    return verified;
  });
}
export async function pairingKey(userId:string):Promise<string> {
  const {key}=await invokeFor(userId)('export-key');
  if (typeof key!=='string'||!key) throw Error('No pairing key');
  return key;
}
export interface RestorePlan {
  token:string;
  paired:{id:string;folder:string}[];
}
export async function planRestore(userId:string,ids:string[]):Promise<RestorePlan|undefined> {
  if (!window.katanos?.deviceSync) return;
  return invokeFor(userId)('restore-plan',{ids:[...new Set(ids)]});
}
export function restoreWithoutSync(userId:string,plan:RestorePlan|undefined,payload:Parameters<typeof db.restore>[0]) {
  return exclusiveProfileOperation(async()=>{
    if (!plan) return db.restore(payload);
    await db.restore(payload,async()=>{await invokeFor(userId)('forget',{token:plan.token});});
  });
}

// A restore can replace the active profile and reload the renderer. Do not
// let it overlap a local merge, pairing, or a pending write to the shared folder.
export async function exclusiveProfileOperation<T>(work:()=>Promise<T>,checkedProfile?:string):Promise<T> {
  if (busy) throw Error('A profile operation is already running');
  busy=true;
  announce();
  try { return await work(); }
  finally { busy=false; announce(checkedProfile); }
}
export function changeSync(userId:string,action:Action,payload?:unknown,manual=true) {
  const joinMirror=action==='join'&&(payload as {mirror?:boolean})?.mirror===true;
  const receiveNow=joinMirror&&(payload as {automatic?:boolean}).automatic===true;
  return exclusiveProfileOperation(async ():Promise<SyncStatus>=>{
    const invoke=invokeFor(userId);
    if ((action==='create'||action==='join')&&!isSyncScope((payload as {scope?:unknown})?.scope))
      throw Error('Choose the sync scope');
    const review=(payload as {mirrorReviewId?:unknown})?.mirrorReviewId;
    if (review!==undefined&&(action!=='sync'||!manual||typeof review!=='string'||!review.trim()))
      throw Error('Review the local records first');
    if (joinMirror) {
      if (typeof (payload as {automatic?:unknown}).automatic!=='boolean') throw Error('Missing sync preference');
      const {key:discard,...paired}=await invoke('join',payload);
      if (!paired.mirror||!syncReady(paired)||paired.scope!==(payload as {scope:SyncScope}).scope||
          paired.automatic!==receiveNow) throw Error('Expected a matching receiver');
      // Manual pairing stops at the manifest. Do not load or exchange any records.
      if (!receiveNow) return paired;
    }
    if (action==='sync'||action==='resolve'||receiveNow) {
      const {runSync}=await import('./syncReplica');
      checkOwner(userId);
      const result=typeof review==='string'
        ?await runSync(userId,invoke,true,false,review)
        :await runSync(userId,invoke,manual,action==='resolve');
      checkOwner(userId);
      // syncReplica calls financeChanged after flushing the write. It already
      // emits katanos:profile-changed once for the entire received batch.
      return result;
    }
    const {key:discard,...state}=await invoke(action,payload);
    if (action==='local-primary'&&(state.accountId||state.spaceId||state.enabled||
        state.localPrimary!==(payload as {localPrimary:boolean}).localPrimary)) throw Error('Local preference not saved');
    return state;
  },action==='sync'||receiveNow?userId:undefined);
}

const retryDelay=60_000;
const mirrorInterval=60_000;
export function scheduleDeviceSync(userId:string) {
  if (!userId||window.katanos?.demoMode||!window.katanos?.deviceSync) return;
  let active=true,checking=false,rerun=false,automatic=true,running=false,receiver=false,timer:number|undefined;
  const schedule=(delay:number)=>{
    window.clearTimeout(timer);
    if (active) timer=window.setTimeout(check,delay);
  };
  async function check() {
    if (!active||busy) return;
    if (checking) { rerun=true; return; }
    checking=true;
    try {
      const state=await syncStatus(userId);
      if (!active||busy) return;
      receiver=state.mirror===true;
      automatic=syncReady(state)&&state.automatic;
      if (!automatic) return;
      const due=Date.parse(state.nextDue||'');
      if (!receiver&&due>Date.now()) { schedule(Math.min(due-Date.now(),3_600_000)); return; }
      running=true;
      const result=await changeSync(userId,'sync',undefined,false);
      if (!active||!syncReady(result)||!result.automatic) return;
      if (receiver) {
        // A pending local review may be approved on Dot. Poll for the
        // decision without ever providing an approval from the timer.
        schedule(mirrorInterval);
        return;
      }
      const next=Date.parse(result.nextDue||'')-Date.now();
      schedule(next>0?Math.min(next,3_600_000):retryDelay);
    } catch {
      // Missing mount, unavailable keychain or a locked session. No fallback path.
      schedule(receiver?mirrorInterval:retryDelay);
    } finally {
      running=false;
      checking=false;
      if (rerun) { rerun=false; schedule(1000); }
    }
  }
  const wake=()=>{if (automatic&&!running) schedule(1000);};
  const changed=(event:Event)=>{
    if (running||busy) return;
    automatic=true;
    // A manual pull or a mirror join just tried the exchange. Do not launch
    // another one in response to its own status refresh.
    if ((event as CustomEvent).detail?.checkedProfile===userId) {
      rerun=false;
      schedule(mirrorInterval);
      return;
    }
    if (checking) rerun=true;
    else wake();
  };
  window.addEventListener('focus',wake);
  window.addEventListener('online',wake);
  window.addEventListener(syncEvent,changed);
  schedule(3000);
  return ()=>{
    active=false;
    window.clearTimeout(timer);
    window.removeEventListener('focus',wake);
    window.removeEventListener('online',wake);
    window.removeEventListener(syncEvent,changed);
  };
}
