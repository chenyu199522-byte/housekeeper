import { isWorkPlatform } from "./types";
import { localDateKey, validDate } from '../localDate';
import { formatWorkTime } from './calculations';
import type { ArrivalPlan } from './arrivalPlan';
import type { UBState } from './state';
import type { WorkPlatform } from './types';

export interface TimeUsageSession {
  id: string;
  workDate: string;
  vehicleId: number;
  platform: WorkPlatform;
  departedAt: string;
  arrivedAt?: string;
  /** A pending plan is not an arrival and never participates in elapsed time. */
  arrivalPlan?: ArrivalPlan;
  sleptAt?: string;
  /** null = explicitly tracking sleep. Older bedtimes only closed the home timer. */
  wokeAt?: string | null;
  /** A second outing also ends time at home, without inventing a bedtime. */
  homeEndedAt?: string;
}
export interface RestRecord { id: string; sleptAt?: string; wokeAt: string | null }
export interface TimeUsageState { sessions: TimeUsageSession[]; rests?: RestRecord[] }
export type TimeUsageAction = 'depart' | 'arrive' | 'sleep' | 'wake';
export interface TimeUsageActionInput { independentWake?: boolean; at?: string; vehicleId?: number; platform?: WorkPlatform }
export type TimeUsageCorrection = Partial<Pick<TimeUsageSession, 'departedAt' | 'arrivedAt' | 'sleptAt' | 'homeEndedAt' | 'wokeAt'>>;
export interface TimeUsageSuggestion {
  status: 'ready' | 'working' | 'invalid';
  reason?: string;
  sessionIds: string[];
  sessionCount: number;
  signature: string;
  departureTime: string;
  arrivalTime: string;
  workMinutes: number;
  workTime: string;
  workTimeManuallyAdjusted: true;
}
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function timestamp(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))
    throw new Error('时间记录的日期时间无效');
  const result = Date.parse(value);
  if (!Number.isFinite(result)) throw new Error('时间记录的日期时间无效');
  if (Number(value.slice(11, 13)) > 23 || Number(value.slice(14, 16)) > 59 || Number(value.slice(17, 19)) > 59)
    throw new Error('时间记录的日期时间无效');
  // Date.parse otherwise silently accepts dates such as February 30.
  const day = value.slice(0, 10);
  const calendar = new Date(`${day}T12:00:00Z`);
  if (calendar.toISOString().slice(0, 10) !== day) throw new Error('时间记录的日期时间无效');
  return result;
}
export { timestamp as timeUsageTimestamp };

function validateArrivalPlan(plan: ArrivalPlan) {
  const validId = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 200;
  if (!plan || !validId(plan.id) || !validId(plan.sessionId) || typeof plan.userId !== 'string' || !plan.userId ||
      !validDate(plan.workDate) || !Number.isSafeInteger(plan.vehicleId) || plan.vehicleId < 1 ||
      !isWorkPlatform(plan.platform) || !['pending', 'applied', 'cancelled', 'conflict', 'superseded'].includes(plan.status) ||
      (plan.reason !== undefined && (typeof plan.reason !== 'string' || plan.reason.length > 200)))
    throw new Error('预计回家记录无效');
  const created = timestamp(plan.createdAt);
  if (timestamp(plan.departedAt) > created || timestamp(plan.at) <= created ||
      (plan.resolvedAt !== undefined && (plan.status === 'pending' || timestamp(plan.resolvedAt) < created)))
    throw new Error('预计回家时间顺序无效');
}

