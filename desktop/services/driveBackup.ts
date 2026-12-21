import {db} from './db';
import {financeWrite} from './financeWriteQueue';
import {flushPendingEdits} from './pendingEdits';

// Runs only after the real profile has loaded, including while minimized to tray.
// Reopening or resuming checks elapsed time; missed intervals produce one fresh backup.
export function startDriveBackupWorker() {
  let stopped=false, running=false;
  const tick=async()=>{
    if (stopped||running||!window.katanos?.driveBackupStatus) return;
    running=true;
    try {
      const native=window.katanos;
      const status=await native.driveBackupStatus();
      if (stopped||!status.enabled||status.transport!=='drive-desktop') return;
      if (status.needsFreshBackup||!status.lastPreparedAt||Date.now()-Date.parse(status.lastPreparedAt)>=6*60*60*1000) {
        await flushPendingEdits();
        const payload=await financeWrite(async()=>db.createFullBackupPayload());
        if (!stopped) await native.prepareDriveBackup(payload,false);
      } else if (native.retryDriveBackup) await native.retryDriveBackup();
    } catch(error) {console.warn('自动备份暂未完成，稍后重试。',error);}
    finally {running=false;}
  };
  const wake=()=>{void tick();};
  const timer=window.setInterval(wake,60000);
  const startup=window.setTimeout(wake,3000);
  window.addEventListener('online',wake);
  window.addEventListener('focus',wake);
  return ()=>{
    stopped=true;window.clearInterval(timer);window.clearTimeout(startup);
    window.removeEventListener('online',wake);window.removeEventListener('focus',wake);
  };
}
