import SettingsSelect from "../SettingsSelect";
import React, {useState} from "react";
import {Car} from "lucide-react";
import type {User, Transaction} from "../../types";
import type {LedgerEngine} from "../../services/ub-ledger/engine";
import {ubRepository} from "../../services/ub-ledger/repository";
import {vehiclePayback} from "../../services/financeOverview";
import {usd} from "../../services/ub-ledger/view";
import {openUBSettings} from "../../services/navigation";
import {useLocalToday} from "../../services/useLocalToday";
import "./vehicle-payback.css";

export default function VehiclePayback({user,engine,transactions}: {user:User;engine:LedgerEngine;transactions:Transaction[]}) {
  const today=useLocalToday();
  const [error,setError]=useState("");
  const selected=engine.getSettings().currentVehicleId;
  const vehicles=engine.getVehicles();
  const payback=React.useMemo(
    () => vehiclePayback(engine,transactions,user,selected,today),
    [engine,transactions,user,selected,today],
  );
  return <>
    {error && <p className="ub-error">{error}</p>}
        <div
          className="ub-panel ub-vehicle-payback"
          data-layout-box="vehicle-payback"
        >
          <span>
            <Car size={13} /> 车辆回本进度 · 累计
          </span>
          <SettingsSelect
            aria-label="回本车辆"
            value={selected}
            onChange={async (e) => {
              const vehicleId = Number(e.currentTarget.value);
              try {
                await ubRepository.mutate(user.id, (x) =>
                  x.saveSettings({ currentVehicleId: vehicleId }),
                );
                setError("");
              } catch (e) {
                setError(e.message);
              }
            }}
          >
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.model || "未命名车辆"}
              </option>
            ))}
          </SettingsSelect>
          <strong>
            {payback?.percent == null
              ? "未设置"
              : `${payback.percent.toFixed(1)}%`}
          </strong>
          {payback?.price ? (
            <>
              <small>
                {usd(payback.recovered)} / {usd(payback.price)} · 剩余{" "}
                {usd(payback.remaining!)}
              </small>
              <div className="ub-payback-track">
                <i
                  style={{
                    width: `${Math.max(0, Math.min(100, payback.percent!))}%`,
                  }}
                />
              </div>
            </>
          ) : (
            <button className="ub-button" onClick={openUBSettings}>
              设置车辆购置成本 →
            </button>
          )}
          {!!payback?.unassignedCost && (
            <small>未分配车辆成本 {usd(payback.unassignedCost)} 未计入</small>
          )}
        </div>
  </>;
}
