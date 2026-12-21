import type { User } from '../types';
import { assistantTimeChange } from './assistantTimeUsage';
import { CURRENT_USER, getCurrentUserSettings } from './currentUser';
import { localDateTime, validDate } from './localDate';
import { storageKeyGeneration } from './storage';
import { ubRepository } from './ub-ledger/repository';
import { timeUsageSignature } from './ub-ledger/timeUsage';

const formatHelp = '请一次只修改一条出门记录，例如“把昨天的出门时间改成 08:30”或“2026-12-01 出门时间改为 14:05”。';
const clockHelp = '请明确出门时间，使用 24 小时制，例如 08:30 或 20:30。';
const pad = (n: number) => String(n).padStart(2, '0');

function dateOf(day: string, today: string) {
  if (!validDate(today)) throw new Error('本机日期无效，请核对日期。');
  if (day === '今天') return today;
  if (day === '昨天') {
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    return date.toISOString().slice(0, 10);
  }
  const parts = day.match(/^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/) || day.match(/^(\d{4})(年)(\d{1,2})月(\d{1,2})[日号]$/);
  if (!parts) throw new Error(formatHelp);
  const date = [parts[1], pad(Number(parts[3])), pad(Number(parts[4]))].join('-');
  if (!validDate(date)) throw new Error('这个日期不存在，请核对出门日期。');
  return date;
}

function numberOf(value: string) {
  if (/^\d{1,2}$/.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  const part = value.replace('两', '二');
  if (/^零?[零一二三四五六七八九]$/.test(part)) return digits.indexOf(part.slice(-1));
  const match = part.match(/^([一二三四五])?十([一二三四五六七八九])?$/);
  if (!match) throw new Error(clockHelp);
  return 10 * digits.indexOf(match[1] || '一') + digits.indexOf(match[2] || '零');
}

const fractions = new Map([['整', 0], ['半', 30], ['一刻', 15], ['三刻', 45]]);
export function clockOf(value: string) {
  const period = value.match(/^(凌晨|早上|上午|中午|下午|晚上)/)?.[0] || '';
  const time = value.slice(period.length);
  const match = time.match(/^(\d{1,2}):(\d{2})$/) ||
    time.match(/^(.{1,3})[点时](半|整|一刻|三刻)?$/) ||
    time.match(/^(.{1,3})[点时]([\d零一二两三四五六七八九十]{1,3})分?$/);
  if (!match) throw new Error(clockHelp);
  let hour = numberOf(match[1]);
  const minute = fractions.get(match[2] || '整') ?? numberOf(match[2]);
  if (hour > 23 || minute > 59) throw new Error(clockHelp);
  if (period === '下午' || period === '晚上') {
    if (hour < (period === '下午' ? 1 : 6) || hour > 11) throw new Error(clockHelp);
    hour += 12;
  } else if (period === '中午') {
    if (hour === 1) hour = 13;
    if (hour < 11 || hour > 13) throw new Error(clockHelp);
  } else if (period && hour >= (period === '凌晨' ? 6 : 12)) throw new Error(clockHelp);
  return pad(hour) + ':' + pad(minute);
}

// Match the full request. A second instruction, a negation or an omitted date must never be discarded.
function parseCommand(text: string, today: string) {
  const input = text.normalize('NFKC').trim();
  if (input.length > 120 || /\d\s+\d/.test(input)) throw new Error(formatHelp);
  const command = input.replace(/\s+/g, '').replace(/[。!]$/, '')
    .replace(/^(?:请(?:你)?|麻烦(?:你)?)?(?:帮我|替我|给我)?/, '')
    .replace('离家', '出门').replace('纠正', '更正');
  const main = command.match(/^(?:把|将)?(?:我的?)?(今天|昨天|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}[日号]?)(?:我的?|的)?出门(?:的?时间)?(?:修改|更改|调整|更正|修正|改|调)[到成为]?(.+)$/);
  const verbFirst = command.match(/^(?:修改|更改|调整|更正|修正)(?:我的?)?(今天|昨天|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}[日号]?)(?:我的?|的)?出门(?:的?时间)?[到成为]?(.+)$/);
  const dateLast = command.match(/^(?:把|将)?(?:我的?)?出门(?:的?时间)?(?:修改|更改|调整|更正|修正|改|调)[到成为](今天|昨天|\d{4}年\d{1,2}月\d{1,2}[日号])(.+)$/);
  const parts = main || verbFirst || dateLast;
  if (!parts) throw new Error(formatHelp);
  const date = dateOf(parts[1], today);
  if (date > today) throw new Error('出门时间不能在未来，请核对日期。');
  return { date, clock: clockOf(parts[2]) };
}

