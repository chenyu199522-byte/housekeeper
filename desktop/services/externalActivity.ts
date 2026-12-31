import {startActivity, finishActivity} from './assistantActivity';
import {getCurrentSearchProfile, getCurrentUserValue} from './currentUser';
import type {AssistantCommandTrace} from './assistantEntryBridge';
import {describeTimerStep} from './assistantTimeUsage';

type Channel = 'assistant' | 'bank' | 'file';
type RecordView = Record<string, any>;
type Outcome = Parameters<typeof finishActivity>[2];
const assistantActions = {
  status:'读取状态', primary:'核对主账本', capabilities:'查看可用操作', query:'查询记录', read:'读取资料摘要', preview:'预览修改',
  commit:'提交修改', result:'读回批次', 'undo-preview':'预览撤销', 'undo-commit':'撤销批次',
};
const bankActions = {
  status:'读取银行状态', preview:'预览银行导入', configure:'保存导入配置', scan:'扫描导入文件', result:'读回导入回执',
  'records-query':'查询银行流水', 'weekly-deposits':'查询工作入卡', 'card-flow-read':'查看卡片流水',
  'review-list':'查看核对清单', 'review-preview':'预览核对', 'review-commit':'提交核对',
  'accounts-preview':'预览同步账户', 'accounts-sync':'同步账户', 'classification-status':'读取分类规则',
  'classification-trial':'试跑指定来源', 'classification-preview':'预览规则变更', 'classification-commit':'保存分类规则',
};
const modules = {
  todos:'便签', checklists:'清单', countdowns:'倒计时', countdownCategories:'倒计时分类', events:'日程',
  calendarCategories:'日程分类', journal:'日记', journalMoods:'日记心情', habits:'习惯', books:'书架',
  archives:'档案', archiveGroups:'档案分组', archiveCategories:'档案分类', archivedItems:'已归档记录',
  transactions:'收支', bankSpending:'银行消费', accounts:'资产账户', subscriptions:'订阅', reminders:'提醒',
  budgets:'预算', goals:'目标', projects:'财务项目', categories:'财务分类', debts:'债务', transfers:'转账',
  cardFlow:'资产流向', walletCards:'卡夹', walletOfferReview:'专属优惠核对', flowNodes:'卡夹与节点', flowRecords:'卡片流水', flowActivity:'卡片流水',
  archivedFlowNodes:'归档节点', archivedFlowGroups:'归档流水', dailyClose:'日常收尾', timeUsage:'作息',
  timeUsageStatus:'作息状态', workIncome:'工作收入', workExpenses:'工作费用', vehicles:'车辆',
  weeklyCardIncome:'工作入卡', settlements:'工作结算', archivedSettlements:'归档结算', maintenance:'保养',
  tires:'轮胎', insurance:'保险', registrations:'登记', healthcareSubsidies:'医疗补贴',
  rewardOffers:'额外收益活动', rewardAccounts:'奖励账户', rewardDd:'直存', rewardEntries:'活动明细', rewardTasks:'活动任务',
  financeRecurring:'订阅', financeAccounts:'资产账户', financeBudgets:'预算', financeDebts:'债务',
  financeGoals:'目标', financeAccountTransfers:'转账', financeProjects:'财务项目', financeCategoryDefinitions:'财务分类',
  financeReminders:'提醒', ubLedger:'工作与作息', bankRewards:'金羊毛',
};
const actions = {
  create:'新增', update:'修改', removeEmptyDuplicate:'删除重复空账户', append:'追加', classify:'修改归属', check:'勾选状态', 'assign-payment-account':'补注付款卡',
  'correct-migrated-expense':'更正迁移费用', linkExpense:'关联扣款', unlinkExpense:'解除扣款关联',
  setup:'配置', record:'登记', archive:'归档', restore:'恢复', markReceived:'确认到账', setLinks:'更改连线',
  setPayoutChannel:'修改结算渠道', setLibraryArchived:'更改卡夹归档', setBenefit:'修改权益',
  setWalletProfile:'修改卡片资料', recordOfferUse:'登记优惠使用', reviewOfferTranslations:'核对优惠译文与渠道', linkWalletAccount:'关联卡片', confirmWalletCard:'确认新卡',
  scheduleArrival:'预计回家', rescheduleArrival:'改期', cancelArrival:'取消预计回家',
};
const bankChanges = {
  'settle-pending':'消费暂记转正',
  apply:'确认入账', link:'关联账目', ignore:'忽略', 'correct-account':'更正账户', 'apply-saved-rule':'按已存规则入账',
  'transfer-pair':'关联本人转账', 'internal-pair':'内部划转', 'payout-group':'合并结算', 'correct-total':'更正总额',
  'confirm-distinct':'确认为独立交易','mark-duplicate':'排除重复交易','undo-duplicate':'撤回去重',
  'restore-links':'恢复关联', 'reopen-expense':'重开支出', 'correct-expense-category':'更正支出分类',
  'undo-expense-correction':'撤回更正', 'link-weekly-card':'关联工作入卡', 'confirm-weekly-card':'确认工作入卡',
  'undo-confirm-weekly-card':'撤回入卡确认', 'return-to-review':'转回待核对', 'undo-return-to-review':'撤回待核对调整',
  'link-existing-reward':'关联已有奖励', 'unlink-existing-reward':'解除奖励关联', 'edit-bank-entry':'更正入账',
  'set-bank-display':'修改显示', 'clear-bank-display':'清除显示覆写', 'undo-bank-edit':'撤回入账更正',
  'correct-own-transfer-in':'更正本人转入', 'link-own-transfer-out':'关联本人转出',
  'unlink-own-transfer-out':'解除转出关联', 'undo-own-transfer-in':'撤回本人转入',
};
const rejections = {
  invalid_request:'请求格式或参数无效', expired_request:'请求已过期', unsupported_protocol:'协议版本不支持',
  unsupported_action:'操作不受支持', app_too_old:'软件版本过低', version_unknown:'无法确认版本',
  profile_mismatch:'个人资料不匹配', duplicate:'已有同编号回执，本次未执行', conflict:'记录或版本冲突',
  missing_evidence:'缺少必要凭据', unavailable:'等待回执超时或软件尚未就绪',
  external_locked:'管家已锁定，请求未执行。解锁后可重新发起。',
};
const lookup = (map:Record<string,string>, key:unknown) =>
  typeof key==='string' && Object.hasOwn(map,key) ? map[key] : '';
