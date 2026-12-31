import { archiveSearchText, searchQuery, searchText as normalize, workSearchText } from './searchText';
import { jobLabels, workRows } from './workIncome';
import { bankRewardsName, defaultBankRewardsName } from './financeButtonAppearance';
import {accountLabels} from './cardFlowPresentation';
import type { Book, CalendarEvent, Checklist, FinanceRecurring, Habit, InformationArchive, JournalEntry, TodoItem, Transaction, User } from '../types';
import { recurringSchedule } from './recurringSchedule';
import type { Language } from './translations';
import type { DailyRecord } from './ub-ledger/types';
import type { RewardOffer } from './bank-rewards/types';
import { db } from './db';
import { getCurrentSearchProfile, getCurrentUserValue, type SearchProfile } from './currentUser';
import { storageGeneration } from './storage';
import { localDateKey } from './localDate';
import { ubRepository } from './ub-ledger/repository';
import { modulesService } from './modules';
import { flushPendingEdits } from './pendingEdits';
import { navigateTo, type NavigationRequest } from './navigation';

export type SearchKind = 'transaction' | 'account' | 'subscription' | 'daily' | 'work' | 'reminder' | 'reward' | 'journal' | 'todo' | 'checklist' | 'countdown' | 'habit' | 'event' | 'book' | 'archive';
export interface SearchResult {
  id: string;
  kind: SearchKind;
  title: string;
  detail: string;
  target: NavigationRequest;
  /** Normalized on demand and never persisted or sent remotely. */
  text: string;
  date: string;
}
export interface SearchData {
  transactions?: Transaction[];
  subscriptions?: FinanceRecurring[];
  daily?: DailyRecord[];
  rewards?: RewardOffer[];
  journal?: JournalEntry[];
  todos?: TodoItem[];
  checklists?: Checklist[];
  habits?: Habit[];
  events?: CalendarEvent[];
  books?: Book[];
  archives?: InformationArchive[];
}
export const searchKindLabels: Record<SearchKind, string> = {
  transaction: '财务交易', account: '资产账户', subscription: '长期订阅', daily: '平台接单', work: '工作收入', reminder:'手动提醒', reward: defaultBankRewardsName, journal: '日记',
  todo: '看板便签', checklist:'清单', countdown:'倒计时', habit:'习惯', event: '日程', book: '书架', archive: '档案',
};
/** Extract searchable text without inserting HTML into the document or loading its assets. */
export function searchPlainText(value: string): string {
  return value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (all, entity: string) => {
      const named: Record<string, string> = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
      if (entity[0] !== '#') return named[entity.toLowerCase()] || all;
      const point = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
    }).replace(/\s+/g, ' ').trim();
}
const amountText = (value: number, currency = 'USD') => `${currency} ${Number.isFinite(value) ? value.toFixed(2) : '—'}`;
export function buildSearchIndex(user: SearchProfile & Pick<User,'financeReminders'|'workIncome'|'bankRewardsName'>, data: SearchData, allowed?: ReadonlySet<string>): SearchResult[] {
  const { id, modulesConfig, moduleOrder } = user;
  const routes = new Set(modulesService.getNavItems({ id, username: '', modulesConfig, moduleOrder }, (user.language || 'zh') as Language).map(item => item.id));
  const result: SearchResult[] = [];
  const add = (kind: SearchKind, id: string | number, title: string, detail: string, target: NavigationRequest, date = '', extra = '') => {
    if (!routes.has(target.page) || (allowed && !allowed.has(target.page))) return;
    result.push({id:`${kind}:${id}`,kind,title:title || searchKindLabels[kind],detail,target,date,text:normalize(`${title} ${detail} ${extra}`)});
  };
  const own = <T extends {userId: string}>(rows: T[] = []) => rows.filter(row => row.userId === user.id);
  const accounts = accountLabels(user.financeAccounts);
  for (const row of own(data.subscriptions)) {
    const card = accounts.get(row.paymentAccountId || '') || '未指定卡片';
    const due = recurringSchedule(row).date;
    add('subscription', row.id, row.description,
      `${due} · ${row.type === 'income' ? '收入计划' : '支出计划'} ${amountText(row.amount, user.currency)} · ${card}`,
      {page:'finance', recurringId:row.id}, due,
      `${row.category} ${row.tags?.join(' ') || ''} ${{weekly:'每周', monthly:'每月', yearly:'每年'}[row.frequency]}`);
  }
  // This is normally the largest collection. Avoid a second full-sized array
  // of references, including when the caller has already scoped it to a user.
  for (const row of data.transactions || []) {
    if (row.userId !== user.id) continue;
    const account = accounts.get(row.assetAccountId || '') || '';
    add('transaction',row.id,row.description,`${row.date.slice(0,10)} · ${row.type === 'income' ? '收入' : '支出'} ${amountText(row.amount,user.currency)}${account ? ` · ${account}` : ''}`,
      {page:'finance',transactionId:row.id},row.date,`${row.tags?.join(' ') || ''} ${row.category}`);
  }
  for (const row of (user.financeAccounts || []).filter(account => !account.deleted)) add('account',row.id,accounts.get(row.id)!,`资产账户 · ${row.accountType === 'credit' ? '信用卡' : row.accountType === 'debit' ? '借记卡' : '账户'}${row.active === false ? ' · 已停用' : ''}`,
    {page:'finance',assetAccountId:row.id},row.openingDate);
  // Daily records are obtained from the repository scoped to this user (their schema has no userId).
  for (const row of data.daily || []) add('daily',row.id,`${row.date} · ${row.platform.toUpperCase()}${row.isRestDay ? ' · 休息' : ''}`,
    `${amountText(row.totalIncome)}${row.notes ? ` · ${row.notes}` : ''}`,{page:'ubLedger',dailyId:row.id},row.date);
  // Work entries and manual reminders belong to the same scoped profile as the board.
  // They remain searchable even when they have no corresponding bank transaction.
  if (user.workIncome && routes.has('ubLedger') && (!allowed || allowed.has('ubLedger'))) {
    const jobs = new Map(user.workIncome.jobs.map(job=>[job.id, job]));
    for (const row of workRows(user.workIncome)) {
      const job = jobs.get(row.jobId);
      if (!job || job.kind === 'driver') continue;
      add('work', row.id, row.title || job.name,
        [row.date, row.title===job.name ? '' : job.name, row.values.client, row.status, job.archived ? '已归档' : ''].filter(Boolean).join(' · '),
        {page:'ubLedger',workEntryId:row.id}, row.date, workSearchText(row,job.name)+' '+jobLabels[job.kind]);
    }
  }
  for (const row of user.financeReminders || []) {
    add('reminder',row.id,row.text,[row.date,row.completedAt?'已完成':'待处理'].filter(Boolean).join(' · '),
      {page:'todo',reminderId:row.id},row.date,'手动提醒');
  }
  const rewardName = bankRewardsName(user);
  for (const row of own(data.rewards)) add('reward',row.id,`${row.bankName} · ${row.productName}`,
    `${row.bonusCents === null ? '奖金待确认' : amountText(row.bonusCents / 100,row.currency)}${row.archived ? ' · 已归档' : ''}`,
    {page:'finance',rewardOfferId:row.id},row.updatedAt,`${rewardName === defaultBankRewardsName ? '' : rewardName} ${row.notes} ${row.requirements}`);
  for (const row of own(data.journal)) {
    const text = searchPlainText(row.content);
    add('journal',row.id,text.slice(0,64) || '空白日记',row.date.slice(0,10),{page:'journal',recordId:row.id},row.date,text);
  }
  for (const row of own(data.todos)) add('todo',row.id,row.text,row.isCompleted ? '已完成' : '未完成',{page:'todo',recordId:row.id},row.createdAt);
  for (const row of user.reminderBoard?.countdowns ?? []) {
    const detail = [row.date,row.time,row.category].filter(Boolean).join(' · ');
    add('countdown',row.id,row.title,detail,{page:'todo',countdownId:row.id},row.date);
  }
  for (const row of own(data.checklists)) add('checklist',row.id,row.title,`${row.items.filter(item=>item.isChecked).length}/${row.items.length} 已完成`,{page:'todo',checklistId:row.id},row.updatedAt,row.items.map(item=>item.text).join(' '));
  for (const row of own(data.habits)) add('habit',row.id,row.title,'查看习惯月历',{page:'habits',recordId:row.id},row.createdAt);
  for (const row of own(data.events)) add('event',row.id,row.title,`${row.start.slice(0,16).replace('T',' ')}${row.location ? ` · ${row.location}` : ''}`,
    {page:'agenda',recordId:row.id},row.start,row.description);
  for (const row of own(data.books)) add('book',row.id,row.title,row.author,{page:'bookshelf',recordId:row.id},row.addedAt,searchPlainText(`${row.notes || ''} ${row.description || ''}`));
  for (const row of own(data.archives)) add('archive',row.id,row.name,[row.affiliation,row.phone,row.email].filter(Boolean).join(' · ') || '联系人档案',
    {page:'archives',recordId:row.id},row.updatedAt,archiveSearchText(row));
  return result;
}

