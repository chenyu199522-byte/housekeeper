/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { type WorkPlatform } from "./services/ub-ledger/types";

export interface InformationArchive {
  affiliation?: string;
  cover?: string;
  id: string;
  userId: string;
  name: string;
  phone: string;
  email: string;
  description: string;
  category: string;
  groupId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ArchiveCatalog {
  userId: string;
  categories: { id: string; name: string }[];
  groups: { id: string; name: string }[];
}

export interface Book {
  id: string;
  userId: string;
  title: string;
  author: string;
  cover?: string;
  status: 'tobuy' | 'toread' | 'read';
  rating?: number; // 1-5
  addedAt: string; // ISO string
  notes?: string; // Personal notes/comments
  pageCount?: number;
  currentPage?: number; // Current reading progress
  description?: string;
  categories?: string[];
  startedAt?: string; // ISO string - when user started reading
  finishedAt?: string; // ISO string - when user finished reading
  sortOrder?: number; // Manual order within status list (lower = higher in list)
}

export interface CalendarCategory {
  id: string;
  name: string;
  color: string;
  emoji?: string;
  icon?: string; // Legacy icon id for older data
  isDefault?: boolean;
}

export type BackupInterval = '30m' | '1h' | '6h' | '12h' | '24h' | 'daily' | 'weekly' | 'monthly';

export interface BackupSettings {
  enabled: boolean;
  folderPath: string;
  /** Existing profiles and new folders both default to the current profile. */
  scope?: 'user' | 'all';
  /** Whole hours, 1–168. Omit to retain legacy intervals such as 30m and monthly. */
  intervalHours?: number;
  interval: BackupInterval;
  retentionMode: 'count' | 'days';
  retentionValue: number;
  runOnStartup: boolean;
  lastBackupAt: string | null;
  lastBackupStatus: 'success' | 'failed' | null;
}

export type ExtensionId = `ext-${string}`;
export type ModuleRecord = {id:string} & Record<string,string | number | boolean>;
export type ModuleData = Partial<Record<ExtensionId,{version:number;records:ModuleRecord[]}>>;
export type ModuleId = ExtensionId
  | 'ubLedger'
  | 'calendar'
  | 'todo'
  | 'journal'
  | 'habits'
  | 'finance'
  | 'bookshelf'
  | 'archives';

export type WidgetId =
  | 'clock'
  | 'weather'
  | 'quote'
  | 'nextEvent'
  | 'todayEvents'
  | 'financeOverview'
  | 'pomodoro';

export interface WidgetConfig {
  id: WidgetId;
  enabled: boolean;
  order: number;
}

export interface DashboardLayout {
  version: string;
  widgets: WidgetConfig[];
}

export interface BoardCountdown {
  id: string;
  title: string;
  date: string;
  time: string;
  repeat: 'once' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
  calendar?: 'solar' | 'lunar';
  interval?: number;
  intervalUnit?: 'daily' | 'weekly' | 'monthly' | 'yearly';
  unit?: string;
  progressStart?: string;
  size?: 'small' | 'standard' | 'large';
  category?: string;
  icon?: string;
  ink?: string;
  alert?: { daysBefore: number; time: string; count: number; sound: 'glass' | 'birthday' | 'silent' };
  pinned: boolean;
}
export interface ReminderBoardSettings {
  countdownSize?: BoardCountdown['size'];
  fontSize?: number;
  noteSize?: number;
  style?: string;
  format?: string;
  countdowns?: BoardCountdown[];
  manualCountdownOrder?: boolean;
  countdownCategories?: string[];
}

export interface User {
  financeLite?: import('./services/financeLiteMerge').LiteState;
  financeModules?: Partial<Record<'tax' | 'planner' | 'points', { revision: number; data: unknown }>>;
  displayDensity?: import('./services/displayDensity').DisplayDensity;
  workIncome?: import('./services/workIncome').WorkState;
  /** Presentation only. The bank source and accounting row retain their original identities. */
  transactionDisplay?: import('./services/transactionDisplay').TransactionDisplayOverride[];
  reminderBoard?: ReminderBoardSettings;
  /** Validated assistant batch receipts; only the latest retains undo records. */
  assistantEntries?: import('./services/assistantEntry').AssistantEntryReceipt[];
  bankImport?: import('./services/bankImportState').BankImportState;
  rewardAssets?: import('./services/rewardAssets').RewardBook;
  financeAccounts?: FinanceAssetAccount[];
  financeAccountTransfers?: FinanceAccountTransfer[];
  cardFlow?: import('./services/cardFlow').CardFlowState;
  financeStatementImports?: { id: string; importedAt: string; sources: { key: string; fingerprint: string }[]; added: number; updated: number }[];
  pageAppearance?: Partial<Record<import('./services/pageAppearance').AppearancePage, import('./services/pageAppearance').PageAppearance>>;
  financeReminders?: FinanceReminder[];
  financeReminderDismissals?: string[];
  financeCategoryDefinitions?: FinanceCategoryDefinition[];
  financeProjects?: FinanceProject[];
  uberProjectId?: string;
  uberExchangeRate?: number;
  moduleOrder?: ModuleId[];
  moduleData?: ModuleData;
  id: string;
  username: string;
  // Opaque legacy authentication fields, preserved for backup compatibility only.
  password?: string;
  passcodeHash?: string; // Legacy backup only; never used for authentication.
  passcodeEnabled?: boolean; // Legacy backup only; ignored at startup.
  authRecoveryHash?: string;
  securityQuestionId?: string;
  securityAnswer?: string;
  avatar?: string;
  currency?: string; // e.g., 'EUR', 'USD'
  language?: string; // e.g., 'it', 'en', 'fr'
  apiKey?: string; // OpenAI API key; encrypted by the desktop secret store
  aiModel?: string;
  notificationAdvance?: number; // Minutes before event to notify
  soundEnabled?: boolean; // Master switch for all app sounds
  closeBehavior?: 'quit' | 'tray';
  borderlessFullscreen?: boolean;
  financeButtonColors?: Record<string, string>;
  bankRewardsName?: string;
  showFinancePlanning?: boolean;
  financeToolbarOrder?: string[];
  financeToolbarOrderRevision?: 2;
  financeHeaderAppearance?: import('./services/pageAppearance').HeaderAppearance;
  clockUse12h?: boolean; // Show clock in 12h format with AM/PM
  seasonalEffect?: 'none' | 'snow' | 'leaves' | 'blossom' | 'fireflies';
  theme?: string; // Visual theme preset id
  lockEnabled?: boolean; // Legacy backup only.
  lockPin?: string; // Legacy backup only.
  lockTimeoutMinutes?: number; // Legacy backup only.
  financeCategories?: string[]; // Custom finance categories
  calendarCategories?: CalendarCategory[]; // Custom calendar categories
  journalMoods?: JournalMood[]; // Custom journal moods
  appBackground?: string; // Uploaded image or the built-in URL saved by older versions
  wallpaperMode?: 'default' | 'stars' | 'none' | 'custom';
  loginBackground?: string; // Custom background image for the login screen
  // Module Configuration (per-profile)
  modulesConfig?: Partial<Record<ModuleId, boolean>>;
  // Dashboard Layout Configuration
  dashboardLayout?: DashboardLayout;
  // Backup Settings (per-profile)
  backupSettings?: BackupSettings;
}

export interface CalendarEvent {
  id: string;
  userId: string;
  title: string;
  description?: string;
  location?: string;
  start: string; // ISO string
  end: string; // ISO string
  type: string;
  color: string;
  recurrence?: {
    frequency: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
    seriesId: string;
    legacyMemberIds?: string[];
    count: number;
    index: number;
  };
}

export interface TodoItem {
  id: string;
  userId: string;
  text: string;
  isCompleted: boolean;
  color: 'yellow' | 'blue' | 'green' | 'pink' | 'purple';
  createdAt: string;
  x: number; // Required for drag/drop
  y: number; // Required for drag/drop
  rotation?: number;
}

export interface ChecklistItem {
  id: string;
  text: string;
  isChecked: boolean;
  order: number;
}

export interface Checklist {
  id: string;
  userId: string;
  title: string;
  items: ChecklistItem[];
  color: 'yellow' | 'blue' | 'green' | 'pink' | 'purple';
  createdAt: string;
  updatedAt: string;
}

export interface FinanceCategoryDefinition {
  id: string;
  name: string;
  active: boolean;
  order: number;
  system?: boolean;
}
export interface FinanceProject {
  id: string;
  name: string;
  active: boolean;
  order: number;
  role?: 'personal' | 'uber' | 'bank_rewards' | 'interest' | 'cashback' | 'investment';
}

export interface BankCreditStatement {
  updatedAt?: string;
  remainingDueUpdatedAt?: string;
  statusUpdatedAt?: string;
  statementDate?: string | null;
  dueDate?: string | null;
  statementBalanceCents?: number | null;
  minimumDueCents?: number | null;
  remainingDueCents?: number | null;
  status?: 'paid' | 'unpaid' | 'partial' | 'unknown';
}

export interface BankAccountSnapshot {
  sourceAccountId: string;
  canonicalSourceAccountId?: string;
  provider: 'finances';
  institution: string;
  mask?: string;
  persistentId?: string;
  observedAt: string;
  sourceFreshness?: string;
  balanceObservedAt?: string;
  balanceUpdatedAt?: string;
  currentObservedAt?: string;
  currentUpdatedAt?: string;
  currency: 'USD';
  accountType: 'credit' | 'debit';
  currentCents?: number | null;
  availableCents?: number | null;
  limitCents?: number | null;
  pendingCents?: number | null;
  statement?: BankCreditStatement | null;
}

/** Explicit account-wide values supplied by the user when the bank omits a field. */
export interface FinanceManualCardValues {
  balanceCents?: number;
  debtCents?: number;
  availableCents?: number;
  dueDate?: string;
}
export type FinanceManualCardPatch = {
  [K in keyof FinanceManualCardValues]?: FinanceManualCardValues[K] | null;
} & { limitCents?: number | null; remainingDueCents?: number | null };

export interface FinanceAssetAccount {
  liteAsOf?: string | null;
  liteDue?: {due:number|null;dueDate:string|null};
  /** Standalone card promoted to a manual ledger on its first explicit expense. */
  originalWalletCardId?: string;
  /** New bank discoveries require a wallet decision. Unrelated to ledger acceptance. */
  walletReviewRequested?: boolean;
  bankSynced?: boolean;
  bankSnapshots?: BankAccountSnapshot[];
  bankExpectedSourceIds?: string[];
  openingBalanceKnown?: boolean;
  bankSyncStatus?: 'success' | 'failed' | 'partial';
  bankSyncAttemptedAt?: string;
  bankSyncError?: string;

