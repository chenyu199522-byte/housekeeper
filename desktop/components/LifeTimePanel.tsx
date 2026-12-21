import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BriefcaseBusiness,
  Calculator,
  Car,
  Clock3,
  Coffee,
  HeartPulse,
  House,
  ReceiptText,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Utensils,
  Wallet,
} from 'lucide-react';
import type { User } from '../types';
import { useAIContext } from '../services/aiContext';
import { getDefaultFinanceCategories } from '../services/financeCategories';
import { localDateKey } from '../services/localDate';
import {
  averageWorkMinutes,
  readLifeTime,
  readLifePeriod,
  simulateTomorrow,
  splitWorkTime,
  type LifeTime,
} from '../services/lifeTime';
import { Button, Modal } from './ub/UI';
import { PriceCalculator, ScenarioInputs, type Draft, decimal, duration } from './LifeTools';
import './life-time.css';

type Props = {
  user: User;
  days: 30 | 90;
  period?: { start: string; end: string };
  revision?: number;
  today?: string;
};
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const compact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const money = (n: number | null) => (n == null ? '—' : usd.format(n));
const estimate = (n: number | null) => (n == null ? '—' : compact.format(n));
function Minutes({ value }: { value: number | null }) {
  if (value == null) return <>—</>;
  return (
    <>
      {duration(value)
        .split(/(小时|分钟)/)
        .map((word, i) => (i % 2 ? <span key={i}>{word}</span> : word))}
    </>
  );
}

function Summary({ data, day, finance }: { data: LifeTime; day: number | null; finance: boolean }) {
  const minutes = data.livingMinutes;
  const days = minutes == null || !day ? null : Math.round(minutes / day);
  return (
    <section className="plain life-summary">
      <p className="question">
        {finance ? (
          <span>
            {data.start} 至 {data.end}
          </span>
        ) : (
          '近 ' + data.days + ' 天'
        )}
        消费 <b>{money(data.living)}</b>
        {data.living != null ? '，工作多久能赚回来？' : null}
      </p>
      <div className="answer">
        {days == null ? (
          <b>—</b>
        ) : days === 0 && !!minutes ? (
          <Minutes value={minutes} />
        ) : (
          <>
            约 <b>{days}</b> 个工作日
          </>
        )}
      </div>
      <div className="basis">
        {days == null ? (
          '暂无足够记录进行换算'
        ) : (
          <>
            {days !== 0 || !minutes ? '合计 ' + duration(minutes) : '不足一个工作日'}
            <i className="bullet" />
            平均每个工作日 {duration(day)}
          </>
        )}
      </div>
    </section>
  );
}

