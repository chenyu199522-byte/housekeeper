/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { assertCollection, assertDebtPaymentLinks, assertLedgerAmount, ownerOf } from '../electron/backup-constraints.mjs';
import { adjustDebt, findDebt, legacyRepayment, paymentCents } from './debtPayments';
import { habitsRepository } from './habits';
import { enrollNewProfile } from './sponsorTiming';
import {verifyBackup} from '../electron/backup-format.mjs';
import { planRepository } from './financePlans';
import { ARCHIVES_KEY, ARCHIVE_CATALOGS_KEY, createArchiveRepository, defaultArchiveCatalog, resolveArchiveCatalog, validateArchives, validateArchiveCatalogs, validateArchiveReferences } from './archives';
import type { InformationArchive, ArchiveCatalog } from '../types';
import { normalizeFinanceCatalog } from './financeCategories';
import { normalizeTransaction, financeChanged } from './financeCatalog';
import { resolveWalletExpense } from './walletExpense';
import { assertAccountSelection } from './financeAccountModel';
import { classifyIncome, sourceInstruction } from './financeIncome';
import { syncUberIncome } from './ub-ledger/financeSync';
import { UB_KEY, type UBState } from './ub-ledger/state';
import { validateUBState } from './ub-ledger/migration';
import { saveSchedule, ScheduleInput } from './calendarRecurrence';
import { detachCalendarCategories } from './calendarCategories';
import { financeWrite } from './financeWriteQueue';
import { flushPendingEdits } from './pendingEdits';
import {LOGIN_SESSION_KEY,clearedLoginSession} from './loginSession';
import {validateModuleData} from './recordModules';
import {workRows} from './workIncome';
import {validateWorkOwners} from './workIncomeIntegrity';
import {validateArchivedItems,type ArchivedItem} from './assistantArchive';
import {protectLinkedRewardChanges} from './bank-rewards/referenceProtection';
import type { RewardState } from './bank-rewards/types';
import { validateState } from './bank-rewards/logic';

import { User, CalendarEvent, TodoItem, Checklist, Transaction, Habit, JournalEntry, Book, EncryptedVault, FinanceBudget, FinanceGoal, FinanceDebt, FinanceRecurring } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { buildAvatarDataUri } from './avatar';
import { encryptSecretValue, isEncryptedSecret } from './secrets';
import { t } from './translations';
import { CURRENT_USER, getCurrentUserValue } from './currentUser';
import {resetCloseOnRestore} from './dailyCloseState';
import { initStorage, readCollection as get, storageKeyGeneration, storageGetRaw, writeLocalBatch, storageSetBatch, flushStorage } from './storage';

/** Opaque pass-through only: removed contacts remain recoverable in old backups. */
type LegacyContactRecord = { userId: string; [key: string]: unknown };

/** Backup payload type for restore() */
export interface BackupPayload {
  backupFormatVersion?: number;
  integrity?: {algorithm: string; digest: string};
  archivesVersion?: number;
  schemaVersion?: string;
  version?: string;
  timestamp?: string;
  userId?: string | null;
  currentUser?: User | null;
  scope?: 'all' | 'user';
  data?: {
    bankRewards?: RewardState[];
    ubLedger?: UBState[];
    users?: User[];
    events?: CalendarEvent[];
    todos?: TodoItem[];
    checklists?: Checklist[];
    assistantArchive?: ArchivedItem[];
    transactions?: Transaction[];
    financeBudgets?: FinanceBudget[];
    financeGoals?: FinanceGoal[];
    financeDebts?: FinanceDebt[];
    financeRecurring?: FinanceRecurring[];
    contacts?: LegacyContactRecord[];
    habits?: Habit[];
    journal?: JournalEntry[];
    books?: Book[];
    archives?: InformationArchive[];
    archiveCatalogs?: ArchiveCatalog[];
    vault?: EncryptedVault[];
  };
  extras?: {
    weatherLocations?: Record<string, unknown>;
    cloudBackups?: Record<string, unknown>;
    appLocalStorage?: Record<string, unknown>;
  };
}

type Collections = Required<NonNullable<BackupPayload['data']>>;

// One registry for migration, reads, backup selection, restore and assistant revisions.
export const COLLECTION_KEYS = Object.freeze({
  bankRewards: 'chronos_bank_rewards',
  ubLedger: UB_KEY,
  users: 'chronos_users',
  events: 'chronos_events',
  todos: 'chronos_todos',
  checklists: 'chronos_checklists',
  assistantArchive: 'chronos_assistant_archive',
  transactions: 'chronos_transactions',
  financeBudgets: 'chronos_finance_budgets',
  financeGoals: 'chronos_finance_goals',
  financeDebts: 'chronos_finance_debts',
  financeRecurring: 'chronos_finance_recurring',
  contacts: 'chronos_contacts',
  habits: 'chronos_habits',
  journal: 'chronos_journal',
  books: 'chronos_books',
  archives: ARCHIVES_KEY,
  archiveCatalogs: ARCHIVE_CATALOGS_KEY,
  vault: 'chronos_vault',
} satisfies Record<keyof Collections,string>);

let lastStorageFullNotifyAt = 0;

const notifyStorageFull = () => {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastStorageFullNotifyAt < 8000) return;
  lastStorageFullNotifyAt = now;
  const lang = getCurrentUserValue()?.language || 'zh';
  window.dispatchEvent(
    new CustomEvent('katanos:notify', {
      detail: {
        title: t('storageFullTitle', lang) || 'Storage full',
        message: t('storageFullMessage', lang) || 'Storage is full.',
        type: 'warning',
        duration: 9000,
      },
    })
  );
};

type OwnedRecord = {id?: unknown; userId?: unknown};
const dumpAll = (owner?:string): Collections => Object.fromEntries(
  Object.entries(COLLECTION_KEYS).map(([name,key]) => {
    const rows = get<OwnedRecord>(key);
    return [name, owner === undefined ? rows : rows.filter(row=>ownerOf(name,row)===owner)];
  }),
) as Collections;

const parseLocalStorageValue = (value: string) => {
  try {
    return JSON.parse(value);
  } catch (e) {
    return value;
  }
};

