import React, { useId, useState } from 'react';
import { ChevronDown, ArrowRight, RotateCcw, Coffee } from 'lucide-react';
import {
  simulateLife,
  timePrice,
  type simulateTomorrow,
  type LifeTime as Report,
} from '../services/lifeTime';
import { normalizeUnsignedDecimalInput } from '../services/ub-ledger/numericInput';
import { usd } from '../services/ub-ledger/view';
import { Button, Field } from './ub/UI';
const money = (value: number | null) => (value == null || !Number.isFinite(value) ? '未知' : usd(value));
export function duration(minutes: number | null) {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return '无法折算';
  const rounded = Math.round(minutes),
    hours = Math.floor(rounded / 60),
    rest = rounded % 60;
  if (!rounded && minutes > 0) return '不到 1 分钟';
  return hours ? hours + ' 小时' + (rest ? ' ' + rest + ' 分钟' : '') : rest + ' 分钟';
}

function Fold({
  label,
  hint,
  children,
  icon,
}: {
  label: string;
  hint: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section className="life-section">
      <h3>
        <button
          type="button"
          className="life-fold"
          aria-expanded={open}
          aria-controls={id}
          aria-label={label}
          aria-describedby={id + '-hint'}
          onClick={() => setOpen(!open)}
        >
          <span>
            {icon}
            {label}
          </span>
          <small id={id + '-hint'}>{hint}</small>
          <ChevronDown size={16} aria-hidden />
        </button>
      </h3>
      <div id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}

const priceTime = (amount: number | null, value: number | null) =>
  amount != null && amount > 0 && value === 0 ? '不到 1 分钟' : duration(value);

export function PriceCalculator({ hourly }: { hourly: number | null }) {
  const [price, setPrice] = useState('');
  const parsed = decimal(price);
  const quote = parsed == null ? null : timePrice(parsed, hourly);
  const id = useId();
  return (
    <section className="life-tools-panel">
      <label htmlFor={id}>金额（美元）</label>
      <div className="life-price">
        <div className="life-currency">
          <span aria-hidden>US$</span>
          <input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="输入金额"
            aria-label="试算价格（美元）"
            value={price}
            aria-invalid={!!price && parsed === null}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
        <ArrowRight size={16} aria-hidden />
        <output htmlFor={id} data-valid={parsed != null}>
          {!price
            ? '按当前净时薪折算'
            : parsed === null
              ? '请填写最多两位小数的非负金额'
              : quote == null
                ? '无法折算'
                : '约需工作 ' + priceTime(parsed, quote)}
        </output>
      </div>
    </section>
  );
}

export function decimal(raw: string, maxDecimalPlaces = 2) {
  const value = normalizeUnsignedDecimalInput(raw.trim(), { maxDecimalPlaces, maxIntegerDigits: 9 });
  return !value || !/\d/.test(raw) ? null : Number(value);
}
const textOf = (value: number | null) =>
  value != null && Number.isFinite(value) && value >= 0 ? String(Math.round(value * 100) / 100) : '';

function initial(data: Report, weeklyDays: number | null, dailyHours: number | null) {
  return {
    daysPerWeek: weeklyDays == null ? '' : String(Math.round(weeklyDays * 10) / 10),
    hoursPerDay: textOf(dailyHours),
    hourly: data.hourly && data.hourly > 0 ? textOf(data.hourly) : '',
    monthlyExpenses: data.living == null ? '' : textOf((data.living * 30) / data.days),
    savingsGoal: '',
    available: '',
  };
}
type Inputs = ReturnType<typeof initial>;
type Values = Partial<Inputs>;

function Simulator({ data, edits, update }: { data: Report; edits: Values; update: (v: Values) => void }) {
  const weekHint = useId();
  // Rounded prefills are labels. Only an explicit edit replaces the underlying historical ratio.
  const weeklyDays = data.workDays && data.days ? (data.workDays * 7) / data.days : null;
  const dailyHours = data.workDays && data.workMinutes ? data.workMinutes / 60 / data.workDays : null;
  const values = { ...initial(data, weeklyDays, dailyHours), ...edits };
  const input = (key: keyof Inputs, label: string, max?: number, optional = false) => {
    const weekly = key === 'daysPerWeek';
    const value = values[key],
      numeric = decimal(value, weekly ? 1 : 2);
    const approximate =
      weekly && edits.daysPerWeek === undefined && weeklyDays !== null && weeklyDays !== numeric;
    const display = approximate ? '约 ' + value + ' 天' : value;
    const invalid = value !== '' && (numeric == null || (max !== undefined && numeric > max));
    const editor = (
      <input
        value={value}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={invalid}
        aria-label={label}
        aria-describedby={approximate ? weekHint : undefined}
        placeholder={optional ? '选填' : '请填写'}
        onChange={(e) => update({ ...edits, [key]: e.target.value })}
      />
    );
    return (
      <div className="life-input">
        <Field label={label}>
          {weekly ? (
            <span className="life-week" data-approximate={approximate}>
              {approximate && <span aria-hidden="true">约</span>}
              {editor}
              <span aria-hidden="true">天</span>
            </span>
          ) : (
            editor
          )}
        </Field>
        {approximate && (
          <span id={weekHint} className="sr-only">
            {display}，按未舍入的历史比例计算
          </span>
        )}
        {max !== undefined && (
          <input
            type="range"
            step={weekly ? '0.1' : '0.01'}
            max={max}
            min="0"
            aria-label={'调整' + label}
            aria-valuetext={
              invalid ? '请检查输入' : numeric === null ? '未填写' : approximate ? display : undefined
            }
            value={invalid ? 0 : (numeric ?? 0)}
            onChange={(e) => update({ ...edits, [key]: e.target.value })}
          />
        )}
      </div>
    );
  };
  const daysPerWeek = edits.daysPerWeek === undefined ? weeklyDays : decimal(values.daysPerWeek, 1),
    hoursPerDay = edits.hoursPerDay === undefined ? dailyHours : decimal(values.hoursPerDay),
    hourly = decimal(values.hourly);
  const monthlyExpenses = decimal(values.monthlyExpenses),
    available = decimal(values.available),
    savingsGoal = decimal(values.savingsGoal);
  const invalidExtras =
    (!!values.available && available === null) || (!!values.savingsGoal && savingsGoal === null);
  const projection =
    daysPerWeek != null && hoursPerDay != null && hourly != null && monthlyExpenses != null && !invalidExtras
      ? simulateLife({
          daysPerWeek,
          hoursPerDay,
          hourly,
          monthlyExpenses,
          savingsGoal: savingsGoal ?? 0,
          available,
        })
      : null;

  const missingHint =
    daysPerWeek == null || daysPerWeek > 7 || hoursPerDay == null || hoursPerDay > 24
      ? '请填写每周工作天数（0–7，最多一位小数）和每天工时（0–24）。'
      : invalidExtras
        ? '请检查「储蓄目标与停工预算」中的金额。'
        : '请填写净时薪和每月生活费。';
  return (
    <div className="life-simulator">
      <section className="life-budget-result">
        <div className="life-heading">
          <h3>
            <Coffee size={18} aria-hidden />
            如果明天休息
          </h3>
          <span>按当前假设模拟一个典型月 · 额外休息一天</span>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <dl className="life-metrics">
            <div>
              <dt>预计腾出时间</dt>
              <dd>{projection ? duration(projection.dayOffMinutes) : '—'}</dd>
              <dd className="life-detail">
                {projection && projection.monthlyHours === 0 ? '基准情景未安排工作' : '按一天工时估算'}
              </dd>
            </div>
            <div>
              <dt>预计少赚净收入</dt>
              <dd>{projection ? money(projection.dayOffCost) : '—'}</dd>
              <dd className="life-detail">税前 · 已扣工作成本</dd>
            </div>
            <div>
              <dt>月均情景结余</dt>
              <dd data-negative={projection ? projection.balanceWithDayOff < 0 : undefined}>
                {projection ? money(projection.balanceWithDayOff) : '—'}
              </dd>
              <dd className="life-detail">
                {!projection
                  ? '待补充假设'
                  : projection.dayOffCost === 0
                    ? '与基准情景持平'
                    : '比基准情景少 ' + money(projection.dayOffCost)}
              </dd>
            </div>
          </dl>
          {!projection && <p className="life-open">{missingHint}仅支持非负数，最多两位小数。</p>}
        </div>
        <div className="life-baseline">
          <h3>基准情景</h3>
          {projection && (
            <dl className="life-comparison">
              <div>
                <dt>基准月工时</dt>
                <dd>{duration(projection.monthlyHours * 60)}</dd>
              </div>
              <div>
                <dt>基准月净收入</dt>
                <dd>{money(projection.monthlyNet)}</dd>
              </div>
              <div>
                <dt>基准月结余</dt>
                <dd>{money(projection.monthlyBalance)}</dd>
              </div>
            </dl>
          )}
          <p className="life-hint">每月工时按每周工时 × 52 ÷ 12 估算。生活费按近期日均支出折算 30 天。</p>
        </div>
      </section>
      <section className="life-budget-settings">
        <div className="life-heading">
          <h3>试算假设</h3>
          <Button disabled={!Object.keys(edits).length} onClick={() => update({})}>
            <RotateCcw size={14} aria-hidden />
            重置预算
          </Button>
        </div>
        <p className="life-hint">按近 {data.days} 天记录预填 · 仅本次试算，不改账或排班</p>
        <div className="life-inputs">
          {input('daysPerWeek', '每周工作天数', 7)}
          {input('hoursPerDay', '预算每天工时（小时）', 24)}
          {input('hourly', '净时薪（美元）')}
          {input('monthlyExpenses', '每月生活费（美元）')}
        </div>
        <Fold
          label="储蓄目标与停工预算"
          hint={
            invalidExtras
              ? '请检查金额'
              : available == null
                ? '选填 · 仅按手填资金计算'
                : '可动用 ' + money(available)
          }
        >
          <div className="life-inputs">
            {input('savingsGoal', '每月储蓄目标（美元）', undefined, true)}
            {input('available', '可动用资金（美元）', undefined, true)}
          </div>
          <p className="life-hint">可动用资金请填写能用于生活的现金或存款，不计入信用额度。</p>
          <dl className="life-comparison">
            <div>
              <dt>达到储蓄目标需工作</dt>
              <dd>
                {savingsGoal == null
                  ? '待填储蓄目标'
                  : projection?.requiredHours == null
                    ? '无法估算'
                    : duration(Math.ceil(projection.requiredHours * 60))}
              </dd>
            </div>
            <div>
              <dt>完全停工可维持</dt>
              <dd>
                {available == null
                  ? '待填可动用资金'
                  : projection?.runwayMonths == null
                    ? '无法估算'
                    : projection.runwayMonths + ' 个月'}
              </dd>
            </div>
          </dl>
        </Fold>
      </section>
    </div>
  );
}

export type Draft = { hours?: string; income?: string };
type Projection = ReturnType<typeof simulateTomorrow>;
export function ScenarioInputs({
  data,
  base,
  result,
  draft,
  update,
}: {
  data: Report;
  base: Projection;
  result: Projection;
  draft: Draft;
  update: (v: Draft) => void;
}) {
  const [budget, setBudget] = useState<Values>({});
  const invalidHours = draft.hours !== undefined && result.dayMinutes == null;
  const invalidIncome = draft.income !== undefined && result.dailyIncome == null;
  const field = (key: keyof Draft, label: string, initial: number | null, invalid: boolean) => (
    <Field label={label}>
      <input
        aria-label={label}
        type="text"
        inputMode="decimal"
        value={draft[key] ?? textOf(initial)}
        autoComplete="off"
        placeholder="无记录，可手填"
        aria-invalid={invalid}
        onChange={(e) => update({ ...draft, [key]: e.target.value })}
      />
    </Field>
  );
  return (
    <section className="life-tools-panel">
      <div className="life-heading">
        <p className="life-hint">近 {data.days} 天 · 按工作日平均工时和收入估算，未扣工作成本。仅供试算。</p>
        <Button disabled={!Object.keys(draft).length} onClick={() => update({})}>
          <RotateCcw size={15} aria-hidden />
          重置
        </Button>
      </div>
      <div className="life-inputs">
        {field(
          'hours',
          '每天工时（小时）',
          base.dayMinutes == null ? null : base.dayMinutes / 60,
          invalidHours,
        )}
        {field('income', '日均工资（美元）', base.dailyIncome, invalidIncome)}
      </div>
      <div role="status" className="life-trial">
        {invalidHours && <p>工时须大于 0 且不超过 24 小时，最多两位小数。</p>}
        {invalidIncome && <p>请输入非负金额，最多两位小数。</p>}
        <p>自由时间变化　{result.dayMinutes ? '± ' + duration(result.dayMinutes) : '—'}</p>
        <p>
          本月预计收入　休息 {money(result.restMonth)} · 工作 {money(result.workMonth)}
        </p>
      </div>
      <Fold label="每周排班与储蓄试算" hint="独立预算 · 按净时薪">
        <Simulator data={data} edits={budget} update={setBudget} />
      </Fold>
    </section>
  );
}