const nameOf = (key:unknown) => lookup(modules,key) || (typeof key==='string' && key.startsWith('ext-')?'扩展模块':'');
const list = (value:unknown):RecordView[] => Array.isArray(value)?value:[];
const count = (n:unknown):number => Number.isSafeInteger(n) && Number(n)>=0 ? Number(n) : 0;
const lines = (...parts:unknown[]) => parts.filter(Boolean).join('\n');
const joined = (...parts:unknown[]) => parts.filter(Boolean).join(' · ');
const date = (v:unknown) => typeof v==='string' && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(v)?v.slice(0,10):'';
const currency = (v:unknown) => typeof v==='string' && /^[A-Z]{3}$/.test(v)?v:'';
const money = (v:unknown,unit:string) => typeof v==='number' && Number.isFinite(v) && Math.abs(v)<=1e12
  ? (unit==='USD'?'$':unit?unit+' ':'')+v.toFixed(2) : '';
const cents = (v:unknown,unit='USD') => typeof v==='number' && Number.isSafeInteger(v)?money(v/100,unit):'';
function heading(channel:Channel,action:string) {
  return channel==='file'?'处理银行文件':lookup(channel==='bank'?bankActions:assistantActions,action)||'检查外部请求';
}

// Build fresh, bounded views. Never pass through labels, query text, error messages, notes, descriptions,
// diary bodies, arbitrary extension fields, file contents, references, identifiers or external URLs.
function title(value:unknown, id:unknown) {
  if(typeof value!=='string'||!value.trim()||value===id||value.length>60||
    !/^[\p{L}\p{N} .·&（）()，、。'’+-]+$/u.test(value)||
    /sk-|token|key|secret|bearer|passw|密钥|密码|口令|验证码|凭据|账号|卡号|私钥|授权码|\d{4}|[a-z0-9]{18}|[a-z0-9]-[a-z0-9]+-/i.test(value))return '';
  return value.trim();
}
function changedRow(op:RecordView,unit:string) {
  const row=op.after||op.before||{};
  const name=nameOf(op.module)||'记录';
  if(name==='扩展模块')return joined(name,lookup(actions,op.action)||'修改');
  if(op.module==='flowNodes'&&op.action==='recordOfferUse')
    return joined('登记专属优惠使用',date(row.usedOn),cents(row.spendCents,'USD'),'未确认到账');
  if(op.module==='flowNodes'&&op.action==='reviewOfferTranslations')
    return '校对专属优惠 '+count(row.reviewed)+' 项，更新 '+count(row.changed)+' 项译文或渠道';
  if(op.module==='timeUsage'&&row.times)return joined(name,describeTimerStep(row as any));
  const verb=lookup(actions,op.action)||(!op.after&&op.before?'移除':!op.before&&op.after?'恢复':'调整');
  const titleField=lookup({books:'title',checklists:'title',events:'title',habits:'title',countdowns:'title',
    projects:'name',categories:'name',accounts:'name',goals:'name',debts:'name',flowNodes:'name',
    rewardOffers:'bankName',rewardEntries:'title',rewardTasks:'title',vehicles:'model'},op.module);
  const suffix=op.module==='rewardOffers'?title(row.productName,op.id):'';
  const dateText=date(row.date)||date(row.start)||date(row.openedOn)||date(row.nextDate)||date(row.paidOn);
  const symbols=currency(row.currency)||(['workIncome','weeklyCardIncome','settlements','workExpenses'].includes(op.module)?'USD':
    ['rewardOffers','rewardAccounts','rewardEntries','rewardTasks','rewardDd'].includes(op.module)?'':unit);
  const amount=(r:RecordView)=>cents(r.amountCents??r.bonusCents??r.bonusReceivedCents,symbols)||
    money(r.amount??r.totalIncome??r.targetAmount??r.balance,symbols);
  const current=amount(row),old=op.before&&amount(op.before);
  const status=typeof row.libraryArchived==='boolean'?(row.libraryArchived?'已归档':'在卡夹'):
    typeof row.isCompleted==='boolean'?(row.isCompleted?'已完成':'未完成'):'';
  return joined(verb+name,titleField&&title(row[titleField],op.id),suffix,dateText,status,
    lookup({income:'收入',expense:'支出'},row.type),old&&current&&old!==current?old+' → '+current:current);
}
function examples(rows:RecordView[],render:(row:RecordView)=>string) {
  return lines(...rows.slice(0,5).map(render),rows.length>5?'还有 '+(rows.length-5)+' 项，详见原回执':'');
}
function delta(change:RecordView|undefined,unit:string,sign=1) {
  if(!change)return '';
  return joined(...['incomeCents','expenseCents'].map((key,i)=>{
    const n=change[key];
    if(!Number.isSafeInteger(n)||!n)return '';
    return (i?'支出':'收入')+(n*sign<0?'减少 ':'增加 ')+cents(Math.abs(n),unit);
  }));
}
function scopedBatch(userId:string,batchId:unknown) {
  if(typeof batchId!=='string')return;
  const current=getCurrentUserValue();
  if(current?.id===userId)return current.assistantEntries?.find(r=>r.batchId===batchId);
}
function moduleSummary(rows:RecordView[]) {
  const names=[...new Set(rows.map(row=>nameOf(row?.module)).filter(Boolean))];
  return names.slice(0,3).join('、')+(names.length>3?'等':'');
}
function domain(channel:Channel,command:RecordView,userId:string) {
  if(channel==='file')return '银行导入';
  const {action,payload}=command;
  if(channel==='bank'){
    if(typeof action==='string'&&action.startsWith('classification-'))return '银行分类规则';
    if(typeof action==='string'&&action.startsWith('review-'))return '银行核对';
    return lookup({'card-flow-read':'资产流向','weekly-deposits':'工作入卡','accounts-sync':'资产账户','accounts-preview':'资产账户'},action)||'银行导入';
  }
  if(action==='query')return nameOf(payload?.query?.module)||'资料查询';
  if(action==='result'||action==='undo-preview'||action==='undo-commit'){
    const receipt=scopedBatch(userId,payload?.undo?.batchId??payload?.batchId);
    return moduleSummary(list(receipt?.targets))||'操作回执';
  }
  if(action==='preview'||action==='commit'){
    let value=payload?.raw;
    if(typeof value==='string'&&value.length<=4*1024*1024){
      try{value=JSON.parse(value.trim().replace(/^\x60{3}(?:json)?\s*|\x60{3}$/gi,''));}catch{value=null;}
    }
    return moduleSummary(list(value?.operations).slice(0,200))||'批量录入';
  }
  return action==='read'?'个人资料':'个人管家';
}

function assistantResult(command:RecordView,result:RecordView,trace:AssistantCommandTrace,unit:string,userId:string):Outcome {
  const warning=count(result.warnings?.length);
  switch(command.action){
    case 'status':return {status:'ok',summary:'已读取当前资料状态与版本'};
    case 'primary':return {status:'ok',summary:command.payload?.primary?'已设置并核对主账本':'已核对主账本设置',risk:!!command.payload?.primary};
    case 'capabilities':return {status:'ok',summary:'可查询 '+Object.keys(result.queryModules||{}).length+' 个模块'};
    case 'read':return {status:'ok',summary:'已读取当前资料的完整助手摘要',risk:true};
    case 'query':return {status:'ok',summary:'匹配 '+count(result.total)+' 条，返回 '+list(result.records).length+' 条',
      details:joined(date(command.payload?.query?.date),[date(command.payload?.query?.from),date(command.payload?.query?.to)].filter(Boolean).join(' 至 ')),
      risk:['journal','archives'].includes(result.module)};
    case 'result':{
      const receipt=result.batch||result.lastBatch;
      if(!receipt)return {status:'ok',summary:'暂无批次回执'};
      return {status:'ok',summary:'原批次已执行 '+count(receipt.applied)+' 项'+(receipt.undoneAt?'，已撤销':''),
        details:joined(moduleSummary(list(receipt.targets)),!receipt.undoneAt&&delta(receipt.moneyDelta,unit))};
    }
    case 'undo-preview':
      return {status:'ok',summary:'拟撤销，涉及 '+list(result.records).length+' 条记录，尚未写入',
        details:lines(delta({incomeCents:result.incomeDeltaCents,expenseCents:result.expenseDeltaCents},unit),
          examples(list(result.records),r=>changedRow(r,unit)))};
    case 'undo-commit':{
      const original=scopedBatch(userId,result.batchId);
      return {status:result.skipped?'ok':'undone',summary:result.skipped?'该批次已撤销，本次未重复执行':
        '已撤销原批次'+(original?'的 '+count(original.applied)+' 项操作':''),
        details:lines(!result.skipped&&delta(original?.moneyDelta,unit,-1),warning&&'已保存，本地镜像尚未更新'),risk:!!warning};
    }
  }
  const preview=command.action==='preview';
  const plan=preview?result:trace.plan;
  const ops=list(plan?.operations);
  const skipped=count(result.skipped);
  const n=preview?Math.max(0,ops.length-skipped):count(result.applied);
  const details=lines(n&&delta(plan?.moneyDelta,unit),
    warning&&!result.alreadyApplied&&(preview?'有 '+warning+' 项预览提示，请查看原预览':'已保存，本地镜像尚未更新'),
    n&&examples(ops,op=>changedRow(op,unit)));
  return {status:'ok',summary:(preview?'拟执行 ':'已执行 ')+n+' 项'+(skipped?'，跳过 '+skipped+' 项':'')+(preview?'，尚未写入':''),
    details,risk:!!(warning&&!result.alreadyApplied)||n>=10||ops.some(op=>op.action==='archive')};
}

function bankTotals(r:RecordView) {
  if(r.replayed)return '已有回执，本次未重复记账';
  const s=r.settlement||r.projectedSettlement;
  const p=r.counts||r;
  return joined('新增 '+count(s?.actualAdded??p.added),'更新 '+count(s?.updated??p.updated),
    s&&'关联 '+count(s.linked),s&&'重复 '+count(s.duplicated),'待核对 '+count(p.review),
    '待入账 '+count(p.pending),count(p.failed)&&'失败 '+count(p.failed));
}
function bankResult(action:string,r:RecordView,replay:boolean,command:RecordView,userId:string):Outcome {
  if(replay||r.replayed)return {status:'ok',summary:'已读回原操作结果，本次未重复执行'};
  switch(action){
    case 'status':return {status:'ok',summary:joined(r.enabled?'导入已开启':'导入已暂停','绑定 '+list(r.bindings).length+' 个账户',
      '待核对 '+count(r.recordCounts?.review),'待入账 '+count(r.recordCounts?.pending)),
      risk:['failed','rejected','retryable','unverified','interrupted'].includes(r.run?.status)};
    case 'review-list':case 'records-query':case 'weekly-deposits':
      return {status:'ok',summary:'返回 '+list(r.records).length+' 条'+(r.total!==undefined?'，共匹配 '+count(r.total)+' 条':'')};
    case 'card-flow-read':
      return {status:'ok',summary:joined(date(r.date),'流水 '+list(r.activity).length+' 条','待核对 '+list(r.pending).length+' 条','在途 '+list(r.inTransit).length+' 条')};
    case 'classification-status':case 'classification-preview':case 'classification-commit':{
      const commit=action==='classification-commit', preview=action==='classification-preview';
      const current=commit?getCurrentUserValue():null;
      const config=commit?(current?.id===userId?current.bankImport?.classification:null):r.current||r.config;
      const verb=lookup({replace:'替换',disable:'停用',rollback:'回退'},command.payload?.change?.action);
      return {status:'ok',summary:joined(commit?'已'+verb+'规则':preview?'预览'+verb+'规则':'当前规则',
        '版本 '+count(r.classificationRevision??config?.revision),
        config?.rules&&'启用 '+list(config.rules).filter(v=>v.enabled).length+' / '+list(config.rules).length+' 条'),
        details:lines(preview&&'试算 '+count(r.scanned)+' 条，'+bankTotals(r),
          (commit||preview)&&'历史保留 '+count(r.historicalHeld)+' 条，未改账本'),risk:commit};
    }
    case 'classification-trial':return {status:'ok',summary:joined('证据已足 '+count(r.counts.ready),
      '已有交易 '+count(r.counts.existing),'冲突 '+count(r.counts.conflict)),details:'仅试跑，未写入',risk:!!r.counts.conflict};
    case 'preview':case 'configure':return {status:'ok',
      summary:joined(action==='preview'?'配置预览':'已保存配置',r.enabled?'开启导入':'暂停导入','绑定 '+list(r.bindings).length+' 个账户','旧规则 '+list(r.rules).length+' 条'),
      details:action==='preview'?'试算，未写入\n'+bankTotals(r):'未改账本',risk:action==='configure'};
    case 'accounts-preview':case 'accounts-sync':
      return {status:'ok',summary:joined(action==='accounts-preview'?'同步预览':'已同步账户',
        '新增 '+count(r.accountsCreated),'更新 '+count(r.accountsUpdated),'关联 '+count(r.accountsLinked),'异常 '+list(r.issues).length),
        details:'未改账本',risk:!!list(r.issues).length};
    case 'review-preview':case 'review-commit':{
      const commit=action==='review-commit', c=r.counts||{};
      const warning=!!r.warnings?.length;
      return {status:'ok',summary:joined((commit?'已核对 ':'拟核对 ')+list(r.changes).length+' 项',
        '新增 '+count(c.added),'关联 '+count(c.linked),'更正 '+count(c.corrected),'忽略 '+count(c.ignored)),
        details:lines(warning&&'已保存，本地镜像尚未更新',!commit&&'仅预览，未写入',
          examples(list(r.changes),change=>joined(lookup(bankChanges,change.action)||'核对流水',date(change.date)||date(change.workDate),
            change.beforeCents!==change.afterCents&&Number.isSafeInteger(change.beforeCents)?cents(change.beforeCents)+' → '+cents(change.afterCents):cents(change.afterCents)))),
        risk:warning||commit};
    }
    case 'result':{
      const receipt=r.nativeResult||{};
      const status=lookup({not_found:'未找到回执',processing:'处理中',completed:'已完成',needs_review:'已处理，仍待核对',
        unverified:'回执未核实',rejected:'文件被拒绝',retryable:'尚未完成'},receipt.status)||'回执状态未知';
      return {status:'ok',summary:status,details:r.job?.result?'原批次 '+bankTotals(r.job.result):'未取得本机业务回执',
        risk:receipt.status!=='completed'};
    }
    case 'scan':{
      const receipts=list(r);
      const retry=receipts.filter(e=>e.status==='retryable').length;
      const rejected=receipts.filter(e=>e.status==='rejected').length;
      const done=receipts.filter(e=>!e.replayed&&['completed','needs_review'].includes(e.status));
      const repeated=receipts.filter(e=>e.replayed).length;
      return {status:retry?'uncertain':rejected&&!done.length?'blocked':'ok',
        summary:joined('处理文件 '+done.length,'重复 '+repeated,'拒绝 '+rejected,'待重试 '+retry),
        details:lines(examples(done,bankTotals),retry&&'部分文件没有完整回执，请先读回结果'),risk:!!(retry||rejected||done.some(v=>v.status==='needs_review'))};
    }
    case 'commit':{
      const changes=list(r.details).filter(d=>['added','updated','linked'].includes(d.ledgerEffect));
      return {status:'ok',summary:bankTotals(r),details:lines(
        r.status==='needs_review'&&'仍有待处理记录',
        examples(changes,d=>joined(lookup({added:'新增',updated:'更新',linked:'关联'},d.ledgerEffect),
          date(d.ledgerDate)||date(d.date),lookup({inflow:'流入',outflow:'流出'},d.direction),cents(d.amountCents)))),
        risk:r.status==='needs_review'||!!r.failed};
    }
    default:return {status:'ok',summary:'已取得业务回执'};
  }
}

// Reasons are fixed labels. The raw exception can contain IDs, bank descriptions or the submitted text.
function failure(error:unknown,write:boolean):Outcome {
  const text=error instanceof Error?error.message:'';
  const reason=/个人资料|目标与当前|绑定其他资料/.test(text)?'目标资料不匹配或已经切换':
    /已过期/.test(text)?'请求已过期':
    /备份/.test(text)?'未通过备份校验':
    /预览|摘要|变化|版本|冲突|不同内容/.test(text)?'资料或版本冲突，请重新核对预览':
    /重复|已存在|已使用|已撤销/.test(text)?'存在重复记录或已撤销':
    /缺少|未提供|证据|凭据|未确认/.test(text)?'缺少必要条件或证据':
    /无效|不支持|须|请先|不能|不允许|不一致|不可|仅可|不符合|格式|关闭|未开启|暂停|必须|未启用|不存在|已禁用|拒绝|过多|不能在未来|需要|找不到/.test(text)||error instanceof SyntaxError?'未通过输入或业务限制校验':'';
  if(reason)return {status:'blocked',summary:reason,risk:true};
  return {status:write?'uncertain':'failed',summary:write?'未取得完整回执，请先核对原批次再决定是否重试':'未能完成请求',risk:true};
}

export async function recordControlRejection(userId:string,channel:'assistant'|'bank',rejection:RecordView){
  const summary=lookup(rejections,rejection.code)||'请求未通过入口校验';
  const id=await startActivity(userId,{source:'external',module:channel==='bank'?'银行导入':'个人管家',
    action:heading(channel,rejection.action),summary,risk:true});
  await finishActivity(userId,id,{status:'blocked',summary,risk:true});
}

// Automatic scans are usually empty. Record only exceptional outcomes outside a successful commit.
// A retryable file may already have reached storage before the filesystem receipt was created.
export async function recordScanException(userId:string,receipts?:RecordView[]){
  const invalid=list(receipts).filter(r=>r.status==='rejected').length;
  const uncertain=list(receipts).filter(r=>r.status==='retryable').length;
  const replayed=list(receipts).filter(r=>r.replayed).length;
  if(receipts&&!invalid&&!uncertain&&!replayed)return;
  const summary=receipts?joined(invalid&&'拒绝文件 '+invalid,uncertain&&'待核实 '+uncertain,replayed&&'未重复导入 '+replayed):
    '扫描未取得完整回执，请先核对导入状态';
  const id=await startActivity(userId,{source:'system',module:'银行导入',action:'扫描文件',summary,risk:!receipts||!!(invalid||uncertain)});
  await finishActivity(userId,id,{status:!receipts||uncertain?'uncertain':invalid?'blocked':'ok'});
}

// Run only at the native external boundary. The app's own model uses the same engine directly.
// A queue file has no authenticated sender. Its processing belongs to the system, not a named assistant.
export async function auditExternal<T>(userId:string,channel:Channel,command:RecordView,
  execute:(trace:AssistantCommandTrace)=>Promise<T>):Promise<T>{
  const profile=getCurrentSearchProfile();
  if(!userId||userId!==profile?.id)throw Error('当前个人资料已变化，请重新读取');
  const action=command.action;
  const write=channel==='file'||(channel==='bank'
    ?['configure','review-commit','classification-commit','accounts-sync','scan'].includes(action)
    :['commit','undo-commit'].includes(action));
  const verb=heading(channel,action);
  const module=domain(channel,command,userId);
  let eventId:string;
  try{
    eventId=await startActivity(userId,{source:channel==='file'?'system':'external',action:verb,module,
      summary:'正在'+verb,risk:channel==='assistant'&&action==='read'});
    if(!eventId)throw Error('操作记录未就绪');
  }catch{
    if(write)throw Error('无法写入操作记录，已停止本次变更。');
    // Diagnostics and readback remain available even if local activity storage is unavailable.
    return execute({});
  }
  const trace:AssistantCommandTrace={};
  let result:T, replay=false;
  try{
    if(getCurrentSearchProfile()?.id!==userId)throw Error('当前个人资料已变化，请重新读取');
    if(channel==='bank'&&write&&action!=='scan'){
      replay=!!getCurrentUserValue()?.bankImport?.controlJobs?.some(job=>job.id===command.id);
    }
    result=await execute(trace);
  }catch(error){
    try{await finishActivity(userId,eventId,failure(error,write));}catch{/* Preserve the original failure. */}
    throw error;
  }
  // A failed post-commit audit cannot invalidate an acknowledged operation or trigger another write.
  let patch:Outcome;
  try{
    patch=channel==='assistant'?assistantResult(command,result as RecordView,trace,currency(profile.currency),userId):
      bankResult(action,result as RecordView,replay,command,userId);
  }catch{
    patch={status:'uncertain',summary:'已收到业务回执，操作摘要不完整，请核对原结果',risk:true};
  }
  try{await finishActivity(userId,eventId,patch);}catch{/* The prewritten entry remains available for verification. */}
  return result;
}