function overrideArrivalPlan(session: TimeUsageSession, changedDeparture = false) {
  const plan = session.arrivalPlan;
  if (!plan || (plan.status !== 'pending' && plan.status !== 'applied')) return;
  if (plan.status === 'pending' && changedDeparture && !session.arrivedAt) {
    plan.status = 'conflict';
    plan.reason = '出门时间已更正，请重新设置预计回家。';
  } else {
    plan.status = 'superseded';
    plan.reason = changedDeparture ? '出门时间已更正，原计划已失效。' : '以手动记录的回家时间为准。';
  }
}
function sessionEnd(session: TimeUsageSession) { return session.homeEndedAt || session.sleptAt; }
function sameInstant(first:string|undefined,second:string|undefined) {
  return first!==undefined && second!==undefined && timestamp(first)===timestamp(second);
}
function sessionOrder(a:TimeUsageSession,b:TimeUsageSession) {
  const byDeparture=timestamp(a.departedAt)-timestamp(b.departedAt);
  if (byDeparture) return byDeparture;
  // With minute-resolution imports, closed zero-length outings precede the
  // one which continues past that minute, irrespective of serialization order.
  const until=(s:TimeUsageSession)=>{
    const end=s.wokeAt===null?undefined:(s.wokeAt||sessionEnd(s));
    return end?timestamp(end):Infinity;
  };
  const first=until(a), second=until(b);
  return first===second?0:first-second;
}
function activeSession(timeUsage?: TimeUsageState) { return timeUsage?.sessions.find(session => !sessionEnd(session)); }
function minutesBetween(start: string, end: string | number) {
  return Math.max(0, Math.round(((typeof end === 'number' ? end : timestamp(end)) - timestamp(start)) / MINUTE));
}
export function timeUsageSignature(timeUsage?: TimeUsageState): string {
  return JSON.stringify(timeUsage?.rests?.length ? [timeUsage.sessions, timeUsage.rests] : timeUsage?.sessions || []);
}

/** Validate before accepting native backups or committing a timestamp. */
export function validateTimeUsage(timeUsage: TimeUsageState | undefined, vehicleIds?: Set<number>): void {
  if (timeUsage === undefined) return;
  if (!timeUsage || !Array.isArray(timeUsage.sessions) || timeUsage.sessions.length > 100_000)
    throw new Error('时间使用记录格式或条数无效');
  const ids = new Set<string>();
  const planIds = new Set<string>();
  let hasPendingPlan = false;
  type Interval = {start:number; end:number; homeStart?:number; homeEnd?:number; wakeOnly?:boolean};
  const intervals: Interval[] = [];
  if (timeUsage.rests !== undefined && (!Array.isArray(timeUsage.rests) || timeUsage.rests.length > 100_000))
    throw new Error('睡眠记录格式或条数无效');
  for (const session of timeUsage.sessions) {
    if (!session || typeof session.id !== 'string' || !session.id || session.id.length > 200 || ids.has(session.id))
      throw new Error('时间使用记录存在无效或重复 ID');
    ids.add(session.id);
    if (!Number.isSafeInteger(session.vehicleId) || session.vehicleId < 1 || (vehicleIds && !vehicleIds.has(session.vehicleId)))
      throw new Error('时间使用记录关联的车辆不存在');
    if (!isWorkPlatform(session.platform)) throw new Error('时间使用记录的平台无效');
    if (typeof session.workDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(session.workDate) ||
        new Date(`${session.workDate}T12:00:00Z`).toISOString().slice(0, 10) !== session.workDate)
      throw new Error('时间使用记录的工作日期无效');
    const departed = timestamp(session.departedAt);
    if (session.arrivalPlan !== undefined) {
      const plan = session.arrivalPlan;
      validateArrivalPlan(plan);
      if (planIds.has(plan.id)) throw new Error('预计回家编号重复');
      planIds.add(plan.id);
      if (plan.status === 'pending') {
        if (hasPendingPlan) throw new Error('存在多个待执行的预计回家计划');
        hasPendingPlan = true;
      }
      if (plan.status === 'applied' && (!sameInstant(plan.at, session.arrivedAt) ||
          !plan.resolvedAt || timestamp(plan.resolvedAt) < timestamp(plan.at)))
        throw new Error('预计回家执行结果与时间记录不一致');
    }
    const arrived = session.arrivedAt === undefined ? undefined : timestamp(session.arrivedAt);
    const slept = session.sleptAt === undefined ? undefined : timestamp(session.sleptAt);
    const homeEnd = session.homeEndedAt === undefined ? undefined : timestamp(session.homeEndedAt);
    if ((arrived !== undefined && arrived < departed) ||
        ((slept !== undefined || homeEnd !== undefined) && arrived === undefined) ||
        (slept !== undefined && slept < arrived!) || (homeEnd !== undefined && homeEnd < arrived!) ||
        (slept !== undefined && homeEnd !== undefined && slept !== homeEnd))
      throw new Error('时间记录顺序冲突，请检查出门、回家和睡觉时间');
    let end = homeEnd ?? slept ?? Infinity;
    if (session.wokeAt !== undefined) {
      if (slept === undefined) throw new Error('请先填写睡觉时间');
      end = session.wokeAt === null ? Infinity : timestamp(session.wokeAt);
      if (end < slept) throw new Error('起床时间不能早于睡觉时间');
    }
    intervals.push({start: departed, end, homeStart: arrived, homeEnd: homeEnd ?? slept ?? Infinity});
  }
  for (const rest of timeUsage.rests || []) {
    if (!rest || typeof rest.id !== 'string' || !rest.id || rest.id.length > 200 || ids.has(rest.id))
      throw new Error('睡眠记录存在无效或重复 ID');
    ids.add(rest.id);
    const end = rest.wokeAt === null ? Infinity : timestamp(rest.wokeAt);
    const start = rest.sleptAt === undefined ? end : timestamp(rest.sleptAt);
    if (!Number.isFinite(start) || end < start) throw new Error('请核对睡觉和起床时间');
    intervals.push({start, end, wakeOnly: rest.sleptAt === undefined});
  }
  let previous: Interval | undefined;
  for (const interval of intervals.sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (previous && interval.start < previous.end) {
      // An isolated wake is compatible with being at home. It neither starts
      // nor closes an interval. A later sleep may share its exact endpoint.
      // Never skip the next overlap check against the enclosing session.
      if (interval.wakeOnly && previous.homeStart !== undefined &&
          interval.start >= previous.homeStart && interval.start <= previous.homeEnd!) continue;
      throw new Error('时间记录顺序冲突，请检查相邻记录');
    }
    if (!interval.wakeOnly) previous = interval;
  }
}

