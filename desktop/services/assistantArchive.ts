/** Local archive. Raw contents belong to the full backup, not the assistant's record index. */
export const archivableModules=new Set(['todos','checklists','events','journal','books','habits','archives','countdowns','reminders',
  'transactions','subscriptions','budgets','goals','debts','rewardDd','rewardEntries','rewardTasks']);
export interface ArchivedItem {
  rewardParent?:{offerId:string;currency:string};
  id:string; userId:string; module:string; recordId:string; archivedAt:string; reason:string; record:Record<string,any>;
}
export const archiveId=(userId:string,module:string,recordId:string)=>JSON.stringify([userId,module,recordId]);
export function validateArchivedItems(items:ArchivedItem[]) {
  const known=new Set<string>();
  for(const item of items) {
    if(!item || !archivableModules.has(item.module) || !item.userId || typeof item.recordId!=='string' ||
      item.id!==archiveId(item.userId,item.module,item.recordId) || known.has(item.id) || !item.record || item.record.id!==item.recordId ||
      (item.record.userId!==item.userId && !(item.record.userId==null && (item.module==='countdowns'||item.module==='reminders'))) ||
      !Number.isFinite(Date.parse(item.archivedAt)) || typeof item.reason!=='string' || !item.reason.trim())
      throw new Error('归档记录的模块、身份或所属资料无效。');
    known.add(item.id);
  }
}
