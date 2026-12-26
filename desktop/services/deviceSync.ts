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
}
export function syncReady(state:SyncStatus) {
  return state.enabled&&state.loggedIn&&!state.needsScope&&isSyncScope(state.scope);
}
type Action='create'|'join'|'configure'|'disable'|'sync'|'resolve';
export const syncEvent='katanos:device-sync';
let busy=false;
export const deviceSyncBusy=()=>busy;
function announce() {
  window.dispatchEvent(new Event(syncEvent));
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
export async function exclusiveProfileOperation<T>(work:()=>Promise<T>):Promise<T> {
  if (busy) throw Error('A profile operation is already running');
  busy=true;
  announce();
  try { return await work(); }
  finally { busy=false; announce(); }
}
export function changeSync(userId:string,action:Action,payload?:unknown,manual=true) {
  return exclusiveProfileOperation(async ():Promise<SyncStatus>=>{
    const invoke=invokeFor(userId);
    if ((action==='create'||action==='join')&&!isSyncScope((payload as {scope?:unknown})?.scope))
      throw Error('Choose the sync scope');
    if (action==='sync'||action==='resolve') {
      const {runSync}=await import('./syncReplica');
      checkOwner(userId);
      const result=await runSync(userId,invoke,manual,action==='resolve');
      checkOwner(userId);
      if (result.received) window.dispatchEvent(new Event('katanos:profile-changed'));
      return result;
    }
    const {key:discard,...state}=await invoke(action,payload);
    return state;
  });
}

const retryDelay=15*60_000;
export function scheduleDeviceSync(userId:string) {
  if (!userId||window.katanos?.demoMode||!window.katanos?.deviceSync) return;
  let active=true,checking=false,rerun=false,automatic=true,running=false,timer:number|undefined;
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
      automatic=syncReady(state)&&state.automatic;
      if (!automatic) return;
      const due=Date.parse(state.nextDue||'');
      if (due>Date.now()) { schedule(Math.min(due-Date.now(),3_600_000)); return; }
      running=true;
      const result=await changeSync(userId,'sync',undefined,false);
      if (!active||!syncReady(result)||!result.automatic) return;
      const next=Date.parse(result.nextDue||'')-Date.now();
      schedule(next>0?Math.min(next,3_600_000):retryDelay);
    } catch {
      // Missing mount, unavailable keychain or a locked session. No fallback path.
      schedule(retryDelay);
    } finally {
      running=false;
      checking=false;
      if (rerun) { rerun=false; schedule(1000); }
    }
  }
  const wake=()=>{if (automatic&&!running) schedule(1000);};
  const changed=()=>{
    if (running||busy) return;
    automatic=true;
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