// Match whole section names only. In particular, a search for 餐 must not match every bank bonus.
const financeAliases: Partial<Record<SearchKind, readonly string[]>> = {
  account: ['资产', '资产管理', '我的卡夹'],
  transaction: ['概览', '财务概览', '支出明细'],
  subscription: ['支出明细'],
  reward: ['金羊毛', '自助餐', defaultBankRewardsName, '开户奖励'],
};
export function searchRecords(index: SearchResult[], query: string, limit = 40): SearchResult[] {
  const {term, words, matchesArchive} = searchQuery(query);
  if (!words.length || limit <= 0) return [];
  const capacity = Math.floor(limit);
  if (!capacity) return [];
  type Match = { row: SearchResult; rank: number };
  const compare = (a: Match, b: Match) =>
    a.rank - b.rank || b.row.date.localeCompare(a.row.date) || a.row.id.localeCompare(b.row.id);
  const matches: Match[] = [];
  // Most ledger entries share merchant names. Reuse only this query's ranks,
  // with a fixed ceiling even when every record has a different title.
  const ranks = new Map<string, number>();
  let cutoff: Match | undefined;
  candidates: for (const row of index) {
    if (row.kind === 'archive') {
      if (!matchesArchive(row.text)) continue;
    } else {
      for (const word of words) if (!row.text.includes(word) && !financeAliases[row.kind]?.includes(word)) continue candidates;
    }
    let rank = ranks.get(row.title);
    if (rank === undefined) {
      const title = normalize(row.title);
      rank = title === term ? 0 : title.startsWith(term) ? 1 : title.includes(term) ? 2 : 3;
      if (ranks.size < 256) ranks.set(row.title, rank);
    }
    const match = { row, rank };
    if (cutoff && compare(match, cutoff) >= 0) continue;
    matches.push(match);
    // Only the first page is shown. Keep enough candidates to sort in batches.
    if (matches.length >= capacity * 2) {
      matches.sort(compare);
      matches.length = capacity;
      cutoff = matches[capacity - 1];
    }
  }
  return matches.sort(compare).slice(0, capacity).map(match => match.row);
}