const globalExtras = new Set([
  'katanos_emoji_recent','katanos_last_login_lang','katanos_last_login_theme',
  'katanos_login_bg','katanos_idb_migrated_v1',
]);
const ownerPrefixes = [
  'katanos_weather_loc_', 'chronos_cloud_backup_', 'katanos_pomodoro_',
  'katanos_countdown_notified_', 'katanos.readingGoal.',
];

function extraGroup(key: string, userId?: string) {
  if (userId && !globalExtras.has(key)) {
    const prefix = ownerPrefixes.find(item=>key.startsWith(item));
    // Legacy application extras use an underscore separator, never a bare ID suffix.
    if (prefix ? key !== prefix + userId : !key.endsWith('_' + userId)) return;
  }
  if (key.startsWith('katanos_weather_loc_')) return 'weatherLocations';
  if (key.startsWith('chronos_cloud_backup_')) return 'cloudBackups';
  if (key.startsWith('katanos_') || key.startsWith('katanos.readingGoal.')) return 'appLocalStorage';
}

const collectLocalExtras = (userId?:string) => {
  const extras: Required<NonNullable<BackupPayload['extras']>> = {
    weatherLocations:{}, cloudBackups:{}, appLocalStorage:{},
  };
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    const group = extraGroup(key,userId);
    if (!group) continue;
    const value = localStorage.getItem(key);
    if (value !== null) extras[group][key] = parseLocalStorageValue(value);
  }
  return extras;
};

function restoreLocalExtras(extras: BackupPayload['extras'], userId?: string) {
  const entries: [string,string][] = [];
  for (const group of ['weatherLocations','cloudBackups','appLocalStorage'] as const) {
    const items = extras?.[group];
    if (items === undefined) continue;
    if (!items || typeof items !== 'object' || Array.isArray(items)) throw new Error('备份附加设置无效。');
    for (const [key,value] of Object.entries(items)) {
      if (extraGroup(key,userId)!==group) throw new Error('备份附加设置含不允许的字段或归属。');
      entries.push([key,typeof value === 'string' ? value : JSON.stringify(value)]);
    }
  }
  return writeLocalBatch(entries);
}

const buildBackupPayload = (userId?: string) => {
  const currentUser = getCurrentUserValue();
  return {
    version: "1.0",
    archivesVersion: 2,
    timestamp: new Date().toISOString(),
    userId: userId || currentUser?.id || null,
    currentUser,
    data: dumpAll(),
    extras: collectLocalExtras(),
    scope: 'all',
  };
};

const buildUserBackupPayload = (userId: string) => {
  const data = dumpAll(userId);
  const currentUser = data.users.find(user => user.id === userId);
  if (!currentUser) throw new Error('找不到要备份的个人资料。');
  return {
    version: "1.0",
    archivesVersion: 2,
    timestamp: new Date().toISOString(),
    userId,
    currentUser,
    data,
    extras: collectLocalExtras(userId),
    scope: 'user' as const,
  };
};

type BackgroundSave = NonNullable<NonNullable<Window['katanos']>['saveBackgroundSnapshot']>;
type MirrorBase = {
  send: BackgroundSave;
  userId?: string;
  reference: string;
  current: number;
  versions: Record<string, number | undefined>;
};
let mirrorBase: MirrorBase | undefined;
let mirrorRequest = 0;

// Only keep field generations and an opaque acknowledgement in the renderer.
// Deltas are cumulative against one acknowledged *full* image. No request
// depends on an in-flight delta, even if the writer coalesces successive calls.
// Never retry old data behind a newer save or the explicit close barrier.
function sendBackgroundMirror(send: BackgroundSave, userId?: string) {
  const request = ++mirrorRequest;
  const base = mirrorBase;
  const current = storageKeyGeneration(CURRENT_USER);
  const keys = Object.entries(COLLECTION_KEYS);
  const versions = Object.fromEntries(keys.map(([name,key]) => [name,storageKeyGeneration(key)]));
  const reuse = base && base.send === send && base.userId === userId &&
    current !== undefined && base.current === current && versions.users === base.versions.users;
  if (!reuse) mirrorBase = undefined;
  const data = Object.fromEntries(keys
    .filter(([name]) => !reuse || versions[name] === undefined || versions[name] !== base.versions[name])
    .map(([name,key]) => [name,storageGetRaw(key) ?? '[]']));
  return send({
    scope: 'all', version: '1.0', archivesVersion: 2, timestamp: new Date().toISOString(), userId,
    ...(reuse ? {base:base.reference, sequence:request} : {currentUser:storageGetRaw(CURRENT_USER) ?? 'null'}),
    data, extras: collectLocalExtras(),
  }).then(reply => {
    if (!reuse && request === mirrorRequest && current !== undefined && reply?.reference)
      mirrorBase = {send, userId, reference:reply.reference, current, versions};
  }, error => {
    if (request === mirrorRequest) mirrorBase = undefined;
    throw error;
  });
}

const persistSnapshot = (userId?: string) => {
  if (typeof window === 'undefined' || !window.katanos?.saveSnapshot) return;
  try {
    // Capture the exact committed values now. Passing strings through Electron avoids
    // cloning every nested record on the UI thread. Manual saves retain the full API.
    const bridge = window.katanos;
    const saved = bridge.saveBackgroundSnapshot
      ? sendBackgroundMirror(bridge.saveBackgroundSnapshot, userId)
      : bridge.saveSnapshot(buildBackupPayload(userId), {background:true});
    void saved.catch(e=>console.warn('本地镜像备份失败，IndexedDB 中的记录仍保留。',e));
  } catch (e) {
    console.warn("Auto-save failed", e);
  }
};

const set = async <T>(key: string, data: T[]) => {
  try {
    await storageSetBatch([[key, JSON.stringify(data)]]);
    persistSnapshot();
  } catch (e: any) {
    if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
      notifyStorageFull();
    } else {
      console.error("Storage save failed", e);
    }
    throw e;
  }
};

function removedIds(previous: {id: string}[] = [], next: {id: string}[]) {
  const kept = new Set(next.map(item => item.id));
  return new Set(previous.map(item => item.id).filter(id => !kept.has(id)));
}

