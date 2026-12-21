import { workPlatformLabel } from "../../services/ub-ledger/types";
import React from "react";
import type { dailyIncomeChanges } from "../../services/ub-ledger/weeklyIncomeImpact";
import { usd } from "../../services/ub-ledger/view";

export default function IncomeChangePreview({
  changes,
  targetId,
}: {
  changes: ReturnType<typeof dailyIncomeChanges>;
  targetId?: number;
}) {
  return (
    <div className="ub-table-wrap" style={{ maxHeight: 320, minHeight: 0 }}>
      <table className="ub-table" aria-label="收入变化预览">
        <thead>
          <tr>
            <th>日期 / 平台</th>
            <th style={{ textAlign: "right" }}>原收入</th>
            <th style={{ textAlign: "right" }}>新收入</th>
            <th style={{ textAlign: "right" }}>差额</th>
          </tr>
        </thead>
        <tbody>
          {changes.map((change) => {
            const delta = (Math.round((change.after ?? 0) * 100) - Math.round((change.before ?? 0) * 100)) / 100;
            const baseChanged = change.beforeBaseIncome !== undefined && change.afterBaseIncome !== undefined &&
              Math.round(change.beforeBaseIncome * 100) !== Math.round(change.afterBaseIncome * 100);
            return (
              <tr key={change.id} style={{ cursor: "default" }}>
                <td>
                  {change.beforeDate && <>{change.beforeDate} → </>}{change.date}
                  <small style={{ display: "block" }}>
                    {change.beforePlatform && <>{workPlatformLabel(change.beforePlatform)} → </>}
                    {workPlatformLabel(change.platform)}{change.id === targetId ? " · 本条" : ""}
                  </small>
                </td>
                <td className="amount" style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  {change.before === undefined ? "未记录" : usd(change.before)}
                  {baseChanged && <small style={{ display: "block" }}>基础 {usd(change.beforeBaseIncome!)}</small>}
                </td>
                <td className="amount" style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  {change.after === undefined ? "删除" : usd(change.after)}
                  {baseChanged && <small style={{ display: "block" }}>基础 {usd(change.afterBaseIncome!)}</small>}
                </td>
                <td className="amount" style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  {delta > 0 ? "+" : ""}{usd(delta)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
