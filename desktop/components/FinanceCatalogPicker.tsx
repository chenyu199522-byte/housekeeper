import React, { useEffect, useState } from "react";
import FinanceFilterMenu from "./FinanceFilterMenu";
import { ChevronDown, Search } from "lucide-react";
import type { User } from "../types";
import {
  categoryDefinitions,
  projectDefinitions,
  OPERATING_CATEGORIES,
} from "../services/financeCategories";
import { financeCatalog, FINANCE_EVENT } from "../services/financeCatalog";
import { Modal } from "./ub/UI";
import "./finance-catalog-picker.css";

export default function FinanceCatalogPicker({
  user,
  kind,
  value,
  onChange,
  allLabel,
  allValue = "",
  label,
  className = "",
  presentation = "menu",
}: {
  user: User;
  kind: "category" | "project";
  value: string;
  onChange: (id: string) => void;
  allLabel?: string;
  allValue?: string;
  label?: string;
  className?: string;
  presentation?: "dialog" | "menu";
}) {
  const [profile, setProfile] = useState(() => financeCatalog.read(user.id));
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState("");
  useEffect(() => {
    const refresh = () => setProfile(financeCatalog.read(user.id));
    refresh();
    window.addEventListener(FINANCE_EVENT, refresh);
    return () => window.removeEventListener(FINANCE_EVENT, refresh);
  }, [user.id]);
  const noun = kind === "category" ? "类别" : "项目";
  const definitions =
    kind === "category"
      ? categoryDefinitions(profile)
      : projectDefinitions(profile);
  const selected = definitions.find((v) => v.id === value);
  const visible = definitions.filter(
    (v) =>
      (v.active || v.id === value) &&
      v.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const group = (v: (typeof definitions)[number]) => {
    if (kind === "project")
      return "role" in v && v.role ? "常用项目" : "自定义项目";
    if (
      [
        "salary",
        "investment",
        "银行奖励",
        "uber-income",
        "healthcare-subsidy",
      ].includes(v.id) ||
      /返现|利息|奖励|薪水|补贴/.test(v.name)
    )
      return "收入与收益";
    if (
      OPERATING_CATEGORIES.some(([id]) => id === v.id) ||
      /车辆|车贷|驾驶|FSD|停车|路桥|充电|洗车|轮胎/i.test(v.name)
    )
      return "车辆与运营";
    if (
      ["food", "transport", "utilities", "entertainment"].includes(v.id) ||
      /餐饮|食品|购物|医疗|药品|娱乐|数字|房租|酒类|交通/.test(v.name)
    )
      return "日常消费";
    return "其他与自定义";
  };
  const groups =
    kind === "project"
      ? ["常用项目", "自定义项目"]
      : ["车辆与运营", "日常消费", "收入与收益", "其他与自定义"];
  const choose = (id: string) => {
    onChange(id);
    setOpen(false);
  };
  if (presentation === "menu") return <FinanceFilterMenu label={label || `选择${noun}`} value={value} onChange={onChange} buttonClassName="settings-select-button" searchable options={[
    ...(allLabel ? [{value:allValue,label:allLabel}] : []),
    ...groups.flatMap(g=>definitions.filter(v=>(v.active || v.id===value) && group(v)===g).map(v=>({value:v.id,label:v.name+(!v.active ? "（已停用）" : ""),group:g}))),
  ]}/>;
  return (
    <>
      <button
        type="button"
        className={`finance-catalog-trigger ${className}`}
        aria-label={label || `选择${noun}`}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          setQuery("");
        }}
      >
        <span>
          {value === allValue && allLabel
            ? allLabel
            : selected?.name || `选择${noun}`}
          {selected && !selected.active ? "（已停用）" : ""}
        </span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          style={{ display: "contents" }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Modal wide title={`选择${noun}`} onClose={() => setOpen(false)}>
            <div className="finance-catalog-dialog">
              <label className="finance-catalog-search">
                <Search size={16} />
                <input
                  autoFocus
                  aria-label={`搜索${noun}`}
                  placeholder={`搜索${noun}名称`}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="finance-catalog-options">
                {allLabel && (
                  <button
                    type="button"
                    className="finance-catalog-option"
                    aria-pressed={value === allValue}
                    onClick={() => choose(allValue)}
                  >
                    {allLabel}
                  </button>
                )}
                {groups.map((g) => {
                  const entries = visible.filter((v) => group(v) === g);
                  return entries.length ? (
                    <section key={g} aria-label={g}>
                      <h3>{g}</h3>
                      <div className="finance-catalog-grid">
                        {entries.map((v) => (
                          <button
                            type="button"
                            className="finance-catalog-option"
                            key={v.id}
                            aria-pressed={value === v.id}
                            onClick={() => choose(v.id)}
                          >
                            {v.name}
                            {!v.active ? "（已停用）" : ""}
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null;
                })}
                {!visible.length && (
                  <p className="ub-note">没有找到匹配的{noun}。</p>
                )}
              </div>
            </div>
          </Modal>
        </div>
      )}
    </>
  );
}
