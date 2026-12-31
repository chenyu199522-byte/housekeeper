import {ally300Deadline} from "../../services/bank-rewards/ally300";
import {bankRewardsName} from "../../services/financeButtonAppearance";
import EvidenceImages from "./EvidenceImages";
import SettingsSelect from "../../components/SettingsSelect";
import React, { useState } from "react";
import {
  ArrowLeft,
  Save,
  Plus,
  Trash2,
  Sparkles,
  CalendarDays,
  Landmark,
} from "lucide-react";
import type { User } from "../../types";
import type {
  EligibilityRule,
  RewardOffer,
  RewardState,
  RuleKind,
} from "../../services/bank-rewards/types";
import { rewardRepository } from "../../services/bank-rewards/repository";
import {
  addDays,
  addMonths,
  ddRequirementLabel, cycleBasisLabels, rewardCycleRange, rewardPayoutSchedule, payoutTermLabel, hasDdConflict,
  money,
  todayISO,
  isISO,
  countdown,
} from "../../services/bank-rewards/logic";
import {
  BankMark,
  Badge,
  currencies,
  DateField,
  ErrorNote,
  Field,
  NumberField,
  Progress,
} from "./ui";
export const ruleKinds: Record<RuleKind, string> = {
  current_account: "不能持有现有账户",
  account_history: "账户历史",
  bonus_history: "领奖历史",
  membership_history: "会员历史",
  calendar_limit: "自然年限制",
  household_limit: "家庭限制",
  lifetime_limit: "终身限制",
  other: "其他限制",
};
function previewOffset(date: string, amount: number | null, months = false) {
  if (
    amount === null ||
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    amount > (months ? 1200 : 36525)
  )
    return null;
  const result = months ? addMonths(date, amount) : addDays(date, amount);
  return isISO(result) ? result : null;
}
export default function OfferEditor({
  user,
  initial,
  rules: initialRules,
  onClose,
  onSaved,
}: {
  user: User;
  initial: RewardOffer;
  rules: EligibilityRule[];
  onClose: () => void;
  onSaved: (s: RewardState) => void;
}) {
  const [initialState] = useState(() => rewardRepository.read(user.id));
  const [existingAccount] = useState(() => initialState.accounts
    .filter(a => a.offerId === initial.id && !a.historyOnly)
    .sort((a,b) => b.openedOn.localeCompare(a.openedOn))[0]);
  const [openedOn,setOpenedOn] = useState<string | null>(null);
  const [promoRedeemedOn,setPromoRedeemedOn] = useState<string | null>(null);
  const [o, setO] = useState<RewardOffer>({ ...initial, ddAmountMode:initial.ddAmountMode || (initial.ddCount?'per_deposit':'total') }),
    [rules, setRules] = useState(initialRules.map((r) => ({ ...r }))),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [previewDate, setPreviewDate] = useState(existingAccount?.openedOn || todayISO());
  const set = <K extends keyof RewardOffer>(key: K, value: RewardOffer[K]) =>
    setO((p) => {
      const next={...p,[key]:value};
      if(next.rewardMode==='separate' && next.depositGoalCents)next.bonusCents=(next.depositBonusCents||0)+(next.ddBonusCents||0);
      return next;
    });
  const text = (
    key: keyof RewardOffer,
    label: string,
    placeholder = "",
    area = false,
  ) => (
    <Field label={label}>
      {area ? (
        <textarea
          aria-label={label}
          value={String(o[key] ?? "")}
          placeholder={placeholder}
          onChange={(e) => set(key, e.target.value as never)}
        />
      ) : (
        <input
          aria-label={label}
          value={String(o[key] ?? "")}
          placeholder={placeholder}
          onChange={(e) => set(key, e.target.value as never)}
        />
      )}
    </Field>
  );
  const number = (key: keyof RewardOffer, label: string, isMoney = false) => (
    <NumberField
      label={label}
      value={(o[key] ?? null) as number | null}
      money={isMoney}
      onChange={(v) => set(key, v as never)}
    />
  );
  const hasTasks = initialState.tasks?.some(t=>t.offerId===o.id);
  const jobs = o.activityType==="long_term" && (o.activityGroup==='jobs'||hasTasks);
  const accountChoices = (user.financeAccounts||[]).filter(a=>a.id===o.payoutAccountId||(!a.deleted&&a.active!==false));
  const payoutFields = <>
    <Field label={user.language==='en'?'Payout account':'收款账户'}>
      <SettingsSelect aria-label={user.language==='en'?'Payout account':'收款账户'} value={o.payoutAccountId||''} onChange={e=>set('payoutAccountId',e.target.value||undefined)}>
        <option value="">{user.language==='en'?'Not set':'待设置'}</option>
        {o.payoutAccountId&&!accountChoices.some(a=>a.id===o.payoutAccountId)&&<option value={o.payoutAccountId} disabled>{user.language==='en'?'Account unavailable':'原账户已停用'}</option>}
        {accountChoices.map(a=><option key={a.id} value={a.id} disabled={a.deleted||a.active===false}>{a.name}</option>)}
      </SettingsSelect>
    </Field>
    {text("payoutKeyword",user.language==='en'?'Bank description keyword (optional)':'到账关键词（可选）',user.language==='en'?'Name on statement':'银行流水中的付款方名称')}
  </>
  const ally = o.cycleAnchor === 'ally300_first_qualified_month';
  const base = isISO(previewDate) ? previewDate : todayISO(),
    byRedemption = o.depositDeadlineAnchor==='redemption',
    redeemed = existingAccount ? existingAccount.promoRedeemedOn : promoRedeemedOn,
    fundingBase = byRedemption ? redeemed : base,
    fundingDeadline = fundingBase && isISO(fundingBase) ? previewOffset(fundingBase,o.depositDeadlineDays??null) : null,
    deadline = ally ? ally300Deadline(base) : o.rewardCycleCount ? (o.rewardCycleCount>0 && o.rewardCycleCount<=36 && isISO(base) ? rewardCycleRange({openedOn:base,historyOnly:false},o,o.rewardCycleCount-1).end || null : null) : previewOffset(base, o.deadlineDays),
    schedule = rewardPayoutSchedule(o, base, deadline),
    payout = ally ? null : schedule.date,
    safe = previewOffset(base, o.minHoldDays),
    anchor =
      o.repeatAnchor === "open"
        ? base
        : o.repeatAnchor === "bonus"
          ? payout
          : safe,
    repeat =
      o.repeatable === true && anchor && o.repeatIntervalMonths
        ? previewOffset(anchor, o.repeatIntervalMonths, true)
        : null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!o.rewardCycleCount && o.ddAmountMode === 'per_deposit' && !o.ddCount) throw new Error('请填写合格 DD 最低笔数，或改选累计总额。');
      if(hasDdConflict(o))throw new Error('请先核对分期考核与 DD 最低笔数，选择保留的条件。');
      const offer={...o,payoutKeyword:o.payoutKeyword?.trim()||undefined};
      if(o.activityType!=='long_term')delete offer.activityGroup;
      if(!jobs)delete offer.settlementMode;
      if(!offer.depositGoalCents) {
        delete offer.depositDeadlineAnchor;
        if(offer.rewardMode==='separate') offer.rewardMode='combined';
      }
      if(offer.rewardMode!=='separate') delete offer.depositRequiresDd;
      if(!offer.ddAmountCents && !offer.ddCount) delete offer.ddTargetDays;
      onSaved(await rewardRepository.saveOffer(user.id, offer, rules, {openedOn:openedOn || "", ...(byRedemption && offer.depositGoalCents && !existingAccount ? {promoRedeemedOn} : {})}));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="br-editor" onSubmit={save}>
      <header className="br-page-header">
        <div className="br-title-group">
          <button
            type="button"
            className="br-icon-button"
            aria-label={'返回' + bankRewardsName(user)}
            onClick={onClose}
          >
            <ArrowLeft />
          </button>
          <div>
            <h1>{o.id ? "编辑奖励活动" : "新增奖励活动"}</h1>
            <p>记录活动条款，让每个关键日期都有据可循。</p>
          </div>
        </div>
        <div className="br-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="br-primary" disabled={busy}>
            <Save size={16} />
            {busy ? "正在保存…" : "保存奖励活动"}
          </button>
        </div>
        <ErrorNote error={error} />
      </header>
      <Field label="活动类型">
        <SettingsSelect aria-label="活动类型" value={jobs?'jobs':o.activityType || "one_time"} disabled={!!hasTasks} onChange={e => {
          const value=e.target.value;
          setO(prev=>({...prev,activityType:value==='one_time'?'one_time':'long_term',activityGroup:value==='one_time'?undefined:value==='jobs'?'jobs':'long_term'}))
        }}>
          <option value="one_time">{user.language==='en'?'Bank bonuses':'银行开户奖励'}</option><option value="long_term">长期活动</option><option value="jobs">{user.language==='en'?'Side gigs':'兼职'}</option>
        </SettingsSelect>
      </Field>
      <div className="br-editor-scroll">
        {o.activityType === "long_term" ? <section className="br-section">
          <h2>{jobs?(user.language==='en'?'Side gig platform':'兼职平台'):'长期活动信息'}</h2>
          <div className="br-form-grid">
            {text("bankName", "机构 / 平台名称 *", "平台名称")}
            {text("productName", "活动名称 / 产品", "长期奖励活动")}
            <Field label="币种"><SettingsSelect value={o.currency} onChange={e => set("currency", e.target.value)}>{currencies.map(c => <option key={c}>{c}</option>)}</SettingsSelect></Field>
            <Field label="活动状态"><SettingsSelect value={o.activityStatus || "active"} onChange={e => set("activityStatus", e.target.value as RewardOffer["activityStatus"])}><option value="active">持续中</option><option value="paused">已暂停</option><option value="ended">已结束</option></SettingsSelect></Field>
            {jobs&&<Field label={user.language==='en'?'Settlement':'结算方式'}><SettingsSelect aria-label="结算方式" value={o.settlementMode||'single'} onChange={e=>set('settlementMode',e.target.value as 'single'|'quarterly')}>
              <option value="single">{user.language==='en'?'Individual payouts':'逐笔结算'}</option>
              <option value="quarterly">{user.language==='en'?'Quarterly payout':'季度合并结算'}</option>
            </SettingsSelect></Field>}
            {payoutFields}
            <DateField label="活动开始日期" value={o.startsOn} onChange={v => set("startsOn",v)}/>
            <DateField label="活动结束日期" value={o.expiresOn} onChange={v => set("expiresOn",v)}/>
            {text("sourceUrl", "活动来源链接", "https://…")}
                {text("referralUrl", "推荐链接", "自己的或他人的推荐链接 https://…")}
            {text("notes", "备注", "活动说明", true)}
          </div>
          <EvidenceImages items={o.images} onChange={images=>set("images",images)}/>
          <p className="br-hint">{jobs?(user.language==='en'?'Add projects under this platform. Count net earnings once received.':'在平台下添加项目，到账后统计净收益。'):(user.language==='en'?'Enter earnings when received.':'保存后点平台旁的加号，输入实际到账的收益。')}</p>
        </section> : <>

        <div className="br-editor-grid">
          <div className="br-editor-main">
            <section className="br-section">
              <h2>
                <Landmark size={18} />
                基本信息
              </h2>
              <div className="br-form-grid">
                {text("bankName", "机构 / 平台名称 *", "例如 Chase、购物平台")}
                {text("productName", "活动名称 / 产品", "例如开户奖励、消费返现活动")}
                {text("accountType", "账户类型", "支票账户 / 储蓄账户")}
                {payoutFields}
                <Field label="币种">
                  <SettingsSelect
                    value={o.currency}
                    onChange={(e) => set("currency", e.target.value)}
                  >
                    {currencies.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </SettingsSelect>
                </Field>
                {o.rewardMode==='separate' && !!o.depositGoalCents
                  ? <Field label="广告奖励合计" hint="按下方两项奖励自动合计"><output>{money(o.bonusCents,o.currency)}</output></Field>
                  : number("bonusCents", "广告奖励金额", true)}
                <Field label="申请结果">
                  <SettingsSelect
                    value={o.applicationStatus}
                    onChange={(e) =>
                      set("applicationStatus", e.target.value as never)
                    }
                  >
                    <option value="unreviewed">未处理</option>
                    <option value="ineligible">不符合资格</option>
                    <option value="denied">申请被拒</option>
                    <option value="opened">已开户</option>
                  </SettingsSelect>
                </Field>
                {o.applicationStatus === "opened" && (existingAccount
                  ? <p className="br-hint">已关联账户 · 开户日期 {existingAccount.openedOn}{byRedemption && ` · 优惠码兑用日期 ${existingAccount.promoRedeemedOn || "待补充"}`}。请在「编辑账户」修改实际日期。</p>
                  : <>
                    <DateField label="实际开户日期 *" value={openedOn} onChange={v=>{setOpenedOn(v);setPreviewDate(v||todayISO());}}/>
                    {byRedemption && !!o.depositGoalCents && <DateField label="优惠码实际兑用日期（未知留空）" value={promoRedeemedOn} onChange={setPromoRedeemedOn}/>}
                  </>)}
                <DateField
                  label="活动开始日期"
                  value={o.startsOn}
                  onChange={(v) => set("startsOn", v)}
                />
                <DateField
                  label={ally?"开户申请截止日期":"活动截止日期"}
                  value={o.expiresOn}
                  onChange={(v) => set("expiresOn", v)}
                />
                {o.applicationStatus === "denied" && (
                  <>
                    <DateField
                      label="拒绝日期 *"
                      value={o.deniedOn}
                      onChange={(v) => set("deniedOn", v)}
                    />
                    {text("denialReason", "拒绝原因 *")}
                  </>
                )}
              </div>
            </section>
            <section className="br-section">
              <h2>奖励条件</h2>
              <div className="br-form-grid">
                {ally ? <div className="br-receipt-hint">
                  <strong>ALLY300 · 首次达标月起算</strong>
                  <p className="br-hint">开户后 60 天内，同一自然月合格直存累计满 {money(o.ddAmountCents,o.currency)} 才确定首期。连续 6 期，各期达标后 30 天内发放 {money(5000,o.currency)}。</p>
                </div> : <>
                {!o.rewardCycleCount && <Field label="DD 金额计算方式"><SettingsSelect aria-label="DD 金额计算方式" value={o.ddAmountMode} onChange={e=>set('ddAmountMode',e.target.value as RewardOffer['ddAmountMode'])}>
                  <option value="total">累计总额（可同时要求最低笔数）</option><option value="per_deposit">每笔金额达标（按合格笔数计算）</option>
                </SettingsSelect></Field>}
                {number(
                  "ddAmountCents",
                  o.rewardCycleCount ? "每期工资 DD 累计最低金额" : o.ddAmountMode === "total" ? "DD 累计最低金额" : "每笔 DD 最低金额",
                  true,
                )}
                {number("rewardCycleCount", "连续考核期数（按期累计时填写）")}
                {hasDdConflict(o)&&<div className="br-hint" role="alert">
                  当前还设有至少 {o.ddCount} 笔 DD，无法判断笔数适用于哪一期。请核对后选择。
                  <button type="button" onClick={()=>setO(p=>({...p,ddCount:null,ddAmountMode:'total'}))}>保留分期，移除笔数</button>
                  <button type="button" onClick={()=>set('rewardCycleCount',null)}>保留笔数，取消分期</button>
                </div>}
                {!!o.rewardCycleCount && <Field label="周期计算方式"><SettingsSelect aria-label="周期计算方式" value={o.cycleBasis || "opening"} onChange={e=>set("cycleBasis",e.target.value as RewardOffer["cycleBasis"])}>{Object.entries(cycleBasisLabels).map(([id,label])=><option value={id} key={id}>{label}</option>)}</SettingsSelect></Field>}
                {!!o.rewardCycleCount && o.cycleBasis==="statement" && number("statementDay","每月账单截止日（1–31，短月取月底）")}
                {!!o.rewardCycleCount && o.cycleBasis==="custom" && <p className="br-hint">在账户编辑里填写各期起止日期。</p>}
                {!o.rewardCycleCount && number("ddCount", o.ddAmountMode === "total" ? "DD 最低笔数（可留空）" : "合格 DD 最低笔数")}
                {number("cycleDebitCents",o.rewardCycleCount ? "每期借记卡消费最低金额" : "期限内借记卡消费最低金额",true)}
                {number("cycleCreditCents",o.rewardCycleCount ? "每期信用卡消费最低金额" : "期限内信用卡消费最低金额",true)}
                {!o.rewardCycleCount && number("deadlineDays", o.ddAmountCents || o.ddCount ? "DD 官方期限（开户后天数）" : "条件截止期限（开户后天数）")}
                {!o.rewardCycleCount && !!(o.ddAmountCents || o.ddCount) && number("ddTargetDays","DD 内部目标（开户后天数，可留空）")}
                </>}
                {number("minHoldDays", "最低持有天数")}
                {!ally && <>
                {number("payoutDays", "奖励到账期限（天数，可留空）")}
                <Field label="到账起算日">
                  <SettingsSelect aria-label="到账起算日" value={o.payoutAnchor || "qualification"} onChange={e => set("payoutAnchor", e.target.value as RewardOffer["payoutAnchor"])}>
                    <option value="qualification">条件达标日（多期活动以全部条件达标为准）</option>
                    <option value="qualification_month_end">全部条件达标的当月月底</option><option value="opening">开户日</option>
                  </SettingsSelect>
                </Field>
                <Field label="发放时间">
                  <SettingsSelect aria-label="发放时间" value={o.payoutTiming || "within"} onChange={e => set("payoutTiming", e.target.value as RewardOffer["payoutTiming"])}>
                    <option value="within">期限内到账</option>
                    <option value="after">满期后发放</option>
                  </SettingsSelect>
                </Field>
                <Field label="到账期限单位"><SettingsSelect aria-label="到账期限单位" value={o.payoutDayUnit || "calendar"} onChange={e=>set("payoutDayUnit",e.target.value as RewardOffer["payoutDayUnit"])}><option value="calendar">自然日</option><option value="business">工作日</option></SettingsSelect>
                  <small className="br-hint">{schedule.anchorLabel}，次日计第 1 天。{o.payoutDayUnit === "business" ? "跳过周末和美国银行休假日。" : "包含周末和节假日。"}{o.payoutTiming === "after" && "满期后仍须满足活动条件，实际发放日以银行入账为准。"}</small>
                </Field>
                </>}
                {text("monthlyFee", "月费")}
                {text("feeNote", "月费豁免条件")}
                {number("feeGoalCents","每期免月费金额门槛（需要追踪时填写）",true)}
                {number("feeFreeCycles","开户前几期自动免月费（可留空）")}
                {(!!o.feeGoalCents || !!o.feeFreeCycles) && <>
                  <Field label="免月费累计项目"><SettingsSelect aria-label="免月费累计项目" value={o.feeMetric || "dd"} onChange={e=>set("feeMetric",e.target.value as RewardOffer["feeMetric"])}><option value="dd">工资 DD</option><option value="debit">借记卡消费</option><option value="credit">信用卡消费</option></SettingsSelect></Field>
                  <Field label="免月费计算周期"><SettingsSelect aria-label="免月费计算周期" value={o.feeBasis || ""} onChange={e=>set("feeBasis",e.target.value as RewardOffer["feeBasis"])}><option disabled value="">待确认</option><option value="statement">账单周期</option><option value="calendar">自然月</option><option value="opening">开户日逐月</option></SettingsSelect></Field>
                  {o.feeBasis==="statement" && number("feeStatementDay","免月费结账日（未确认可留空）")}
                </>}
                {text(
                  "requirements",
                  "要求说明",
                  "例如工资、养老金等合格直接存款",
                  true,
                )}
              </div>
              <p className="br-hint">
                {ally ? "直存按实际入账日计算，跨月不合并。中途任何一期未达标，之后各期不再奖励。" : o.rewardCycleCount ? "按所选周期计算。工资 DD、借记卡和信用卡消费分别累计，已设置的门槛全部达到才完成本期。" : "累计模式可另设最低笔数。内部目标仅供提醒，合格 DD 按官方期限计算。未知条款请留空。"}
              </p>
            </section>
            <section className="br-section">
              <h2>存款金额与持有时间</h2>
              <div className="br-form-grid">
                {text("promoCode","优惠码")}
                <Field label="合格交易计算方式"><SettingsSelect aria-label="合格交易计算方式" value={o.transactionMode || 'total'} onChange={e=>set('transactionMode',e.target.value as RewardOffer['transactionMode'])}>
                  <option value="total">活动期间累计</option><option value="periodic">每月 / 每期单独计算</option>
                </SettingsSelect></Field>
                {number("transactionGoal",o.transactionMode==='periodic'?"每期合格交易最低笔数":"合格交易累计最低笔数")}
                {o.transactionMode==='periodic'?<>
                  <Field label="合格交易周期"><SettingsSelect aria-label="合格交易周期" value={o.transactionCycleBasis || ''} onChange={e=>set('transactionCycleBasis',e.target.value as RewardOffer['transactionCycleBasis'])}>
                    <option disabled value="">选择周期</option><option value="calendar">自然月</option><option value="statement">账单周期</option><option value="opening">开户日逐月</option>
                  </SettingsSelect></Field>
                  {o.transactionCycleBasis==='statement' && number('transactionStatementDay','交易账单截止日（1–31）')}
                  {number('transactionCycleCount','交易考核期数（留空持续按期记录）')}
                  <p className="br-hint">每期独立累计，超出的笔数不带到下一期。未填考核期数时持续记录，不判定整个活动已完成。</p>
                </>:number("transactionDeadlineDays","合格交易期限（开户后天数）")}
                {text("additionalConditions","其他必须完成的条件","例如网上银行注册；请核对后在账户里记录完成日期",true)}
              </div>
              <p className="br-hint">有余额维持条件时填写。存款与工资 DD 分别记录，持有时间会以进度条倒计时。</p>
              <div className="br-form-grid">
                {number("depositGoalCents","需保持的存款金额（无要求留空）",true)}
                {!!o.depositGoalCents&&<>
                  <Field label="首次存足期限起算日"><SettingsSelect aria-label="首次存足期限起算日" value={o.depositDeadlineAnchor||'opening'} onChange={e=>set('depositDeadlineAnchor',e.target.value as RewardOffer['depositDeadlineAnchor'])}>
                    <option value="opening">开户日</option><option value="redemption">优惠码实际兑用日</option>
                  </SettingsSelect></Field>
                  {number("depositDeadlineDays",byRedemption?"首次存足期限（兑用后天数）":"首次存足期限（开户后天数，可留空）")}
                  {byRedemption && <p className="br-hint">每个账户单独记录实际兑用日期。未记录时，存入截止日和存款资格待核对。</p>}
                  <Field label="存款持有计时方式"><SettingsSelect value={o.depositHoldBasis||'funded'} onChange={e=>set('depositHoldBasis',e.target.value as RewardOffer['depositHoldBasis'])}>
                    <option value="funded">存足后保持指定时长</option><option value="opening">保持到开户后的指定天数</option>
                  </SettingsSelect></Field>
                  {o.depositHoldBasis==='opening'?<>
                    {number("depositStartOffsetDays","固定开始时间（开户后天数，留空从存足开始）")}
                    {number("depositEndOffsetDays","持有完成时间（开户后天数）")}
                    <p className="br-hint">0 为开户当天。例如开户后 30 天内存足，保持至开户后第 60 天，完成时间填 60。</p>
                  </>:<>
                    {number("depositHoldMonths","连续持有月数（与天数二选一）")}
                    {number("depositHoldDays","连续持有天数（与月数二选一）")}
                    <Field label="余额低于门槛后"><SettingsSelect value={o.depositRestart?'restart':'failed'} onChange={e=>set('depositRestart',e.target.value==='restart')}>
                      <option value="failed">标记条件中断，需核对资格</option><option value="restart">按条款允许重新计时</option>
                    </SettingsSelect></Field>
                  </>}
                  <Field label="存款与 DD 奖励关系"><SettingsSelect value={o.rewardMode||'combined'} onChange={e=>set('rewardMode',e.target.value as RewardOffer['rewardMode'])}>
                    <option value="combined">全部条件满足后领一笔奖励</option><option value="separate">存款与 DD 分开领奖，可叠加</option>
                  </SettingsSelect></Field>
                  {o.rewardMode==='separate'&&<>
                    {number("depositBonusCents","存款奖励金额",true)}{number("ddBonusCents","DD / 消费奖励金额",true)}
                    <Field label="存款奖励的 DD 要求"><SettingsSelect aria-label="存款奖励的 DD 要求" value={o.depositRequiresDd?'required':'independent'} onChange={e=>set('depositRequiresDd',e.target.value==='required')}>
                      <option value="independent">与 DD 分别达标</option><option value="required">还需 DD 达标</option>
                    </SettingsSelect></Field>
                    <p className="br-hint">总奖励 {money(o.bonusCents,o.currency)}，分别登记到账。{o.depositRequiresDd && "存款可与 DD 同时进行，额外奖励需 DD 达标，无需等待 DD 奖励到账。"}</p>
                  </>}

                </>}
              </div>
            </section>
            <section className="br-section">
              <h2>关户与重复领奖规则</h2>
              <div className="br-form-grid">
                {text("earlyClosePenalty", "提前关户惩罚")}
                <Field label="是否允许重复领奖">
                  <SettingsSelect
                    value={
                      o.repeatable === null ? "unknown" : String(o.repeatable)
                    }
                    onChange={(e) =>
                      set(
                        "repeatable",
                        e.target.value === "unknown"
                          ? null
                          : e.target.value === "true",
                      )
                    }
                  >
                    <option value="unknown">未知，需核对</option>
                    <option value="true">允许</option>
                    <option value="false">不允许</option>
                  </SettingsSelect>
                </Field>
                {number("repeatIntervalMonths", "重复领奖间隔（月）")}
                <Field label="重复领奖冷却基准">
                  <SettingsSelect
                    value={o.repeatAnchor || ""}
                    onChange={(e) =>
                      set("repeatAnchor", (e.target.value || null) as never)
                    }
                  >
                    <option value="">未知</option>
                    <option value="open">开户日期</option>
                    <option value="close">关户日期</option>
                    <option value="bonus">奖励到账日期</option>
                  </SettingsSelect>
                </Field>
                {text(
                  "closureMethod",
                  "关户方式说明",
                  "例如通过银行客服关闭账户",
                  true,
                )}
              </div>
            </section>
            <section className="br-section">
              <div className="br-section-title">
                <h2>资格规则</h2>
                <button
                  type="button"
                  onClick={() =>
                    setRules([
                      ...rules,
                      {
                        id: "",
                        userId: user.id,
                        offerId: o.id,
                        kind: "current_account",
                        months: null,
                        anchor: null,
                        description: "申请时不能持有该银行账户",
                        manualResult: "unknown",
                      },
                    ])
                  }
                >
                  <Plus size={15} />
                  添加规则
                </button>
              </div>
              <p className="br-hint">
                所有规则需共同满足。家庭、自然年、会员和其他无法自动验证的条件应人工核验。
              </p>
              {!rules.length && (
                <div className="br-inline-empty">尚未添加额外资格规则</div>
              )}
              {rules.map((r, i) => (
                <div className="br-rule-form" key={r.id || i}>
                  <div className="br-form-grid">
                    <Field label="规则类型">
                      <SettingsSelect
                        value={r.kind}
                        onChange={(e) =>
                          setRules(
                            rules.map((x, j) =>
                              j === i
                                ? { ...x, kind: e.target.value as RuleKind }
                                : x,
                            ),
                          )
                        }
                      >
                        {Object.entries(ruleKinds).map(([v, n]) => (
                          <option value={v} key={v}>
                            {n}
                          </option>
                        ))}
                      </SettingsSelect>
                    </Field>
                    <Field label="基准日期">
                      <SettingsSelect
                        value={r.anchor || ""}
                        onChange={(e) =>
                          setRules(
                            rules.map((x, j) =>
                              j === i
                                ? {
                                    ...x,
                                    anchor: (e.target.value || null) as never,
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        <option value="">需人工判断</option>
                        <option value="open">开户日</option>
                        <option value="close">关户日</option>
                        <option value="bonus">奖励到账日</option>
                      </SettingsSelect>
                    </Field>
                    <NumberField
                      label="限制月数"
                      value={r.months}
                      min={1}
                      onChange={(v) =>
                        setRules(
                          rules.map((x, j) =>
                            j === i ? { ...x, months: v } : x,
                          ),
                        )
                      }
                    />
                    <Field label="人工核验">
                      <SettingsSelect
                        value={r.manualResult}
                        onChange={(e) =>
                          setRules(
                            rules.map((x, j) =>
                              j === i
                                ? {
                                    ...x,
                                    manualResult: e.target.value as never,
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        <option value="unknown">尚未核验</option>
                        <option value="met">已核验满足</option>
                        <option value="blocked">已核验不满足</option>
                      </SettingsSelect>
                    </Field>
                    <Field label="规则说明 *">
                      <input
                        value={r.description}
                        onChange={(e) =>
                          setRules(
                            rules.map((x, j) =>
                              j === i
                                ? { ...x, description: e.target.value }
                                : x,
                            ),
                          )
                        }
                      />
                    </Field>
                    <button
                      type="button"
                      className="br-danger"
                      onClick={() => setRules(rules.filter((_, j) => i !== j))}
                    >
                      <Trash2 size={15} />
                      移除规则
                    </button>
                  </div>
                </div>
              ))}
            </section>
            <section className="br-section">
              <h2>参考与备注</h2>
              <div className="br-form-grid">
                {text("sourceUrl", "活动来源链接", "https://…")}
                {text("referralUrl", "推荐链接", "自己的或他人的推荐链接 https://…")}
                {text("docUrl", "Doctor of Credit 链接", "https://…")}
                <DateField
                  label="规则核对日期"
                  value={o.docCheckedOn}
                  onChange={(v) => set("docCheckedOn", v)}
                />
                {text("repeatSourceUrl", "重复领奖来源链接", "https://…")}
                {o.closureSourceUrl && text("closureSourceUrl", "已有的关户来源链接", "https://…")}
                {text("notes", "备注", "你的记录与提醒", true)}
              </div>
              <EvidenceImages items={o.images} onChange={images=>set("images",images)}/>
            </section>
          </div>
          <aside className="br-preview">
            <section className="br-section">
              <h2>
                <Sparkles size={17} />
                实时预览
              </h2>
              <div className="br-preview-bank">
                <BankMark name={o.bankName} />
                <div>
                  <h3>{o.bankName || "银行名称"}</h3>
                  <p>{o.productName || "账户产品"}</p>
                </div>
              </div>
              <div className="br-preview-amount">
                {money(o.bonusCents, o.currency)}
              </div>
              <Badge
                tone={
                  ["ineligible", "denied"].includes(o.applicationStatus)
                    ? "red"
                    : "blue"
                }
              >
                {
                  {
                    unreviewed: "待申请",
                    ineligible: "不符合资格",
                    denied: "申请被拒",
                    opened: "已开户",
                  }[o.applicationStatus]
                }
              </Badge>
              <p className="br-hint">
                {o.expiresOn
                  ? ally ? `开户申请截止 ${o.expiresOn}` : `活动截止 ${o.expiresOn} · ${countdown(o.expiresOn)}`
                  : "填入条款后自动生成日期预览"}
              </p>
              <Progress value={0} />
              <p className="br-hint">
                {ally ? "首期月份由真实达标记录确定，开户日期仅用于试算首期资格截止日。" : o.rewardCycleCount ? `连续 ${o.rewardCycleCount} 期 · 每期工资 DD ${money(o.ddAmountCents, o.currency)} + 借记卡消费 ${money(o.cycleDebitCents ?? 0,o.currency)}` : ddRequirementLabel(o)}
                {!o.rewardCycleCount && !!o.cycleDebitCents && <> · 借记卡消费 {money(o.cycleDebitCents,o.currency)}</>}
                {!!o.cycleCreditCents && <> · 信用卡消费 {money(o.cycleCreditCents,o.currency)}</>}
              </p>
              {!!o.depositGoalCents && <p className="br-hint">合格余额 ≥ {money(o.depositGoalCents,o.currency)}{o.depositHoldBasis!=='opening' && o.depositHoldDays!=null && ` · 连续持有 ${o.depositHoldDays} 天`}</p>}
              {!!o.depositGoalCents && o.rewardMode==='separate' && <p className="br-hint">DD {money(o.ddBonusCents??null,o.currency)} + 存款 {money(o.depositBonusCents??null,o.currency)}{o.depositRequiresDd && "（需 DD 达标）"}</p>}
            </section>
            <section className="br-section">
              <h2>
                <CalendarDays size={17} />
                活动时间线
              </h2>
              <DateField
                label="试算开户日期（仅预览）"
                value={previewDate}
                onChange={(v) => setPreviewDate(v || todayISO())}
              />
              <ol className="br-timeline">
                {[
                  ["开户申请", base],
                  ...(!o.rewardCycleCount && o.ddTargetDays!=null ? [["DD 内部目标",previewOffset(base,o.ddTargetDays)]] : []),
                  [ally ? "首期资格截止（含）" : o.ddAmountCents || o.ddCount ? "DD 官方截止" : "假设在截止日达标", deadline],
                  ...(o.depositGoalCents && byRedemption ? [["优惠码实际兑用",redeemed||"待补兑用日期"]] : []),
                  ...(o.depositGoalCents && o.depositDeadlineDays!=null ? [["首次存足截止",fundingDeadline || (byRedemption&&!redeemed?"待补兑用日期":null)]] : []),
                  ...(ally || o.rewardMode==='separate'?[]:[[`${schedule.dateLabel} · ${schedule.anchorLabel} · ${payoutTermLabel(o)}`, payout]]),
                  ["达到最低持有期", safe],
                  ["再次可申请", repeat],
                ].map(([n, d]) => (
                  <li key={n}>
                    <i />
                    <strong>{n}</strong>
                    <span>{d || "待补充规则"}</span>
                  </li>
                ))}
              </ol>
              <p className="br-hint">
                仅按输入规则试算。未实际关户/到账的冷却日期不代表已取得申请资格。
              </p>
            </section>
          </aside>
        </div></>}
      </div>
    </form>
  );
}
