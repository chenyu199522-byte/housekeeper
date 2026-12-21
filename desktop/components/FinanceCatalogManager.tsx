import SettingsSelect from "./SettingsSelect";
import React, { useState } from "react";
import type { User } from "../types";
import { financeCatalog, CatalogCommand } from "../services/financeCatalog";
import {
  categoryDefinitions,
  projectDefinitions,
} from "../services/financeCategories";
import { ArrowUp, ArrowDown, Pencil, Trash2 } from "lucide-react";
import { Button, Field, ErrorNote, Modal } from "./ub/UI";
export default function FinanceCatalogManager({
  user,
  onChange,
}: {
  user: User;
  onChange?: (u: User) => void;
}) {
  const [profile, setProfile] = useState(() => financeCatalog.read(user.id)),
    [kind, setKind] = useState<"category" | "project">("category"),
    [name, setName] = useState(""),
    [editing, setEditing] = useState<string>(),
    [error, setError] = useState(""),
    [remove, setRemove] = useState<string>(),
    [merge, setMerge] = useState(""),
    [busy, setBusy] = useState(false);
  const values =
    kind === "category"
      ? categoryDefinitions(profile)
      : projectDefinitions(profile);
  async function run(command: CatalogCommand) {
    setBusy(true);
    try {
      const p = await financeCatalog.change(user.id, command);
      setProfile(p);
      onChange?.(p);
      setError("");
      setEditing(undefined);
      setName("");
      setRemove(undefined);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ub ub-stack">
      <div>
        <h2>类别与归属项目</h2>
        <p className="ub-note">
          改名保留原关联；已使用的条目可停用或合并，历史记录不会丢失。更改即时保存。
        </p>
      </div>
      <div className="ub-tabs">
        {(["category", "project"] as const).map((k) => (
          <button
            key={k}
            className={kind === k ? "active" : ""}
            onClick={() => {
              setKind(k);
              setEditing(undefined);
              setName("");
            }}
          >
            {k === "category" ? "财务类别" : "归属项目"}
          </button>
        ))}
      </div>
      <ErrorNote message={error} />
      <form
        className="ub-actions"
        onSubmit={(e) => {
          e.preventDefault();
          void run({ kind, action: "save", id: editing, name });
        }}
      >
        <input
          aria-label="类别或项目名称"
          style={{ flex: 1 }}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="输入名称"
          maxLength={60}
        />
        <Button type="submit" primary disabled={busy || !name.trim()}>
          {editing ? "保存名称" : "新增"}
        </Button>
        {editing && (
          <Button
            onClick={() => {
              setEditing(undefined);
              setName("");
            }}
          >
            取消
          </Button>
        )}
      </form>
      <div style={{ maxHeight: 440, overflow: "auto" }}>
        {values.map((v, i) => (
          <div className="ub-catalog-row" key={v.id}>
            <div>
              {v.name} {!v.active && <small> · 已停用</small>}
              {"role" in v && v.role && <small> · 系统项目</small>}
            </div>
            <div className="ub-actions">
              <Button
                aria-label={`上移 ${v.name}`}
                disabled={i === 0 || busy}
                onClick={() =>
                  run({ kind, action: "move", id: v.id, direction: -1 })
                }
              >
                <ArrowUp size={13} />
              </Button>
              <Button
                aria-label={`下移 ${v.name}`}
                disabled={i === values.length - 1 || busy}
                onClick={() =>
                  run({ kind, action: "move", id: v.id, direction: 1 })
                }
              >
                <ArrowDown size={13} />
              </Button>
              <Button
                aria-label={`改名 ${v.name}`}
                onClick={() => {
                  setEditing(v.id);
                  setName(v.name);
                }}
              >
                <Pencil size={13} />
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  run({
                    kind,
                    action: "save",
                    id: v.id,
                    name: v.name,
                    active: !v.active,
                  })
                }
              >
                {v.active ? "停用" : "启用"}
              </Button>
              <Button
                aria-label={`删除或合并 ${v.name}`}
                onClick={() => {
                  setRemove(v.id);
                  setMerge("");
                }}
              >
                <Trash2 size={13} />
              </Button>
            </div>
          </div>
        ))}
      </div>
      {remove && (
        <Modal title="安全删除或合并" onClose={() => setRemove(undefined)}>
          <div className="ub-stack">
            <p>
              “{values.find((v) => v.id === remove)?.name}”
              如已被交易、预算或定期交易使用，删除会改为停用。选择合并目标后，其历史关联将一起迁移。
            </p>
            <Field label="合并目标（可选）">
              <SettingsSelect value={merge} onChange={(e) => setMerge(e.target.value)}>
                <option value="">不合并，安全删除 / 停用</option>
                {values
                  .filter((v) => v.id !== remove && v.active)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </SettingsSelect>
            </Field>
            <ErrorNote message={error} />
            <Button
              danger
              disabled={busy}
              onClick={() =>
                run({
                  kind,
                  action: "remove",
                  id: remove,
                  mergeInto: merge || undefined,
                })
              }
            >
              确认处理
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