function timeDistribution(t: LifeTime['time']) {
  const parts = [
    ['出门到家', t.workMinutes, '--hk-positive'],
    ['在家清醒', t.homeMinutes, '--hk-blue'],
    ['睡眠', t.sleepMinutes, '--hk-gold'],
  ] as const;
  return { parts, known: parts.reduce((n, [, m]) => n + m, 0) };
}
function Distribution({ time: t }: { time: LifeTime['time'] }) {
  const { parts, known } = timeDistribution(t);
  const tip =
    '按已记录时长计算，出门到家含通勤。' + (t.unknownMinutes ? '未记录 ' + duration(t.unknownMinutes) : '');
  return (
    <section className="portion frost life-distribution" aria-label="时间分配">
      <header>
        <h3>
          <Clock3 size={19} aria-hidden />
          时间分配
        </h3>
        {known > 0 && (
          <small title={tip}>
            已记录 {duration(known)}
            <span className="sr-only">{tip}</span>
          </small>
        )}
      </header>
      {known > 0 ? (
        <>
          <div className="life-track" aria-hidden>
            {parts.map(
              ([label, m, color]) =>
                m > 0 && <i key={label} style={{ flexGrow: m, backgroundColor: 'var(' + color + ')' }} />,
            )}
          </div>
          <dl className="splits">
            {parts.map(([label, m]) => (
              <div key={label}>
                <dt>
                  <i />
                  {label}
                  <small>{((100 * m) / known).toFixed(1)}%</small>
                </dt>
                <dd>
                  <Minutes value={m === 0 && t.unknownMinutes > 0 ? null : m} />
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="life-empty">暂无已结束的作息时段</p>
      )}
    </section>
  );
}

function CategoryIcon({ name }: { name: string }) {
  const [Glyph, tone] = /食品|杂货|超市/.test(name)
    ? ([ShoppingCart, 'cart'] as const)
    : /餐|饮|咖啡/.test(name)
      ? ([Utensils, 'cart'] as const)
      : /医疗|健康|药/.test(name)
        ? ([HeartPulse, 'heart'] as const)
        : /购物|衣/.test(name)
          ? ([ShoppingBag, 'bag'] as const)
          : /车|交通|运输|油费/.test(name)
            ? ([Car, 'car'] as const)
            : /租|家居|住房/.test(name)
              ? ([House, 'bag'] as const)
              : ([ReceiptText, 'car'] as const);
  return (
    <span aria-hidden className={'tile ' + tone}>
      <Glyph size={17} />
    </span>
  );
}
function Digits({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\d+)/).map((word, i) =>
        i % 2 ? (
          <span key={i} className="expense-number">
            {word}
          </span>
        ) : (
          word
        ),
      )}
    </>
  );
}
function WorkTime({ minutes, day, amount }: { minutes: number | null; day: number | null; amount: number }) {
  const parts = splitWorkTime(minutes, day);
  if (!parts) return <>—</>;
  if (minutes === 0 && amount > 0)
    return (
      <>
        不到 <Digits text="1" /> 分
      </>
    );
  return (
    <>
      {[parts.days, parts.hours, parts.minutes].map((v, i) => (
        <React.Fragment key={i}>
          {i > 0 ? ' ' : null}
          <Digits text={String(v)} /> <span>{['天', '时', '分'][i]}</span>
        </React.Fragment>
      ))}
    </>
  );
}
function Spend({ data, day, open }: { data: LifeTime; day: number | null; open: () => void }) {
  return (
    <section className="spend frost">
      <header>
        <h3>
          <Wallet size={19} aria-hidden />
          消费分类<small>税前净时薪 {money(data.hourly)}</small>
        </h3>
        <button type="button" className="soft-btn" disabled={!data.hourly || data.hourly <= 0} onClick={open}>
          <Calculator size={15} aria-hidden />
          价格试算
        </button>
      </header>
      {data.categories.length ? (
        <table aria-label="消费分类" className="life-table">
          <thead>
            <tr>
              <th scope="col">类别</th>
              <th scope="col">花了多少</th>
              <th scope="col">要工作多久</th>
            </tr>
          </thead>
          <tbody>
            {data.categories.map((row, i) => (
              <tr key={row.category + i}>
                <th scope="row">
                  <div>
                    <CategoryIcon name={row.category} />
                    {row.category}
                  </div>
                </th>
                <td>
                  <Digits text={money(row.amount)} />
                </td>
                <td>
                  <WorkTime minutes={row.minutes} day={day} amount={row.amount} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="life-empty">这段时间暂无已入账的个人支出。</p>
      )}
    </section>
  );
}

type Projection = ReturnType<typeof simulateTomorrow>;
// Build the editable assistant preview from the same reports and scenario shown on screen.
// Never pass transactions, notes, arbitrary category labels or the raw input strings.
function LifeContext({
  user, data, sample, result, draft, revision, today = localDateKey(), period,
}: Pick<Props, 'user' | 'revision' | 'today' | 'period'> & {
  data: LifeTime; sample: LifeTime; result: Projection; draft: Draft;
}) {
  const { time } = data;
  const { known, parts } = timeDistribution(time);
  const safeLabels = new Set([
    ...getDefaultFinanceCategories(user.language || 'zh').map(c => c.label),
    '餐饮', '购物', '医疗', '交通', '房租', '住房', '日用品',
  ]);
  const amount = (n: number | null) => n == null ? '未知' : money(n);
  const work = (minutes: number | null, cost: number | null) =>
    minutes == null ? '未知' : !minutes && cost ? '不到 1 分钟' : duration(minutes);
  const avg = averageWorkMinutes(data);
  const periodLabel = period ? '财务期间' : '近 ' + data.days + ' 天';
  const { dayMinutes, dailyIncome, restMonth, workMonth, restDays, monthDays } = result;
  const free = (sign: string) => dayMinutes == null ? '未知' : sign + duration(dayMinutes);
  const lines = [
    `时间与生活 · ${periodLabel} · ${data.start} 至 ${data.end} · 美元`,
    `工作收入 ${amount(data.gross)}，成本 ${amount(data.cost)}，税前净收入 ${amount(data.net)}，净时薪 ${amount(data.hourly)}`,
    `已记录工时 ${data.workMinutes ? duration(data.workMinutes) : '未知'}${data.workTimeIncomplete ? '（不完整）' : ''}，平均每工作日 ${avg == null ? '未知' : duration(avg)}`,
    `已入账个人消费 ${amount(data.living)}，折合工时 ${work(data.livingMinutes, data.living)}`,
  ];
  if (data.categories.length) {
    const rows = data.categories.slice(0, 12);
    lines.push('消费分类' + (data.living == null ? '（仅部分金额可核实）' : '') +
      (rows.length < data.categories.length ? `（前 ${rows.length} 类，共 ${data.categories.length} 类）` : ''));
    rows.forEach(({ category, amount: cost, minutes }, i) => {
      const label = safeLabels.has(category) ? category : '分类 ' + (i + 1);
      lines.push(`${label} ${amount(cost)}，折合工时 ${work(minutes, cost)}`);
    });
  }
  lines.push('时间分配 · ' + (known ? '已记录 ' + duration(known) + '（占比按已记录时长计算，出门到家含通勤）' : '暂无已结束的作息时段'));
  if (known) lines.push(parts.map(([label, minutes]) =>
    !minutes && time.unknownMinutes ? label + ' 未知'
      : `${label} ${duration(minutes)}（${(100 * minutes / known).toFixed(1)}%）`
  ).join('，'));
  if (time.unknownMinutes) lines.push('未记录 ' + duration(time.unknownMinutes));
  if (time.open) lines.push('有未结束的作息时段，未闭合部分按未知处理。');
  lines.push(
    `生活模拟 · ${today} · 近 ${sample.days} 天样本（${sample.start} 至 ${sample.end}），收入未扣工作成本`,
    `每天工时${draft.hours === undefined ? '（历史均值）' : '（手动试算）'}${dayMinutes == null ? '未知' : duration(dayMinutes)}，日均工资${draft.income === undefined ? '（历史均值）' : '（手动试算）'}${amount(dailyIncome)}`,
    `明日休息，自由时间 ${free('+')}，明日预计收入 ${amount(dailyIncome == null ? null : 0)}，本月预计收入 ${amount(restMonth)}（按 ${restDays} 天）`,
    `明日工作，自由时间 ${free('−')}，明日预计收入 ${amount(dailyIncome)}，本月预计收入 ${amount(workMonth)}（按 ${monthDays} 天）`,
  );
  useAIContext({
    id: user.id,
    key: ['work', 'platform', 'cost', data.start, data.end, sample.days, today].join(':'),
    revision,
    label: '平台接单 · 时间与生活 · ' + periodLabel,
    text: lines.join('\n'),
  });
  return null;
}

function Forecast({
  result: r,
  days,
  manual,
  fromFinance,
  open,
}: {
  result: Projection;
  days: number;
  manual: boolean;
  fromFinance: boolean;
  open: () => void;
}) {
  const changes = r.restDays !== r.monthDays && r.dailyIncome != null && r.dailyIncome > 0;
  const summary =
    r.restDays === r.monthDays
      ? '明天已是下月，本月按 ' + r.monthDays + ' 天估算。'
      : '按日均收入 × 本月 ' + r.monthDays + ' 天估算，明日休息按 ' + r.restDays + ' 天计。';
  return (
    <section className="forecast frost life-projection">
      <header>
        <h3>
          <ArrowLeftRight size={20} aria-hidden />
          生活模拟
        </h3>
        <button type="button" className="soft-btn" onClick={open}>
          <SlidersHorizontal size={15} aria-hidden />
          调整假设
        </button>
      </header>
      <div className="swap" role="table" aria-label="明日安排对比">
        <div className="heads" role="row">
          <span role="columnheader" aria-label="对比项目" />
          <span role="columnheader">
            <Coffee size={19} aria-hidden />
            明日休息
          </span>
          <span role="columnheader">
            <BriefcaseBusiness size={17} aria-hidden />
            明日工作
          </span>
        </div>
        <div className="primary free" role="row">
          <span role="rowheader">自由时间</span>
          <b role="cell" className={r.dayMinutes ? 'up' : ''}>
            {r.dayMinutes ? '+' : ''}
            <Minutes value={r.dayMinutes} />
          </b>
          <b role="cell" className={r.dayMinutes ? 'down' : ''}>
            {r.dayMinutes ? '−' : ''}
            <Minutes value={r.dayMinutes} />
          </b>
        </div>
        <div className="daily" role="row">
          <span role="rowheader">明日预计收入</span>
          <b role="cell" className={r.dailyIncome == null ? '' : 'down'}>
            {r.dailyIncome == null ? '—' : '$0'}
          </b>
          <b role="cell" className={r.dailyIncome != null ? 'up' : ''}>
            {estimate(r.dailyIncome)}
          </b>
        </div>
        <div className="primary month" role="row">
          <span role="rowheader">本月预计收入</span>
          <b role="cell" className={changes ? 'down' : ''}>
            {changes && <ArrowDown size={21} aria-hidden />}
            {estimate(r.restMonth)}
          </b>
          <b role="cell" className={changes ? 'up' : ''}>
            {changes && <ArrowUp size={21} aria-hidden />}
            {estimate(r.workMonth)}
          </b>
        </div>
      </div>
      <div className="standard">
        {manual ? '手动试算 · ' : fromFinance ? '近 ' + days + ' 天样本 · ' : ''}
        {r.dailyIncome == null ? '缺少日均收入，可手动调整假设。' : summary}
      </div>
    </section>
  );
}

export default function LifeTimePanel(props: Props) {
  return <Panel key={props.user.id} {...props} />;
}

function Unavailable({ user, days, period, revision }: Props) {
  const range = period ? '财务期间' : '近 ' + days + ' 天';
  useAIContext({
    id: user.id,
    key: ['work', 'platform', 'cost', 'error', days, period?.start, period?.end].join(':'),
    revision,
    label: '平台接单 · 时间与生活 · ' + range + ' · 读取失败',
    text: '',
  });
  return null;
}

function Panel({ user, days, period, revision, today }: Props & { key?: string }) {
  const [dialog, setDialog] = useState<'price' | 'adjust' | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [attempt, retry] = useState(0);
  const reports = useMemo(() => {
    try {
      const sample = readLifeTime(user, days);
      const data = period ? readLifePeriod(user, period.start, period.end) : sample;
      return { data, sample };
    } catch {
      return null;
    }
  }, [user, days, period?.start, period?.end, revision, today, attempt]);
  if (!reports)
    return (
      <div role="alert">
        <Unavailable user={user} days={days} period={period} revision={revision} />
        暂时无法读取本机记录。<Button onClick={() => retry((n) => n + 1)}>重试</Button>
      </div>
    );
  const { data, sample } = reports;
  const day = averageWorkMinutes(data);
  const hours = draft.hours == null ? undefined : decimal(draft.hours);
  const result = simulateTomorrow(sample, today, {
    dayMinutes: hours == null ? hours : Math.round(hours * 60),
    dailyIncome: draft.income == null ? undefined : decimal(draft.income),
  });
  const close = () => setDialog(null);
  return (
    <div className="life-time-panel" data-view="cost">
      <LifeContext user={user} data={data} sample={sample} result={result} period={period}
        draft={draft} revision={revision} today={today} />
      {!!data.warnings.length && (
        <div className="life-warnings" role="status">
          {data.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}
      <div className="unified life-analysis">
        <Summary data={data} day={day} finance={!!period} />
        <Distribution time={data.time} />
        <Spend data={data} day={day} open={() => setDialog('price')} />
        <Forecast
          result={result}
          days={days}
          fromFinance={!!period}
          manual={!!Object.keys(draft).length}
          open={() => setDialog('adjust')}
        />
      </div>
      {dialog === 'price' && (
        <Modal title="价格试算" onClose={close}>
          <PriceCalculator hourly={data.hourly} />
        </Modal>
      )}
      {dialog === 'adjust' && (
        <Modal title="调整假设" onClose={close}>
          <ScenarioInputs
            data={sample}
            base={simulateTomorrow(sample, today)}
            result={result}
            draft={draft}
            update={setDraft}
          />
        </Modal>
      )}
    </div>
  );
}
