// Adapted from 跑单账本 (paodan-ledger 1.0.1) @ 91875f48 (MIT).
export type EntityTable =
  | 'maintenance_records'
  | 'tire_records'
  | 'insurance_records'
  | 'registration_records'
  | 'healthcare_subsidies'

export const WORK_PLATFORMS = ['uber', 'lyft', 'uber_eats', 'doordash'] as const
export type WorkPlatform = typeof WORK_PLATFORMS[number]
export const WORK_PLATFORM_LABELS: Record<WorkPlatform, string> = {
  uber: 'Uber', lyft: 'Lyft', uber_eats: 'Uber Eats', doordash: 'DoorDash',
}
export function isWorkPlatform(value: unknown): value is WorkPlatform {
  return WORK_PLATFORMS.some(platform => platform === value)
}
export function workPlatformLabel(value: unknown): string {
  return isWorkPlatform(value) ? WORK_PLATFORM_LABELS[value] : '未知平台'
}
export type PlatformFilter = 'all' | WorkPlatform

/** Earnings paid directly to a debit card; only an input aid, never a second financial posting. */
export interface WeeklyCardIncomeEntry {
  id: string
  date: string
  platform: WorkPlatform
  amount: number
  /** Optional local debit-account identity, explicitly chosen when recording a deposit. */
  accountId?: string
  /** Exact upstream account + transaction identity, when the user confirms a bank observation. */
  bankSourceKey?: string
}

export interface CalendarAppearance {
  targetBackground: string
  targetText: string
  averageBackground: string
  averageText: string
  poorBackground: string
  poorText: string
  restText: string
  dateFontSize: number
  amountFontSize: number
  platformFontSize: number
  restFontSize: number
}

export interface ArchiveAppearance {
  positiveColor: string
  mileageColor: string
  costColor: string
  workloadColor: string
  neutralColor: string
  repaymentColor: string
  columnTitleFontSize: number
  cardTitleFontSize: number
  primaryValueFontSize: number
  auxiliaryValueFontSize: number
  auxiliaryTitleFontSize: number
  unitFontSize: number
  percentageFontSize: number
  summaryTitleFontSize: number
  summaryValueFontSize: number
  bottomTitleFontSize: number
  bottomValueFontSize: number
  bottomLabelFontSize: number
  distributionTitleFontSize: number
  distributionLegendFontSize: number
  distributionValueFontSize: number
  distributionCenterFontSize: number
}

export interface VehicleSettings {
  id?: number
  model: string
  purchasePrice: number
  purchaseDate: string
  purchaseOdometer: number
  initialOdometer: number
  preRecoveredAmount: number
  currentOdometer: number
  breakEvenDate?: string | null
  notes: string
}

export interface AppSettings {
  operatingTargets?: import("./operatingTargets").OperatingTargets
  weeklyIncomeEnabled?: boolean
  theme: 'light' | 'dark' | 'system'
  weekStartsOn: 0 | 1
  onboardingComplete: boolean
  demoEnabled: boolean
  currentVehicleId: number
  draft: DailyDraft | null
  calendarAppearance: CalendarAppearance
  archiveAppearance: ArchiveAppearance
}