export function getTimeUsageSummary(timeUsage?: TimeUsageState, now: number | Date = Date.now()) {
  const current = activeSession(timeUsage);
  const latest = [...(timeUsage?.sessions || [])].sort(sessionOrder).at(-1);
  const session = current || latest;
  const at = Number(now);
  // Only a new explicit sleep/wake record can start a sleep timer.
  let rest: Pick<RestRecord, 'id' | 'sleptAt' | 'wokeAt'> | undefined;
  for (const row of [...(timeUsage?.sessions || []), ...(timeUsage?.rests || [])]) {
    // Imported times may coincide to the second. An open interval is always
    // current, even if a prior closed rest begins at that same instant.
    if (row.wokeAt !== undefined && (!rest || row.wokeAt === null ||
        rest.wokeAt !== null && timestamp(row.wokeAt) >= timestamp(rest.wokeAt))) {
      rest = {id: row.id, sleptAt: row.sleptAt, wokeAt: row.wokeAt};
    }
  }
  const phase = current ? current.arrivedAt ? 'home' : 'working' : rest?.wokeAt === null ? 'sleeping' : 'ready';
  return {
    phase, session, lastSession: latest, rest,
    sleepMinutes: rest?.sleptAt ? minutesBetween(rest.sleptAt, rest.wokeAt || at) : undefined,
    canWake: phase === 'sleeping' || (phase === 'ready' && (!rest?.wokeAt || localDateKey(new Date(rest.wokeAt)) !== localDateKey(new Date(at)))),
    workMinutes: session ? minutesBetween(session.departedAt, session.arrivedAt || at) : 0,
    homeMinutes: session?.arrivedAt ? minutesBetween(session.arrivedAt, sessionEnd(session) || at) : 0,
    needsCorrection: !!session && ((session.arrivedAt ? timestamp(session.arrivedAt) : at) - timestamp(session.departedAt) > DAY || at < timestamp(session.departedAt)),
  };
}

