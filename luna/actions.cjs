'use strict';

// Translate short commands only. Validation, identity, preview, commit and
// duplicate detection stay in the shared desktop assistant entry bridge.
const { createHash } = require('node:crypto');

const actions = {
  task: '任务 便签 todo', 'task-set': '任务状态', reminder: '提醒',
  event: '日程 schedule', reschedule: '改期', habit: '习惯', checkin: '打卡 更正打卡',
  journal: '日记 diary', 'journal-append': '补记', book: '图书', archive: '档案',
  transfer: '转账 还款', payroll: '工作模式 薪资模式', shift: '班次', business: '经营 个体经营', 'payroll-link': '关联工资',
  statement: '本期账单', 'payment-day': '每月还款日',
  account: '账户', category: '分类', expense: '支出 消费', income: '收入', json: '动作',
};

function choice(raw, options, option) {
  for (const [name, aliases] of Object.entries(options)) {
    if ([name, ...aliases.split(' ')].includes(raw.toLowerCase())) return name;
  }
  throw Error(option + ' 无效 / expected one of: ' + Object.keys(options).join(', '));
}

function argumentsOf(args) {
  const values = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!/^--[a-z][a-z-]*$/.test(key)) throw Error('参数格式 / use --key value');
    if (values.has(key)) throw Error('重复参数 / duplicate: ' + key);
    if (typeof value !== 'string' || !value.trim() || value.startsWith('--'))
      throw Error('缺少参数值 / missing value: ' + key);
    values.set(key, value);
  }
  return {
    take(name, required = false) {
      const key = '--' + name;
      const value = values.get(key);
      if (required && value === undefined) throw Error('缺少参数 / missing: ' + key);
      values.delete(key);
      return value;
    },
    done() {
      if (values.size) throw Error('未识别或不适用的参数 / unexpected: ' + [...values.keys()].join(', '));
    },
  };
}

function formatter(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    throw Error('时区无效 / invalid IANA time zone: ' + timeZone);
  }
}

function localMinute(time, fmt) {
  const p = Object.fromEntries(fmt.formatToParts(time).map(({ type, value }) => [type, value]));
  return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute;
}

// Desktop search displays the wall-time prefix, while calendar filters parse
// the instant. Preserve both, including the second occurrence of a fall-back hour.
function zonedMinute(time, fmt) {
  const local = localMinute(time, fmt);
  const minutes = (Date.parse(local + 'Z') - time) / 60000;
  const hours = Math.floor(Math.abs(minutes) / 60);
  return local + (minutes < 0 ? '-' : '+') + String(hours).padStart(2, '0') +
    ':' + String(Math.abs(minutes) % 60).padStart(2, '0');
}

function resolveDay(value, { timeZone, now = new Date() } = {}) {
  const text = value.trim().toLowerCase();
  const offsets = new Map([
    ['前天', -2], ['day before yesterday', -2], ['昨天', -1], ['yesterday', -1],
    ['今天', 0], ['今日', 0], ['today', 0], ['明天', 1], ['tomorrow', 1],
    ['后天', 2], ['day after tomorrow', 2],
  ]);
  if (offsets.has(text)) {
    const today = localMinute(now, formatter(timeZone)).slice(0, 10);
    // Advance calendar days, never 24 hours of elapsed time across a DST transition.
    const day = new Date(today + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + offsets.get(text));
    return day.toISOString().slice(0, 10);
  }
  const parts = /^([1-9]\d{3})年(\d{1,2})月(\d{1,2})日?$/.exec(text)
    || /^([1-9]\d{3})-(\d{1,2})-(\d{1,2})$/.exec(text)
    || /^([1-9]\d{3})\/(\d{1,2})\/(\d{1,2})$/.exec(text);
  if (parts) {
    const day = parts[1] + '-' + parts[2].padStart(2, '0') + '-' + parts[3].padStart(2, '0');
    const d = new Date(day + 'T00:00:00Z');
    if (Number.isFinite(+d) && d.toISOString().startsWith(day)) return day;
  }
  throw Error('日期无效 / use YYYY-MM-DD, 今天, yesterday, tomorrow: ' + value);
}

