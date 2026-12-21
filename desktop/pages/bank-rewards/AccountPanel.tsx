import {useWindowEscapeLayer} from '../../components/layout/windowEscape';
import BatchRecordDialog, {DirectDepositConfirmation} from "./BatchRecordDialog";
import DepositRecords from './DepositRecords';
import ConditionProgress from './ConditionProgress';
import EvidenceImages from "./EvidenceImages";
import SettingsSelect from "../../components/SettingsSelect";
import React, { useState, useRef, useEffect } from "react";
import {
  Plus,
  X,
  Pencil,
  Trash2,
  ExternalLink,
  CheckCircle2,
} from "lucide-react";
import type { User } from "../../types";
import type {
  RewardAccount,
  RewardOffer,
  RewardState,
  RewardDdEvent,
} from "../../services/bank-rewards/types";
import { rewardRepository } from "../../services/bank-rewards/repository";
import {
  bankAccounts,
  countdown,
  ddProgress, qualificationProgress, actualReceipts, rewardPayoutSchedule, payoutTermLabel, rewardComponentProgress, canSettleBonus,
  cycleBasisLabels, hasDdConflict,
  eligibility,
  money,
  safeCloseOn,
  addDays,
  isISO,
  todayISO,
  formatDuration,
  accountStatus,
} from "../../services/bank-rewards/logic";
import {
  Badge,
  BankMark,
  DateField,
  ErrorNote,
  Field,
  Modal,
  NumberField,
  Progress,
} from "./ui";
export type AccountAction =
  "open" | "new" | "history" | "edit" | "dd" | "balance" | "balance-edit" | "receipt" | "close";