function recoverOwner(users: User[]): string | undefined {
  // Only ambiguous or missing profiles need a scan. Map order preserves ties for orphans.
  const counts = new Map<string,number>();
  for (const key of Object.values(COLLECTION_KEYS)) {
    if (key === COLLECTION_KEYS.users) continue;
    for (const row of get<{userId?:string}>(key)) {
      if (row.userId) counts.set(row.userId,(counts.get(row.userId) ?? 0) + 1);
    }
  }
  let owner: string | undefined;
  let largest = -1;
  for (const id of users.length ? users.map(user=>user.id) : counts.keys()) {
    const count = counts.get(id) ?? 0;
    if (count > largest) { owner = id; largest = count; }
  }
  return owner;
}

function transactionForChange(items: Transaction[], id: string) {
  const matches = items.filter(tx => tx.id === id);
  if (!id || matches.length !== 1) throw new Error('交易不存在或编号重复，请重新核对。');
  const [tx] = matches;
  const active = getCurrentUserValue()?.id;
  if ((active || tx.repaymentDebtId !== undefined || legacyRepayment(tx)) && tx.userId !== active)
    throw new Error('交易不属于当前个人资料。');
  return tx;
}

/** Called inside financeWrite, with the same batch as the transaction edit or removal. */
function repaymentEntries(previous: Transaction, next?: Transaction): Array<[string, string]> {
  if (legacyRepayment(previous)) {
    if (!next || !legacyRepayment(next) || previous.type !== next.type || previous.amount !== next.amount)
      throw new Error('旧还款未关联具体债务，无法安全更改金额、类型或删除。请保留 debito 标记。');
    return [];
  }
  if (previous.repaymentDebtId === undefined) return [];
  if (previous.type !== 'expense' || previous.sourceType !== 'manual' || (next && next.type !== 'expense'))
    throw new Error('债务还款必须是支出。');
  const debts = get<FinanceDebt>(COLLECTION_KEYS.financeDebts);
  const debt = findDebt(debts, previous.repaymentDebtId, previous.userId);
  const delta = (next ? paymentCents(next.amount) : 0) - paymentCents(previous.amount);
  return delta ? [[COLLECTION_KEYS.financeDebts, JSON.stringify(adjustDebt(debts, debt, delta))]] : [];
}

// A full restore also affects profiles present only on this device. The
// confirmation screen and commit must cover the same set of profile IDs.
function restoreProfileIds(input: BackupPayload) {
  const target=input.userId||input.currentUser?.id;
  if (input.scope==='user') {
    if (!target) throw Error('备份个人资料归属无效。');
    return [target];
  }
  const current=getCurrentUserValue()?.id;
  return [...new Set([...get<User>(COLLECTION_KEYS.users).map(user=>user.id),
    ...(input.data?.users||[]).map(user=>user.id),...(current?[current]:[]),
    ...(target?[target]:[]),...(input.currentUser?[input.currentUser.id]:[])])];
}