/** Pure transitions. Repository rechecks the signature inside its write queue. */
export function applyTimeUsageAction(state: UBState, action: TimeUsageAction, input: TimeUsageActionInput = {}, newId: () => string = () => crypto.randomUUID()): TimeUsageState {
  const next: TimeUsageState = structuredClone(state.timeUsage || { sessions: [] });
  const at = new Date(timestamp(input.at ?? new Date().toISOString())).toISOString();
  const current = activeSession(next);
  const summary = getTimeUsageSummary(next, Date.parse(at));
  if (action === 'depart') {
    if (summary.phase === 'sleeping') throw new Error('睡眠计时中，请先记录起床');
    if (current && !current.arrivedAt) throw new Error('已经在工作中，请先记录回家或修改时间');
    if (current) current.homeEndedAt = at;
    next.sessions.push({ id: newId(), workDate: localDateKey(new Date(at)),
      vehicleId: input.vehicleId ?? state.settings.currentVehicleId, platform: input.platform ?? 'uber', departedAt: at });
  } else if (action === 'arrive') {
    if (!current || current.arrivedAt) throw new Error('当前没有待结束的工作计时');
    current.arrivedAt = at;
    overrideArrivalPlan(current);
  } else if (action === 'sleep') {
    if (summary.phase === 'sleeping') throw new Error('已经记录睡觉');
    if (current) {
      if (!current.arrivedAt) throw new Error('请先记录回家，再记录睡觉');
      current.sleptAt = current.homeEndedAt = at;
      current.wokeAt = null;
    } else (next.rests ??= []).push({id: newId(), sleptAt: at, wokeAt: null});
  } else if (action === 'wake') {
    const sleeping = next.sessions.find(row => row.wokeAt === null) || next.rests?.find(row => row.wokeAt === null);
    if (input.independentWake && sleeping?.sleptAt && timestamp(at) >= timestamp(sleeping.sleptAt))
      throw new Error('该起床时间在当前睡眠内，请核对睡眠记录；独立补记不能结束睡眠。');
    if (sleeping && !input.independentWake) sleeping.wokeAt = at;
    else {
      // A known wake before an already-recorded departure is a historical point,
      // not a transition out of the current work session.
      const beforeOuting = current && timestamp(at) < timestamp(current.departedAt);
      const wakeDay = localDateKey(new Date(at));
      const alreadyRecorded = [...next.sessions, ...(next.rests || [])].some(row =>
        row.wokeAt && localDateKey(new Date(row.wokeAt)) === wakeDay);
      if (alreadyRecorded || (!input.independentWake && summary.phase !== 'home' && !beforeOuting && !summary.canWake)) throw new Error('当前状态无法重复记录起床，请核对已有时间');
      (next.rests ??= []).push({id: newId(), wokeAt: at});
    }
  } else throw new Error('时间记录操作无效');
  validateTimeUsage(next, new Set(state.vehicles.map(vehicle => vehicle.id!)));
  return next;
}

