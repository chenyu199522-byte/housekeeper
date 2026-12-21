import WheelInput from '../date/WheelInput';
import SettingsSelect from "../SettingsSelect";
import React, { useState } from "react";
import type { User } from "../../types";
import { ubRepository } from "../../services/ub-ledger/repository";
import { DEFAULT_VEHICLE } from "../../services/ub-ledger/state";
import { db } from "../../services/db";
import type { VehicleSettings } from "../../services/ub-ledger/types";
import ImportUB from "./ImportUB";
import { Button, Field, ErrorNote, Modal } from "./UI";
export default function UBSettings({
  user,
  onChange,
}: {
  user: User;
  onChange?: (u: User) => void;
}) {
  const [engine, setEngine] = useState(() => ubRepository.read(user.id)),
    [vehicle, setVehicle] = useState<VehicleSettings>(),
    [remove, setRemove] = useState<number>(),
    [importOpen, setImportOpen] = useState(false),
    [error, setError] = useState(""),
    [rate, setRate] = useState(String(user.uberExchangeRate || "")),
    [busy, setBusy] = useState(false);
  async function run(fn: Parameters<typeof ubRepository.mutate>[1]) {
    setBusy(true);
    try {
      await ubRepository.mutate(user.id, fn);
      setEngine(ubRepository.read(user.id));
      setVehicle(undefined);
      setRemove(undefined);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ub ub-stack">
      <h2>工作收入设置</h2>
      <p className="ub-note">
        车辆、运营参数和原账本导入。运营金额以美元记录，收入与费用统一保存在财务中心。
      </p>
      <ErrorNote message={error} />
      <div className="ub-actions">
        <Button primary onClick={() => setVehicle({ ...DEFAULT_VEHICLE })}>
          新增车辆
        </Button>
        <Button onClick={() => setImportOpen(true)}>导入原 UBER 备份</Button>
        <Button
          onClick={async () => {
            try {
              const payload = JSON.stringify(
                ubRepository.exportBackup(user.id),
              );
              if (window.katanos?.exportUbFile)
                await window.katanos.exportUbFile(payload, "json");
              else {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(
                  new Blob([payload], { type: "application/json" }),
                );
                a.download = "Housekeeper-完整备份.json";
                a.click();
                URL.revokeObjectURL(a.href);
              }
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          导出完整备份
        </Button>
      </div>
      <div className="ub-panel">
        {engine.getVehicles().map((v) => (
          <div className="ub-catalog-row" key={v.id}>
            <div>
              {v.model || "未命名车辆"}
              <br />
              <small>
                起始 {v.initialOdometer.toLocaleString()} mi · 当前{" "}
                {v.currentOdometer.toLocaleString()} mi
              </small>
            </div>
            <div className="ub-actions">
              <Button onClick={() => setVehicle(v)}>编辑</Button>
              <Button onClick={() => setRemove(v.id)}>删除</Button>
            </div>
          </div>
        ))}
      </div>
      <div className="ub-grid two">
        <Field label="运营日历周起始日">
          <SettingsSelect
            value={engine.getSettings().weekStartsOn}
            onChange={(e) => {
              const weekStartsOn = Number(e.currentTarget.value) as 0 | 1;
              void run((x) =>
                x.saveSettings({
                  weekStartsOn,
                }),
              );
            }}
          >
            <option value={1}>星期一</option>
            <option value={0}>星期日</option>
          </SettingsSelect>
        </Field>
        <Field label="默认车辆">
          <SettingsSelect
            value={engine.getSettings().currentVehicleId}
            onChange={(e) => {
              const currentVehicleId = Number(e.currentTarget.value);
              void run((x) => x.saveSettings({ currentVehicleId }));
            }}
          >
            {engine.getVehicles().map((v) => (
              <option key={v.id} value={v.id}>
                {v.model || "未命名车辆"}
              </option>
            ))}
          </SettingsSelect>
        </Field>
      </div>
      {user.currency && user.currency !== "USD" && (
        <div className="ub-panel ub-stack">
          <Field
            label={`1 USD = 多少 ${user.currency}`}
            hint="新收入按此汇率入账，历史交易保留当时汇率。"
          >
            <input
              type="number"
              min="0.000001"
              step="any"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </Field>
          <Button
            onClick={async () => {
              try {
                if (!Number(rate) || Number(rate) <= 0)
                  throw new Error("汇率必须大于零");
                const u = await db.profile.updateSettings(user.id, {
                  uberExchangeRate: Number(rate),
                });
                onChange?.(u);
                setError("");
              } catch (e) {
                setError(e.message);
              }
            }}
          >
            保存汇率
          </Button>
        </div>
      )}
      {vehicle && (
        <Modal title="车辆资料" onClose={() => setVehicle(undefined)}>
          <form
            className="ub-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run((x) => x.saveVehicle(vehicle));
            }}
          >
            <Field label="车辆名称">
              <input
                value={vehicle.model}
                onChange={(e) =>
                  setVehicle({ ...vehicle, model: e.target.value })
                }
                required
              />
            </Field>
            <Field
              label="第一条运营记录之前的里程表（英里）"
              hint="修改后会重算此车全部日期的里程表链。"
            >
              <input
                type="number"
                min={0}
                step="0.01"
                value={vehicle.initialOdometer}
                onChange={(e) =>
                  setVehicle({
                    ...vehicle,
                    initialOdometer: Number(e.target.value),
                  })
                }
              />
            </Field>
            <Field label="备注">
              <textarea
                value={vehicle.notes}
                onChange={(e) =>
                  setVehicle({ ...vehicle, notes: e.target.value })
                }
              />
            </Field>
            <div className="ub-grid two">
              <Field
                label="车辆购置成本（USD）"
                hint="未填写或为 0 时不计算回本比例。"
              >
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={vehicle.purchasePrice || ""}
                  onChange={(e) =>
                    setVehicle({
                      ...vehicle,
                      purchasePrice: Number(e.target.value),
                    })
                  }
                />
              </Field>
              <Field
                label="购车日期"
                hint="回本按此日期起累计已记录的运营净收益计算。"
              >
                <WheelInput
                  type="date"
                  value={vehicle.purchaseDate}
                  onChange={(e) =>
                    setVehicle({ ...vehicle, purchaseDate: e.target.value })
                  }
                />
              </Field>
            </div>
            <ErrorNote message={error} />
            <Button primary type="submit" disabled={busy}>
              保存车辆
            </Button>
          </form>
        </Modal>
      )}
      {remove && (
        <Modal title="删除车辆" onClose={() => setRemove(undefined)}>
          <div className="ub-stack">
            <p>已有运营或财务记录的车辆会保留，以保护历史关联。</p>
            <ErrorNote message={error} />
            <Button danger onClick={() => run((e) => e.deleteVehicle(remove))}>
              确认删除
            </Button>
          </div>
        </Modal>
      )}
      {importOpen && (
        <ImportUB
          userId={user.id}
          onClose={() => {
            setImportOpen(false);
            setEngine(ubRepository.read(user.id));
          }}
        />
      )}
    </div>
  );
}
