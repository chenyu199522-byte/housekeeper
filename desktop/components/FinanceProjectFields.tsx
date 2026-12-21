import { WORK_PLATFORMS, workPlatformLabel } from "../services/ub-ledger/types";
import SettingsSelect from "./SettingsSelect";
import React from "react";
import FinanceCatalogPicker from "./FinanceCatalogPicker";
import type { User, Transaction } from "../types";
import {
  normalizeFinanceCatalog,
  PERSONAL_PROJECT,
} from "../services/financeCategories";
import { ubRepository } from "../services/ub-ledger/repository";
import { Field } from "./ub/UI";
import { incomeTypes } from "../services/financeIncome";
export default function FinanceProjectFields({
  user,
  value,
  onChange,
  all = false,
  details = true,
  type = "expense",
}: {
  user: User;
  value: Partial<Transaction>;
  onChange: (v: Partial<Transaction>) => void;
  all?: boolean;
  details?: boolean;
  type?: "income" | "expense";
}) {
  const profile = normalizeFinanceCatalog(user),
    uber = value.projectId === profile.uberProjectId,
    vehicles = uber ? ubRepository.read(user.id).getVehicles() : [];
  return (
    <div className="ub ub-stack">
      {type === "income" && details && (
        <div className="ub-grid two">
          <Field label="收入分类">
            <SettingsSelect
              aria-label="收入分类"
              value={value.incomeClass || "unclassified"}
              onChange={(e) =>
                onChange({
                  ...value,
                  incomeClass: e.target.value as Transaction["incomeClass"],
                  incomeType: undefined,
                })
              }
            >
              <option value="unclassified">待分类 · 稍后确认</option>
              <option value="labor">工资 / 劳动收入</option>
              <option value="extra">额外收益</option>
            </SettingsSelect>
          </Field>
          <Field label="收入细分">
            <SettingsSelect
              aria-label="收入细分"
              disabled={
                !value.incomeClass || value.incomeClass === "unclassified"
              }
              value={value.incomeType || ""}
              onChange={(e) =>
                onChange({
                  ...value,
                  incomeType:
                    (e.target.value as Transaction["incomeType"]) || undefined,
                })
              }
            >
              <option value="">未细分</option>
              {Object.entries(incomeTypes)
                .filter(
                  ([id, t]) => t.group === value.incomeClass && id !== "uber",
                )
                .map(([id, t]) => (
                  <option key={id} value={id}>
                    {t.label}
                  </option>
                ))}
            </SettingsSelect>
          </Field>
        </div>
      )}
      <Field label="归属项目">
        <FinanceCatalogPicker
          user={user}
          kind="project"
          label="归属项目"
          allLabel={all ? "全部项目" : undefined}
          value={value.projectId ?? (all ? "" : PERSONAL_PROJECT)}
          onChange={(projectId) =>
            onChange({
              ...value,
              projectId: projectId || undefined,
              ...(type === "income" &&
              ["interest", "cashback", "investment"].includes(
                profile.financeProjects?.find((p) => p.id === projectId)
                  ?.role || "",
              )
                ? {
                    incomeClass: "extra" as const,
                    incomeType: profile.financeProjects!.find(
                      (p) => p.id === projectId,
                    )!.role as "interest" | "cashback" | "investment",
                  }
                : {}),
              vehicleId: undefined,
              platform: undefined,
              businessType: "uber_unclassified",
            })
          }
        />
      </Field>
      {uber && details && (
        <>
          <div className="ub-grid two">
            <Field label="关联车辆（可选）">
              <SettingsSelect
                value={value.vehicleId ?? ""}
                onChange={(e) =>
                  onChange({
                    ...value,
                    vehicleId: e.target.value
                      ? Number(e.target.value)
                      : undefined,
                  })
                }
              >
                <option value="">未分配车辆</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.model || "未命名车辆"}
                  </option>
                ))}
              </SettingsSelect>
            </Field>
            <Field label="关联平台（可选）">
              <SettingsSelect
                value={value.platform || ""}
                onChange={(e) =>
                  onChange({
                    ...value,
                    platform:
                      (e.target.value as Transaction["platform"]) || undefined,
                  })
                }
              >
                <option value="">各平台共用</option>
                {WORK_PLATFORMS.map(id => <option key={id} value={id}>{workPlatformLabel(id)}</option>)}
              </SettingsSelect>
            </Field>
          </div>
          {type === "income" && (
            <Field
              label="收入业务类型"
              hint="每周打款请在 工作收入 → 结算核对中记录。"
            >
              <SettingsSelect
                value={value.businessType || "uber_unclassified"}
                onChange={(e) =>
                  onChange({
                    ...value,
                    businessType: e.target.value as Transaction["businessType"],
                  })
                }
              >
                <option value="uber_unclassified">
                  普通收入 · 不额外计入运营收入
                </option>
                <option value="uber_supplement">确认独立的补充运营收入</option>
                <option value="healthcare_subsidy">医疗补贴 · 独立统计</option>
              </SettingsSelect>
            </Field>
          )}
        </>
      )}
    </div>
  );
}