export const db = {
  restoreProfileIds,
  archives: createArchiveRepository(() => persistSnapshot()),
  bankRewards: {
    read: (userId: string): RewardState | undefined => get<RewardState>(COLLECTION_KEYS.bankRewards).find(s => s.userId === userId),
    commit: async (state: RewardState) => {
      const all = get<RewardState>(COLLECTION_KEYS.bankRewards);
      const owner=get<User>(COLLECTION_KEYS.users).find(u=>u.id===state.userId);
      protectLinkedRewardChanges(owner?.bankImport,all.find(s=>s.userId===state.userId),state);
      const states = all.filter(s => s.userId !== state.userId);
      await storageSetBatch([
        [COLLECTION_KEYS.bankRewards, JSON.stringify([...states, state])],
      ]);
      persistSnapshot(state.userId);
    },
  },
  init: async () => {
    await initStorage([...Object.values(COLLECTION_KEYS),CURRENT_USER,LOGIN_SESSION_KEY]);
  },
  profile: {
    ensureCurrent: (): Promise<User> => financeWrite(async () => {
      const users = get<User>(COLLECTION_KEYS.users);
      const current = getCurrentUserValue();
      if (users.some(user => typeof user?.id !== 'string' || !user.id.trim()) ||
          new Set(users.map(user=>user.id)).size !== users.length) {
        throw new Error('个人资料标识缺失或重复，已停止载入以保留原资料。');
      }
      const owner = current?.id ?? (users.length === 1 ? users[0].id : recoverOwner(users));
      const saved = users.find(user=>user.id===owner);
      const profile: User = saved ?? current ?? {
        id: owner ?? uuidv4(), username: '我的资料', avatar: buildAvatarDataUri('我的资料'),
        currency: 'USD', language: typeof window!=='undefined'&&window.katanos?.initialLanguage==='en'?'en':'zh', theme: 'graphite', wallpaperMode: 'none', seasonalEffect: 'none', notificationAdvance: 30,
      };
      const entries: [string,string][] = [];
      if (!saved) entries.push([COLLECTION_KEYS.users,JSON.stringify([...users,profile])]);
      const serialized = JSON.stringify(profile);
      if (storageGetRaw(CURRENT_USER)!==serialized) entries.push([CURRENT_USER,serialized]);
      if (entries.length) await storageSetBatch(entries);
      if (!users.length && !current && !owner) enrollNewProfile(profile.id);
      return profile;
    }),
    getCurrentUser: (): User | null => getCurrentUserValue(),
    updateSettings: (userId: string, settings: Partial<User> | ((previous: User) => Partial<User>)): Promise<User> => financeWrite(async () => {
      const users = get<User>(COLLECTION_KEYS.users);
      const previous = users.find(u => u.id === userId);
      if (!previous) throw new Error('个人资料不存在，请恢复备份。');
      const patch = { ...(typeof settings === 'function' ? settings(structuredClone(previous)) : settings) };
      // Legacy credentials are opaque backup data, not editable profile settings.
      delete patch.password; delete patch.passcodeHash; delete patch.passcodeEnabled; delete patch.authRecoveryHash;
      delete patch.securityQuestionId; delete patch.securityAnswer;
      delete patch.lockPin; delete patch.lockEnabled; delete patch.lockTimeoutMinutes;
      // Only the responsible repositories can update receipts and module-owned state.
      delete patch.assistantEntries; delete patch.moduleData; delete patch.workIncome; delete patch.financeModules;
      delete patch.cardFlow;
      // An open settings draft may predate an automatic backup. Its stale
      // timestamp must not trigger a second copy on the next launch.
      const plan = patch.backupSettings;
      const savedPlan = previous.backupSettings;
      if (plan && savedPlan?.lastBackupAt && plan.folderPath === savedPlan.folderPath &&
          (plan.scope ?? 'user') === (savedPlan.scope ?? 'user') &&
          Date.parse(savedPlan.lastBackupAt) <= Date.now() &&
          !(Date.parse(plan.lastBackupAt ?? '') >= Date.parse(savedPlan.lastBackupAt))) {
        patch.backupSettings = {...plan, lastBackupAt:savedPlan.lastBackupAt, lastBackupStatus:savedPlan.lastBackupStatus};
      }
      if (typeof patch.apiKey === 'string') patch.apiKey = patch.apiKey.trim() ? await encryptSecretValue(patch.apiKey.trim()) : undefined;
      const profile = { ...previous, ...patch, id: userId };
      const writes: [string, string][] = [
        [COLLECTION_KEYS.users, JSON.stringify(users.map(u => u.id === userId ? profile : u))],
      ];
      const current = getCurrentUserValue();
      if (!current || current.id === userId) writes.push([CURRENT_USER,JSON.stringify(profile)]);
      // A removed definition and the records that used it must commit together.
      if (patch.calendarCategories) {
        const removed = removedIds(previous.calendarCategories, patch.calendarCategories);
        if (removed.size) {
          const events = get<CalendarEvent>(COLLECTION_KEYS.events);
          const affected = (event: CalendarEvent) => event.userId === userId && removed.has(event.type);
          if (events.some(affected)) {
            writes.push([COLLECTION_KEYS.events, JSON.stringify(detachCalendarCategories(events,userId,removed,profile.language))]);
          }
        }
      }
      if (patch.journalMoods) {
        const removed = removedIds(previous.journalMoods, patch.journalMoods);
        if (removed.size) {
          const entries = get<JournalEntry>(COLLECTION_KEYS.journal);
          const affected = (entry: JournalEntry) => entry.userId === userId && !!entry.mood && removed.has(entry.mood);
          if (entries.some(affected)) {
            writes.push([COLLECTION_KEYS.journal, JSON.stringify(entries.map(entry => affected(entry)
              ? {...entry, mood: 'neutral'} : entry))]);
          }
        }
      }
      await storageSetBatch(writes);
      persistSnapshot(userId);
      return profile;
    }),
  },

  events: {
    list: async (userId: string): Promise<CalendarEvent[]> => {
      return get<CalendarEvent>(COLLECTION_KEYS.events).filter(e => e.userId === userId);
    },
    saveSchedule: (input: ScheduleInput) => financeWrite(async () => {
      const updated = saveSchedule(get<CalendarEvent>(COLLECTION_KEYS.events), input, uuidv4);
      await storageSetBatch([[COLLECTION_KEYS.events, JSON.stringify(updated)]]);
      persistSnapshot(input.event.userId);
    }),
    add: (event: Omit<CalendarEvent, 'id'>): Promise<CalendarEvent> => financeWrite(async () => {
      const created = { ...event, id: uuidv4() };
      await storageSetBatch([[COLLECTION_KEYS.events, JSON.stringify([...get<CalendarEvent>(COLLECTION_KEYS.events), created])]]);
      persistSnapshot(event.userId);
      return created;
    }),
    update: (id: string, updates: Partial<CalendarEvent>) => financeWrite(async () => {
      const events = get<CalendarEvent>(COLLECTION_KEYS.events);
      await storageSetBatch([[COLLECTION_KEYS.events, JSON.stringify(events.map(e => e.id === id ? { ...e, ...updates } : e))]]);
      persistSnapshot();
    }),
    delete: (id: string) => financeWrite(async () => {
      await storageSetBatch([[COLLECTION_KEYS.events, JSON.stringify(get<CalendarEvent>(COLLECTION_KEYS.events).filter(e => e.id !== id))]]);
      persistSnapshot();
    })
  },

  todos: {
    list: async (userId: string): Promise<TodoItem[]> => {
      return get<TodoItem>(COLLECTION_KEYS.todos).filter(t => t.userId === userId);
    },
    mutate: (userId: string, transform: (rows: TodoItem[]) => TodoItem[]): Promise<TodoItem[]> => financeWrite(async () => {
      const all = get<TodoItem>(COLLECTION_KEYS.todos);
      const updated = transform(all.filter(row => row.userId === userId));
      const otherIds = new Set(all.filter(row => row.userId !== userId).map(row => row.id));
      if (!userId || updated.some(row => row.userId !== userId || otherIds.has(row.id)) || new Set(updated.map(row => row.id)).size !== updated.length) {
        throw new Error('便签归属或编号无效，未保存。');
      }
      await set(COLLECTION_KEYS.todos, [...all.filter(row => row.userId !== userId), ...updated]);
      return updated;
    }),
    save: (todos: TodoItem[]) => financeWrite(async () => {
      const allTodos = get<TodoItem>(COLLECTION_KEYS.todos);
      const currentUserId = todos.length > 0 ? todos[0].userId : getCurrentUserValue()?.id;
      if (!currentUserId) return;

      const otherTodos = allTodos.filter(t => t.userId !== currentUserId);
      await set(COLLECTION_KEYS.todos, [...otherTodos, ...todos]);
    }),
    add: (todo: Omit<TodoItem, 'id'>): Promise<TodoItem> => financeWrite(async () => {
      const todos = get<TodoItem>(COLLECTION_KEYS.todos);
      const newTodo = { ...todo, id: uuidv4() };
      todos.push(newTodo);
      await set(COLLECTION_KEYS.todos, todos);
      return newTodo;
    }),
    delete: (id: string) => financeWrite(async () => {
      const todos = get<TodoItem>(COLLECTION_KEYS.todos);
      await set(COLLECTION_KEYS.todos, todos.filter(t => t.id !== id));
    })
  },

  checklists: {
    list: async (userId: string): Promise<Checklist[]> => {
      return get<Checklist>(COLLECTION_KEYS.checklists).filter(c => c.userId === userId);
    },
    mutate: (userId: string, transform: (rows: Checklist[]) => Checklist[]): Promise<Checklist[]> => financeWrite(async () => {
      const all = get<Checklist>(COLLECTION_KEYS.checklists);
      const updated = transform(all.filter(row => row.userId === userId));
      const otherIds = new Set(all.filter(row => row.userId !== userId).map(row => row.id));
      if (!userId || updated.some(row => row.userId !== userId || otherIds.has(row.id)) || new Set(updated.map(row => row.id)).size !== updated.length) {
        throw new Error('清单归属或编号无效，未保存。');
      }
      await set(COLLECTION_KEYS.checklists, [...all.filter(row => row.userId !== userId), ...updated]);
      return updated;
    }),
    add: (checklist: Omit<Checklist, 'id'>): Promise<Checklist> => financeWrite(async () => {
      const checklists = get<Checklist>(COLLECTION_KEYS.checklists);
      const newChecklist = { ...checklist, id: uuidv4() };
      checklists.push(newChecklist);
      await set(COLLECTION_KEYS.checklists, checklists);
      return newChecklist;
    }),
    update: (id: string, updates: Partial<Checklist>) => financeWrite(async () => {
      const checklists = get<Checklist>(COLLECTION_KEYS.checklists);
      const index = checklists.findIndex(c => c.id === id);
      if (index !== -1) {
        checklists[index] = { ...checklists[index], ...updates };
        await set(COLLECTION_KEYS.checklists, checklists);
      }
    }),
    delete: (id: string) => financeWrite(async () => {
      const checklists = get<Checklist>(COLLECTION_KEYS.checklists);
      await set(COLLECTION_KEYS.checklists, checklists.filter(c => c.id !== id));
    })
  },

  transactions: {
    list: async (userId: string): Promise<Transaction[]> => get<Transaction>(COLLECTION_KEYS.transactions).filter(t => t.userId === userId).map(classifyIncome),
    addMany: (items: Omit<Transaction, 'id'>[], walletCardId?:string): Promise<Transaction[]> => financeWrite(async () => {
      if (items.some(t => t.repaymentDebtId !== undefined || legacyRepayment(t)))
        throw new Error('请在财务规划中选择债务并还款。');
      const protectedItem = items.find(t => t.sourceType === 'bank_reward' || t.sourceType === 'uber_daily');
      if (protectedItem) throw new Error(sourceInstruction(protectedItem));
      if (!items.length) return [];
      const timestamp = new Date().toISOString();
      const profiles = get<User>(COLLECTION_KEYS.users);
      const writes: [string,string][] = [];
      if (walletCardId !== undefined) {
        // The quick-entry picker only offers this for a new, ordinary expense.
        // Resolve in the same serialized draft as the payment. No account is
        // saved unless validation and the transaction write both succeed.
        const tx=items[0], owners=profiles.filter(u=>u.id===tx.userId);
        if (items.length!==1 || owners.length!==1 || getCurrentUserValue()?.id!==tx.userId ||
            tx.type!=='expense'||tx.assetAccountId||tx.sourceType&&tx.sourceType!=='manual'||
            !Number.isFinite(tx.amount)||tx.amount<=0||!tx.description?.trim())
          throw Error('请用当前卡夹中的一张卡登记实际消费。');
        const owner=owners[0];
        const target=resolveWalletExpense(owner,walletCardId,tx.date.slice(0,10),uuidv4());
        items=[{...tx,assetAccountId:target.accountId}];
        writes.push([COLLECTION_KEYS.users,JSON.stringify(profiles)],[CURRENT_USER,JSON.stringify(owner)]);
      }
      const categories = new Map<string, Set<string>>();
      for (const {userId, category} of items) {
        if (!categories.has(userId)) categories.set(userId,new Set());
        categories.get(userId)!.add(category);
      }
      const catalogs = new Map<string, User>();
      for (const [id, used] of categories) {
        const profile = profiles.find(user=>user.id===id) ?? {id, username:'', language:'zh'};
        catalogs.set(id,normalizeFinanceCatalog(profile,[...used]));
      }
      const created = items.map(item => {
        const user = catalogs.get(item.userId)!;
        assertAccountSelection(user, item.assetAccountId);
        return normalizeTransaction({...item, id:uuidv4(), sourceType:item.sourceType || 'manual', createdAt:timestamp, updatedAt:timestamp} as Transaction, user);
      });
      writes.push([COLLECTION_KEYS.transactions, JSON.stringify([...get<Transaction>(COLLECTION_KEYS.transactions), ...created])]);
      await storageSetBatch(writes);
      persistSnapshot(); financeChanged();
      return created;
    }),
    add: async (tx: Omit<Transaction, 'id'>, walletCardId?:string): Promise<Transaction> => (await db.transactions.addMany([tx],walletCardId))[0],
    update: (id: string, updates: Partial<Transaction>) => financeWrite(async () => {
      const items = get<Transaction>(COLLECTION_KEYS.transactions), previous = transactionForChange(items, id);
      if (('repaymentDebtId' in updates && updates.repaymentDebtId !== previous.repaymentDebtId)
          || (updates.userId !== undefined && updates.userId !== previous.userId)
          || (legacyRepayment(updates) && previous.repaymentDebtId === undefined && !legacyRepayment(previous)))
        throw new Error('不能直接更改还款关联或所属资料。');
      if (previous.sourceType === 'uber_daily' || updates.sourceType === 'uber_daily') throw new Error(sourceInstruction({sourceType:'uber_daily'}));
      if (updates.sourceType === 'bank_reward' && previous.sourceType !== 'bank_reward') throw new Error('请使用手动记账或已核对流水来源。');
      const profile = normalizeFinanceCatalog(get<User>(COLLECTION_KEYS.users).find(u => u.id === previous.userId) || { id: previous.userId, username: '', language: 'zh' }, [updates.category || previous.category]);
      assertAccountSelection(profile, updates.assetAccountId, previous.assetAccountId);
      const updated = normalizeTransaction({ ...previous, ...updates, id, userId: previous.userId, sourceType: previous.sourceType || 'manual', updatedAt: new Date().toISOString() }, profile);
      if (updates.amount !== undefined && previous.originalCurrency === 'USD') updated.originalAmount = Math.round(updates.amount / (previous.exchangeRate || 1) * 100) / 100;
      // A finance-side reassignment keeps the entry but ends inline daily editing of it.
      if (previous.ubDailyExpense) {
        const reassigned = updated.date.slice(0,10) !== previous.date.slice(0,10) || ['vehicleId','platform','projectId','category','type'].some(key => updated[key] !== previous[key]);
        if (reassigned) delete updated.ubDailyExpense;
        else updated.date = previous.date;
      }
      await storageSetBatch([
        ...repaymentEntries(previous, updated),
        [COLLECTION_KEYS.transactions, JSON.stringify(items.map(t => t === previous ? updated : t))],
      ]);
      persistSnapshot(previous.userId); financeChanged();
    }),
    delete: (id: string, expected?: Pick<Transaction, 'userId'|'amount'|'repaymentDebtId'>) => financeWrite(async () => {
      const items = get<Transaction>(COLLECTION_KEYS.transactions), previous = transactionForChange(items, id);
      if (expected && (previous.userId !== expected.userId || previous.repaymentDebtId !== expected.repaymentDebtId || previous.amount !== expected.amount))
        throw new Error('交易已变化，请关闭后重新核对。');
      if (previous.sourceType === 'uber_daily') throw new Error(sourceInstruction(previous));
      await storageSetBatch([
        ...repaymentEntries(previous),
        [COLLECTION_KEYS.transactions, JSON.stringify(items.filter(t => t !== previous))],
      ]);
      persistSnapshot(previous.userId); financeChanged();
    }),
  },

  financeBudgets: planRepository<FinanceBudget>(COLLECTION_KEYS.financeBudgets),

  financeGoals: {
    list: async (userId: string): Promise<FinanceGoal[]> => {
      return get<FinanceGoal>(COLLECTION_KEYS.financeGoals).filter(item => item.userId === userId);
    },
    add: (item: Omit<FinanceGoal, 'id'>): Promise<FinanceGoal> => financeWrite(async () => {
      const items = get<FinanceGoal>(COLLECTION_KEYS.financeGoals);
      const newItem = { ...item, id: uuidv4() };
      items.push(newItem);
      await set(COLLECTION_KEYS.financeGoals, items);
      return newItem;
    }),
    update: (id: string, updates: Partial<FinanceGoal>) => financeWrite(async () => {
      const items = get<FinanceGoal>(COLLECTION_KEYS.financeGoals);
      const index = items.findIndex(item => item.id === id);
      if (index !== -1) {
        items[index] = { ...items[index], ...updates };
        await set(COLLECTION_KEYS.financeGoals, items);
      }
    }),
    delete: (id: string) => financeWrite(async () => {
      const items = get<FinanceGoal>(COLLECTION_KEYS.financeGoals);
      await set(COLLECTION_KEYS.financeGoals, items.filter(item => item.id !== id));
    })
  },

  financeDebts: {
    list: async (userId: string): Promise<FinanceDebt[]> => {
      return get<FinanceDebt>(COLLECTION_KEYS.financeDebts).filter(item => item.userId === userId);
    },
    repay: (id: string, amount: number, date: string, description: string) => financeWrite(async () => {
      const debts = get<FinanceDebt>(COLLECTION_KEYS.financeDebts);
      const debt = findDebt(debts, id, getCurrentUserValue()?.id);
      const adjusted = adjustDebt(debts, debt, paymentCents(amount));
      const user = get<User>(COLLECTION_KEYS.users).find(item => item.id === debt.userId);
      if (!user) throw new Error('个人资料不存在，请恢复备份。');
      const timestamp = new Date().toISOString();
      const transaction = normalizeTransaction({
        id: uuidv4(), userId: debt.userId, amount, type: 'expense', category: 'other', description, date,
        sourceType: 'manual', createdAt: timestamp, updatedAt: timestamp, repaymentDebtId: id, tags: ['debito', debt.name.toLowerCase()],
      }, normalizeFinanceCatalog(user, ['other']));
      await storageSetBatch([
        [COLLECTION_KEYS.financeDebts, JSON.stringify(adjusted)],
        [COLLECTION_KEYS.transactions, JSON.stringify([...get<Transaction>(COLLECTION_KEYS.transactions), transaction])],
      ]);
      persistSnapshot(debt.userId); financeChanged();
      return transaction;
    }),
    add: (item: Omit<FinanceDebt, 'id'>): Promise<FinanceDebt> => financeWrite(async () => {
      if (!item.userId || item.userId !== getCurrentUserValue()?.id) throw new Error('债务不属于当前个人资料。');
      assertLedgerAmount(item.balance);
      const items = get<FinanceDebt>(COLLECTION_KEYS.financeDebts);
      const newItem = { ...item, id: uuidv4() };
      items.push(newItem);
      await set(COLLECTION_KEYS.financeDebts, items);
      return newItem;
    }),
    update: (id: string, updates: Partial<FinanceDebt>) => financeWrite(async () => {
      const items = get<FinanceDebt>(COLLECTION_KEYS.financeDebts);
      const debt = findDebt(items, id, getCurrentUserValue()?.id);
      if ((updates.id !== undefined && updates.id !== id) || (updates.userId !== undefined && updates.userId !== debt.userId))
        throw new Error('不能更改债务编号或所属资料。');
      const updated = { ...debt, ...updates, id, userId: debt.userId };
      assertLedgerAmount(updated.balance);
      await set(COLLECTION_KEYS.financeDebts, items.map(item => item === debt ? updated : item));
    }),
    delete: (id: string) => financeWrite(async () => {
      const items = get<FinanceDebt>(COLLECTION_KEYS.financeDebts);
      const debt = findDebt(items, id, getCurrentUserValue()?.id);
      if (get<Transaction>(COLLECTION_KEYS.transactions).some(tx => tx.repaymentDebtId === id))
        throw new Error('这笔债务仍有关联还款，不能直接删除。');
      await set(COLLECTION_KEYS.financeDebts, items.filter(item => item !== debt));
    })
  },

  financeRecurring: planRepository<FinanceRecurring>(COLLECTION_KEYS.financeRecurring),

  habits: habitsRepository,

  journal: {
    list: async (userId: string): Promise<JournalEntry[]> => {
      return get<JournalEntry>(COLLECTION_KEYS.journal).filter(j => j.userId === userId);
    },
    save: (entry: JournalEntry) => financeWrite(async () => {
      const entries = get<JournalEntry>(COLLECTION_KEYS.journal);
      const index = entries.findIndex(e => e.id === entry.id);
      if (index !== -1) {
        entries[index] = entry;
      } else {
        entries.push(entry);
      }
      await set(COLLECTION_KEYS.journal, entries);
      return entry;
    }),
    add: (entry: Omit<JournalEntry, 'id'>): Promise<JournalEntry> => financeWrite(async () => {
      const entries = get<JournalEntry>(COLLECTION_KEYS.journal);
      const newEntry = { ...entry, id: uuidv4() };
      entries.push(newEntry);
      await set(COLLECTION_KEYS.journal, entries);
      return newEntry;
    }),
    delete: (id: string) => financeWrite(async () => {
      const entries = get<JournalEntry>(COLLECTION_KEYS.journal);
      await set(COLLECTION_KEYS.journal, entries.filter(j => j.id !== id));
    })
  },

  books: {
    list: async (userId: string): Promise<Book[]> => {
      return get<Book>(COLLECTION_KEYS.books).filter(b => b.userId === userId);
    },
    reorder: (userId: string, ids: string[]) => financeWrite(async () => {
      const books = get<Book>(COLLECTION_KEYS.books);
      const owned = new Set(books.filter(book => book.userId === userId).map(book => book.id));
      if (new Set(ids).size !== ids.length || ids.some(id => !owned.has(id)))
        throw new Error('书目顺序已变化或包含无效记录，请刷新后重试。');
      const positions = new Map(ids.map((id, index) => [id, index]));
      await set(COLLECTION_KEYS.books, books.map(book => book.userId === userId && positions.has(book.id)
        ? {...book, sortOrder: positions.get(book.id)!} : book));
    }),
    add: (book: Omit<Book, 'id'>): Promise<Book> => financeWrite(async () => {
      const books = get<Book>(COLLECTION_KEYS.books);
      const newBook = { ...book, id: uuidv4() };
      books.push(newBook);
      await set(COLLECTION_KEYS.books, books);
      return newBook;
    }),
    update: (id: string, updates: Partial<Book>) => financeWrite(async () => {
      const books = get<Book>(COLLECTION_KEYS.books);
      const index = books.findIndex(b => b.id === id);
      if (index !== -1) {
        books[index] = { ...books[index], ...updates };
        await set(COLLECTION_KEYS.books, books);
      }
    }),
    delete: (id: string) => financeWrite(async () => {
      const books = get<Book>(COLLECTION_KEYS.books);
      await set(COLLECTION_KEYS.books, books.filter(b => b.id !== id));
    })
  },

  autosave: (userId?: string) => {
    persistSnapshot(userId);
  },

  saveBeforeClose: async (userId?: string) => {
    await flushPendingEdits();
    return financeWrite(async () => {
      await flushStorage();
      await window.katanos?.saveSnapshot(buildBackupPayload(userId));
    });
  },

  createFullBackupPayload: () => ({ version: '1.3.0', archivesVersion: 2, timestamp: new Date().toISOString(), scope: 'all' as const, currentUser: getCurrentUserValue(), data: dumpAll(), extras: collectLocalExtras() }),

  createUserBackupPayload: (userId: string) => {
    return buildUserBackupPayload(userId);
  },

  restore: async (input: BackupPayload, beforeCommit?:()=>Promise<void>): Promise<void> => {
    // Own the exact snapshot before verification, pending editor saves and the queue can yield.
    const dump = structuredClone(input);
    if (!dump || !dump.data || typeof dump.data !== 'object' || Array.isArray(dump.data)) throw new Error('备份数据格式无效。');
    if (dump.schemaVersion && dump.schemaVersion !== '2.0') throw new Error('此备份版本暂不支持，请更新软件后再恢复。');
    if (dump.scope !== undefined && !['user','all'].includes(dump.scope)) throw new Error('备份范围无效。');
    if (dump.currentUser && (typeof dump.currentUser.id !== 'string' || !dump.currentUser.id.trim()))
      throw new Error('备份个人资料无效。');
    await verifyBackup(dump);
    // Finish existing autosaving drafts before replacement; their delayed saves
    // must not overwrite imported records during the reload delay.
    await flushPendingEdits();
    return financeWrite(async () => {
      const data = dump.data || {}, target = dump.userId || dump.currentUser?.id;
      for (const user of data.users ?? []) validateModuleData(user?.moduleData);
      validateModuleData(dump.currentUser?.moduleData);
      for(const profile of [...(data.users??[]),dump.currentUser])if(profile?.workIncome!==undefined)workRows(profile.workIncome);
      if (dump.scope === 'user' && (typeof target !== 'string' || !target.trim() || (dump.currentUser && dump.currentUser.id !== target))) throw new Error('备份个人资料归属无效。');
      const scoped = dump.scope === 'user' && !!target;
      if (!Object.keys(COLLECTION_KEYS).some(name => name in data)) throw new Error('备份中没有可恢复的数据。');
      if (dump.schemaVersion === '2.0' && (!dump.currentUser?.id || Object.keys(COLLECTION_KEYS).some(name => !['assistantArchive','archives','archiveCatalogs'].includes(name) && !(name in data)))) throw new Error('备份不完整，已停止恢复。');
      if (dump.archivesVersion !== undefined && (![1,2].includes(dump.archivesVersion) || !Array.isArray(data.archives) || (dump.archivesVersion === 2 && !Array.isArray(data.archiveCatalogs)))) throw new Error('档案备份不完整或版本不支持，已停止恢复。');
      const staged = new Map<string, unknown[]>();
      for (const [name, key] of Object.entries(COLLECTION_KEYS)) {
        if (!(name in data)) continue;
        const imported = (data as Record<string, unknown>)[name];
        if (!Array.isArray(imported)) throw new Error(`备份 ${name} 格式无效。`);
        const rows = scoped
          ? get<OwnedRecord>(key).filter(row => ownerOf(name,row) !== target)
          : [];
        if (scoped) assertCollection(name,imported,{target});
        const merged = rows.length ? rows.concat(imported) : imported;
        // IDs are used for editing, so also reject conflicts with retained profiles.
        if (!scoped || rows.length) assertCollection(name,merged);
        if (name === 'archives') validateArchives(merged as InformationArchive[]);
        if (name === 'archiveCatalogs') validateArchiveCatalogs(merged as ArchiveCatalog[]);
        if (name === 'assistantArchive') validateArchivedItems(merged as ArchivedItem[]);
        staged.set(key,merged);
      }
      if (dump.archivesVersion === 2) validateArchiveReferences(data.archives!, data.archiveCatalogs!);
      // Version 1 had fixed categories and no catalog. Restore missing legacy
      // definitions only when importing those records, never on an ordinary read.
      if (data.archives && !data.archiveCatalogs) {
        let catalogs = get<ArchiveCatalog>(COLLECTION_KEYS.archiveCatalogs);
        for (const owner of new Set(data.archives.map(row => row.userId))) {
          const catalog = resolveArchiveCatalog(catalogs, owner);
          const needed = defaultArchiveCatalog(owner).categories.filter(item => data.archives!.some(row => row.userId === owner && row.category === item.id) && !catalog.categories.some(row => row.id === item.id));
          if (needed.length) catalogs = [...catalogs.filter(row=>row.userId!==owner), {...catalog,categories:[...catalog.categories,...needed]}];
        }
        validateArchiveCatalogs(catalogs);
        staged.set(COLLECTION_KEYS.archiveCatalogs,catalogs);
      }
      if (data.archives || data.archiveCatalogs) validateArchiveReferences((staged.get(COLLECTION_KEYS.archives)||get<InformationArchive>(COLLECTION_KEYS.archives)) as InformationArchive[], (staged.get(COLLECTION_KEYS.archiveCatalogs)||get<ArchiveCatalog>(COLLECTION_KEYS.archiveCatalogs)) as ArchiveCatalog[]);
      // Only after verifying the original envelope and validating ownership,
      // bind restored profiles to their own local credential. Never adopt keys
      // from older exports, including opaque encrypted values from another PC.
      if (data.users || dump.currentUser) {
        const local = new Map(get<User>(COLLECTION_KEYS.users).map(user => [user.id,user]));
        const current = getCurrentUserValue();
        if (current && !local.has(current.id)) local.set(current.id,current);
        const retainLocalSettings = (profile: User) => {
          const saved = local.get(profile.id);
          const key = saved?.apiKey;
          delete profile.apiKey;
          if (isEncryptedSecret(key)) profile.apiKey = key;
          // A portable file never authorizes a backup destination or cleanup on this device.
          delete profile.backupSettings;
          if (saved?.backupSettings) profile.backupSettings = structuredClone(saved.backupSettings);
        };
        // Staged imports and dump share the verified private clone. Retained
        // profiles outside a scoped restore are deliberately left untouched.
        for (const profile of data.users ?? []) retainLocalSettings(profile);
        if (dump.currentUser) retainLocalSettings(dump.currentUser);
      }
      if (dump.currentUser) {
        const users = (staged.get(COLLECTION_KEYS.users) || get<User>(COLLECTION_KEYS.users)) as User[];
        staged.set(COLLECTION_KEYS.users, [...users.filter(u => u.id !== dump.currentUser!.id), dump.currentUser]);
      }
      for (const state of data.bankRewards ?? []) validateState(state);
      // Partial restore must not recalculate unrelated owners, schedules or ledger entries.
      if (data.transactions || data.ubLedger) {
        let txs = (staged.get(COLLECTION_KEYS.transactions) ?? get<Transaction>(COLLECTION_KEYS.transactions)) as Transaction[];
        const profiles = (staged.get(COLLECTION_KEYS.users) ?? get<User>(COLLECTION_KEYS.users)) as User[];
        const states = data.ubLedger ?? get<UBState>(COLLECTION_KEYS.ubLedger);
        for (const state of states) {
          if (scoped && state.userId !== target) continue;
          validateUBState(state);
          const profile = profiles.find(user=>user.id===state.userId);
          if (state.mode === 'unified' && profile) txs = syncUberIncome(state,txs,profile);
        }
        assertCollection('transactions',txs);
        staged.set(COLLECTION_KEYS.transactions, txs.map(tx=>scoped && tx.userId !== target ? tx : classifyIncome(tx)));
      }
      if (data.transactions && data.financeDebts) {
        assertDebtPaymentLinks(data.transactions, data.financeDebts);
      } else if (data.transactions || data.financeDebts) {
        const linked = (tx: Transaction) => (!scoped || tx.userId === target) && tx.repaymentDebtId !== undefined;
        if (data.transactions?.some(linked) || get<Transaction>(COLLECTION_KEYS.transactions).some(linked))
          throw new Error('资料含关联还款，请同时恢复债务和流水。');
      }
      const workProfiles = [...(data.users ?? []), dump.currentUser].filter((u): u is User => !!u?.workIncome?.links.length);
      if (workProfiles.length) validateWorkOwners(workProfiles,
        (staged.get(COLLECTION_KEYS.transactions) ?? get<Transaction>(COLLECTION_KEYS.transactions)) as Transaction[]);
      const entries: Array<[string, string]> = [...staged].map(([key,value]) => [key,JSON.stringify(value)]);
      // Restoring data never imports or reuses a remembered login, even on this PC.
      entries.push(clearedLoginSession());
      const affected=restoreProfileIds(dump);
      for(const id of affected)entries.push(...resetCloseOnRestore(id));
      if (dump.currentUser) entries.push([CURRENT_USER, JSON.stringify(dump.currentUser)]);
      // Refuse quota/auxiliary-storage failures before committing the account data.
      const rollbackExtras = restoreLocalExtras(dump.extras,scoped ? target : undefined);
      try {
        // Validate the complete backup before detaching any local sync sessions.
        if (beforeCommit) await beforeCommit();
        await storageSetBatch(entries);
      }
      catch(error) { rollbackExtras(); throw error; }
      persistSnapshot(target);
      window.dispatchEvent(new CustomEvent('katanos:bank-rewards-changed'));
      window.dispatchEvent(new CustomEvent('katanos:ub-ledger-changed'));
      financeChanged();
    });
  },
};
