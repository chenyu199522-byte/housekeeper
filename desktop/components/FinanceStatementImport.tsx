import React, { useRef, useState } from "react";
import { FileInput } from "lucide-react";
import type { User } from "../types";
import { db } from "../services/db";
import { currentFinanceUser } from "../services/financeCatalog";
import {
  importReviewedStatement,
  prepareStatementImport,
  type StatementImportPlan,
} from "../services/financeStatementImport";
import { Button, ErrorNote, Modal } from "./ub/UI";

export default function FinanceStatementImport({ user }: { user: User }) {
  const input = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<StatementImportPlan>();
  const [summary, setSummary] = useState<{
    added: number;
    updated: number;
    skipped: number;
  }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <div className="ub">
      <input
        ref={input}
        type="file"
        accept=".json"
        aria-label="已核对流水文件"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setError("");
          setDone(false);
          setBusy(true);
          try {
            if (file.size > 20 * 1024 * 1024)
              throw new Error("导入文件不能超过20MB");
            const parsed = JSON.parse(
              (await file.text()).replace(/^\uFEFF/, ""),
            );
            const result = prepareStatementImport(
              parsed,
              currentFinanceUser(user.id),
              await db.transactions.list(user.id),
            );
            setSummary({
              added: result.added,
              updated: result.updated,
              skipped: result.skipped,
            });
            setPlan(parsed);
          } catch (e) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button disabled={busy} onClick={() => input.current?.click()}>
        <FileInput size={14} aria-hidden="true"/>导入已核对流水
      </Button>
      {!plan && <ErrorNote message={error} />}
      {plan && (
        <Modal
          title={done ? "流水导入完成" : "导入已核对流水"}
          onClose={() => {
            if (!busy) {
              setPlan(undefined);
              setError("");
            }
          }}
        >
          <div className="ub-stack">
            <p>
              {done ? "已完成" : "本次将"}：新增 {summary?.added} 条，核对更新{" "}
              {summary?.updated} 条，跳过已导入 {summary?.skipped} 条。
            </p>
            <p className="ub-note">
              保留原账目，按银行流水编号防止重复。仅接受已完成分类与重复核对的导入文件。
            </p>
            <ErrorNote message={error} />
            {!done && (
              <Button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    setSummary(await importReviewedStatement(user.id, plan));
                    setDone(true);
                  } catch (e) {
                    setError(e.message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? "正在导入…" : "确认导入"}
              </Button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
