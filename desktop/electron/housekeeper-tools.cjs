// Only these local functions can be advertised. The renderer cannot pick
// a server, inject executable tools, or ask this transport to save anything.
const str = { type: 'string' }
const names = { type: 'array', items: str }
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const tool = (name, description, parameters) => ({ type: 'function', name, description, parameters, strict: false })
const tools = [
  tool(
    'describe',
    '获得所需模块的字段、操作和必填项。复杂操作先在这里查契约，可同时查多个模块。',
    schema({ modules: names }, ['modules']),
  ),
  tool(
    'read_records',
    '按需查询一个或多个模块。每项用 module, 可选 filters 如 {from,to,query}, fields 为最少字段名数组，view=rows 查看明细或 count 计数或 totals 按数值合计（另填 sum 与可选 groupBy 字段名）。',
    schema(
      {
        queries: {
          type: 'array',
          items: schema(
            {
              module: str,
              filters: { type: 'object', additionalProperties: true },
              fields: names,
              view: { type: 'string', enum: ['rows', 'count', 'totals'] },
              sum: str,
              groupBy: str,
            },
            ['module'],
          ),
        },
      },
      ['queries'],
    ),
  ),
  tool(
    'prepare_changes',
    '按用户明确意愿提交一次本地预览，可跨模块。已有记录 id 和所有关联字段取自 read_records 的 @ 引用。新增不传 id。未确认不会保存。',
    schema(
      {
        operations: {
          type: 'array',
          items: schema({ module: str, action: str, id: str, data: { type: 'object', additionalProperties: true } }, [
            'module',
            'action',
            'data',
          ]),
        },
      },
      ['operations'],
    ),
  ),
  tool(
    'add_card',
    '新增一张卡，credit card 填信用卡，debit card 填借记卡，按原话处理是否用于记账。已有卡消费查 walletCards 后走 transactions.create，勿重建。名称取自原话，不填卡号。英文 Add a card 也走这个工具。Chase Sapphire Reserve for Business 保留完整商业名称。Book an expense 是记消费，不能用 add_card。需要录入实际余额、额度或账单时先 describe accounts。',
    schema({ name: str, cardType: { type: 'string', enum: ['信用卡', '借记卡'] }, opened: str }, ['name', 'cardType']),
  ),
  tool(
    'bank_page',
    '读取用户提供的公开银行优惠网页，核对条款，inspect 仅阅读。用户明确要添加时用 prepare，准备金羊毛录入。多档仅用户明确说第几档才传从 1 开始的 tier。',
    schema({ mode: { type: 'string', enum: ['inspect', 'prepare'] }, tier: { type: 'integer', minimum: 1 } }, ['mode']),
  ),
  tool(
    'work_template',
    '记录今天已有工作，job 为原工作名。固定薪资和时薪班次填 status，时间 HH:mm。自由职业项目填 title、price、stage 和明示的 deposit 定金、received 其他已收、cost 成本。商店进销填 kind 买入或卖出、store 采购平台或供应商、product 商品、quantity 数量、price 单价、fee 手续费。销售填 kind 订单或底薪、amount、percent 提成百分数、stage 回款状态、status 提成到账状态。自定义工作填 status、custom 数组（字段名和值），不传公式。只传原话明示内容，不填计算结果。',
    schema(
      {
        job: str,
        status: { type: 'string', enum: ['已到账', '待收款'] },
        gross: { type: 'number' },
        tax: { type: 'number' },
        deductions: { type: 'number' },
        bonus: { type: 'number' },
        net: { type: 'number' },
        start: str,
        end: str,
        breakMinutes: { type: 'integer' },
        overtimeHours: { type: 'number' },
        tips: { type: 'number' },
        title: str,
        stage: { type: 'string', enum: ['报价', '制作中', '已交付', '已回款', '待回款'] },
        kind: { type: 'string', enum: ['买入', '卖出', '订单', '底薪'] },
        store: str,
        product: str,
        quantity: { type: 'integer' },
        price: { type: 'number' },
        fee: { type: 'number' },
        deposit: { type: 'number' },
        received: { type: 'number' },
        cost: { type: 'number' },
        amount: { type: 'number' },
        percent: { type: 'number' },
        custom: { type: 'array', items: schema({name: str,value: {type: 'number'}}, ['name','value']) },
      },
      ['job'],
    ),
  ),
  tool(
    'correct_departure',
    '单独更正用户已有某次出门时间，使用日期 YYYY-MM-DD、24小时 HH:mm。',
    schema({ date: str, time: str }, ['date', 'time']),
  ),
  tool(
    'search_public_web',
    '用户明确要求检索公开信息、地点或了解普通网页时使用。仅搜索用户提供的公开问题，不会获得任何本机资料。',
    schema({}),
  ),
]
function buildTurn(prompt, agent) {
  if (!agent || !Array.isArray(agent.steps) || agent.steps.length > 9 || prompt.length > 32000)
    throw Error('invalid turn')
  const input = [{ role: 'user', content: prompt }],
    seen = new Set()
  for (const step of agent.steps) {
    const { callId, name, args, result } = step
    if (
      !tools.some((t) => t.name === name) ||
      typeof callId !== 'string' ||
      !/^[\w.-]{1,150}$/.test(callId) ||
      seen.has(callId) ||
      typeof args !== 'string' ||
      args.length > 12000 ||
      typeof result !== 'string' ||
      result.length > 24000
    )
      throw Error('invalid transcript')
    seen.add(callId)
    input.push(
      { type: 'function_call', call_id: callId, name, arguments: args },
      { type: 'function_call_output', call_id: callId, output: result },
    )
  }
  if (JSON.stringify(input).length > 94000) throw Error('turn too large')
  return { input, tools, parallel_tool_calls: false, max_output_tokens: 3600 }
}
function readCall(output) {
  const calls = output?.filter((t) => t.type === 'function_call') || []
  if (!calls.length) return
  const value = calls[0]
  if (
    calls.length !== 1 ||
    !tools.some((t) => t.name === value.name) ||
    typeof value.call_id !== 'string' ||
    !/^[\w.-]{1,150}$/.test(value.call_id) ||
    typeof value.arguments !== 'string' ||
    value.arguments.length > 12000
  )
    return { ok: false, error: '模型请求的工具无效，未执行。' }
  return { ok: true, call: { name: value.name, args: value.arguments, callId: value.call_id } }
}
module.exports = { buildTurn, readCall }