function instant(day, value, context) {
  const fmt = formatter(context.timeZone);
  const full = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(Z|[+-](?:0\d|1\d|2[0-3]):[0-5]\d)?$/i.exec(value);
  if (full && day) throw Error('日期重复 / use --date with clock times or full ISO timestamps alone');
  if (!full && !day) throw Error('缺少日期 / provide --date or full ISO timestamps');
  const date = resolveDay(day || full[1], context);
  const clock = /^(上午|下午)?(\d{1,2}):([0-5]\d)(?:\s*(am|pm))?$/i.exec(full?.[2] ?? value);
  if (!clock || (clock[1] && clock[4])) throw Error('时间格式 / use HH:mm, 下午3:30 or 3:30 PM');
  let hour = Number(clock[2]);
  if (clock[1] || clock[4]) {
    if (hour < 1 || hour > 12) throw Error('十二小时制 / expected 1–12');
    hour = hour % 12 + (clock[1] === '下午' || clock[4]?.toLowerCase() === 'pm' ? 12 : 0);
  }
  if (hour > 23) throw Error('小时无效 / expected 0–23');
  const local = date + 'T' + String(hour).padStart(2, '0') + ':' + clock[3];
  if (full?.[3]) return zonedMinute(Date.parse(local + full[3]), fmt);
  return zonedMinute(uniqueInstant(local, fmt), fmt);
}

// A wall clock minute can have zero or two valid UTC instants. Probe actual
// offsets on both sides of the day, including non-hour DST transitions.
function uniqueInstant(local, fmt) {
  const wall = Date.parse(local + 'Z');
  const candidates = new Set();
  for (const n of [-1, 0, 1]) {
    const probe = wall + n * 86400000;
    const offset = Date.parse(localMinute(probe, fmt) + 'Z') - probe;
    if (localMinute(wall - offset, fmt) === local) candidates.add(wall - offset);
  }
  if (candidates.size !== 1)
    throw Error('本地时间不存在或有歧义，请单独登记并指定偏移 / invalid or ambiguous local time: ' + local + '. Use individual events with explicit ISO offsets.');
  return [...candidates][0];
}

// The desktop recurrence format uses wall minutes without offsets. Guard the
// requested times before JS Date silently shifts a gap or chooses a fold.
function checkSeries({ start, end, frequency, count }, context) {
  const fmt = formatter(context.timeZone);
  const base = new Date(start.slice(0, 10) + 'T00:00Z');
  const span = Date.parse(end.slice(0, 10) + 'T00:00Z') - base.getTime();
  for (let i = 0; i < count; i++) {
    const date = new Date(base);
    if (frequency === 'monthly' || frequency === 'yearly') {
      date.setUTCMonth(base.getUTCMonth() + i * (frequency === 'monthly' ? 1 : 12) + 1, 0);
      date.setUTCDate(Math.min(base.getUTCDate(), date.getUTCDate()));
    } else {
      date.setUTCDate(base.getUTCDate() + i * (frequency === 'weekly' ? 7 : 1));
    }
    uniqueInstant(date.toISOString().slice(0, 10) + start.slice(10, 16), fmt);
    uniqueInstant(new Date(date.getTime() + span).toISOString().slice(0, 10) + end.slice(10, 16), fmt);
  }
}

function money(text, allowZero = false) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw Error('金额须为数字，最多两位小数 / use e.g. 12.34');
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole + fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 1e12 || (!allowZero && !cents))
    throw Error('金额超出范围 / invalid amount');
  return cents;
}

function sourceBatchId(source) {
  if (!source || source.length > 256 || /[\x00-\x1f\x7f]/.test(source)) throw Error('来源 ID 无效 / invalid --source');
  return 'luna-' + createHash('sha256').update(source).digest('hex');
}