  id: string;
  name: string;
  accountType?: 'credit' | 'debit';
  /** Excluded from cash assets; limit minus available balance is credit-card liability. */
  creditLimitCents?: number;
  manualCardValues?: FinanceManualCardValues;
  /** Account-wide, only for this due date. Never a bank receipt or a ledger entry. */
  manualStatement?: { dueDate: string; remainingDueCents: number };
  /** Ledger movement at the time a manual, unlinked credit card's fallback debt was entered. */
  manualDebtLedgerCents?: number;
  /** Monthly repayment reminder day, clamped to the last day in short months. */
  repaymentDay?: number;
  /** Credit cards: available credit at opening; other accounts: cash balance. */
  openingBalanceCents: number;
  openingDate: string;
  active: boolean;
  /** Removed from the wallet, retained as the identity of historical records. */
  deleted?: boolean;
  inFoldedGroup?: boolean;
}

export interface FinanceAccountTransfer {
  liteSourceId?:string;
  liteManual?:boolean;
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amountCents: number;
  date: string;
  note?: string;
  /** Bank import preserves each leg's actual posting date and source identity. */
  fromDate?: string;
  toDate?: string;
  sourceKeys?: string[];
  /** The user verified this manual movement is separate from these bank receipt IDs. */
  distinctBankReceiptKeys?: string[];
}

export type IncomeClass = 'labor' | 'extra' | 'unclassified';
export type IncomeType = 'uber' | 'salary' | 'other_labor' | 'bank_reward' | 'cashback' | 'interest' | 'investment' | 'promotion' | 'other_extra';
export interface Transaction {
  liteNote?:string;
  liteOrigin?:{source:'work'|'bank'|'manual'|'other';sourceId:string|null;status:'posted'|'pending'|'unknown';refund:boolean;previewOnly?:boolean;refundForId?:string|null};
  /** Bank posting lines linked to one expense; the expense itself is counted once. */
  statementLines?: StatementLine[];
  assetAccountId?: string;
  /** Actual account posting date; leaves the original income/cost date intact. */
  assetDate?: string;
  ubDailyExpense?: { dailyId: number; slot: 'energy' | 'toll' | 'wash' };
  /** Only set by financeDebts.repay. Debt names and tags may change. */
  repaymentDebtId?: string;
  incomeClass?: IncomeClass;
  incomeType?: IncomeType;
  sourceType?: 'manual' | 'bank_reward' | 'uber_daily' | 'uber_import' | 'statement_import' | 'other';
  projectId?: string;
  vehicleId?: number;
  platform?: WorkPlatform;
  businessType?: 'ordinary' | 'uber_supplement' | 'uber_unclassified' | 'healthcare_subsidy';
  sourceDetails?: Record<string, unknown>;
  /** Keep owner-corrected ledger fields when refreshing an imported operating expense. */
  migratedExpenseCorrection?: 'category' | 'category-and-name';
  createdAt?: string;
  updatedAt?: string;
  sourceId?: string;
  originalCurrency?: string;
  originalAmount?: number;
  exchangeRate?: number;
  id: string;
  userId: string;
  amount: number;
  type: 'income' | 'expense';
  category: string;
  date: string;
  description: string;
  tags?: string[];
}

export interface StatementLine {
  key: string;
  fingerprint: string;
  date: string;
  amountCents: number;
  accountId: string;
  merchant: string;
  institution?: string;
  suffix?: string;
}

export interface FinanceReminder {
  id: string;
  text: string;
  date: string;
  completedAt?: string;
}

export interface FinanceBudget {
  projectId?: string;
  id: string;
  userId: string;
  category: string;
  amount: number;
  period: 'monthly';
  startMonth?: string; // YYYY-MM
}

export interface FinanceGoal {
  id: string;
  userId: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string;
  emoji?: string;
}

export interface FinanceDebt {
  id: string;
  userId: string;
  name: string;
  balance: number;
  rate?: number;
  minPayment?: number;
  dueDay?: number;
}

export interface FinanceRecurring {
  /** Payment card reference only; does not create a transaction or transfer. */
  paymentAccountId?: string;
  /** User-confirmed payments toward a scheduled occurrence, kept separately from bank evidence. */
  expenseLinks?: Array<{ dueDate: string; transactionId: string }>;
  incomeClass?: IncomeClass;
  incomeType?: IncomeType;
  projectId?: string;
  vehicleId?: number;
  platform?: WorkPlatform;
  businessType?: Transaction['businessType'];
  id: string;
  userId: string;
  type: 'income' | 'expense';
  amount: number;
  category: string;
  description: string;
  frequency: 'weekly' | 'monthly' | 'yearly';
  startDate: string;
  nextDate: string;
  tags?: string[];
}



export interface Habit {
  id: string;
  userId: string;
  title: string;
  color: string;
  logs: string[]; // Array of ISO date strings (YYYY-MM-DD) representing completion
  skips?: string[]; // Array of ISO date strings (YYYY-MM-DD) representing skipped days
  misses?: string[]; // Explicitly not completed; automatic recording must never overwrite these.
  autoPeriods?: { start: string; end?: string }[]; // Inclusive local dates; an open last period enables automatic recording.
  createdAt: string;
  icon?: string;
}

export interface JournalEntry {
  id: string;
  userId: string;
  date: string; // ISO string
  content: string;
  mood?: string; // Mood id (defaults or custom)
  aiReflection?: string;
}

export interface JournalMood {
  id: string;
  label: string;
  emoji: string;
}

export interface DailyForecast {
  date: string;
  maxTemp: number;
  minTemp: number;
  weatherCode: number;
  sunrise: string;
  sunset: string;
}

export interface WeatherData {
  currentTemp: number;
  currentCode: number;
  humidity: number;
  windSpeed: number;
  feelsLike: number;
  daily: DailyForecast[];
  city?: string;
  isDay?: number; // 0 = Night, 1 = Day
}

export interface Notification {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'alert' | 'success';
}

export interface VaultItem {
  id: string;
  type: 'login' | 'note' | 'card';
  name: string;
  username?: string;
  password?: string;
  url?: string;
  notes?: string;
  cardNumber?: string;
  cardExpiry?: string;
  cardCvv?: string;
  cardPin?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedVault {
  userId: string;
  // The actual data encrypted with the Master Key
  dataIV: string;   // Base64
  data: string;     // Base64 (Encrypted JSON of VaultItem[])

  // The Master Key encrypted with the User's Password
  wrappedKeySalt: string; // Base64
  wrappedKeyIV: string;   // Base64
  wrappedKey: string;     // Base64

  // The Master Key encrypted with the Recovery Code
  recoverySalt: string; // Base64
  recoveryIV: string;   // Base64
  recoveryKey: string;  // Base64
}