export function AccountDialog(props:Parameters<typeof SingleAccountDialog>[0]) {
  if(props.account && !props.ddEvent && (props.mode==='dd'||props.mode==='balance'))return <BatchRecordDialog userId={props.user.id} offer={props.offer} account={props.account} initialKind={props.mode==='balance'?'balance':'dd'} onClose={props.onClose} onSaved={props.onSaved}/>;
  return <SingleAccountDialog {...props}/>;
}
function SingleAccountDialog({
  user,
  offer,
  account,
  ddEvent,
  mode,
  onClose,
  onSaved,
}: {
  user: User;
  offer: RewardOffer;
  account?: RewardAccount;
  ddEvent?: RewardDdEvent;
  mode: AccountAction;
  onClose: () => void;
  onSaved: (s: RewardState) => void;
}) {
  const latestBalance=[...(account?.depositBalances||[])].filter(r=>r.date<=(account?.closedOn||todayISO())).sort((x,y)=>x.date.localeCompare(y.date)).at(-1);
  const ally = offer.cycleAnchor === 'ally300_first_qualified_month';
  const [confirmed, setConfirmed] = useState(ddEvent?.qualifiedDirectDeposit === true);
  const editingBalance=mode==='balance-edit';
  const balanceEntry=mode==='balance'||editingBalance;
  const recording=mode==='dd'||balanceEntry;
  const history = mode === "history",
    title = {
      open: account ? "编辑账户记录" : "记录开户",
      new: "再次开户（新增账户）",
      history: "补录历史账户",
      edit: "编辑账户与历史日期",
      dd: ddEvent ? "编辑 DD / 消费记录" : offer.depositGoalCents ? "记录 DD / 消费 / 存款" : "工资 DD / 卡片消费",
      balance:"添加存款记录",
      "balance-edit":"修改存款金额",
      receipt: "记录奖励到账",
      close: "记录关户",
    }[mode];
  const submitting = useRef(false);
  const creationId = useRef(crypto.randomUUID());
  const ddId = useRef(ddEvent?.id || crypto.randomUUID());
  const balanceId=useRef(editingBalance ? latestBalance?.id || crypto.randomUUID() : crypto.randomUUID());
  const [a, setA] = useState<Partial<RewardAccount>>({
    ...account,
    ...(offer.rewardMode==='separate'?{componentReceipts:account?.componentReceipts||{}}:{}),
    openedOn: account?.openedOn || todayISO(),
    name: account?.name || "",
    bonusReceivedOn:
      mode === "receipt" && offer.rewardMode!=="separate"
        ? account?.bonusReceivedOn || todayISO()
        : account?.bonusReceivedOn || null,
    bonusReceivedCents:
      mode === "receipt" && offer.rewardMode!=="separate"
        ? (account?.bonusReceivedCents ?? (ally ? null : offer.bonusCents))
        : (account?.bonusReceivedCents ?? null),
    closedOn:
      mode === "close"
        ? account?.closedOn || todayISO()
        : account?.closedOn || null,
    minHoldDays: history ? null : account ? account.minHoldDays : offer.minHoldDays,
    periodRanges:account?.periodRanges,
    notes: account?.notes || "",
    closureMethod: account?.closureMethod || offer.closureMethod,
    historyOnly: history || account?.historyOnly || false,
    syncIncome: false,
    incomeCurrency: account?.incomeCurrency || user.currency || "USD",
    exchangeRate: account?.exchangeRate || null,
  });
  const [date, setDate] = useState<string | null>((editingBalance ? latestBalance?.date : ddEvent?.date) || todayISO()),
    [amount, setAmount] = useState<number | null>(editingBalance ? latestBalance?.amountCents ?? null : balanceEntry ? null : ddEvent?.amountCents ?? offer.ddAmountCents),
    [entryKind, setEntryKind] = useState<"debit"|"dd"|"credit"|"balance">(balanceEntry ? "balance" : ddEvent?.kind || "dd"),
    [source, setSource] = useState((editingBalance ? latestBalance?.note : ddEvent?.sourceNote) || ""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [confirmEarly, setConfirmEarly] = useState(false);
  const set = <K extends keyof RewardAccount>(k: K, v: RewardAccount[K]) =>
    setA((p) => {
      const next={...p,[k]:v};
      if ((k==='bonusReceivedOn'||k==='bonusReceivedCents') && p[k]!==v) delete next.bonusSettled;
      return next;
    });
  const complete = mode === "history" || mode === "edit",
    safe =
      !a.historyOnly &&
      a.openedOn &&
      isISO(a.openedOn) &&
      a.minHoldDays !== null &&
      a.minHoldDays !== undefined &&
      a.minHoldDays >= 0 &&
      a.minHoldDays <= 36525
        ? addDays(a.openedOn, a.minHoldDays)
        : null,
    early = safe && a.closedOn && a.closedOn < safe;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    setError("");
    if(mode==='receipt'&&account&&!account.historyOnly){
      if(hasDdConflict(offer)){setError('请先在活动条件中核对分期与 DD 笔数。');return}
      const state=rewardRepository.read(user.id)
      const q=qualificationProgress(account,offer,state)
      const parts=rewardComponentProgress(account,offer,state)
      if(parts){
        for(const key of ['dd','deposit'] as const){
          const item=a.componentReceipts?.[key],rule=parts[key]
          if(!item||item.date===rule.receipt?.date&&item.cents===rule.receipt.cents)continue
          const label=key==='dd'?'直存或消费':'存款'
          if(rule.bonusCents!=null&&item.cents>rule.bonusCents){setError(label+'实收超过该项奖励，请核对。');return}
          if(rule.qualifiedOn&&item.date<rule.qualifiedOn){setError(label+'到账日期早于该项达标日。');return}
          if(key==='deposit'&&parts.deposit.blockedByDd){setError('该项奖励要求先满足直存条件，请核对直存记录。');return}
        }
      }else if(a.bonusReceivedOn&&a.bonusReceivedCents!=null){
        const dt=a.bonusReceivedOn
        if(q.ally300){
          const earned=q.periods.filter(p=>p.metOn&&p.metOn<=dt).length*5000
          if(dt<(account.bonusReceivedOn||'')||a.bonusReceivedCents>earned){setError('请核对最近到账日和累计实收，该日期不能早于已登记的到账日，金额不能超过当日已达标奖励。');return}
        }else if(q.last&&dt<q.last){setError('到账日期早于达标日，请核对。');return}
        else if(offer.bonusCents!=null&&a.bonusReceivedCents>offer.bonusCents){setError('累计实收超过活动奖励，请核对。');return}
      }
    }
    if (early && !confirmEarly) {
      setError("关户日期早于最低持有期，请确认风险后再保存。");
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      if (recording && entryKind==='balance' && amount===null) throw new Error('请填写当天实际存款余额。');
      const s =
        recording && entryKind==='balance'
          ? await rewardRepository.saveDepositBalance(user.id,account!.id,{id:balanceId.current,date:date||'',amountCents:amount!,note:source})
          : recording
          ? await rewardRepository.saveDd(user.id, {
              id: ddId.current,
              userId: user.id,
              accountId: account!.id,
              date: date || "",
              amountCents: amount ?? 0,
              ...(ally && entryKind==='dd' ? {qualifiedDirectDeposit:confirmed} : {}),
              kind:entryKind as "dd"|"debit"|"credit", sourceNote: source,
            })
          : await rewardRepository.saveAccount(user.id, offer.id, a, { newAccount: mode === "new" || history, creationId: account ? undefined : creationId.current });
      onSaved(s);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={save}>
        <ErrorNote error={error} />
        <p className="br-hint">
          {offer.bankName} · {offer.productName} · {offer.currency}
        </p>
        {history && (
          <div className="br-notice">
            历史账户参与重复领奖资格和实收统计，无需补录
            DD，也不会继承当前活动的持有要求。
          </div>
        )}
        <div className="br-form-grid">
          {recording ? (
            <>
              {<Field label="记录类型"><select aria-label="记录类型" value={entryKind} disabled={editingBalance} onChange={e=>{setEntryKind(e.target.value as typeof entryKind);setAmount(null);setConfirmed(false);}}><option value="dd">工资直接存款</option><option value="debit">借记卡消费</option><option value="credit">信用卡消费</option>{!!offer.depositGoalCents && !ddEvent && <option value="balance">存款余额</option>}</select></Field>}
              <DateField
                label={entryKind==="balance" ? "余额日期 *" : entryKind!=="dd" ? "消费日期 *" : "DD 到账日期 *"}
                value={date}
                onChange={v=>{if(v!==date)setConfirmed(false);setDate(v);}}
              />
              <NumberField
                label={entryKind==="balance" ? "当天存款余额 *" : entryKind!=="dd" ? "消费金额 *" : "到账金额 *"}
                money
                value={amount}
                onChange={v=>{if(v!==amount)setConfirmed(false);setAmount(v);}}
              />
              {entryKind==='balance' && <p className="br-hint">仅计符合活动条款的余额。若要求外部新资金，只计已核实的部分。{editingBalance?'修改最近一笔余额记录。余额发生变化时，请添加新记录以保留历史。':'同一天保留一条余额记录，已有记录可用“修改金额”更正。'}</p>}
              <Field label="来源 / 备注">
                <input
                  value={source}
                  onChange={(e) => {setConfirmed(false);setSource(e.target.value);}}
                  placeholder={entryKind==="balance" ? "例如新资金存入、余额调整" : entryKind!=="dd" ? "例如商户名称" : "例如工资来源"}
                />
              </Field>
              {ally && entryKind==='dd' && <div className="br-receipt-hint">
                <DirectDepositConfirmation checked={confirmed} onChange={setConfirmed}/>
              </div>}
            </>
          ) : (
            <>
              {(complete || mode === "open" || mode === "new") && (
                <>
                  <Field label="账户名称 / 备注标识">
                    <input
                      value={a.name || ""}
                      onChange={(e) => set("name", e.target.value)}
                      placeholder="用于区分多次开户，不需要账号"
                    />
                  </Field>
                  <DateField
                    label="开户日期 *"
                    value={a.openedOn || null}
                    onChange={(v) => set("openedOn", v || "")}
                  />
                  {!a.historyOnly && (offer.depositDeadlineAnchor==="redemption" || a.promoRedeemedOn) && <>
                    <DateField label="优惠码实际兑用日期（未知留空）" value={a.promoRedeemedOn??null} onChange={v=>set("promoRedeemedOn",v)}/>
                    {offer.depositDeadlineAnchor==="redemption" && <p className="br-hint">{a.promoRedeemedOn && offer.depositDeadlineDays!=null
                      ? `兑用后 ${offer.depositDeadlineDays} 天内存足，截止 ${addDays(a.promoRedeemedOn,offer.depositDeadlineDays)}。`
                      : "未填兑用日期时，存入截止日和存款资格待核对。开户日期只用于开户相关条件。"}</p>}
                  </>}
                  {!a.historyOnly && offer.cycleBasis==="custom" && Array.from({length:offer.rewardCycleCount || 0},(_,index)=>
                    <React.Fragment key={index}>{(["start","end"] as const).map(edge=><React.Fragment key={edge}><DateField label={`第 ${index+1} 期${edge==="start"?"开始":"结束"}日期`}
                      value={a.periodRanges?.[index]?.[edge] || null} onChange={v=>{
                        const ranges={...a.periodRanges}, range={start:"",end:"",...ranges[index],[edge]:v || ""};
                        if (range.start || range.end) ranges[index]=range; else delete ranges[index]; set("periodRanges", ranges);
                      }}/></React.Fragment>)}</React.Fragment>)}
                  {!a.historyOnly && (
                    <NumberField
                      label="此账户最低持有天数"
                      value={a.minHoldDays ?? null}
                      onChange={(v) => { set("minHoldDays", v); set("minHoldOverride", true); }}
                    />
                  )}
                </>
              )}
              {complete && !!offer.additionalConditions && <DateField label="其他条件已核对完成日期（未完成留空）" value={a.additionalConditionsMetOn||null} onChange={v=>set('additionalConditionsMetOn',v)}/>}
              {(complete || mode === "receipt") && (offer.rewardMode==='separate' ? <>
                <p className="br-hint br-receipt-hint">DD {money(offer.ddBonusCents??null,offer.currency)} + 存款 {money(offer.depositBonusCents??null,offer.currency)}。分别填写累计实收和最近到账日，未到账的日期留空。</p>
                {(['dd','deposit'] as const).map(kind=><React.Fragment key={kind}>
                  <DateField label={(kind==='dd'?'DD / 消费':'存款')+'奖励到账日期'} value={a.componentReceipts?.[kind]?.date||null} onChange={date=>{
                    const parts={...a.componentReceipts};
                    if(date)parts[kind]={date,cents:parts[kind]?.cents??(kind==='dd'?offer.ddBonusCents:offer.depositBonusCents)??0};else delete parts[kind];
                    set('componentReceipts',parts);
                  }}/>
                  <NumberField label={(kind==='dd'?'DD / 消费':'存款')+'实际到账金额'} disabled={!a.componentReceipts?.[kind]} money value={a.componentReceipts?.[kind]?.cents??null} onChange={cents=>{
                    if(!a.componentReceipts?.[kind])return;
                    set('componentReceipts',{...a.componentReceipts,[kind]:{...a.componentReceipts[kind]!,cents:cents??0}});
                  }}/>
                </React.Fragment>)}
              </> : <>
                  {(ally||mode==='receipt') && <p className="br-hint br-receipt-hint">分次到账时填写累计实收和最近到账日。系统只按累计金额统计。</p>}
                  <DateField label="奖励到账日期" value={a.bonusReceivedOn || null} onChange={(v) => set("bonusReceivedOn", v)}/>
                  <NumberField label="实际到账金额" money value={a.bonusReceivedCents ?? null} onChange={(v) => set("bonusReceivedCents", v)}/>
                  {canSettleBonus(a,offer) && <label className="br-check">
                    <input type="checkbox" checked={!!a.bonusSettled} onChange={e=>set("bonusSettled",e.target.checked)}/>
                    按实收结清，差额 {money(offer.bonusCents!-a.bonusReceivedCents!,offer.currency)} 不再计入待到账
                  </label>}
              </>)}
              {(complete || mode === "close") && (
                <>
                  <DateField
                    label="关户日期"
                    value={a.closedOn || null}
                    onChange={(v) => set("closedOn", v)}
                  />
                  <Field label="关闭方式">
                    <input
                      value={a.closureMethod || ""}
                      onChange={(e) => set("closureMethod", e.target.value)}
                    />
                  </Field>
                </>
              )}
              <Field label="备注">
                <textarea
                  value={a.notes || ""}
                  onChange={(e) => set("notes", e.target.value)}
                />
              </Field>
            </>
          )}
        </div>
        {(mode === "close" || early) && (
          <div className="br-notice">
            最低持有期参考日期：{safe || "未知，请核对条款"}
            。这只是按你记录的条款计算，不保证银行不会追回奖励。
            {early && (
              <label className="br-check">
                <input
                  type="checkbox"
                  checked={confirmEarly}
                  onChange={(e) => setConfirmEarly(e.target.checked)}
                />
                确认记录提前关户；已核对潜在费用和奖励追回风险。
              </label>
            )}
          </div>
        )}
        <footer className="br-modal-footer">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="br-primary" disabled={busy}>
            {busy ? "正在保存…" : "保存记录"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export default function AccountPanel({
  initialAccountId,
  initialSection,
  user,
  offer,
  state,
  onClose,
  onSaved,
  onEdit,
  onAction,
  onConfirm,
}: {
  initialAccountId?: string;
  initialSection?: "dd";
  user: User;
  offer: RewardOffer;
  state: RewardState;
  onClose: () => void;
  onSaved: (s: RewardState) => void;
  onEdit: () => void;
  onAction: (m: AccountAction, a?: RewardAccount, event?: RewardDdEvent) => void;
  onConfirm: (title: string, action: () => Promise<RewardState>) => void;
}) {
  const accounts = state.accounts
    .filter((a) => a.offerId === offer.id)
    .sort((a, b) => b.openedOn.localeCompare(a.openedOn));
  const [selected, setSelected] = useState(initialAccountId || accounts[0]?.id || "");
  useWindowEscapeLayer(true, onClose);
  const ddSection = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (initialSection !== "dd" || !ddSection.current) return;
    ddSection.current.focus({ preventScroll: true });
    ddSection.current.scrollIntoView({ block: "start", behavior: "instant" });
  }, [initialSection, selected]);
  const a = accounts.find((a) => a.id === selected) || accounts[0];
  const dd = a ? ddProgress(a, offer, state) : null,
    e = eligibility(offer, state),
    safe = a ? safeCloseOn(a) : null;
  const qualified=a?qualificationProgress(a,offer,state):null;
  const payout = rewardPayoutSchedule(offer, a?.openedOn, qualified?.last);
  const today = todayISO();
  const ally = dd?.ally300;
  const parts=a ? rewardComponentProgress(a,offer,state,today) : null;
  return (
    <div className="br-detail-backdrop">
      <aside
        className="br-detail"
        role="dialog"
        aria-modal="true"
        aria-label="奖励活动详情"
      >
        <header>
          <div className="br-preview-bank">
            <BankMark name={offer.bankName} />
            <div>
              <h2>{offer.bankName}</h2>
              <p>{offer.productName}</p>
            </div>
          </div>
          <button
            className="br-icon-button"
            aria-label="关闭详情"
            onClick={onClose}
          >
            <X />
          </button>
        </header>
        <div className="br-detail-scroll">
          <section className="br-section">
            <div className="br-section-title">
              <div>
                <small>广告奖励</small>
                <h2 className="br-detail-amount">
                  {money(offer.bonusCents, offer.currency)}
                </h2>
                {offer.rewardMode==='separate' && <small>DD {money(offer.ddBonusCents??null,offer.currency)} + 存款 {money(offer.depositBonusCents??null,offer.currency)}</small>}
              </div>
              <button onClick={onEdit}>
                <Pencil size={15} />
                编辑活动
              </button>
            </div>
            <p>{offer.requirements || "尚未填写要求说明"}</p>
            <dl className="br-facts">
              <dt>月费 / 豁免</dt>
              <dd>
                {[offer.monthlyFee, offer.feeNote]
                  .filter(Boolean)
                  .join(" · ") || "未注明"}
              </dd>
              <dt>提前关户</dt>
              <dd>{offer.earlyClosePenalty || "未注明"}</dd>
              <dt>{ally?'开户申请截止':'活动截止'}</dt>
              <dd>
                {offer.expiresOn || "未注明"}{" "}
                {!ally && offer.expiresOn && countdown(offer.expiresOn)}
              </dd>
              <dt>申请结果</dt>
              <dd>
                {
                  {
                    unreviewed: "未处理",
                    ineligible: "不符合资格",
                    denied: "被拒",
                    opened: "已开户",
                  }[offer.applicationStatus]
                }
                {offer.deniedOn &&
                  ` · ${offer.deniedOn} · 被拒 ${formatDuration(offer.deniedOn, today)}`}
              </dd>
              {offer.denialReason && (
                <>
                  <dt>原因</dt>
                  <dd>{offer.denialReason}</dd>
                </>
              )}
            </dl>
          </section>
          <section className="br-section">
            <div className="br-section-title">
              <h2>账户与生命周期</h2>
              <div className="br-actions">
                <button onClick={() => onAction(a ? "edit" : "open", a)}>
                  <Plus size={15} />
                  {a ? "编辑账户" : "记录开户"}
                </button>
                <button onClick={() => onAction("history")}>补录历史</button>
                {a && <button onClick={() => onAction("new")}>再次开户</button>}
              </div>
            </div>
            {accounts.length > 0 ? (
              <>
                <Field label="选择账户">
                  <SettingsSelect
                    value={a?.id || ""}
                    onChange={(e) => setSelected(e.target.value)}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name || offer.productName || "账户"} · {a.openedOn}
                        {a.historyOnly ? " · 历史" : ""}
                        {a.closedOn ? " · 已关户" : ""}
                      </option>
                    ))}
                  </SettingsSelect>
                </Field>
                <div className="br-account-toolbar">
                  <Badge tone={accountStatus(a, offer, state).tone}>
                    {accountStatus(a, offer, state).label}
                  </Badge>
                  <button onClick={() => onAction("edit", a)}>
                    修改日期 / 账户
                  </button>
                </div>
                <ol className="br-timeline">
                  {[
                    ["开户", a.openedOn],
                    ...(!a.historyOnly && offer.ddTargetDays!=null ? [["DD 内部目标",parts?.dd.targetOn??addDays(a.openedOn,offer.ddTargetDays)]] : []),
                    ...(ally ? [
                      ["首期资格截止（含）",ally.firstDeadline],
                      ...(ally.firstMetOn ? [["首期直存达标",ally.firstMetOn]] : []),
                    ] : [[offer.ddTargetDays!=null || parts ? "DD 官方截止" : "DD 截止", dd?.deadline]]),
                    ...(!a.historyOnly && offer.depositDeadlineAnchor==='redemption' ? [["优惠码实际兑用",a.promoRedeemedOn],["首次存足截止",qualified?.deposit?.fundingDeadline]] : []),
                    ...(ally ? [
                      ...(a.bonusReceivedOn ? [["最近奖励到账",a.bonusReceivedOn]] : []),
                    ] : parts ? [
                      ["DD 条件达标",parts.dd.qualifiedOn],
                      ["存款奖励达标",parts.deposit.qualifiedOn],
                      ["DD 奖励到账",parts.dd.receipt?.date],
                      ["存款奖励到账",parts.deposit.receipt?.date],
                    ] : [
                      ["奖励条件达标", qualified?.last],
                      [`${payout.dateLabel} · ${payout.anchorLabel} · ${payoutTermLabel(offer)}`, payout.date],
                      ["奖励到账", a.bonusReceivedOn],
                    ]),
                    ["最低持有期", safe],
                    ["实际关户", a.closedOn],
                    ["再次可申请", e.date],
                  ].map(([label, date]) => (
                    <li key={label}>
                      <i />
                      <strong>{label}</strong>
                      <span>
                        {date || "待记录 / 未知"}
                        {date && (
                          <small>
                            {label === "开户" || label === "优惠码实际兑用" ||
                            label?.endsWith("奖励到账") || label?.endsWith("达标") ||
                            label === "实际关户"
                              ? `已过 ${formatDuration(date, today)}`
                              : countdown(date, today, label === "再次可申请")}
                          </small>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
                {a.historyOnly ? (
                  <p className="br-hint">历史账户仅参与历史实收与资格计算。</p>
                ) : (
                  <div className="br-dd-section" ref={ddSection} tabIndex={-1} role="region" aria-label="逐笔 DD">
                    <div className="br-section-title">
                      <div>
                        <strong>{offer.rewardCycleCount ? cycleBasisLabels[offer.cycleBasis || "opening"]+"核对" : "逐笔 DD"}</strong>
                        <small className="br-dd-account-label">{a.name || offer.productName || "当前账户"} · 开户 {a.openedOn}</small>
                      </div>
                      <button onClick={() => onAction("dd", a)}>
                        <Plus size={15} />
                        {offer.rewardCycleCount && !ally ? "记录 DD / 消费" : "记录 DD"}
                      </button>
                    </div>
                    {!ally && !dd?.periods.length && !parts && <Progress
                      value={dd!.ratio}
                      tone={dd?.late ? "red" : "teal"}
                    />}
                    {ally && <p className="br-hint">
                      {ally.anchorMonth ? `首期 ${ally.anchorMonth} · 直存达标 ${dd?.count} / ${offer.rewardCycleCount} 期` : "开户后 60 天内，首次达标的自然月为第 1 期。"}
                      {ally.unverifiedCount>0 && ` · ${ally.unverifiedCount} 笔直存待核实，未计入`}
                      {ally.brokenIndex!==null && " · 连续达标已中断，后续奖励不可再赚取"}
                    </p>}
                    {ally && <p className="br-hint">仅计算合格直存，其他资格须单独核对。{ally.otherConditionsPending && <strong className="br-text-amber">请核实入金日期与账户状态。</strong>}</p>}
                    {!parts && !ally && <p className="br-hint">
                      {offer.rewardCycleCount ? `已完成 ${dd?.count} / ${offer.rewardCycleCount} 期` : `${dd?.count} / ${offer.ddCount ?? "未注明次数"}`} ·
                      合格期间累计 {money(dd!.totalCents, offer.currency)} ·{" "}
                      {dd?.done
                        ? "已完成"
                        : dd?.known
                          ? "尚未完成"
                          : "要求待核对"}
                    </p>}
                    {dd && <ConditionProgress key={a.id} offer={offer} account={a} dd={dd} parts={parts} today={today} detail onEditAccount={()=>onAction("edit",a)} onDepositAction={edit=>onAction(edit?"balance-edit":"balance",a)}/>}
                    {(!!offer.depositGoalCents||!!offer.transactionGoal)&&<React.Fragment key={"records-"+a.id}><DepositRecords userId={user.id} account={a} offer={offer} onSaved={onSaved}/></React.Fragment>}
                    {offer.additionalConditions&&<div className="br-record-editor">{!ally && <p>{offer.additionalConditions}</p>}<button onClick={()=>onAction('edit',a)}>记录其他条件完成日期</button></div>}
                    <p className="br-hint">{ally ? "按银行实际入账日核对合格直存。普通转账、开户入金和试存不计入。" : offer.rewardCycleCount ? "按实际日期登记工资 DD、借记卡或信用卡消费。每期独立累计。" : "在下方编辑或删除已有记录；记录 DD 用于新增到账。"}</p>
                    {!dd?.all.length && <p className="br-inline-empty">暂无 DD 记录。到账后点击“记录 DD”添加。</p>}
                    {dd?.all.map((event) => (
                      <div className="br-dd-row" key={event.id}>
                        <div>
                          <strong>
                            {event.kind==="credit" ? "信用卡消费 · " : event.kind==="debit" ? "借记卡消费 · " : ""}{event.date} ·{" "}
                            {money(event.amountCents, offer.currency)}
                          </strong>
                          <small>
                            {event.sourceNote || "未注明来源"}
                            {ally && (event.kind||'dd')==='dd' && !event.qualifiedDirectDeposit
                              ? " · 待核实，未计入"
                              : dd.deadline && event.date > dd.deadline
                              ? " · 截止后到账，不计入达标"
                              : ""}
                          </small>
                        </div>
                        <div className="br-dd-actions">
                          <button aria-label={`编辑 DD：${event.date} ${money(event.amountCents, offer.currency)}`} onClick={() => onAction("dd", a, event)}><Pencil size={15}/>编辑</button>
                          <button
                            className="br-danger"
                            aria-label={`删除 DD：${event.date} ${money(event.amountCents, offer.currency)}`}
                            onClick={() =>
                              onConfirm(`删除 ${event.date} 的 ${money(event.amountCents, offer.currency)} DD 记录？删除后将重新计算 DD 进度，财务流水保持不变。此操作不可撤销；如果只是金额或日期有误，请取消后选择“编辑”。`, () =>
                                rewardRepository.deleteDd(user.id, event.id),
                              )
                            }
                          >
                            <Trash2 size={15} />
                            删除
                          </button>
                        </div>
                      </div>
                    ))}
                    {!ally && qualified?.done && !a.bonusReceivedOn && (
                      <p className="br-hint">
                        {payout.start && `${payout.anchorLabel}，已过 ${formatDuration(payout.start, today)} · `}{payoutTermLabel(offer)}{payout.date && ` · ${payout.dateLabel} ${payout.date}（${countdown(payout.date, today)}）`}
                      </p>
                    )}
                  </div>
                )}
                <div className="br-account-actions">
                  <button onClick={() => onAction("receipt", a)}>
                    <CheckCircle2 size={15} />
                    {a.bonusReceivedOn ? "修改到账" : "奖励到账"}
                  </button>
                  <button onClick={() => onAction("close", a)}>
                    {a.closedOn ? "修改关户" : "关户"}
                  </button>
                  {actualReceipts(a).length>0 && (
                    <button
                      className="br-danger"
                      onClick={() =>
                        onConfirm(
                          "撤销这条活动到账记录？财务流水保持不变。",
                          () =>
                            rewardRepository.revokeReceipt(user.id, a),
                        )
                      }
                    >
                      撤销到账
                    </button>
                  )}
                  {a.closedOn && <button className="br-danger" onClick={() => onConfirm("撤销关户并恢复为开放账户？", () => rewardRepository.revokeClosure(user.id, a))}>撤销关户</button>}
                  <button
                    className="br-danger"
                    onClick={() =>
                      onConfirm("删除该参与账户及其 DD 记录？财务流水保持不变。", () =>
                        rewardRepository.deleteAccount(user.id, a.id),
                      )
                    }
                  >
                    删除账户
                  </button>
                </div>
                {actualReceipts(a).length>0 && (
                  <p className="br-hint">
                    {parts ? "已到账合计" : "实际到账"} {money(a.bonusReceivedCents, offer.currency)} ·{" "}
                    活动记录，不同步财务
                  </p>
                )}
                {a.notes && <p className="br-note">{a.notes}</p>}
              </>
            ) : (
              <div className="br-inline-empty">
                尚未开户。记录开户后开始追踪 DD 和持有期。
              </div>
            )}
          </section>
          <section className="br-section">
            <h2>重复领奖资格</h2>
            <p className="br-hint">
              按同一银行全部历史账户计算；名称不同的银行需统一名称。
            </p>
            {e.results.map((r) => (
              <div key={r.id} className="br-rule-result">
                <strong>{r.description}</strong>
                <Badge
                  tone={
                    r.status === "met"
                      ? "teal"
                      : r.status === "waiting"
                        ? "amber"
                        : r.status === "blocked"
                          ? "red"
                          : "muted"
                  }
                >
                  {r.text}
                </Badge>
                {r.eligibleOn && <small>{r.eligibleOn}</small>}
              </div>
            ))}
            <div className="br-notice">
              综合结果：
              {
                {
                  met: "记录的规则均已满足，请核对银行最新条款",
                  waiting: "仍在冷却期",
                  blocked: "目前不符合条件",
                  unknown: "存在未知条件，需要人工核验",
                }[e.status]
              }
            </div>
          </section>
          <section className="br-section">
            <h2>同银行历史账户</h2>
            {bankAccounts(offer, state).map((h) => (
              <div className="br-dd-row" key={h.id}>
                <div>
                  <strong>
                    {h.openedOn} → {h.closedOn || "尚未关闭"}
                  </strong>
                  <small>
                    {h.bonusReceivedOn
                      ? `${h.bonusReceivedOn} 到账 ${money(h.bonusReceivedCents, state.offers.find((o) => o.id === h.offerId)?.currency)}`
                      : "未记录奖励到账"}
                  </small>
                </div>
                {h.historyOnly && <Badge>历史</Badge>}
                <button onClick={() => onAction("edit", h)}>编辑账户</button>
                <button className="br-danger" onClick={() => onConfirm("删除该历史账户及其 DD 记录？财务流水保持不变。", () => rewardRepository.deleteAccount(user.id, h.id))}>删除账户</button>
              </div>
            ))}
          </section>
          <section className="br-section">
            <h2>来源与备注</h2>
            {[
              ["活动来源", offer.sourceUrl],
              ["推荐链接", offer.referralUrl],
              ["DoC 规则", offer.docUrl],
              ["重复领奖来源", offer.repeatSourceUrl],
              ["关户来源", offer.closureSourceUrl],
            ]
              .filter(([, url]) => url)
              .map(([label, url]) => (
                <a
                  className="br-source"
                  key={label}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {label}
                  <ExternalLink size={14} />
                </a>
              ))}
            <p className="br-hint">
              规则核对：{offer.docCheckedOn || "未记录"}
            </p>
            <p className="br-note">{offer.notes || "暂无备注"}</p>
            {!!offer.images?.length && <EvidenceImages items={offer.images}/>}
            <p className="br-hint">
              关户方式：{offer.closureMethod || "未记录"}
            </p>
          </section>
        </div>
      </aside>
    </div>
  );
}
