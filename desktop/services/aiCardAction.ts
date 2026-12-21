import { isBusinessSapphire, walletCardNameKey as identity, declaredCardType, inferWalletCardType } from './walletCardType'
import type { User } from '../types'
import { englishCardRequest } from './aiIntent'
import { assertCardNamePrivate } from './cardDisplayName'
import { saveFlowNode, type FlowNode } from './cardFlow'
import { cardFlowStateOf, flowNodes } from './cardFlowModel'
import { profileOf, setWalletProfile, walletProduct } from './walletBenefits'
import { walletProducts } from './walletProducts'
import { changeWallet } from './walletWrite'
import { CURRENT_USER, getCurrentUserValue } from './currentUser'
import { storageKeyGeneration } from './storage'
import { calendarDate, localDateKey, validDate } from './localDate'
import type { LocalPlan } from './aiLocalAction'

const key = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s®™·.（）()_-]+/g, '')
const help = '请写一张卡的名称和卡种，例如“在卡夹添加信用卡 示例金卡”。无需卡号。'
function parse(text: string, today: string) {
  const english=englishCardRequest(text)
  if(english) {
    const day=english.opened?.toLowerCase()
    const when=day==='today'?'今天':day==='yesterday'?'昨天':day
    text='添加一张'+(english.kind||'')+' '+english.name+(when?' 开卡日期 '+when:'')
  }
  let s = text
    .normalize('NFKC')
    .trim()
    .replace(/[。!]+$/, '')
    .trim()
  if (
    !validDate(today) ||
    /[\r\n?。，、;和与或]|(不要|不加|不添|不记|不办|不想|不需要|别加|别添|别记|先别|暂缓|算了|还是|并且|以及|删除|如果|计划|预计|明年|明月|下月|下个|下周|后天|将来|取消|转账|还款|消费|支付|额度|卡号|密码|账单|余额)/.test(
      s.replace(/\s+/g, ''),
    )
  )
    throw Error(help)
  s = s.replace(
    /^(?:请|我|帮我|给我|麻烦|替我|刚刚|刚|在我的卡夹里?|在卡夹里?|在卡片里?|在我的卡片里?|在信用卡里|\s)+/,
    '',
  )
  let opened: string | undefined
  const date = s.match(/(?:^|[\s,])(?:开卡日期?|开卡时间|开卡)[为: ]*(今天|昨天|\d{4}-\d\d-\d\d)$/)
  const when = s.match(/^(今天|昨天)(?:我)?(?:刚刚|刚)?(?:新开|开了|办理了|办了)/)
  if (date && when) throw Error('请只指定一个开卡日期。')
  if (date || when) {
    const raw = (date || when)![1]
    const yesterday = calendarDate(today)
    yesterday.setDate(yesterday.getDate() - 1)
    opened = raw === '今天' ? today : raw === '昨天' ? localDateKey(yesterday) : raw
    if (!validDate(opened) || opened > today) throw Error('请核对开卡日期，不能晚于今天。')
    s = date ? s.slice(0, date.index).trim() : s.slice(when![0].length)
  }
  s = s
    .replace(/(?:,?\s*(?:请|帮我)?(?:添加到|加入|加到|放入)(?:我的)?卡夹|,?\s*(?:请)?帮我在卡(?:夹|片)里?添加)$/, '')
    .trim()
  const verb = s.match(/^(?:新增|添加|新加|新开|加|办了|开了|登记|记录|录入)(?:了)?/)
  if (!verb && !when && !/(?:添加到|加入|加到|放入)(?:我的)?卡夹/.test(text)) throw Error(help)
  s = s
    .slice(verb?.[0].length || 0)
    .trim()
    .replace(/^(?:一张|一个|张|个|一份)/, '')
    .trim()
  const typePattern = /^(信用卡|借记卡|储蓄卡|(?:credit|debit)[ -]*card)[: ]*|[\s,]*(信用卡|借记卡|储蓄卡|(?:credit|debit)[ -]*card)$/i
  const matchName = (name: string) =>
    ['信用卡', '借记卡'].map((cardType) => walletProduct({ name, cardType } as FlowNode)).find(Boolean)
  const whole = matchName(s)
  const kind = whole ? null : s.match(typePattern)
  const name = whole ? s : s.replace(typePattern, '').trim()
  assertCardNamePrivate(name)
  if ((name.match(/\d/g)?.length || 0) >= 4 || /(?:验证码|有效期|尾号|安全码|CVV|CVC|PIN|账号|密码)/i.test(name))
    throw Error('只填卡名和卡种，请勿提供卡号或安全码。')
  if (
    !/^[\p{L}0-9®™ &.·'’-]{2,64}$/u.test(name) ||
    /添加|卡号|开卡|卡夹|昨天|今天|明天|然后|同时|再加|两张|多张|[一二三四五六七八九十\d]张|帮我/.test(name)
  )
    throw Error(help)
  if (!matchName(name) && /信用卡|借记卡/.test(name)) throw Error(help)
  const isBusiness = isBusinessSapphire(name)
  if (!kind && /^(?:大通(?:银行)?|chase)$/i.test(name)) throw Error('请说明大通卡的具体卡名和卡种。')
  const known = walletProducts.find((p) => key(p.name) === key(name) || key(p.short) === key(name)) || matchName(name)
  const inferred = inferWalletCardType(name) ?? (known ? (known.type === 'credit' ? '信用卡' : '借记卡') : undefined)
  const typeLabel = kind?.[1] || kind?.[2]
  const declared = declaredCardType(typeLabel || '')
  if (declared && inferred && declared !== inferred) throw Error('卡种与已知产品不一致，请核对卡名和卡种。')
  const cardType = declared || inferred
  if (!cardType) throw Error('这是信用卡还是借记卡？' + help)
  const node: FlowNode = {
    id: crypto.randomUUID(),
    name,
    cardType,
    inLibrary: true,
    active: true,
    stage: 'off',
    color: cardType === '信用卡' ? '#335a92' : '#326659',
  }
  const product = isBusiness ? walletProducts.find((p) => p.key === 'sapphireBusiness') : known || walletProduct(node)
  return { node, opened, product }
}

export async function previewCardAction(user: User, text: string, today: string, recheck?: () => void, ledgerRequest?: string): Promise<LocalPlan> {
  const { node, opened, product } = parse(text, today)
  const owner = user.id,
    generation = storageKeyGeneration(CURRENT_USER)
  function check(u: User) {
    if (
      !owner ||
      u.id !== owner ||
      getCurrentUserValue()?.id !== owner ||
      storageKeyGeneration(CURRENT_USER) !== generation
    )
      throw Error('个人资料或卡夹已有变更，请重新预览。')
    const state = cardFlowStateOf(u)
    const candidates = [...flowNodes(u, state), ...(state.archivedNodes || []).map((a) => a.node)]
    if (
      candidates.some(
        (c) =>
          c.id === node.id ||
          identity(c.name) === identity(node.name) ||
          (product && walletProduct(c, profileOf(u, c.id))?.key === product.key),
      )
    )
      throw Error('卡夹已有同名或同产品的卡，请检查使用中、已归档和已删除分组。')
  }
  check(user)
  if(ledgerRequest) {
    const {previewToolActions}=await import('./aiToolActions')
    const data={name:node.name,accountType:node.cardType==='信用卡'?'credit':'debit',
      openingDate:opened||today,openingBalanceKnown:false,openingBalanceCents:0,
      ...(product&&{walletProduct:product.key}),...(opened&&{opened})}
    return previewToolActions(user,ledgerRequest,[{module:'accounts',action:'create',data}],today)
  }
  const summary = [
    '我的卡夹 · 新增' + node.cardType,
    node.name,
    opened ? '开卡日期 ' + opened : '未指定开卡日期',
    product ? '权益产品 ' + product.name : '暂不绑定权益产品',
    '显示在「我的卡夹」的'+(node.cardType==='信用卡'?'信用卡':'借记卡与钱包')+'分组。首次指定这张卡记消费时再开通记账。',
  ].join('\n')
  const metadata:import('./assistantActivity').PlanMetadata={module:'walletCards',action:'create',summary:'添加'+node.cardType+' · '+node.name,details:summary,auto:true}
  let pending: Promise<string> | undefined
  const save = async () => {
    await changeWallet(owner, (u) => {
      recheck?.()
      check(u)
      const state = cardFlowStateOf(u)
      saveFlowNode(state, u, node)
      u.cardFlow = state
      if (product || opened)
        setWalletProfile(u, node.id, { ...(product ? { product: product.key } : {}), ...(opened ? { opened } : {}) }, 0)
    })
    const current = getCurrentUserValue()
    const after = current?.cardFlow?.nodes.filter((n) => n.id === node.id)
    const profile = current ? profileOf(current, node.id) : undefined
    if (
      current?.id !== owner ||
      after?.length !== 1 ||
      after[0].name !== node.name ||
      after[0].cardType !== node.cardType ||
      profile?.opened !== opened ||
      profile?.product !== product?.key ||
      walletProduct(after[0], profile)?.key !== product?.key
    )
      throw Error('读回未通过，请先查看卡夹，勿重复录入。')
    metadata.undo={kind:'card',id:node.id,digest:await (await import('./aiReceipt')).receiptDigest([after[0],profile])}
    return '已添加并核对 ' + node.name + ' · ' + node.cardType + '。'
  }
  return { metadata, summary, commit: () => (pending ??= save()) }
}
