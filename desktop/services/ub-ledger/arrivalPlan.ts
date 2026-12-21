import type { UBState } from './state';
import type { WorkPlatform } from './types';
import type { TimeUsageSession, TimeUsageState } from './timeUsage';
import { timeUsageTimestamp as timestamp, validateTimeUsage } from './timeUsage';

export type ArrivalPlanAction = 'scheduleArrival' | 'rescheduleArrival' | 'cancelArrival';

/** Bind the user's authorization to the exact outing, even across a restart or profile switch. */
export interface ArrivalPlan {
  id: string;
  userId: string;
  sessionId: string;
  workDate: string;
  departedAt: string;
  vehicleId: number;
  platform: WorkPlatform;
  at: string;
  createdAt: string;
  status: 'pending' | 'applied' | 'cancelled' | 'conflict' | 'superseded';
  resolvedAt?: string;
  reason?: string;
}

function matches(plan: ArrivalPlan, userId: string, session: TimeUsageSession) {
  return plan.userId === userId && plan.sessionId === session.id && plan.workDate === session.workDate &&
    plan.departedAt === session.departedAt && plan.platform === session.platform && plan.vehicleId === session.vehicleId;
}

function isWorking(session: TimeUsageSession) {
  return !session.arrivedAt && !session.homeEndedAt && !session.sleptAt && session.wokeAt === undefined;
}

function checked(state: UBState, usage: TimeUsageState) {
  validateTimeUsage(usage, new Set(state.vehicles.map(vehicle => vehicle.id!)));
  return usage;
}

export function changeArrivalPlan(
  state: UBState, sessionId: string, action: ArrivalPlanAction, data: { at?: string; planId?: string },
  now: string, newId: string,
): TimeUsageState {
  const clock = timestamp(now);
  const next = structuredClone(state.timeUsage);
  const session = next?.sessions.find(row => row.id === sessionId);
  if (!session || !isWorking(session) || timestamp(session.departedAt) > clock)
    throw new Error('请指定当前正在工作的出门记录。');
  const previous = session.arrivalPlan;
  if (action === 'scheduleArrival') {
    if (data.planId !== undefined) throw new Error('新建预计回家无需提供原计划编号。');
    if (previous?.status === 'pending') throw new Error('已有待执行的预计回家，请使用改期或取消。');
  } else if (action === 'rescheduleArrival' || action === 'cancelArrival') {
    if (previous?.status !== 'pending' || previous.id !== data.planId || !matches(previous, state.userId, session))
      throw new Error('预计回家计划或班次已变化，请重新查询。');
    if (timestamp(previous.at) <= clock) throw new Error('预计时间已到，请刷新后更正实际回家时间。');
    if (action === 'cancelArrival') {
      if (data.at !== undefined) throw new Error('取消预计回家无需提供时间。');
      session.arrivalPlan = { ...previous, status: 'cancelled', resolvedAt: now };
      return checked(state, next);
    }
  } else throw new Error('预计回家操作无效。');
  if (previous && previous.id === newId) throw new Error('新的预计回家计划需使用不同的编号。');
  const target = timestamp(data.at);
  if (target <= clock) throw new Error('预计回家必须晚于当前时间，已到家请记录实际时间。');
  session.arrivalPlan = {
    id: newId, userId: state.userId, sessionId, workDate: session.workDate, departedAt: session.departedAt,
    vehicleId: session.vehicleId, platform: session.platform, at: new Date(target).toISOString(),
    createdAt: now, status: 'pending',
  };
  return checked(state, next);
}

/** Called with a freshly read profile in the write queue. Never create a rest or close another outing. */
export function settleArrivalPlan(state: UBState, now: string): TimeUsageState | undefined {
  const usage = state.timeUsage;
  const index = usage?.sessions.findIndex(session => session.arrivalPlan?.status === 'pending') ?? -1;
  if (index < 0) return;
  const session = usage.sessions[index];
  const plan = session.arrivalPlan!;
  const clock = timestamp(now);
  const sameOuting = matches(plan, state.userId, session) && isWorking(session);
  if (clock < timestamp(plan.createdAt) || (sameOuting && clock < timestamp(plan.at))) return;

  // Validate before changing status, so a second pending plan or an existing
  // interval conflict cannot be hidden by the transition itself.
  checked(state, usage);
  const next = structuredClone(usage);
  const row = next.sessions[index];
  const resolved = row.arrivalPlan!;
  resolved.resolvedAt = now;
  if (session.arrivedAt) {
    resolved.status = 'superseded';
    resolved.reason = '已有实际回家时间，未执行原计划。';
  } else if (!sameOuting) {
    resolved.status = 'conflict';
    resolved.reason = '资料或出门记录已变化，未执行原计划。';
  } else {
    // The target belongs to the original departure day. Recovery time is audit data only.
    row.arrivedAt = plan.at;
    resolved.status = 'applied';
  }
  return checked(state, next);
}