export function applyTimeUsageCorrection(state: UBState, id: string, patch: TimeUsageCorrection): TimeUsageState {
  const next: TimeUsageState = structuredClone(state.timeUsage || { sessions: [] });
  const index = next.sessions.findIndex(session => session.id === id);
  const rest = next.rests?.find(row => row.id === id);
  if (rest) {
    if (!Object.keys(patch).length || Object.keys(patch).some(key => key !== 'sleptAt' && key !== 'wokeAt')) throw new Error('睡眠时间修改内容无效');
    if ('sleptAt' in patch) rest.sleptAt = patch.sleptAt;
    if ('wokeAt' in patch) rest.wokeAt = patch.wokeAt ?? null;
    validateTimeUsage(next, new Set(state.vehicles.map(vehicle => vehicle.id!)));
    return next;
  }
  if (index < 0) throw new Error('时间记录不存在，请重新打开');
  const keys = Object.keys(patch);
  if (!keys.length || keys.some(key => !['departedAt', 'arrivedAt', 'sleptAt', 'homeEndedAt', 'wokeAt'].includes(key)))
    throw new Error('时间修改内容无效');
  const original = next.sessions[index];
  const changed = { ...original, ...patch };
  if (changed.departedAt !== original.departedAt || changed.arrivedAt !== original.arrivedAt)
    overrideArrivalPlan(changed, changed.departedAt !== original.departedAt);
  if (patch.departedAt !== undefined && timestamp(patch.departedAt) !== timestamp(original.departedAt)) {
    changed.workDate = localDateKey(new Date(timestamp(patch.departedAt)));
    // An outing closes the preceding home interval. Editing that departure must
    // keep the shared boundary together; a genuine bedtime remains independent.
    const ordered=[...next.sessions].sort(sessionOrder);
    const previous=ordered[ordered.indexOf(original)-1];
    if (previous && !previous.sleptAt && sameInstant(previous.homeEndedAt,original.departedAt)) previous.homeEndedAt = patch.departedAt;
  }
  if ('sleptAt' in patch) {
    if (patch.sleptAt !== undefined) changed.homeEndedAt = patch.sleptAt;
    else if (sameInstant(original.homeEndedAt,original.sleptAt)) changed.homeEndedAt = undefined;
    if (!changed.sleptAt && !changed.wokeAt) delete changed.wokeAt;
  }
  next.sessions[index] = changed;
  validateTimeUsage(next, new Set(state.vehicles.map(vehicle => vehicle.id!)));
  return next;
}

/** Closed outings only. Never include time spent at home between two shifts. */
export function getTimeUsageSuggestion(state: UBState, date: string, vehicleId: number, platform: WorkPlatform): TimeUsageSuggestion | null {
  const sessions = (state.timeUsage?.sessions || []).filter(session => session.workDate === date && session.vehicleId === vehicleId && session.platform === platform)
    .sort(sessionOrder);
  if (!sessions.length) return null;
  const working = sessions.some(session => !session.arrivedAt);
  const elapsed = sessions.reduce((sum, session) => sum + (session.arrivedAt ? timestamp(session.arrivedAt) - timestamp(session.departedAt) : 0), 0);
  const invalid = elapsed < 0 || elapsed > DAY;
  const time = (value: string) => { const d = new Date(value); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const workMinutes = Math.round(elapsed / MINUTE);
  return { status: working ? 'working' : invalid ? 'invalid' : 'ready',
    reason: working ? '还有工作计时未记录回家，结束后可带入工时' : invalid ? '工作计时超过 24 小时，请先检查并修改时间' : undefined,
    sessionIds: sessions.map(session => session.id), sessionCount: sessions.length,
    signature: JSON.stringify(sessions.map(({wokeAt: _wake, arrivalPlan: _plan, ...outing}) => outing)),
    departureTime: time(sessions[0].departedAt),
    arrivalTime: sessions[sessions.length - 1].arrivedAt ? time(sessions[sessions.length - 1].arrivedAt!) : '', workMinutes, workTime: formatWorkTime(workMinutes),
    // Exact elapsed time also handles midnight, DST and breaks between outings.
    workTimeManuallyAdjusted: true as const };
}

/** Undo only the newest unreturned outing; recorded shifts are never deleted here. */
export function undoTimeUsageDeparture(state: UBState, id: string): TimeUsageState {
  const next: TimeUsageState = structuredClone(state.timeUsage || { sessions: [] });
  const ordered = [...next.sessions].sort(sessionOrder);
  const latest = ordered[ordered.length - 1];
  if (!latest || latest.id !== id || latest.arrivedAt || sessionEnd(latest)) throw new Error('只能撤回最近一次尚未回家的出门记录');
  next.sessions = next.sessions.filter(session => session.id !== id);
  const previous = ordered[ordered.length - 2];
  if (previous && !previous.sleptAt && sameInstant(previous.homeEndedAt,latest.departedAt)) previous.homeEndedAt = undefined;
  validateTimeUsage(next, new Set(state.vehicles.map(vehicle => vehicle.id!)));
  return next;
}
