import EvidenceImages from "./EvidenceImages";
import SettingsSelect from "../../components/SettingsSelect";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, ChevronRight, Coins, Ellipsis, ExternalLink,
  Info, PencilLine, Plus, Search, Trash2, TrendingUp, Undo2, X,
} from "lucide-react";
import "./GoldenLong.css";
import type { User } from "../../types";
import type {
  ActivityEntry,
  EntryKind,
  RewardOffer,
  RewardState,
} from "../../services/bank-rewards/types";
import {
  activityTotals,
  todayISO,
} from "../../services/bank-rewards/logic";
import { rewardRepository } from "../../services/bank-rewards/repository";
import {
  BankMark,
  currencies,
  DateField,
  ErrorNote,
  Field,
  Modal,
  NumberField,
} from "./ui";

const kinds: Record<EntryKind, string> = {
  earning: "收益",
  deposit: "存入",
  withdrawal: "提取",
};
const statusNames = {all: "全部状态", active: "持续中", paused: "已暂停", ended: "已结束"};
const dateLabel = (s: string) => s.slice(0, 4) + " 年 " + Number(s.slice(5, 7)) + " 月 " + Number(s.slice(8)) + " 日";
export default function LongTermActivities({
  user,
  state,
  today,
  focus,
  onFocusHandled,
  onSaved,
  onEdit,
  onDelete,
}: {
  user: User;
  state: RewardState;
  today: string;
  focus?: { offerId?: string; nonce: number };
  onFocusHandled?: () => void;
  onSaved: (s: RewardState) => void;
  onEdit: (o: RewardOffer) => void;
  onDelete: (o: RewardOffer) => void;
}) {
  const [currency, setCurrency] = useState("USD"),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<string | null>(null),
    [entry, setEntry] = useState<ActivityEntry | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const showDetail = (id: string, focusDetail = false) => {
    setSelected(id);
    requestAnimationFrame(() => {
      const detail = detailRef.current;
      const chosen = listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
      chosen?.scrollIntoView?.({block: "nearest"});
      if (detail && (focusDetail || detail.querySelector<HTMLElement>(".gfl-back")?.offsetWidth)) {
        detail.focus({preventScroll: true});
        detail.scrollIntoView?.({block: "nearest"});
      }
    });
  };
  useEffect(() => {
    const target = state.offers.find(o => o.id === focus?.offerId && o.activityType === "long_term");
    if (!target) return;
    setCurrency(target.currency);
    setQuery("");
    setStatus("all");
    showDetail(target.id, true);
    onFocusHandled?.();
  }, [focus]);

  // Totals always cover the selected currency. Search only limits the list.
  const {all, totals, monthCount} = useMemo(() => {
    const offers = state.offers.filter(o => o.activityType === "long_term" && o.currency === currency)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const groups = new Map(offers.map(o => [o.id, [] as ActivityEntry[]]));
    let monthCount = 0;
    for (const row of state.entries || []) {
      const group = groups.get(row.offerId);
      if (!group) continue;
      group.push(row);
      if (row.kind === "earning" && row.date.slice(0, 7) === today.slice(0, 7)) monthCount++;
    }
    return {
      all: offers.map(o => {
        const entries = groups.get(o.id)!;
        const values = activityTotals({...state, entries}, [o.id], today);
        return {o, values, entries};
      }),
      totals: activityTotals(state, offers.map(o => o.id), today),
      monthCount,
    };
  }, [currency, state, today]);
  const search = query.trim().toLowerCase();
  const offers = all.filter(({o}) =>
    (status === "all" || (o.activityStatus || "active") === status) &&
    [o.bankName, o.productName, o.notes].join(" ").toLowerCase().includes(search),
  );
  const active = offers.find(({o}) => o.id === selected) ?? offers[0];
  const offer = active?.o;
  const rows = useMemo(() => [...(active?.entries ?? [])].sort((a,b) =>
    b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  ), [active]);
  const formatter = useMemo(() => new Intl.NumberFormat(currency === "USD" ? "en-US" : "zh-CN", {
    style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }), [currency]);
  const cash = (cents: number, signed = false) =>
    (cents < 0 ? "−" : signed && cents > 0 ? "+" : "") + formatter.format(Math.abs(cents)/100);
  const add = (o: RewardOffer, kind: EntryKind) => {
    setSelected(o.id);
    setError("");
    setEntry({
      id: crypto.randomUUID(),
      userId: user.id,
      offerId: o.id,
      kind,
      date: todayISO(),
      amountCents: 0,
      title: "",
      notes: "",
      createdAt: "",
      updatedAt: "",
    });
  };
  const summary = [
    [Coins, "累计收益", totals.total, "共 " + totals.count + " 笔收益 · " + all.length + " 项活动", "gold"],
    [TrendingUp, "本月收益", totals.month, Number(today.slice(5, 7)) + " 月共 " + monthCount + " 笔收益", "mint"],
    [ArrowDownToLine, "累计存入", totals.deposits, all.filter(x => x.values.deposits > 0).length + " 项活动有存入记录", "blue"],
    [ArrowUpFromLine, "累计提取", totals.withdrawals, all.filter(x => x.values.withdrawals > 0).length + " 项活动有提取记录", "mint"],
  ] as const;

  return (
    <section className="gfl-workspace" aria-label="长期活动">
      <div className="gfl-summary" aria-label={currency + " 长期活动汇总"}>
        {summary.map(([Icon,label,value,hint,tone],index) =>
          <article key={label}>
            <h3><Icon size={22} data-tone={tone} aria-hidden/>{label}</h3>
            <strong data-tone={value < 0 ? "negative" : index < 2 ? tone : undefined}>{cash(value)}</strong>
            <small>{hint}</small>
          </article>
        )}
      </div>
      <div className="gfl-board">
        <section className="gfl-panel gfl-platforms">
          <div className="gfl-toolbar">
            <h2>全部长期活动<span>{currency}</span></h2>
            <div className="gfl-filters" role="group" aria-label="长期活动状态">
              {Object.entries(statusNames).map(([key,label]) =>
                <button type="button" key={key} aria-pressed={status === key} onClick={() => setStatus(key)}>
                  {label}{key !== "all" && " " + all.filter(({o}) => (o.activityStatus || "active") === key).length}
                </button>
              )}
            </div>
            <label className="gfl-search">
              <Search size={20} aria-hidden/>
              <input type="search" aria-label="搜索长期活动" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索平台、活动或备注"/>
              {query && <button type="button" className="gfl-icon" aria-label="清空搜索" onClick={()=>setQuery("")}><X size={17}/></button>}
            </label>
            <SettingsSelect className="gfl-currency" aria-label="长期活动币种" value={currency}
              onChange={e => {setCurrency(e.target.value);setSelected(null);}}>
              {currencies.map(c => <option key={c}>{c}</option>)}
            </SettingsSelect>
          </div>
          <div className="gfl-cols gfl-head" aria-hidden>
            <span>平台与活动</span><span>活动状态</span>
            {summary.map(([,label]) => <span key={label}>{label}</span>)}
            <span>操作</span>
          </div>
          <div className="gfl-scroll gfl-list" ref={listRef}>
            {offers.map(({o,values:t}) => {
              const current = o.id === offer?.id, stateKey = o.activityStatus || "active";
              return <article className="gfl-cols gfl-item" key={o.id} data-current={current}>
                <div className="gfl-brand">
                  <BankMark name={o.bankName}/>
                  <div>
                    <strong>{o.bankName}</strong>
                    {o.productName && <span>{o.productName}</span>}
                    <small>最近记录 {t.lastDate ? (t.lastDate.startsWith(today.slice(0,4)) ? t.lastDate.slice(5) : t.lastDate).replaceAll("-", "/") : "暂无"}　·　{t.count} 笔收益</small>
                  </div>
                </div>
                <span className="gfl-status" data-state={stateKey}>{statusNames[stateKey]}</span>
                {[t.total,t.month,t.deposits,t.withdrawals].map((value,i) =>
                  <strong className="gfl-amount" key={i} data-tone={value < 0 ? "negative" : i === 1 && value ? "mint" : !value && i ? "muted" : undefined}>
                    <span>{summary[i][1]}</span>{!value && i > 1 ? "—" : cash(value, i === 1)}
                  </strong>
                )}
                <div className="gfl-row-actions">
                  <button type="button" className="gfl-icon gfl-quick" aria-label={"新增收益：" + o.bankName + " " + o.productName}
                    title="新增收益" onClick={() => add(o, "earning")}><Plus size={19}/></button>
                  <button type="button" className="gfl-pick" aria-pressed={current}
                    aria-label={"查看明细：" + o.bankName + " " + o.productName} onClick={() => showDetail(o.id)}>
                    {current ? "查看中" : "查看明细"}<ChevronRight size={17} aria-hidden/>
                  </button>
                </div>
              </article>;
            })}
            {!offers.length && <div className="gfl-empty">
              {all.length ? <>没有匹配的长期活动。<button type="button" onClick={() => {setStatus("all");setQuery("");}}>清除筛选</button></> :
                <>暂无 {currency} 长期活动，点击“新增奖励活动”开始记录。</>}
            </div>}
          </div>
          <div className="gfl-foot"><Info size={18} aria-hidden/>收益按记录日期统计，存入和提取单独计算，不计入收益。</div>
        </section>
        <aside className="gfl-panel gfl-detail" ref={detailRef} tabIndex={-1} aria-label="长期活动明细">
          <div className="gfl-title">
            <h2>长期活动明细</h2>
            {offer && <button type="button" className="gfl-back" onClick={()=>{
              const selectedRow = listRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
              selectedRow?.focus();
              selectedRow?.scrollIntoView?.({block:"nearest"});
            }}><ArrowLeft size={17}/>返回列表</button>}
            {offer && <>
              <button type="button" className="gfl-link" onClick={() => onEdit(offer)}><PencilLine size={18}/>编辑活动</button>
              <details key={offer.id} className="gfl-more"
                onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node | null)) e.currentTarget.open=false;}}
                onKeyDown={e=>{if(e.key === "Escape"){e.currentTarget.open=false;e.currentTarget.querySelector("summary")?.focus();}}}>
                <summary aria-label="更多活动操作" title="更多活动操作"><Ellipsis size={23}/></summary>
                <div>
                  <button type="button" onClick={e=>{e.currentTarget.closest("details")!.open=false;onDelete(offer);}}><Trash2 size={17}/>删除活动</button>
                </div>
              </details>
            </>}
          </div>
          {offer && active ? <>
            <div key={offer.id} className="gfl-identity">
              <BankMark name={offer.bankName}/>
              <div>
                <h3>{offer.bankName}{offer.productName && <span>{offer.productName}</span>}</h3>
                <small>{[offer.startsOn && dateLabel(offer.startsOn)+"起",offer.expiresOn && dateLabel(offer.expiresOn)+"止",statusNames[offer.activityStatus || "active"]].filter(Boolean).join("　·　")}</small>
              </div>
            </div>
            <div className="gfl-buttons">
              <button type="button" onClick={()=>add(offer,"earning")}><Plus size={21}/>新增收益</button>
              <button type="button" onClick={()=>add(offer,"deposit")}><ArrowDownToLine size={20}/>记录存入</button>
              <button type="button" onClick={()=>add(offer,"withdrawal")}><ArrowUpFromLine size={20}/>记录提取</button>
            </div>
            <div className="gfl-record-title"><h3>收支记录</h3><span>共 {rows.length} 笔</span></div>
            <div className="gfl-scroll gfl-history" key={"history-" + offer.id}>
              {(offer.notes || !!offer.images?.length) && <details className="gfl-sources">
                <summary>{[offer.notes && "活动备注", offer.images?.length && "活动截图（" + offer.images.length + "）"].filter(Boolean).join(" · ")}</summary>
                {offer.notes && <p>{offer.notes}</p>}
                {!!offer.images?.length && <EvidenceImages items={offer.images}/>}
              </details>}
              {!rows.length && <p className="gfl-empty">尚无记录</p>}
              {rows.map(e => {
                const earning = e.kind === "earning", reversal = earning && e.amountCents < 0;
                const Icon = reversal ? Undo2 : earning ? TrendingUp : e.kind === "deposit" ? ArrowDownToLine : ArrowUpFromLine;
                const tone = reversal ? "negative" : earning ? "mint" : e.kind === "deposit" ? "blue" : "purple";
                return <article key={e.id} className="gfl-record">
                  <span className="gfl-symbol" data-tone={tone}><Icon size={22} aria-hidden/></span>
                  <div>
                    <strong>{e.title || kinds[e.kind]}</strong>
                    <small>{e.date.replaceAll("-","/")}　·　{reversal && /冲正|撤回/.test(e.title) ? "收益冲正" : kinds[e.kind]}</small>
                    {e.notes && <p>{e.notes}</p>}
                  </div>
                  <strong data-tone={tone}>{cash(e.amountCents, earning)}</strong>
                  <div className="gfl-edits">
                    <button type="button" className="gfl-icon" title="编辑记录" aria-label={"编辑记录：" + (e.title || kinds[e.kind])}
                      onClick={()=>{setSelected(offer.id);setEntry(e);}}><PencilLine size={18}/></button>
                    <button type="button" className="gfl-icon" title="删除记录" aria-label={"删除记录：" + (e.title || kinds[e.kind])}
                      onClick={()=>{setSelected(offer.id);setError("");setDeleteId(e.id);}}><Trash2 size={18}/></button>
                  </div>
                </article>;
              })}
            </div>
            <div className="gfl-foot">
              <span>{active.values.count} 笔收益 · {rows.filter(e=>e.kind==="deposit").length} 笔存入 · {rows.filter(e=>e.kind==="withdrawal").length} 笔提取</span>
              {offer.sourceUrl && <a className="gfl-link" href={offer.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink size={16}/>活动链接</a>}
              {offer.referralUrl && <a className="gfl-link" href={offer.referralUrl} target="_blank" rel="noreferrer"><ExternalLink size={16}/>推荐链接</a>}
            </div>
          </> : <p className="gfl-empty">暂无可显示的活动明细</p>}
        </aside>
      </div>
      {entry && (
        <div key={entry.id}>
          <EntryDialog
            entry={entry}
            currency={currency}
            onClose={() => setEntry(null)}
            onSaved={(s) => {
              onSaved(s);
              setEntry(null);
            }}
          />
        </div>
      )}
      {deleteId && (
        <Modal title="删除活动明细" onClose={() => setDeleteId(null)}>
          <p>删除这笔记录后会重新计算活动统计，财务账目保持不变。</p>
          <ErrorNote error={error} />
          <footer className="br-modal-footer">
            <button onClick={() => setDeleteId(null)}>取消</button>
            <button
              className="br-danger-button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  onSaved(
                    await rewardRepository.deleteEntry(user.id, deleteId),
                  );
                  setDeleteId(null);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              确认删除
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}

function EntryDialog({
  entry,
  currency,
  onClose,
  onSaved,
}: {
  entry: ActivityEntry;
  currency: string;
  onClose: () => void;
  onSaved: (s: RewardState) => void;
}) {
  const [value, setValue] = useState({ ...entry }),
    [amount, setAmount] = useState<number | null>(entry.amountCents || null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  return (
    <Modal
      title={entry.createdAt ? "编辑活动记录" : `新增${kinds[entry.kind]}`}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (submitting.current) return;
          submitting.current = true;
          setBusy(true);
          setError("");
          try {
            onSaved(
              await rewardRepository.saveEntry(entry.userId, {
                ...value,
                amountCents: amount ?? 0,
              }),
            );
          } catch (err) {
            setError((err as Error).message);
          } finally {
            submitting.current = false;
            setBusy(false);
          }
        }}
      >
        <ErrorNote error={error} />
        <div className="br-form-grid">
          <Field label="记录类型">
            <SettingsSelect
              value={value.kind}
              onChange={(e) =>
                setValue({ ...value, kind: e.target.value as EntryKind })
              }
            >
              {Object.entries(kinds).map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </SettingsSelect>
          </Field>
          <DateField
            label="记录日期"
            value={value.date}
            onChange={(date) => setValue({ ...value, date: date || "" })}
          />
          <NumberField
            label={`金额（${currency}）`}
            value={amount}
            onChange={setAmount}
            money
            min={value.kind === "earning" ? -Number.MAX_SAFE_INTEGER : 0.01}
          />
          <Field label="活动 / 记录名称">
            <input
              value={value.title}
              onChange={(e) => setValue({ ...value, title: e.target.value })}
            />
          </Field>
          <Field label="记录备注">
            <textarea
              value={value.notes}
              onChange={(e) => setValue({ ...value, notes: e.target.value })}
            />
          </Field>
        </div>
        <p className="br-hint">
          {value.kind === "earning"
            ? "每次填写本笔收益，亏损或收益冲正填负数。"
            : "填写本次存入或提取的金额，不会计入收益。"}
        </p>
        <footer className="br-modal-footer">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="br-primary" disabled={busy}>
            {busy ? "保存中…" : "保存记录"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
