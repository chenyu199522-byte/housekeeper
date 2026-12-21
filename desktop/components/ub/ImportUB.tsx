import SettingsSelect from "../SettingsSelect";
import React, { useState } from "react";
import { ubRepository } from "../../services/ub-ledger/repository";
import { LedgerEngine } from "../../services/ub-ledger/engine";
import { usd } from "../../services/ub-ledger/view";
import { Modal, Button, Field, ErrorNote } from "./UI";
export default function ImportUB({
  userId,
  onClose,
}: {
  userId: string;
  onClose: () => void;
}) {
  const [payload, setPayload] = useState<unknown>(),
    [file, setFile] = useState(""),
    [origin, setOrigin] = useState("UBER"),
    [report, setReport] =
      useState<Awaited<ReturnType<typeof ubRepository.previewImport>>>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [decisions, setDecisions] = useState<Record<string, string>>({}),
    [done, setDone] = useState("");
  async function preview(p: unknown, name: string) {
    setBusy(true);
    try {
      setPayload(p);
      setFile(name);
      setReport(await ubRepository.previewImport(userId, p, origin));
      setDecisions({});
      setError("");
    } catch (e) {
      setReport(undefined);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function choose() {
    try {
      const result = await window.katanos!.importUbBackup();
      if (result?.payload)
        await preview(result.payload, result.name || "旧备份");
    } catch (e) {
      setError(e.message);
    }
  }
  const old = report
    ? new LedgerEngine(report.imported).getStats(
        "1900-01-01",
        "9999-12-31",
        null,
      )
    : null;
  return (
    <Modal title="导入原 UBER 备份" onClose={onClose} wide>
      <div className="ub-stack">
        <p className="ub-note">
          支持原跑单账本 schema 1–10 的 JSON /
          SQLite。原文件只读；确认前不写入。完整 Housekeeper 备份请在设置 →
          自动备份中恢复。
        </p>
        <Field label="来源名称（同一旧账本以后保持相同名称）">
          <input
            value={origin}
            maxLength={100}
            onChange={(e) => {
              setOrigin(e.target.value);
              setReport(undefined);
            }}
          />
        </Field>
        <div className="ub-actions">
          {window.katanos?.importUbBackup ? (
            <Button onClick={choose} disabled={busy}>
              选择 JSON / SQLite 备份
            </Button>
          ) : (
            <input
              aria-label="选择原 UBER JSON 备份"
              type="file"
              accept=".json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f)
                  try {
                    await preview(JSON.parse(await f.text()), f.name);
                  } catch (err) {
                    setError(err.message);
                  }
              }}
            />
          )}
          <span className="muted">{file}</span>
          {payload && !report && (
            <Button onClick={() => preview(payload, file)}>重新预览</Button>
          )}
        </div>
        <ErrorNote message={error} />
        {report && (
          <>
            <div className="ub-grid">
              <div className="ub-panel">
                <small>每日记录 / 车辆</small>
                <h2>
                  {report.imported.daily.length} /{" "}
                  {report.imported.vehicles.length}
                </h2>
              </div>
              <div className="ub-panel">
                <small>原始支出 / 补贴笔数</small>
                <h2>{report.costs.length}</h2>
              </div>
              <div className="ub-panel">
                <small>运营收入</small>
                <h2>{usd(old!.workIncome)}</h2>
              </div>
              <div className="ub-panel">
                <small>一次性运营成本</small>
                <h2>{usd(old!.operatingCost)}</h2>
              </div>
            </div>
            <p>
              日期范围：
              {report.imported.daily.map((r) => r.date).sort()[0] ||
                "—"} 至{" "}
              {report.imported.daily
                .map((r) => r.date)
                .sort()
                .at(-1) || "—"}
              ；
              {report.duplicate
                ? "此备份已导入，无需重复写入。"
                : `新增 ${report.added} 条，更新 ${report.updated} 条。`}
            </p>
            <p className="ub-note">
              每日收入生成唯一来源交易；能源、路桥和独立成本实体迁入财务。保险按
              paymentAmount / paymentDate，轮胎按 amount /
              installDate；计算快照不导入。共用成本在平台 /
              车辆筛选时单独说明，不猜测分配。该操作是合并：备份中缺少的既有记录会保留。
            </p>
            {report.conflicts.map((c) => (
              <Field key={c.key} label={`已有手工记录：${c.label}`}>
                <SettingsSelect
                  value={decisions[c.key] || ""}
                  onChange={(e) =>
                    setDecisions({ ...decisions, [c.key]: e.target.value })
                  }
                >
                  <option value="">请选择处理方式</option>
                  <option value="keep">保留原手工记录，确认是不同款项</option>
                  {c.matches.map((t) => (
                    <option key={t.id} value={t.id}>
                      匹配并转换来源：{t.date.slice(0, 10)} · {t.description} ·{" "}
                      {t.amount}
                    </option>
                  ))}
                </SettingsSelect>
              </Field>
            ))}
            <Button
              primary
              disabled={
                busy ||
                report.duplicate ||
                !!done ||
                report.conflicts.some((c) => !decisions[c.key])
              }
              onClick={async () => {
                setBusy(true);
                try {
                  const result = await ubRepository.importBackup(
                    userId,
                    payload,
                    origin,
                    decisions,
                  );
                  setDone(
                    `导入完成。完整备份：${"backupPath" in result ? result.backupPath : "已存在"}`,
                  );
                  setError("");
                } catch (e) {
                  setError(e.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "正在验证和保存…" : "确认并备份后导入"}
            </Button>
          </>
        )}
        {done && <p className="ub-success">{done}</p>}
      </div>
    </Modal>
  );
}
