import type { Transaction, User } from '../types';
import {
  cardFlowStateOf, movementRecords, receivedMovementRecords, readCardFlow,
  type FlowMovementInput,
} from './cardFlow';
import { localToday, validDate } from './ub-ledger/state';

function hasOnly(value: unknown, fields: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).every(key => fields.includes(key));
}

const nodeId = (value: unknown) => typeof value === 'string' && !!value.trim() && value.length <= 300;
const positiveCents = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function validateAssistantCardFlow(action: string, data: unknown): void {
  if(action==='archive' || action==='restore') {
    if(!hasOnly(data,['reason']) || !nodeId(data.reason)) throw new Error('归档或恢复手工流水须说明原因。');
    return;
  }
  // A patch gets validated again after combining it with its existing group.
  if(action==='update') return;
  if (action === 'markReceived') {
    if (!hasOnly(data, ['date']) || !validDate(data.date)) throw new Error('确认手工到账只需填写实际到账日期。');
    return;
  }
  if (action !== 'record') throw new Error('不支持该卡片流水操作。');
  if (!hasOnly(data, ['date', 'totalCents', 'parts', 'time', 'merchantId', 'status'])
    || !validDate(data.date) || !positiveCents(data.totalCents)
    || (data.time !== undefined && (typeof data.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(data.time)))
    || (data.merchantId !== undefined && !nodeId(data.merchantId))
    || (data.status !== undefined && data.status !== 'in-transit')) throw new Error('手工流水的日期、金额、时间、商户或状态无效。');
  if (!Array.isArray(data.parts) || !data.parts.length || data.parts.length > 200 || !data.parts.every(part =>
    hasOnly(part, ['from', 'to', 'amountCents', 'bankActivityId']) &&
    (part.bankActivityId===undefined || (typeof part.bankActivityId==='string' && part.bankActivityId.trim().length>0 && part.bankActivityId.length<=10000)) && nodeId(part.from) && nodeId(part.to) && positiveCents(part.amountCents))) {
    throw new Error('每组手工流水应包含 1 至 200 笔，仅填写来源、去向和正整数分金额。');
  }
}

export function applyAssistantCardFlow(user: User, action: string, id: string, data: Record<string, any>, today = localToday(), transactions:readonly Transaction[] = []) {
  validateAssistantCardFlow(action, data);
  const state = cardFlowStateOf(user);
  const previous = state.records.filter(r=>r.groupId===id);
  const archived = state.archivedGroups?.find(g=>g.id===id);
  if(action==='restore') {
    if(!archived || !archived.records.length) throw new Error('找不到已归档的手工流水组。');
    const ids = new Set(readCardFlow(user).records.map(r=>r.id));
    if(previous.length || archived.records.some(r=>r.groupId!==id || ids.has(r.id) || r.source!=='manual' || r.bankActivityId || r.bankEvidence))
      throw new Error('流水编号或来源发生冲突，不能覆盖现有记录。');
    return {cardFlow:{...state,records:[...state.records,...archived.records],archivedGroups:state.archivedGroups.filter(g=>g!==archived)},records:archived.records};
  }
  if(action==='update' || action==='archive') {
    if(!previous.length || archived) throw new Error('找不到可修改的手工流水组，请查询准确 groupId。');
    if(previous.some(r=>r.source!=='manual' || r.bankActivityId || r.bankEvidence))
      throw new Error('此组带银行凭证，请通过银行逐笔核对。');
    if(action==='archive') {
      if(previous.some(r=>r.arrivedDate)) throw new Error('已有到账事实，不能归档整组。');
      return {cardFlow:{...state,records:state.records.filter(r=>r.groupId!==id),archivedGroups:[...(state.archivedGroups||[]),
        {id,reason:data.reason,archivedOn:today,records:previous}]},records:[]};
    }
    const first=previous[0];
    const patch={date:first.date,...(first.time&&{time:first.time}),...(first.merchantId&&{merchantId:first.merchantId}),
      ...(first.status&&{status:first.status}),parts:previous.map(({from,to,amountCents})=>({from,to,amountCents})),
      totalCents:previous.reduce((sum,r)=>sum+r.amountCents,0),...data};
    validateAssistantCardFlow('record',patch);
    const records=movementRecords(state,user,{...patch,id},transactions,today,previous);
    return {cardFlow:{...state,records},records:records.filter(r=>r.groupId===id)};
  }
  if (action === 'markReceived') {
    const records = receivedMovementRecords(state.records, id, data.date, today);
    return { cardFlow: { ...state, records }, records: records.filter(record => record.id === id) };
  }
  const input = { ...data, id } as FlowMovementInput;
  const occupied = new Set(readCardFlow(user).records.map(record => record.id));
  if (archived || state.records.some(record => record.groupId === id) || input.parts.some((_part, index) => occupied.has(id + ':' + index))) {
    throw new Error('手工流水组或分笔 ID 已存在，请先查询原记录。');
  }
  const records = movementRecords(state, user, input, transactions, today);
  return { cardFlow: { ...state, records }, records: records.filter(record => record.groupId === id) };
}