// An idle palette must not keep a second copy of a user's data alive. Reuse only
// a live index with the same owner, module set, local billing day and committed store.
const priorIndexes = new WeakMap<User, { scope:string; rows:WeakRef<SearchResult[]> }>();

export async function loadSearchIndex(user: User): Promise<SearchResult[]> {
  const enabled = new Set(modulesService.getNavItems(user,(user.language || 'zh') as Language).map(item=>item.id));
  if (getCurrentSearchProfile()?.id !== user.id) return [];
  const generation = storageGeneration();
  const day = localDateKey();
  const scope = JSON.stringify([user.id, generation, day, ...enabled]);
  const prior = priorIndexes.get(user);
  if (generation !== undefined && prior?.scope === scope) {
    const rows = prior.rows.deref();
    if (rows) return rows;
  }
  const [transactions,journal,todos,events,books,archives,checklists,habits,subscriptions] = await Promise.all([
    enabled.has('finance') ? db.transactions.list(user.id) : [],
    enabled.has('journal') ? db.journal.list(user.id) : [],
    enabled.has('todo') ? db.todos.list(user.id) : [],
    enabled.has('agenda') ? db.events.list(user.id) : [],
    enabled.has('bookshelf') ? db.books.list(user.id) : [],
    enabled.has('archives') ? db.archives.list(user.id) : [],
    enabled.has('todo') ? db.checklists.list(user.id) : [],
    enabled.has('habits') ? db.habits.list(user.id) : [],
    enabled.has('finance') ? db.financeRecurring.list(user.id) : [],
  ]);
  const current = getCurrentSearchProfile();
  if (current?.id !== user.id) return [];
  // Keep the cached display projection free of payment links and private work inputs.
  const owner = enabled.has('todo') || enabled.has('ubLedger') ? getCurrentUserValue() : current;
  if (!owner || owner.id!==current.id) return [];
  const rows = buildSearchIndex({...owner,bankRewardsName:user.bankRewardsName},{transactions,journal,todos,events,books,archives,checklists,habits,subscriptions,
    rewards:enabled.has('finance') ? db.bankRewards.read(user.id)?.offers : [],
    daily:enabled.has('ubLedger') ? ubRepository.read(user.id).listDaily() : [],
  }, enabled);
  if (generation !== undefined && storageGeneration() === generation && localDateKey() === day) {
    priorIndexes.set(user, {scope,rows:new WeakRef(rows)});
  }
  return rows;
}

/** Publish a target only after the old editor is durably saved. A failed save leaves no stale target. */
export async function openSearchTarget(target: NavigationRequest): Promise<void> {
  await flushPendingEdits();
  navigateTo(target);
}
