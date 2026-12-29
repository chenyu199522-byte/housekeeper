import {db} from './db';
import {availableExtensions, extension, readModuleRecords} from './recordModules';
import {redactAIText} from '../electron/backup-reading.mjs';
import {financeWrite} from './financeWriteQueue';
import {flushPendingEdits} from './pendingEdits';
import {flushStorage} from './storage';
import {buildAIReading} from '../electron/backup-reading.mjs';
import {COLLECTIONS} from '../electron/backup-format.mjs';
import {assistantEntryRevision, assistantMutationCapabilities, previewAssistantEntry, commitAssistantEntry, getLastAssistantEntry,
  getAssistantBatchResult, previewAssistantUndo, undoLastAssistantEntry} from './assistantEntry';
import {queryAssistantRecordsWithOfferIds, assistantQueryCapabilities} from './assistantQuery';
import {localDateKey} from './localDate';
import {bankAssistantCapabilities} from './bankRecordsQuery';

const actions = ['status', 'capabilities', 'query', 'read', 'preview', 'commit', 'result','undo-preview','undo-commit'];
const protocol = 'housekeeper-assistant-entry-v1';

type AssistantCommand = {
  version: number; id: string; action: string; expiresAt: string;
  payload: {primary?:{space:string;target:string;revision:string;confirm:boolean};expectedUserId?: string; raw?: unknown; query?: unknown; batchId?:string; undo?:{batchId:string;reason:string}; baseRevision?: string; planDigest?: string};
};

function queryExtension(user:import('../types').User, request:unknown) {
  const q = request as {module?:string; id?:string; limit?:number; offset?:number};
  if (typeof q?.module !== 'string' || !extension(q.module)) return;
  const {limit=25,offset=0} = q;
  if (Object.keys(q).some(k => !['module','id','limit','offset'].includes(k)) ||
      (q.id !== undefined && typeof q.id !== 'string') || !Number.isSafeInteger(limit) || limit < 1 ||
      limit > 100 || !Number.isSafeInteger(offset) || offset < 0) throw new Error('模块查询条件无效。');
  const rows = readModuleRecords(user,q.module as import('../types').ExtensionId)
    .filter(row => q.id === undefined || row.id === q.id);
  const records = rows.slice(offset,offset+limit).map(row => Object.fromEntries(
    Object.entries(row).map(([k,v]) => [k,typeof v === 'string' ? redactAIText(v) : v])));
  return {userId:user.id,module:q.module,total:rows.length,offset,limit,records};
}

function assertUser(userId: string, expectedUserId?: string) {
  if (!userId || db.profile.getCurrentUser()?.id !== userId) throw new Error('当前个人资料已变化，请重新读取');
  if (expectedUserId !== undefined && expectedUserId !== userId) throw new Error('助手请求的个人资料与当前资料不一致');
}

export async function handleAssistantCommand(userId: string, command: AssistantCommand) {
  return executeAssistantCommand(userId, command);
}