function shiftHours(text, option, max = 1439) {
  const minutes = Number(text) * 60;
  if (!/^\d+(?:\.\d+)?$/.test(text) || minutes > max || Math.abs(minutes - Math.round(minutes)) > 1e-8)
    throw Error(option + ' 请使用可换算成整分钟的小时数 / use hours yielding whole minutes');
  return Math.round(minutes);
}

function shiftTerms(take, template, correction = false) {
  const data = {};
  const start = take('start'), end = take('end'), pause = take('break'), factor = take('factor');
  const scheduled = !template && take('scheduled');
  const regular = !template && take('hours'), net = !template && take('net-hours');
  if (regular || net) {
    if (regular && net || scheduled || start || end || pause)
      throw Error('请只选正常工时、总净工时、起止时刻或模板其中一种 / specify one shift format');
    if (regular) data.regularHours = shiftHours(regular, '--hours') / 60;
    else data.netHours = shiftHours(net, '--net-hours') / 60;
  } else if (scheduled) {
    if (scheduled !== 'true' || start || end || pause)
      throw Error('按模板报工只用 --scheduled，时间有变请提供实际起止和休息 / use a template or actual times');
    data.useSchedule = true;
  } else if (start || end || (!correction && (!template || pause))) {
    if (!start || !end) throw Error('请提供上下班时间 / specify --start and --end');
    Object.assign(data, { start, end });
  }
  if (pause !== undefined) {
    if (!/^(?:0|[1-9]\d{0,3})$/.test(pause)) throw Error('休息时间须为分钟数 / invalid break in minutes');
    data.breakMinutes = Number(pause);
  }
  const result = template && start ? { schedule: data } : data;
  if (factor !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(factor) || !Number.isFinite(Number(factor)))
      throw Error('请提供加班倍率 / invalid --factor');
    result.overtimeMultiplier = Number(factor);
  }
  if (template) {
    const normal = take('normal-hours');
    if (normal !== undefined) result.normalMinutes = shiftHours(normal, '--normal-hours');
    const mode = take('overtime-mode'), weekly = take('weekly-hours'), startDay = take('week-start');
    if (mode !== undefined) result.overtimeMode = choice(mode, {
      shift:'单班 每班',daily:'每日 按天 按日',weekly:'每周 按周',manual:'手工 手动'
    }, '--overtime-mode');
    if (weekly !== undefined) result.weeklyMinutes = shiftHours(weekly, '--weekly-hours',10080);
    if (startDay !== undefined) result.weekStart = Number(choice(startDay, {
      0:'sunday sun 周日',1:'monday mon 周一',2:'tuesday tue 周二',3:'wednesday wed 周三',
      4:'thursday thu 周四',5:'friday fri 周五',6:'saturday sat 周六',
    }, '--week-start'));
  } else {
    const overtime = take('overtime');
    if (overtime === 'auto' || overtime === '自动') result.autoOvertime = true;
    else if (overtime !== undefined) result.overtimeHours = shiftHours(overtime, '--overtime') / 60;
  }
  return result;
}

function actionArgs(argv, action) {
  const args = argv.slice(1);
  if (action === 'shift' || action === 'payroll') {
    const i = args.indexOf(action === 'shift' ? '--scheduled' : '--reset-terms');
    if (i >= 0 && (i + 1 === args.length || args[i + 1].startsWith('--'))) args.splice(i + 1, 0, 'true');
  }
  return args;
}