// Independently verify the model's interpretation when a direct command can be parsed.
// Less conventional phrasing can still be reviewed before committing.
export function confirmsDeparture(text:string,day:string,date:string,clock:string){
 try{
 const request=parseCommand(text.replace('挪到','改到'),day)
 return request.date===date && request.clock===clock
 }catch{return false}
}
export async function previewTimeAction(user: User, text: string, today: string, recheck?: () => void): Promise<import('./aiLocalAction').LocalPlan> {
  const owner = user.id;
  const generation = storageKeyGeneration(CURRENT_USER);
  const checkOwner = () => {
    if (!owner || getCurrentUserSettings()?.id !== owner || storageKeyGeneration(CURRENT_USER) !== generation)
      throw new Error('当前资料已切换或更新，请重新预览。');
  };
  checkOwner();
  const {date, clock} = parseCommand(text, today);
  const state = ubRepository.read(owner).state;
  const matches = state.timeUsage?.sessions.filter(row => row.workDate === date) || [];
  if (!matches.length) throw new Error(date + ' 没有出门记录，请核对出门日期。');
  if (matches.length !== 1) throw new Error(date + ' 有多次出门，请到时间记录中选择要修改的那一段。');
  const [session] = matches;
  const original = localDateTime(new Date(session.departedAt));
  if (!original.startsWith(date + 'T')) throw new Error('出门日期与本机时区不一致，请在时间记录中核对。');
  const target = date + 'T' + clock;
  if (original === target) throw new Error(date + ' 出门时间已是 ' + clock + '，无需修改。');
  const {usage} = assistantTimeChange(state, 'update', session.id, {departedAt:target}, new Date().toISOString());
  const departedAt = usage.sessions.find(row => row.id === session.id)?.departedAt;
  if (!departedAt) throw new Error('找不到修改后的出门记录，请重新预览。');
  const before = timeUsageSignature(state.timeUsage);
  const after = timeUsageSignature(usage);
  const linked = usage.sessions.some((row,i) => row.homeEndedAt !== state.timeUsage!.sessions[i].homeEndedAt);
  const summary = date + ' 出门时间 ' + original.slice(11) + ' → ' + clock + '。' +
    (linked ? '同步调整上一段在家时间的结束点。' : '') + '工作日报和收支不变。';
  const metadata:import('./assistantActivity').PlanMetadata={module:'timeUsage',action:'update',summary,auto:true};
  let inFlight: Promise<string> | undefined;
  let committed = false;
  const guard = () => {
    recheck?.()
    checkOwner();
    if (localDateTime(new Date(departedAt)) !== target || Date.parse(departedAt) > Date.now())
      throw new Error('本机时间或时区已变化，请重新预览。');
  };
  const read = () => timeUsageSignature(ubRepository.read(owner).state.timeUsage);
  const save = async () => {
    guard();
    const current = read();
    if (current === after) return date + ' 出门时间已是 ' + clock + '，未重复写入。';
    if (committed || current !== before) throw new Error('时间记录已更新，请重新预览。');
    await ubRepository.correctTimeUsageSession(owner, session.id, {departedAt}, before, guard);
    committed = true;
    checkOwner();
    if (read() !== after) throw new Error('保存后读回的时间记录与预览不符，请在时间记录中核对。');
    metadata.undo={kind:'departure',id:session.id,prior:session.departedAt,digest:await (await import('./aiReceipt')).receiptDigest(after)};
    return '已核对 ' + date + ' 出门时间为 ' + clock + '。工作日报和收支未改动。';
  };
  return {metadata, summary, commit: () => inFlight ??= save().finally(() => { inFlight = undefined; })};
}
