import type { CalendarEvent } from '../types';
import { createOccurrences, recurrenceCounts, resolveRecurrence, type RecurrenceType } from './calendarRecurrence';
import { emptyDraft, type UBState } from './ub-ledger/state';
import type { DailyDraft, DailyRecord } from './ub-ledger/types';
import { recordToDraft } from './ub-ledger/view';

/** The ledger calculates earnings from the selected reading and adds cash separately. */
export function prepareAssistantWorkDraft(
  data: Partial<DailyDraft>, old: DailyRecord | undefined, state: UBState,
): DailyDraft {
  const sources = ['totalIncome', 'weeklyDriverBalance', 'weeklyCumulative'] as const;
  const readings = sources.filter(field => data[field] !== undefined);
  if (readings.length > 1) throw new Error('每日平台收入、司机 APP 余额、本周累计只需填写一种。');
  if (!old && !readings.length && !data.isRestDay) throw new Error('请填写每日平台收入、司机 APP 余额或本周累计，现金小费另填。');
  const hasWeekly = old?.weeklyCumulative !== undefined || old?.weeklyDriverBalance !== undefined;
  if (hasWeekly && data.totalIncome !== undefined) throw new Error('该日使用周累计收入，请提供司机 APP 余额或本周累计读数。');
  if (hasWeekly && !readings.length &&
    ((data.date !== undefined && data.date !== old.date) || (data.platform !== undefined && data.platform !== old.platform))) {
    throw new Error('更改日期或平台时需要重新提供该日司机 APP 余额或本周累计读数。');
  }
  const original = old ? recordToDraft(old) : emptyDraft(data.date, data.vehicleId || state.settings.currentVehicleId);
  const draft = { ...original, ...data };
  if (data.weeklyCumulative !== undefined) delete draft.weeklyDriverBalance;
  return draft;
}

type ScheduleControls = { frequency?: RecurrenceType; count?: number; scope?: 'one' | 'following' | 'series' };
type SchedulePatch = Partial<CalendarEvent> & ScheduleControls;
const detailKeys = ['title', 'description', 'location', 'type', 'color'] as const;

/** Calendar events are individually addressable occurrences, even for a recurring series. */
export function applyAssistantSchedule(
  events: CalendarEvent[], candidate: CalendarEvent & ScheduleControls,
  old: CalendarEvent | undefined, patch: SchedulePatch, operationKey: string,
): { events: CalendarEvent[]; changedIds: string[] } {
  const { frequency, count, scope = 'one', ...row } = candidate;
  if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 366)) throw new Error('日程次数应为 1 至 366。');
  if (!old && patch.scope !== undefined) throw new Error('新建日程不需要指定修改范围。');
  const owned = events.filter(item => item.userId === row.userId);
  const rule = old && resolveRecurrence(old, owned);
  const group = rule?.members ?? [];
  const selected = old ? group.findIndex(item => item.id === old.id) : -1;
  const targets = !old ? [] : scope === 'one' ? [old] : scope === 'following' ? group.slice(selected) : group;
  const detailPatch: Partial<CalendarEvent> = {};
  for (const field of detailKeys) if (patch[field] !== undefined) detailPatch[field] = patch[field];
  const changeRule = frequency !== undefined || count !== undefined;
  const changeTime = patch.start !== undefined || patch.end !== undefined;
  if (old && scope !== 'one' && rule.inferred && !group.some(event => event.recurrence?.legacyMemberIds)) {
    throw new Error('旧日程缺少已确认的系列关联，请先只修改指定的一次。');
  }
  let proposed: CalendarEvent[];
  if (old && scope === 'one') {
    if (changeRule) throw new Error('修改重复规则需要指定本次及之后或整个系列。');
    const recurrence = old.recurrence || (rule.inferred ? {
      frequency: rule.frequency, seriesId: 'legacy:' + group[0].id,
      legacyMemberIds: group.map(item => item.id), count: rule.count, index: selected,
    } : undefined);
    proposed = [{ ...row, ...(recurrence && { recurrence }) }];
  } else if (old && !changeRule && !changeTime) {
    proposed = targets.map(item => ({ ...item, ...detailPatch }));
  } else if (!old && !changeRule) {
    proposed = [row];
  } else {
    if (old && scope === 'series' && selected !== 0) throw new Error('重新安排整个系列的时间或规则时，请用第一条日程的 ID。');
    const cadence = frequency ?? rule?.frequency ?? 'none';
    const length = count ?? (old ? targets.length : recurrenceCounts[cadence]);
    if (cadence === 'none' && length !== 1) throw new Error('多次日程需要指定重复频率。');
    if (length < targets.length) throw new Error('缩短次数会移除已有日程，请在日程页面确认。');
    // A same-clock monthly series can have an individual change. Ordinary edits must preserve it.
    // Require explicit instructions before regenerating a non-uniform schedule.
    if (old && !changeRule && targets.length > 1) {
      const times = createOccurrences(targets[0], cadence, targets.length, () => '').map(item => [item.start, item.end]);
      if (targets.some((item, index) => Date.parse(item.start) !== Date.parse(times[index][0]) || Date.parse(item.end) !== Date.parse(times[index][1]))) {
        throw new Error('该范围中有单独调整的日期或时间，请逐次修改或明确指定新的重复规则。');
      }
    }
    let serial = 0;
    const generated = createOccurrences(row, cadence, length, () => 'assistant-series:' + operationKey + ':' + serial++);
    if (events.some(item => item.recurrence?.seriesId === generated[0].recurrence.seriesId)) throw new Error('日程系列 ID 已存在。');
    proposed = generated.map((item, index) => ({
      ...(targets[index] ?? row), ...detailPatch, start: item.start, end: item.end,
      id: targets[index]?.id ?? (index === 0 ? row.id : item.id), recurrence: item.recurrence,
    }));
  }
  const affected = new Set(targets.map(item => item.id));
  const ids = new Set(events.filter(item => item.userId !== row.userId || !affected.has(item.id)).map(item => item.id));
  const fingerprint = (item: CalendarEvent) => JSON.stringify([item.title, Date.parse(item.start), Date.parse(item.end)]);
  const sameTimes = new Set(owned.filter(item => !affected.has(item.id)).map(fingerprint));
  for (const item of proposed) {
    if (ids.has(item.id) || sameTimes.has(fingerprint(item))) throw new Error('日程存在相同记录或 ID，请核对后修改原记录。');
    ids.add(item.id);
    sameTimes.add(fingerprint(item));
  }
  const replacements = new Map(proposed.map(item => [item.id, item]));
  return {
    events: [...events.map(item => item.userId === row.userId && affected.has(item.id) ? replacements.get(item.id)! : item),
      ...proposed.filter(item => !affected.has(item.id))],
    changedIds: proposed.map(item => item.id),
  };
}
