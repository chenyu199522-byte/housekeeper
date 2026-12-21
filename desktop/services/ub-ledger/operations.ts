import type { Transaction, User } from "../../types";
import type { PlatformFilter } from "./types";
import { platformIncomeOf } from "./income";
import { LedgerEngine } from "./engine";
import { roundMoney, safeDivide } from "./calculations";
import { usdTransactionAmount } from "./financeSync";
import { normalizeFinanceCatalog } from "../financeCategories";

export function dailySettlementStatus(income:number,allocated:number) {
  const paid=roundMoney(allocated);
  return {paid,remaining:roundMoney(Math.max(0,income-paid)),excess:roundMoney(Math.max(0,paid-income)),
    status:paid<=0?"未结算":paid<income?"部分结算":"已结算"};
}

function matchesFilter(t: Transaction, vehicle: number | null, platform: PlatformFilter) {
  return (vehicle === null || t.vehicleId === vehicle) && (platform === "all" || t.platform === platform);
}

/** Read model. Finance is the only cost source; shared expenses are never duplicated by platform. */
export class OperatingLedger {
  user: User;
  constructor(
    public engine: LedgerEngine,
    public transactions: Transaction[],
    user: User,
  ) {
    this.user = normalizeFinanceCatalog(user);
  }
  relevant(
    start: string,
    end: string,
    vehicle: number | null = null,
    platform: PlatformFilter = "all",
  ) {
    return this.transactions.filter(
      (t) =>
        t.userId === this.user.id &&
        t.projectId === this.user.uberProjectId &&
        t.date.slice(0, 10) >= start &&
        t.date.slice(0, 10) <= end &&
        matchesFilter(t, vehicle, platform),
    );
  }
  stats(
    start: string,
    end: string,
    vehicle: number | null = null,
    platform: PlatformFilter = "all",
  ) {
    return this.summarize(start, end, vehicle, platform, this.relevant(start, end));
  }

  // A month has up to 31 detail rows. Partition in input order once, retaining
  // unassigned costs for project-wide notices even when a platform is selected.
  statsByDay(dates: string[], vehicle: number | null, platform: PlatformFilter) {
    const buckets = new Map<string, Transaction[]>();
    for (const date of dates) buckets.set(date, []);
    const sorted = [...buckets.keys()].sort();
    if (sorted.length) {
      for (const tx of this.relevant(sorted[0], sorted[sorted.length - 1])) {
        buckets.get(tx.date.slice(0, 10))?.push(tx);
      }
    }
    return new Map(sorted.map(date => [
      date, this.summarize(date, date, vehicle, platform, buckets.get(date)!),
    ]));
  }

  private summarize(
    start: string, end: string, vehicle: number | null, platform: PlatformFilter, all: Transaction[],
  ) {
    const base = this.engine.getStats(start, end, vehicle, platform);
    const txs = vehicle === null && platform === "all" ? all : all.filter(t => matchesFilter(t, vehicle, platform));
    const sum = (items: Transaction[]) =>
      roundMoney(
        items.reduce((s, t) => s + usdTransactionAmount(t, this.user), 0),
      );
    const expenses = txs.filter((t) => t.type === "expense"),
      supplement = sum(
        txs.filter(
          (t) => t.type === "income" && t.businessType === "uber_supplement",
        ),
      );
    const operatingCost = sum(expenses),
      workIncome = roundMoney(base.workIncome + supplement),
      regularIncome = roundMoney(base.regularIncome + supplement),
      netIncome = roundMoney(workIncome - operatingCost),
      regularNetIncome = roundMoney(regularIncome - operatingCost);
    const categorySum = (ids: string[]) =>
      sum(expenses.filter((t) => ids.includes(t.category)));
    const healthcareSubsidy = sum(
      txs.filter(
        (t) => t.businessType === "healthcare_subsidy" && t.type === "income",
      ),
    );
    return {
      ...base,
      workIncome,
      regularIncome,
      operatingCost,
      netIncome,
      regularNetIncome,
      baseNetIncome: roundMoney(base.baseIncome - operatingCost),
      averageGrossHourly: roundMoney(
        safeDivide(regularIncome, base.workMinutes / 60),
      ),
      averageNetHourly: roundMoney(
        safeDivide(regularNetIncome, base.workMinutes / 60),
      ),
      netPerWorkMile: roundMoney(safeDivide(regularNetIncome, base.workMiles)),
      grossPerWorkMile: roundMoney(safeDivide(regularIncome, base.workMiles)),
      averageBaseNetHourly: roundMoney(
        safeDivide(base.baseIncome - operatingCost, base.workMinutes / 60),
      ),
      baseNetPerWorkMile: roundMoney(
        safeDivide(base.baseIncome - operatingCost, base.workMiles),
      ),
      costPerVehicleMile: roundMoney(
        safeDivide(operatingCost, base.vehicleMiles),
      ),
      energyCost: categorySum(["energy-electric", "energy-gas"]),
      tollCost: categorySum(["toll"]),
      washCost: categorySum(["car-wash"]),
      insuranceCost: categorySum(["insurance"]),
      maintenanceCost: categorySum(["maintenance"]),
      registrationCost: categorySum(["registration"]),
      tireCost: categorySum(["tires"]),
      healthcareSubsidy,
      totalCashInflow: roundMoney(workIncome + healthcareSubsidy),
      unassignedVehicleCost: sum(
        all.filter((t) => t.type === "expense" && !t.vehicleId),
      ),
      sharedPlatformCost: sum(
        all.filter((t) => t.type === "expense" && !t.platform),
      ),
      supplementalIncome: supplement,
      unclassifiedIncome: sum(
        txs.filter(
          (t) =>
            t.type === "income" &&
            t.sourceType !== "uber_daily" &&
            !["uber_supplement", "healthcare_subsidy"].includes(
              t.businessType || "",
            ),
        ),
      ),
      transactions: txs,
    };
  }
  dailyStatus(id: number) {
    const record = this.engine.state.daily.find((r) => r.id === id),
      allocations = (this.engine.state.settlements || [])
        .flatMap((s) => s.allocations)
        .filter((a) => a.dailyId === id);
    return dailySettlementStatus(record?platformIncomeOf(record):0,allocations.reduce((sum,a)=>sum+a.amount,0));
  }
}