function buildAction(argv, context = {}) {
  const action = choice(argv[0] || '', actions, 'action');
  const { take, done } = argumentsOf(actionArgs(argv, action));
  const need = name => take(name, true);
  const source = need('source').trim();
  // One opaque ID per original instruction, not per attempt or per content hash.
  const batchId = sourceBatchId(source);
  const day = () => resolveDay(need('date'), context);
  const create = (module, data) => ({ module, action: 'create', data });
  const change = (module, data, action = 'update') => ({ module, action, id: need('id'), data });
  const optional = (...names) => {
    const result = {};
    for (const key of names) {
      const value = take(key);
      if (value !== undefined) result[key] = value;
    }
    return result;
  };
  function build() {
    switch (action) {
      case 'task': return create('todos', { text: need('text'), ...optional('color') });
      case 'task-set': return change('todos', {
        isCompleted: choice(need('status'), { done: '完成', open: '未完成' }, '--status') === 'done',
      });
      case 'reminder': return create('reminders', { text: need('text'), date: day() });
      case 'event':
      case 'reschedule': {
        const date = take('date');
        const start = instant(date, need('start'), context);
        const end = instant(date, need('end'), context);
        if (Date.parse(end) <= Date.parse(start)) throw Error('结束须晚于开始 / end must follow start. Use full dates across midnight.');
        if (action === 'reschedule') return change('events', { start, end, scope: 'one' });
        const data = { title: need('title'), start, end, ...optional('location', 'description', 'type') };
        takeRepeat(data);
        return create('events', data);
      }
      case 'habit': return create('habits', { title: need('title'), ...optional('color', 'icon') });
      case 'checkin': return change('habits', {
        date: day(), status: choice(need('status'), { done: '完成', skipped: '跳过', missed: '未完成 漏打' }, '--status'),
      }, 'append');
      case 'journal': return create('journal', { date: day(), content: need('content'), ...optional('mood') });
      case 'journal-append': return change('journal', { content: need('content') }, 'append');
      case 'book': return create('books', { title: need('title'), ...optional('author', 'status', 'notes') });
      case 'archive': return create('archives', { name: need('name'), ...optional('affiliation', 'description', 'email', 'phone', 'category') });
      case 'category': return create('categories', { name: need('name') });
      case 'account': {
        const accountType = choice(need('type'), { credit: '信用卡', debit: '借记卡' }, '--type');
        const balance = need('balance');
        const unknown = ['unknown', '未知'].includes(balance);
        const data = { name: need('name'), accountType, openingDate: day(),
          openingBalanceCents: unknown ? 0 : money(balance, true) };
        if (unknown) data.openingBalanceKnown = false;
        if (accountType === 'credit') {
          const limit = take('limit');
          if (limit !== undefined) {
            data.creditLimitCents = money(limit, true);
            if (data.openingBalanceCents > data.creditLimitCents) throw Error('可用额度超过总额度 / balance exceeds credit limit');
          }
        }
        return create('accounts', data);
      }
      case 'transfer': return create('transfers', {
        fromAccountId: need('from'), toAccountId: need('to'), amountCents: money(need('amount')), date: day(), ...optional('note'),
      });
      case 'payment-day': {
        const value = need('day');
        if (!/^(?:[1-9]|[12]\d|3[01])$/.test(value)) throw Error('还款日须为 1–31 / invalid payment day');
        return change('accounts', { repaymentDay: Number(value) });
      }
      case 'statement':
        return change('accounts', { dueDate: day(), remainingDueCents: money(need('remaining'), true) });
      case 'payroll': {
        const kind = choice(need('mode'), { salary: '固定工资 月薪', hourly: '时薪', driver: '司机', business: '经营 个体经营' }, '--mode');
        const data = { kind, effectiveDate: resolveDay(need('effective'), context), ...optional('name') };
        const replaces = take('replace');
        if (replaces) data.replaces = replaces;
        if (kind !== 'driver') {
          const cycle = take('cycle', kind === 'salary');
          if (cycle) data.cycle = choice(cycle, {
            weekly: '每周', biweekly: '每两周', semimonthly: '每月两次', monthly: '每月',
          }, '--cycle');
        }
        if (kind === 'salary') {
          data.salaryCents = money(need('salary'));
          data.basis = choice(need('basis'), { monthly: '月薪', annual: '年薪' }, '--basis');
        } else if (kind === 'hourly') {
          const rate = take('rate', !replaces);
          if (rate !== undefined) data.rateCents = money(rate);
          const reset = take('reset-terms');
          if (reset) {
            if (reset !== 'true' || !replaces) throw Error('仅在替换时薪岗位时使用 --reset-terms 和 --replace');
            data.resetTerms = true;
          }
          Object.assign(data, shiftTerms(take, true));
        }
        return create('payroll', data);
      }
      case 'shift': {
        const shiftId = take('shift-id'), revision = take('revision');
        const data = { date: day(), ...shiftTerms(take, false, !!shiftId) };
        if (shiftId || revision) {
          if (!shiftId || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision)))
            throw Error('更正班次请提供 --shift-id 和 --revision / specify both shift ID and revision');
          data.shiftId = shiftId;
          data.expectedRevision = Number(revision);
        }
        return change('payroll', data, 'shift');
      }
      case 'business': {
        const data = { date: day(), ...optional('note') };
        const entryId = take('entry-id'), revision = take('revision');
        if (entryId !== undefined || revision !== undefined) {
          if (!entryId || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision)))
            throw Error('更正经营记录请提供原 --entry-id 和 --revision');
          Object.assign(data, { entryId, expectedRevision: Number(revision) });
        }
        const gross = take('gross', !entryId);
        if (gross !== undefined) data.grossCents = money(gross, true);
        const cost = take('cost');
        if (cost !== undefined) data.costCents = money(cost, true);
        return change('payroll', data, 'business');
      }
      case 'payroll-link': {
        const splits = take('splits');
        return change('payroll', {
          date: day(), transactionId: need('transaction'), expectedAmountCents: money(need('amount')),
          ...(splits === undefined ? {} : { splits: JSON.parse(splits) }),
        }, 'link');
      }
      case 'expense':
      case 'income': {
        const data = { type: action, date: day(), description: need('description'), category: need('category'),
          amount: money(need('amount')) / 100 };
        const card = action === 'expense' && take('card');
        if (card) data.walletCardId = card;
        else data.assetAccountId = need('account');
        return create('transactions', data);
      }
      case 'json': {
        const raw = need('operations');
        let operations;
        try { operations = JSON.parse(raw); }
        catch { throw Error('动作 JSON 无效 / malformed --operations JSON'); }
        if (!Array.isArray(operations) || !operations.length || operations.length > 200)
          throw Error('动作条数 / expected 1–200 operations');
        return operations;
      }
    }
  }
  function takeRepeat(data) {
    const repeat = take('repeat');
    if (repeat === undefined) return;
    data.frequency = choice(repeat, { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' }, '--repeat');
    const count = need('count');
    if (!/^[1-9]\d{0,2}$/.test(count) || Number(count) > 366) throw Error('重复次数 / --count must be 1–366');
    data.count = Number(count);
    checkSeries(data, context);
  }
  const result = build();
  done();
  return { version: 1, batchId, operations: Array.isArray(result) ? result : [result] };
}

// A replay must keep its original version and workday even when another
// hourly job has been added since, or the caller's local date has changed.
async function resolveShift(rt, args, get, remove, context) {
  const job = get('job'), id = get('id'), when = get('date');
  if (job && id) throw Error('请指定 --job 或 --id 其中之一 / specify only one job selector');
  if (get('shift-id') && (!when || !id))
    throw Error('更正请指定原工作版本和开班日 / corrections require --id and --date');
  if (when && id) return;
  const batchId = sourceBatchId(get('source')?.trim());
  let prior;
  try {
    const target = (await rt.send('result', { batchId })).batch?.targets?.[0];
    if (target?.module === 'payroll' && target.id)
      [prior] = await rt.query('payrollShifts', { id: target.id });
  } catch (error) {
    if (!error.message.includes('该资料没有此批次')) throw error;
  }
  const date = when ? resolveDay(when, context) : prior?.date ?? resolveDay('today', context);
  if (!when) args.push('--date', date);
  if (id) return;
  const name = s => s?.trim().normalize('NFKC').toLowerCase();
  const matches = (await rt.query('payroll', { date })).filter(row =>
    row.kind === 'hourly' && row.active && (!job || name(row.name) === name(job)) &&
    (!prior || row.id === prior.versionId));
  if (matches.length !== 1) {
    const question = matches.length ? '这次是哪份时薪工作？' : '当天没有匹配的时薪工作，请核对工作名称或生效日期。';
    const error = new Error(question);
    const choices = matches.map(({ id, name, effectiveDate }) => ({ id, name, effectiveDate }));
    error.clarification = { needsClarification: true, question, choices, date, batchId, applied: 0 };
    throw error;
  }
  if (job) remove('job');
  args.push('--id', matches[0].id);
}

// Resolve a date or unique title only within the caller's locked profile.
async function resolveAction(rt, argv, context) {
  const action=choice(argv[0] || '', actions, 'action');
  const args=actionArgs(argv, action);
  argumentsOf(args); // reject duplicate/missing options before any lookup
  const has=key=>args.includes('--'+key);
  const get=key=>has(key)?args[args.indexOf('--'+key)+1]:undefined;
  const remove=key=>args.splice(args.indexOf('--'+key),2);
  if(action==='shift')await resolveShift(rt,args,get,remove,context);
  // Fill only omitted arguments from a verified prior target. Explicit changes
  // still go through the original batch digest check, never a blind success.
  if(action==='expense' && ((!has('card')&&!has('account'))||!has('category')||!has('date'))){
    const batchId=sourceBatchId(get('source')?.trim());
    let batch;
    try { ({batch}=await rt.send('result',{batchId})); }
    catch(error){ if(!error.message.includes('该资料没有此批次'))throw error; }
    const target=batch?.targets?.length===1&&batch.targets[0];
    if(!batch?.undoneAt&&target?.module==='transactions'&&target.action==='create'){
      const [first]=await rt.query('transactions',{id:target.id});
      if(first?.id===target.id&&first.type==='expense'){
        if(!has('date')&&first.date)args.push('--date',first.date);
        if(!has('account')&&!has('card')&&first.assetAccountId)args.push('--account',first.assetAccountId);
        if(!has('category')&&first.category)args.push('--category',first.category);
      }
    }
  }
  if(['journal','checkin','expense','income','transfer'].includes(action)&&!has('date'))
    args.push('--date','today');
  await require('./preferences.cjs').applyDefaults(rt,action,get,args);
  if(action==='expense'&&!has('category')&&/^(?:午餐|午饭|晚餐|晚饭|早饭|早餐|餐饮|lunch|dinner|breakfast)$/iu.test(get('description')||''))
    args.push('--category','food');
  if(action==='expense'&&!has('card')&&!has('account'))
    throw Error('这笔消费用哪个账户或哪张卡？ / Which account or card?');
  if(action==='journal-append'&&!has('id')) {
    const date=resolveDay(get('date')||'today',context);
    const rows=await rt.query('journal',{date});
    if(rows.length!==1)throw Error(rows.length?'当天有多篇日记，要补记哪一篇？':'当天没有可补记的日记，要新建吗？');
    if(has('date'))remove('date');
    args.push('--id',rows[0].id);
  }
  if(action==='checkin'&&!has('id')&&has('title')){
    const matches=(await rt.query('habits')).filter(r=>r.title===get('title'));
    if(matches.length!==1)throw Error('没有唯一匹配的习惯，请核对习惯名称或 ID。');
    remove('title');
    args.push('--id',matches[0].id);
  }
  if(action==='checkin'&&!has('status'))args.push('--status','done');
  if(action==='reschedule'&&!has('id')&&has('title')&&has('on')){
    const date=resolveDay(get('on'),context);
    const matches=(await rt.query('events',{date})).filter(r=>r.title===get('title'));
    if(matches.length!==1)throw Error('没有唯一匹配的日程，请核对原日期、标题或 ID。');
    remove('title');
    remove('on');
    args.push('--id',matches[0].id);
  }
  return buildAction([action,...args],context);
}

module.exports = { buildAction, resolveDay, resolveAction, argumentsOf, money };
