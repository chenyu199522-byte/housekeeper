import type {
  WorkPlatform,
  AppSettings,
  DailyDraft,
  DailyRecord,
  VehicleSettings,
  MaintenanceRecord,
  TireRecord,
  InsuranceRecord,
  RegistrationRecord,
  HealthcareSubsidy,
  EntityTable,
} from "./types";
import { DEFAULT_CALENDAR_APPEARANCE } from "./calendarAppearance";
import { DEFAULT_ARCHIVE_APPEARANCE } from "./archiveAppearance";
import type { Transaction } from "../../types";
import { localDateKey, validDate } from '../localDate';
export { validDate };

export const UB_KEY = "chronos_ub_ledger";
export const UB_EVENT = "katanos:ub-ledger-changed";
export const DEFAULT_VEHICLE: VehicleSettings = {
  model: "",
  purchasePrice: 0,
  purchaseDate: "",
  purchaseOdometer: 0,
  initialOdometer: 0,
  preRecoveredAmount: 0,
  currentOdometer: 0,
  breakEvenDate: null,
  notes: "",
};
export const ENTITY_FIELDS: Record<EntityTable, string[]> = {
  maintenance_records: [
    "vehicleId",
    "date",
    "amount",
    "odometer",
    "category",
    "notes",
  ],
  tire_records: [
    "vehicleId",
    "installDate",
    "amount",
    "installOdometer",
    "quantity",
    "brand",
    "model",
    "endDate",
    "endOdometer",
    "finalMiles",
    "finalCostPerMile",
    "notes",
  ],
  insurance_records: [
    "vehicleId",
    "amount",
    "startDate",
    "endDate",
    "paymentDate",
    "paymentAmount",
    "company",
    "notes",
  ],
  registration_records: [
    "vehicleId",
    "amount",
    "paymentDate",
    "startDate",
    "endDate",
    "notes",
  ],
  healthcare_subsidies: ["year", "quarter", "amount", "receivedDate", "notes"],
};
export interface UBState {
  weeklyCardIncome?: import('./types').WeeklyCardIncomeEntry[];
  timeUsage?: import('./timeUsage').TimeUsageState;
  mode?: "unified";
  settlements?: Settlement[];
  archivedSettlements?: {id:string;settlement:Settlement;archivedAt:string;reason:string}[];
  version: 1;
  userId: string;
  revision: number;
  settings: AppSettings;
  vehicles: VehicleSettings[];
  daily: DailyRecord[];
  maintenance_records: MaintenanceRecord[];
  tire_records: TireRecord[];
  insurance_records: InsuranceRecord[];
  registration_records: RegistrationRecord[];
  healthcare_subsidies: HealthcareSubsidy[];
  nextIds: Record<string, number>;
  importMaps: Record<string, Record<string, number>>;
  importedHashes: string[];
}
export interface Settlement {
  id: string;
  paidOn: string;
  amount: number;
  platform: WorkPlatform;
  allocations: { dailyId: number; amount: number }[];
  notes: string;
  matchedTransaction?: Transaction;
}
export function emptyUBState(userId: string): UBState {
  return {
    version: 1,
    userId,
    revision: 0,
    settings: {
      theme: "dark",
      weekStartsOn: 1,
      onboardingComplete: true,
      demoEnabled: false,
      currentVehicleId: 1,
      draft: null,
      calendarAppearance: DEFAULT_CALENDAR_APPEARANCE,
      archiveAppearance: DEFAULT_ARCHIVE_APPEARANCE,
    },
    vehicles: [{ ...DEFAULT_VEHICLE, id: 1 }],
    daily: [],
    maintenance_records: [],
    tire_records: [],
    insurance_records: [],
    registration_records: [],
    healthcare_subsidies: [],
    nextIds: {},
    importMaps: {},
    importedHashes: [],
  };
}
export const localToday = localDateKey;
export function emptyDraft(date = localToday(), vehicleId = 1): DailyDraft {
  return {
    date,
    vehicleId,
    platform: "uber",
    isRestDay: false,
    totalIncome: "",
    baseIncome: 0,
    tipIncome: "",
    bonusIncome: "",
    tripCount: "",
    points: "",
    energyType: "electric",
    energyCost: "",
    drivingMiles: "",
    mileageRuleVersion: 2,
    emptyMiles: "",
    activeMiles: 0,
    deadheadMiles: 0,
    personalMiles: "",
    chargingCost: 0,
    tollCost: "",
    workTime: "",
    departureTime: "",
    arrivalTime: "",
    workTimeManuallyAdjusted: false,
    notes: "",
  };
}
export function requireDate(
  value: unknown,
  label = "日期",
): asserts value is string {
  if (!validDate(value)) throw new Error(`${label}无效`);
}