export interface DailyDraft {
  rideSegments?: RideSegment[]
  /** Driver-app balance before adding the same week's recorded card earnings. */
  weeklyDriverBalance?: number | string
  /** Monday-based platform cumulative gross income; undefined means normal daily entry. */
  weeklyCumulative?: number | string
  id?: number
  date: string
  /** 仅用于兼容旧草稿。 */
  income?: number
  /** 新版表单的权威收入输入：平台显示的含小费、奖励总收入。 */
  totalIncome?: number | string
  /** 保存时由 totalIncome - tipIncome - bonusIncome 自动计算；旧草稿仍可直接提供。 */
  baseIncome: number | string
  cashTipIncome?: number | string
  tipIncome: number | string
  bonusIncome?: number | string
  tripCount?: number | string
  points?: number | string
  vehicleId?: number
  platform?: WorkPlatform
  isRestDay?: boolean
  energyType?: 'electric' | 'gas'
  energyCost?: number | string
  /**
   * 工作里程是新版表单输入，包含载客/送单里程与空跑里程。
   * 旧草稿缺少时由已有分类里程兼容还原。
   */
  workMiles?: number | string
  /** 新版表单的权威输入：当天车辆实际行驶里程。 */
  drivingMiles?: number | string
  /** 1=历史口径（工作里程含空跑），2=新版口径（工作里程排除空跑和非工作里程）。 */
  mileageRuleVersion?: 1 | 2
  emptyMiles?: number | string
  /** 旧版“今日总里程”草稿兼容字段。 */
  totalMiles?: number | string
  /** 旧版实际载客 / 送单里程兼容字段。 */
  activeMiles: number | string
  deadheadMiles: number | string
  personalMiles: number | string
  /** 旧版充电费用兼容字段；新版统一使用 energyCost。 */
  chargingCost: number | string
  tollCost: number | string
  workTime: string
  departureTime: string
  arrivalTime: string
  workTimeManuallyAdjusted: boolean
  startOdometer?: number
  endOdometer?: number
  notes: string
}

export interface RideSegment {
  id: string
  start: string
  end: string
  minutes: number
  amountCents: number
}
export interface DailyRecord {
  rideSegments?: RideSegment[]
  weeklyDriverBalance?: number
  weeklyCumulative?: number
  id: number
  date: string
  /** 数据库兼容字段，始终与 totalIncome 保持一致。 */
  income: number
  baseIncome: number
  /** Portion of total tips received outside the platform. */
  cashTipIncome?: number
  tipIncome: number
  bonusIncome: number
  totalIncome: number
  tripCount?: number
  points?: number
  vehicleId: number
  platform: WorkPlatform
  isRestDay: boolean
  energyType: 'electric' | 'gas'
  energyCost: number
  workMiles: number
  mileageRuleVersion?: 1 | 2
  emptyMiles: number
  passengerMiles: number
  totalDailyMiles: number
  activeMiles: number
  deadheadMiles: number
  personalMiles: number
  chargingCost: number
  tollCost: number
  workMinutes: number
  departureTime: string
  arrivalTime: string
  workTimeManuallyAdjusted: boolean
  startOdometer: number
  endOdometer: number
  totalMiles: number
  legacyUnclassifiedMiles: number
  notes: string
  createdAt?: string
  updatedAt?: string
}

export interface CostBreakdown {
  charging: number
  toll: number
  maintenance: number
  insurance: number
  registration: number
  tire: number
}

export interface DailyMetrics {
  workMiles: number
  vehicleMiles: number
  totalMiles: number
  operatingCost: number
  netIncome: number
  regularNetIncome: number
  baseNetIncome: number
  grossHourly: number
  baseGrossHourly: number
  netHourly: number
  baseNetHourly: number
  deadheadRate: number
  grossPerWorkMile: number
  baseGrossPerWorkMile: number
  netPerWorkMile: number
  baseNetPerWorkMile: number
  costPerVehicleMile: number
  costs: CostBreakdown
}

export interface DailyPreview extends DailyMetrics {
  startOdometer: number
  endOdometer: number
  addedMiles: number
  legacyUnclassifiedMiles: number
}

export interface DailySnapshot extends DailyMetrics {
  id?: number
  dailyRecordId: number
  date: string
  calculatedAt?: string
}

export interface MaintenanceRecord {
  id?: number
  vehicleId?: number
  date: string
  amount: number
  odometer: number
  category: string
  notes: string
}

export interface TireRecord {
  id?: number
  vehicleId?: number
  installDate: string
  amount: number
  installOdometer: number
  quantity: number
  brand: string
  model: string
  endDate?: string | null
  endOdometer?: number | null
  finalMiles?: number | null
  finalCostPerMile?: number | null
  notes: string
}

export interface InsuranceRecord {
  id?: number
  vehicleId?: number
  amount: number
  startDate: string
  endDate: string
  paymentDate: string
  paymentAmount: number
  company: string
  notes: string
}

