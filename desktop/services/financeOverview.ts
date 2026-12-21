import type { Transaction, User } from "../types";
import { OperatingLedger } from "./ub-ledger/operations";
import { LedgerEngine } from "./ub-ledger/engine";
import { localToday } from "./ub-ledger/state";
import { roundMoney } from "./ub-ledger/calculations";

/** Cumulative recorded operating profit, never payout totals or a monthly extrapolation. */
export function vehiclePayback(
  engine: LedgerEngine,
  rows: Transaction[],
  user: User,
  vehicleId: number,
  through = localToday(),
) {
  const vehicle = engine.getVehicles().find((v) => v.id === vehicleId);
  if (!vehicle) return null;
  const ledger = new OperatingLedger(engine, rows, user);
  const stats = ledger.stats(
    vehicle.purchaseDate || "0001-01-01",
    through,
    vehicleId,
  );
  const price = vehicle.purchasePrice > 0 ? vehicle.purchasePrice : null;
  const recovered = stats.netIncome;
  return {
    vehicle,
    price,
    recovered,
    remaining:
      price === null ? null : roundMoney(Math.max(0, price - recovered)),
    percent: price === null ? null : (recovered / price) * 100,
    unassignedCost: stats.unassignedVehicleCost,
  };
}