// Internal observation only. The public command, its response and the in-app API stay unchanged.
// Reuse the verified plan for an external commit, never a second preview or unvalidated input.
export type AssistantCommandTrace = {plan?:Pick<Awaited<ReturnType<typeof previewAssistantEntry>>, 'operations'|'moneyDelta'>};
export async function executeAssistantCommand(userId: string, command: AssistantCommand, trace?: AssistantCommandTrace, origin:'local'|'external'='local') {
  const allowed=origin==='external'?[...actions,'primary']:actions;
  if (command.version !== 1 || !allowed.includes(command.action)) throw new Error('助手命令无效');
  const expires = Date.parse(command.expiresAt);
  if (!Number.isFinite(expires) || expires < Date.now()) throw new Error('助手命令已过期，请先检查批次结果');
  // The bridge determines the caller. Never accept an origin from the payload.
  const external=origin==='external';
  const payload = command.payload;
  if (!payload || typeof payload !== 'object') throw new Error('助手命令参数无效');
  if (!['status','capabilities'].includes(command.action) && typeof payload.expectedUserId !== 'string') throw new Error('请先读取 status，并指定 expectedUserId');
  assertUser(userId, payload.expectedUserId);
  const clock = {localDate:localDateKey(), timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone};
  if (command.action === 'capabilities') {
    const user = db.profile.getCurrentUser();
    const queryModules = assistantQueryCapabilities(external);
    Object.assign(queryModules,{walletOfferUsage:{
      filters:['nodeId','query','id','date','limit','offset'],required:['nodeId'],
      fields:['id','merchant','merchantZh','cardRevision','status','start','end','progress','title'],
      revisionField:'cardRevision',mutation:'flowNodes/recordOfferUse',currency:'USD',
      optionalSpendCents:true,optionalChannel:true,unverifiedUseField:'factOnly',reviewReasonField:'reviewReason',
      singleOperation:true,ownerConfirmed:true,autoReceipt:false,changesLedger:false,
    }});
    if(external) Object.assign(queryModules,{walletOfferReview:{
      filters:['nodeId','query','id','needs','limit','offset'],required:['nodeId'],needs:['channel','translation','either'],
      fields:['id','merchant','terms','translationZh','translationOrigin','channel','channelOrigin','channelEvidence','editable'],revisionField:'cardRevision',
      mutation:'flowNodes/reviewOfferTranslations',rowFields:['id','terms','zh','channel','evidence'],
      rowRequired:['id','terms'],rowChanges:[['zh'],['channel','evidence']],channels:['store','online','both'],
      exactQuote:true,evidenceMaxLength:500,fillMissingChannelOnly:true,maxRows:100,
    }});
    const contracts = {};
    if(external) Object.assign(contracts,{rideSegments:{
      mutation:'workIncome/create', fields:'date platform [vehicleId] segment:{start,end,amountCents,minutes?,replaceId?,previous?}',
      readback:'workIncome.rideSegments and workDaySummary.timeReview. One daily income per vehicle and platform. Clock windows need confirmation on overlap.',
      correct:'Supply replaceId and previous from query, new start/end and amountCents. Do not submit the total twice.'
    }})
    if(external)Object.assign(contracts,{cardOffers:{
      version:1,format:'housekeeper.card-offers',mutation:'flowNodes/importCardOffers',
      writes:'preview+commit',undo:'undo-preview+undo-commit',maxOffers:500,
      input:'One original JSON object in data.packet, one exact active walletCards id per batch. The first import pairs the extension card. Never invent a ref.',
      readback:'walletCards by id, result.targets[].offerImport for counts. No bank action or enrollment.'
    }});
    if(external)Object.assign(contracts,{payroll:{
      version:2,owner:'profile',writes:'preview+commit',undo:'undo-preview+undo-commit',
      create:'Omit id. Start a separate named job by effectiveDate. Only set replaces to a specific version id for an explicit job change. salary requires cycle, salaryCents and basis (annual|monthly). New hourly jobs require rateCents. Optional cycle, normalMinutes, overtimeMultiplier, overtimeMode (shift|daily|weekly|manual) and schedule {start,end,breakMinutes}. New normalMinutes default to daily, legacy jobs keep shift mode. Weekly needs weeklyMinutes plus weekStart (0 Sun through 6 Sat). When changing hourly pay, omitted terms carry over unless resetTerms:true. Unspecified hourly/business cycle groups by month only. Use workIncome for driver reports.',
      cycles:['weekly','biweekly','semimonthly','monthly'],
      shift:'Use the active hourly job id on the shift start date. Provide HH:mm start/end, confirmed useSchedule:true, regularHours excluding overtime, or netHours including overtime. overtimeHours and overtimeMultiplier are per shift. For correction supply shiftId + expectedRevision from payrollShifts. To clear a manual override, set autoOvertime:true instead of overtimeHours. Read recalculated shifts in the preview.',
      business:'Use the business version id, date and grossCents. Optional costCents and note. Unknown cost leaves net unknown. Patch the original entry with entryId and expectedRevision from businessEntries.',
      link:'Set id to the payroll version id, date inside its pay period and transactionId to an existing income. Verify expectedAmountCents first. To split a single confirmed payment, pass splits:[{versionId,date,amountCents},...] summing to the verified total. The first item must match id and date. No income is created.',
      readback:['payroll','payrollShifts','payrollPeriods','businessEntries','workDaySummary']
    }});
    for (const id of availableExtensions(user)) {
      const {version,fields} = extension(id)!;
      contracts[id] = {version,fields,owner:'profile',writes:'preview+commit',undo:'undo-preview+undo-commit'};
      queryModules[id] = {fields:['id',...Object.keys(fields)],filters:['id','limit','offset']};
    }
    return {userId, protocol, actions:allowed, ...clock, queryModules, contracts,
      mutations:assistantMutationCapabilities(user,external), bank:bankAssistantCapabilities};
  }
  if (command.action === 'status') {
    const revision = await assistantEntryRevision(userId);
    assertUser(userId, payload.expectedUserId);
    return {userId, revision, protocol, actions:allowed, ...clock};
  }
  if (command.action === 'primary') {
    if (Object.keys(payload).some(k=>!['expectedUserId','primary'].includes(k))) throw Error('Invalid primary request');
    const {readOrSelectPrimary}=await import('./assistantPrimary');
    assertUser(userId,payload.expectedUserId);
    return readOrSelectPrimary(userId,payload.primary);
  }
  if (command.action === 'query') {
    const usage=(payload.query as {module?:string})?.module==='walletOfferUsage'
      ? await import('./assistantOfferUsage') : undefined;
    const review=external&&(payload.query as {module?:string})?.module==='walletOfferReview'
      ? await import('./assistantOfferReview') : undefined;
    await flushPendingEdits();
    return financeWrite(async () => {
      await flushStorage();
      assertUser(userId, payload.expectedUserId);
      // Capture the selected records and the revision snapshot in the same synchronous turn.
      const user = db.profile.getCurrentUser();
      const rows = usage ? usage.queryOfferUsage(user,payload.query) : review ? review.queryOfferReview(user,payload.query) :
        queryExtension(user,payload.query) ?? queryAssistantRecordsWithOfferIds(user, payload.query,external);
      const [result,revision] = await Promise.all([rows,assistantEntryRevision(userId)]);
      assertUser(userId, payload.expectedUserId);
      return {...result, revision};
    });
  }
  if (command.action === 'read') {
    await flushPendingEdits();
    return financeWrite(async () => {
      assertUser(userId, payload.expectedUserId);
      await flushStorage();
      assertUser(userId, payload.expectedUserId);
      const snapshot = db.createUserBackupPayload(userId);
      return {userId, reading: buildAIReading(snapshot, COLLECTIONS)};
    });
  }
  if (command.action === 'result') {
    if(payload.batchId!==undefined) return {userId,batch:getAssistantBatchResult(userId,payload.batchId)};
    const entry=getLastAssistantEntry(userId);
    if(!entry) return {userId,lastBatch:null};
    const {changes:_,independent:__,...summary}=entry;
    return {userId,lastBatch:summary};
  }
  if (command.action==='undo-preview' || command.action==='undo-commit') {
    if(!payload.undo) throw new Error('撤回须提供 batchId 和原因。');
    if(command.action==='undo-preview') return previewAssistantUndo(userId,payload.undo);
    if(!payload.baseRevision || !payload.planDigest) throw new Error('撤回须携带原预览版本和摘要。');
    const result=await undoLastAssistantEntry(userId,{target:payload.undo,baseRevision:payload.baseRevision,planDigest:payload.planDigest});
    if(!result.skipped) window.dispatchEvent(new CustomEvent('katanos:assistant-entry-applied',{detail:{userId}}));
    return result;
  }
  if (payload.raw === undefined) throw new Error('缺少助手录入批次 raw');
  const preview = await previewAssistantEntry(userId, typeof payload.raw === 'string' ? payload.raw : JSON.stringify(payload.raw),external);
  assertUser(userId, payload.expectedUserId);
  if (command.action === 'preview') return preview;
  if (!payload.baseRevision || !payload.planDigest || (!preview.alreadyApplied && (preview.baseRevision !== payload.baseRevision || preview.planDigest !== payload.planDigest)))
    throw new Error('内容或资料在预览后已变化，请重新预览并使用新的 baseRevision 与 planDigest');
  const result = await commitAssistantEntry(userId, preview);
  if (trace && result.applied) trace.plan = {operations:preview.operations,moneyDelta:preview.moneyDelta};
  window.dispatchEvent(new CustomEvent('katanos:assistant-entry-applied', {detail: {userId}}));
  return result;
}