export interface RegistrationRecord {
  id?: number
  vehicleId?: number
  amount: number
  paymentDate: string
  startDate: string
  endDate: string
  notes: string
}

export interface HealthcareSubsidy {
  id?: number
  year: number
  quarter: 1 | 2 | 3 | 4
  amount: number
  receivedDate: string
  notes: string
}

export interface StatsSummary {
  startDate: string
  endDate: string
  workIncome: number
  regularIncome: number
  baseIncome: number
  tipIncome: number
  bonusIncome: number
  tipRate: number | null
  bonusRate: number | null
  healthcareSubsidy: number
  totalCashInflow: number
  operatingCost: number
  netIncome: number
  regularNetIncome: number
  baseNetIncome: number
  workMinutes: number
  averageGrossHourly: number
  averageBaseGrossHourly: number
  averageNetHourly: number
  averageBaseNetHourly: number
  workDays: number
  tripCount: number
  averageTripsPerWorkDay: number | null
  activeMiles: number
  deadheadMiles: number
  workMiles: number
  personalMiles: number
  vehicleMiles: number
  deadheadRate: number
  grossPerWorkMile: number
  baseGrossPerWorkMile: number
  netPerWorkMile: number
  baseNetPerWorkMile: number
  grossPerPassengerMile: number
  energyCost: number
  chargingCost: number
  insuranceCost: number
  registrationCost: number
  maintenanceCost: number
  tireCost: number
  tollCost: number
  topIncomeDay: DailySnapshot | null
  topNetDay: DailySnapshot | null
  topHourlyDay: DailySnapshot | null
  topCostDay: DailySnapshot | null
  repaymentProgress: number
  repaymentPurchasePrice: number
  repaymentRecoveredAmount: number
  repaymentRemainingAmount: number
}

export interface RepaymentSummary {
  purchasePrice: number
  preRecoveredAmount: number
  recordedNetIncome: number
  recoveredAmount: number
  remainingAmount: number
  progress: number
  totalProfitAfterVehicle: number
  breakEvenDate: string | null
}

export interface BootstrapData {
  settings: AppSettings
  vehicle: VehicleSettings
  vehicles: VehicleSettings[]
  dailyRecords: DailyRecord[]
  snapshots: DailySnapshot[]
  maintenance: MaintenanceRecord[]
  tires: TireRecord[]
  insurance: InsuranceRecord[]
  registrations: RegistrationRecord[]
  subsidies: HealthcareSubsidy[]
  repayment: RepaymentSummary
  schemaVersion: number
  dataPath: string
}

export interface SaveDailyResult {
  record: DailyRecord
  warnings: string[]
}

export interface ImportResult {
  success: boolean
  message: string
  imported?: number
}

export interface LedgerApi {
  bootstrap(): Promise<BootstrapData>
  previewDaily(draft: DailyDraft): Promise<DailyPreview>
  saveDaily(draft: DailyDraft, confirmMileageMismatch?: boolean): Promise<SaveDailyResult>
  deleteDaily(id: number): Promise<void>
  listDaily(): Promise<DailyRecord[]>
  saveDraft(draft: DailyDraft | null): Promise<void>
  saveVehicle(vehicle: VehicleSettings): Promise<VehicleSettings>
  deleteVehicle(id: number): Promise<void>
  saveSettings(settings: Partial<AppSettings>): Promise<void>
  listEntity<T>(table: EntityTable): Promise<T[]>
  saveEntity<T>(table: EntityTable, record: T): Promise<T>
  deleteEntity(table: EntityTable, id: number): Promise<void>
  getStats(startDate: string, endDate: string, vehicleId?: number | null, platform?: PlatformFilter): Promise<StatsSummary>
  regenerate(): Promise<void>
  exportCsv(): Promise<string | null>
  exportJson(): Promise<string | null>
  importJson(): Promise<ImportResult>
  backup(): Promise<string | null>
  restore(): Promise<ImportResult>
  openDataFolder(): Promise<void>
  toggleDemo(enabled: boolean): Promise<void>
}
