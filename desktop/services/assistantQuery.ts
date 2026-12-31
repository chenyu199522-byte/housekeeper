import { type WorkPlatform, isWorkPlatform } from "./ub-ledger/types";
import type {FinanceAssetAccount, FinanceRecurring, Transaction, User} from '../types';
import {storageGetRaw} from './storage';
import {closeState} from './dailyCloseState';
import {validDate, emptyUBState, type UBState} from './ub-ledger/state';
import {normalizeFinanceCatalog} from './financeCategories';
import {getCalendarCategoriesForUser} from './calendarCategories';
import {countdownCategoryNames} from './assistantCatalogs';
import {defaultArchiveCatalog} from './archives';
import {localDateKey} from './localDate';
import {currentWalletCardId} from './walletExpense';
import {timeFields,timeUsageStatus} from './assistantTimeUsage';
import {offerLabel,plainText,redactAIText} from '../electron/backup-reading.mjs';
import {nextDate, nextOccurrence, isoDay, localDay, DAY} from './boardCountdown';
import {recurringSchedule} from './recurringSchedule';
import {readCardFlow,accountCardDisplayName} from './cardFlowModel';
import {profileOf,walletQueue} from './walletBenefits';
import {walletProducts} from './walletProducts';
import {isBusinessSapphire} from './walletCardType';
import {offerGroups,offerCandidateNotice,getOffers,offerReview,offerState,validCents,type CardOffer} from './cardOffers';
import {keyOf as cardOfferKey} from './assistantOfferReview';
import {readableArchivedNode,readableFlowNodes} from './assistantFlowNodes';
import {walletView} from './assistantWallet';
import {readCardFlowActivity} from './cardFlowActivity';
import {accountCardStates, bankTransferOwnership, creditStatementSummary} from './financeAccountModel';
import {bankSpendingPreview} from './financeBankSpending';
import {getActualTotalIncome,platformIncomeOf} from './ub-ledger/income';
import {workExpenseView} from './assistantWorkExpenses';
import {payrollRows} from './assistantPayroll';
import {driverReceipts,workDaySummary} from './workDaySummary';
import {settlementView} from './assistantSettlements';
import {dailySettlementStatus} from './ub-ledger/operations';
import {operatingCostRows,isOperatingCostTable} from './assistantOperatingCosts';
import type {RewardState} from './bank-rewards/types';
import {accountStatus,ddProgress,rewardComponentProgress} from './bank-rewards/logic';

type Row = Record<string, any>;
type Request = {module:string; archived?:boolean; id?:string|number; query?:string; date?:string; from?:string; to?:string; accountId?:string; offerId?:string; platform?:WorkPlatform; vehicleId?:number; limit?:number; offset?:number;
  merchant?:string; amountCents?:number; channel?:'store'|'online'};
type Descriptor = {source:string; fields:string; day?:string; accounts?:string};
const operatingFields='transactionId date vehicleId platform type category description businessType sourceType projectId assetAccountId amount amountUsd ledgerAmount ledgerCurrency';
// A module explicitly selects its returned fields and the date used by its normal UI.
import {appearanceRows} from './assistantAppearance'
import {studioLimits} from './pageAppearance'
import {financeViewModules,financeViewRows} from './assistantFinanceViews'
const modules:Record<string,Descriptor> = {
  ...financeViewModules,
  payroll:{source:'@payroll',fields:'jobId trackId name kind effectiveDate endDate active cycle groupingOnly basis salaryCents rateCents normalMinutes overtimeMultiplier overtimeMode weeklyMinutes weekStart schedule',day:'effectiveDate'},
  payrollPeriods:{source:'@payroll',fields:'versionId jobId name kind date periodStart periodEnd cycle groupingOnly grossCents regularCents overtimeCents businessCostCents businessNetCents receivedCents minutes shiftCount transactionIds needsReview',day:'date'},
  payrollShifts:{source:'@payroll',fields:'versionId jobId name revision date start end breakMinutes minutes regularMinutes overtimeMinutes overtimeHours overtimeMultiplier overtimeBasis regularCents overtimeCents grossCents periodStart periodEnd',day:'date'},
  businessEntries:{source:'@payroll',fields:'versionId jobId name revision date note grossCents costCents netCents periodStart periodEnd',day:'date'},
  workDaySummary:{source:'@payroll',fields:'date hourlyGrossCents hourlyMinutes platformRecordedCents platformMinutes timeReview businessGrossCents businessNetCents businessKnownNetCents combinedCents linkedPayReceivedCents cashTipsCents platformOutstandingCents hourlyJobs platforms businessJobs salaryJobs payReceipts needsReview',day:'date'},
  appearance:{source:'@appearance',fields:'page name density controls base narrow'},
  workExpenses:{source:'ub:workExpenses',fields:'date vehicleId platform energyUsd washUsd tollUsd energyType energyPaymentAccountId linkedCosts',day:'date'},
  todos:{source:'todos',fields:'text color isCompleted createdAt',day:'createdAt'},
  checklists:{source:'checklists',fields:'title items createdAt updatedAt',day:'createdAt'},
  countdowns:{source:'@countdowns',fields:'title date time repeat interval intervalUnit progressStart unit category size pinned alert occurrence daysFromToday',day:'occurrence'},
  countdownCategories:{source:'@countdownCategories',fields:'name'},
  events:{source:'events',fields:'title start end type location description recurrence',day:'start'},
  calendarCategories:{source:'@calendarCategories',fields:'name color emoji isDefault'},
  journal:{source:'journal',fields:'date content mood',day:'date'},
  journalMoods:{source:'@journalMoods',fields:'label'},
  habits:{source:'habits',fields:'title logs skips misses createdAt',day:'activity'},
  books:{source:'books',fields:'title author status categories rating pageCount currentPage notes description addedAt startedAt finishedAt',day:'addedAt'},
  archives:{source:'archives',fields:'name affiliation category groupId description phone email createdAt',day:'createdAt'},
  archiveCategories:{source:'@archiveCategories',fields:'name'},
  archiveGroups:{source:'@archiveGroups',fields:'name'},
  transactions:{source:'transactions',fields:'type amount date category description tags projectId assetAccountId assetDate sourceType sourceId ubDailyExpense vehicleId platform businessType incomeClass incomeType',day:'date',accounts:'assetAccountId'},
  bankSpending:{source:'@bankSpending',fields:'date type category description amount projectId assetAccountId bankSpendingStatus',day:'date',accounts:'assetAccountId'},
  subscriptions:{source:'finance_recurring',fields:'type amount category description frequency startDate nextDate dueDate paymentAccountId projectId tags platform vehicleId expenseLinks',day:'dueDate',accounts:'paymentAccountId'},
  accounts:{source:'@accounts',fields:'name accountType originalWalletCardId active deleted inFoldedGroup openingDate openingBalanceCents openingBalanceKnown repaymentDay balanceCents availableCents debtCents limitCents creditLimitCents dueDate remainingDueCents billSource billNote bankSynced',accounts:'id'},
  projects:{source:'@projects',fields:'name role active'},
  categories:{source:'@categories',fields:'name active'},
  reminders:{source:'profile:financeReminders',fields:'text date completedAt',day:'date'},
  budgets:{source:'finance_budgets',fields:'category amount projectId period startMonth',day:'startMonth'},
  goals:{source:'finance_goals',fields:'name currentAmount targetAmount targetDate',day:'targetDate'},
  debts:{source:'finance_debts',fields:'name balance rate minPayment dueDay'},
  transfers:{source:'@transfers',fields:'date amountCents fromAccountId toAccountId fromDate toDate note source',day:'date',accounts:'fromAccountId toAccountId'},
  walletCards:{source:'@walletCards',fields:'name stage accountId originalWalletCardId cardType color active libraryArchived monthlyFeeCents cadence date product productName productMatch rewardPlan opened bill due uberTier revision benefits officialSources offers offerMatches',accounts:'accountId',day:'date'},
  flowNodes:{source:'@flowNodes',fields:'name stage accountId cardType color active inLibrary walletLinkPending libraryArchived libraryDeleted monthlyFeeCents cadence incoming outgoing payoutEligible payoutChannel disabledPayoutChannels',accounts:'accountId'},
  archivedFlowNodes:{source:'@archivedFlowNodes',fields:'name stage accountId cardType color active inLibrary monthlyFeeCents cadence incoming outgoing payoutEligible payoutChannel disabledPayoutChannels archivedOn reason',accounts:'accountId'},
  flowRecords:{source:'@flowRecords',fields:'date time kind purpose from fromName merchantId merchantName to toName amountCents source status arrivedDate groupId',day:'date',accounts:'from to'},
  archivedFlowGroups:{source:'@archivedFlowGroups',fields:'archivedOn reason parts totalCents',day:'archivedOn'},
  archivedItems:{source:'@archivedItems',fields:'module recordId reason archivedAt',day:'archivedAt'},
  flowActivity:{source:'@flowActivity',fields:'date time kind purpose from fromName merchantId merchantName to toName amountCents source phase groupId recordId evidenceType',day:'date',accounts:'from to'},
  dailyClose:{source:'@dailyClose',fields:'task date status open checkedAt attemptedAt attempts nextAttempt workMinutes homeMinutes sleepMinutes unknownMinutes net living hourly livingMinutes currency review pending warnings backup',day:'date'},
  timeUsageStatus:{source:'ub:timerStatus',fields:'phase canWake needsCorrection sessionId restId workDate departedAt arrivedAt sleptAt wokeAt arrivalPlan'},
  timeUsage:{source:'ub:timerHistory',fields:'kind workDate vehicleId platform departedAt arrivedAt sleptAt wokeAt homeEndedAt lastAt arrivalPlan',day:'lastAt'},
  workIncome:{source:'ub:daily',fields:'date platform vehicleId totalIncome platformIncome baseIncome tipIncome cashTipIncome bonusIncome weeklyDriverBalance weeklyCumulative isRestDay tripCount points departureTime arrivalTime workMinutes rideSegments workMiles personalMiles energyCost tollCost notes settlementStatus settledUsd remainingSettlementUsd excessSettlementUsd',day:'date'},
  vehicles:{source:'ub:vehicles',fields:'model purchaseDate purchasePrice purchaseOdometer initialOdometer preRecoveredAmount currentOdometer notes',day:'purchaseDate'},
  weeklyCardIncome:{source:'ub:weeklyCardIncome',fields:'date amount platform accountId',day:'date',accounts:'accountId'},
  settlements:{source:'ub:settlements',fields:'paidOn amount platform notes allocations allocatedAmount matchedTransactionId',day:'paidOn'},
  archivedSettlements:{source:'ub:archivedSettlements',fields:'paidOn amount platform archivedAt reason',day:'paidOn'},
  maintenance:{source:'ub:maintenance_records',fields:operatingFields+' odometer notes',day:'date',accounts:'assetAccountId'},
  tires:{source:'ub:tire_records',fields:operatingFields+' installDate quantity brand model notes',day:'installDate',accounts:'assetAccountId'},
  insurance:{source:'ub:insurance_records',fields:operatingFields+' startDate endDate paymentDate paymentAmount company notes',day:'paymentDate',accounts:'assetAccountId'},
  registrations:{source:'ub:registration_records',fields:operatingFields+' paymentDate startDate endDate notes',day:'paymentDate',accounts:'assetAccountId'},
  healthcareSubsidies:{source:'ub:healthcare_subsidies',fields:operatingFields+' year quarter receivedDate notes',day:'receivedDate',accounts:'assetAccountId'},
  rewardOffers:{source:'rewards:offers',fields:'bankName productName activityType activityStatus activityGroup settlementMode payoutAccountId payoutKeyword accountType bonusCents currency startsOn expiresOn requirements monthlyFee archived '+
    'ddAmountCents ddAmountMode ddCount deadlineDays ddTargetDays rewardCycleCount cycleBasis cycleAnchor statementDay cycleDebitCents cycleCreditCents '+
    'payoutDays payoutAnchor payoutTiming payoutDayUnit additionalConditions minHoldDays feeNote feeMetric feeGoalCents feeBasis feeStatementDay feeFreeCycles '+
    'earlyClosePenalty applicationStatus deniedOn denialReason repeatable repeatIntervalMonths repeatAnchor docCheckedOn closureMethod '+
    'transactionGoal transactionMode transactionCycleBasis transactionCycleCount transactionStatementDay transactionDeadlineDays '+
    'depositGoalCents depositDeadlineAnchor depositDeadlineDays depositHoldBasis depositHoldDays depositHoldMonths depositStartOffsetDays depositEndOffsetDays depositRestart '+
    'rewardMode ddBonusCents depositBonusCents depositRequiresDd',day:'startsOn'},
  rewardRules:{source:'rewards:rules',fields:'offerId kind months anchor description manualResult'},
  rewardAccounts:{source:'rewards:accounts',fields:'name offerId openedOn promoRedeemedOn payoutTransactionId bonusReceivedOn bonusReceivedCents bonusSettled rewardStatus closedOn notes historyOnly depositBalances componentReceipts componentProgress ally300 periods periodRanges additionalConditionsMetOn qualifyingTransactions minHoldDays minHoldOverride closureMethod',day:'openedOn',accounts:'id'},
  rewardDd:{source:'rewards:ddEvents',fields:'kind date accountId amountCents sourceNote qualifiedDirectDeposit',day:'date',accounts:'accountId'},
  rewardTasks:{source:'rewards:tasks',fields:'offerId bankName currency title kind status startedOn qualified receivedOn receivedCents expectedCents costCents feeCents purchaseCents faceValueCents reference periods notes stages earningId earningCents '+
    'payoutAccountId costAccountId payoutKeyword costKeyword payoutDate costDate links excludedIds entryId createdAt updatedAt',day:'startedOn',accounts:'payoutAccountId costAccountId'},
  rewardEntries:{source:'rewards:entries',fields:'offerId kind date title amountCents payoutTransactionId notes',day:'date'},
};

function supportedFilters(module:string) {
  const d = modules[module], fields = d.fields.split(' ');
  return ['id','query','limit','offset',...(d.day ? (['flowActivity','walletCards','cardEligibility','taxAnnual','payrollPeriods','workDaySummary'].includes(module) ? ['date'] : ['date','from','to']) : []),
    ...(module==='walletCards' ? ['archived','merchant','amountCents','channel'] : []),...(['rewardAccounts','rewardRules','rewardTasks','rewardEntries'].includes(module) ? ['offerId'] : []),
    ...(d.accounts ? ['accountId'] : []),...(fields.includes('platform') ? ['platform'] : []),...(fields.includes('vehicleId') ? ['vehicleId'] : [])];
}

export function assistantQueryCapabilities(external=false) {
  return Object.fromEntries(Object.entries(modules).filter(([,d])=>external||d.source!=='@payroll').map(([key, d]) => [key, {
    filters:supportedFilters(key), fields:['id', ...d.fields.split(' ')], ...(d.day ? {dateField:d.day} : {}),
    ...(key==='taxAnnual'?{dateScope:'calendarYear',amount:'amountCents includes reconciliation; do not add receipts',supplement:'taxAnnual/create only for a missing annual source; query by date and returned id'}:{}),
    ...(key==='cardEligibility'?{dateScope:'asOf',estimateOnly:true}:{}),
    ...(key==='payroll'?{dateScope:'effectiveOnDay',rangeScope:'effectiveDate'}:{}),
    ...(key==='payrollPeriods'?{dateScope:'containingPeriod',amount:'grossCents is expected pay. receivedCents links existing income and must not be added to ledger totals.'}:{}),
    ...(key==='workDaySummary'?{dateScope:'singleDay',readOnly:true,currency:'USD',
      amount:'combinedCents = hourly gross estimate + driver reports including cash tips + known business net. Excludes salary contracts and business entries missing costs. Never add tips, settlements or deposits again.',
      minutes:'hourlyMinutes and platformMinutes sum recorded durations separately. Platforms or jobs may overlap. Do not claim a unique elapsed total.',
      timeReview:'overlapMinutes measures local clock windows only. includesPlatformWindow indicates a possible online window, not continuous work. Do not infer missing times or break positions. Keep earnings unchanged.',
      receipts:'linkedPayReceivedCents uses existing income by posting date. paidOnDateCents uses recorded settlements. outstandingCents uses current allocations to this work day, null if unknown.'}:{}),
    ...(key==='rewardTasks'?{amount:'Task expectations are not actual income. Match links by transactionId. Do not create another transaction for a received payout.',dateScope:'startedOn',stages:nestedFields.stages.split(' '),links:nestedFields.links.split(' ')}:{}),
    ...(key==='pointAccounts'?{balance:'points includes includedEstimate; never add them together'}:{}),
    ...(key==='walletCards'?{walletProducts:walletProducts.map(({key,name,type})=>({key,name,type})),offerComparison:{
      required:['merchant'],optional:['amountCents','channel'],channels:['store','online'],currency:'USD',
      browse:'Omit either optional field to list all matching offers and terms. Never require a channel for recording usage.',
      usage:'Use the card id, card revision and the selected match’s cardOfferId for recordOfferUse only after the user confirms actual use.',
      offerChannels:['store','online','both','unknown'],unknownChannelEligible:false,
      minimum:'minCents=0 means no minimum. Missing means unknown. Only recommend eligible=true.',
      result:'offerMatches',fields:nestedFields.offerMatches.split(' '),readOnly:true,
    }}:{}),
  }]));
}

function parseRequest(value:unknown):Request {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('查询必须是 JSON 对象。');
  const q=value as Request;
  if (typeof q.module !== 'string' || !Object.hasOwn(modules,q.module)) throw new Error('查询模块无效，请查看 capabilities。');
  const allowed=new Set(['module', ...supportedFilters(q.module)]);
  for (const key of Object.keys(q)) if (!allowed.has(key)) throw new Error('此模块不支持查询条件 '+key);
  for (const k of ['date','from','to'] as const) if (q[k]!==undefined && !validDate(q[k])) throw new Error('查询日期必须是有效的 YYYY-MM-DD。');
  if (q.date && (q.from || q.to) || q.from && q.to && q.from>q.to) throw new Error('查询日期范围冲突。');
  if (q.limit!==undefined && (!Number.isSafeInteger(q.limit) || q.limit<1 || q.limit>100)) throw new Error('每页可查询 1–100 条。');
  if (q.offset!==undefined && (!Number.isSafeInteger(q.offset) || q.offset<0)) throw new Error('查询 offset 必须为非负整数。');
  for (const key of ['query','accountId','offerId'] as const) if (q[key]!==undefined && (typeof q[key]!=='string' || !q[key].trim() || q[key].length>500)) throw new Error('查询文本或账户、活动 ID 无效。');
  if (q.id!==undefined && !(typeof q.id==='string' && q.id.trim() && q.id.length<=4096 || typeof q.id==='number' && Number.isSafeInteger(q.id))) throw new Error('查询 ID 无效。');
  if (q.archived!==undefined && typeof q.archived!=='boolean') throw new Error('卡夹查询的 archived 必须是布尔值。');
  if (q.merchant!==undefined || q.amountCents!==undefined || q.channel!==undefined) {
    if (q.archived) throw new Error('已归档卡片不参与消费优惠比较。');
    if (typeof q.merchant!=='string'||!q.merchant.trim()||q.merchant.trim().length>80||
        q.amountCents!==undefined&&!validCents(q.amountCents)||
        q.channel!==undefined&&!['store','online'].includes(q.channel))
      throw new Error('查询优惠请提供 merchant（1–80 字）。可选填 amountCents（1–999999999 整数美分）和 channel（store 或 online）。');
  }
  if (q.platform!==undefined && !isWorkPlatform(q.platform)) throw new Error('工作平台无效。');
  if (q.vehicleId!==undefined && (!Number.isSafeInteger(q.vehicleId) || q.vehicleId<=0)) throw new Error('车辆 ID 无效。');
  return q;
}

function collection(key:string):Row[] {
  const raw=storageGetRaw('chronos_'+key);
  if (raw===null) return [];
  const rows=JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error('数据集合格式异常：'+key);
  return rows;
}

function offerSummary(offer:CardOffer,date:string) {
  const {start,end,rateBps,rewardCents,minCents,capCents}=offer;
  return {title:offerLabel(offer.title),merchant:offerLabel(offer.merchant),category:offerLabel(offer.category),
    state:offerState(offer,date),start,end,...offerReview(offer,date),rateBps,rewardCents,minCents,capCents};
}

type OfferRefs=Map<string,(string|undefined)[]>;
function selectedRows(user:User, q:Request, anchor:string,refs?:OfferRefs):Row[] {
  const {source}=modules[q.module], [kind,field]=source.split(':');
  const own = (key:string) => collection(key).filter(r=>r.userId===user.id);
  if(q.module==='workDaySummary'){
    const ledgers=own('ub_ledger');
    if(ledgers.length>1) throw Error('此资料的工作日报账本重复，请先核对。');
    return [workDaySummary(user,anchor,own('transactions') as Transaction[],ledgers[0] as UBState|undefined)];
  }
  if(source==='@payroll')return payrollRows(user,own('transactions') as Transaction[],q.module,q.date);
  if(source==='@financeView') return financeViewRows(user,q.module,own,anchor);
  if (kind==='profile') return user[field] || [];
  if (kind==='ub') {
    const stored=own('ub_ledger')[0], state=stored || emptyUBState(user.id);
    if(isOperatingCostTable(field)&&(!stored||state.mode==='unified')) return operatingCostRows(field,user,own('transactions') as Transaction[]);
    if(field==='settlements') return (state.settlements||[]).map(settlementView);
    if(field==='archivedSettlements') return (state.archivedSettlements||[]).map(a=>({id:a.id,paidOn:a.settlement.paidOn,
      amount:a.settlement.amount,platform:a.settlement.platform,archivedAt:a.archivedAt,reason:a.reason}));
    if(field==='workExpenses') {
      const byDay=new Map<number,Transaction[]>();
      for(const row of own('transactions') as Transaction[]) {
        if(!row.ubDailyExpense) continue;
        const dayId=row.ubDailyExpense.dailyId;
        if(!byDay.has(dayId)) byDay.set(dayId,[]);
        byDay.get(dayId).push(row);
      }
      return state.daily.map(day=>workExpenseView(day,byDay.get(day.id)||[],user));
    }
    if(field==='timerStatus') return [timeUsageStatus(state.timeUsage)];
    if(field==='timerHistory') {
      const usage=state.timeUsage;
      const present=(row:Row,kind:string)=>({...row,kind,lastAt:new Date(Math.max(...[...timeFields,'homeEndedAt'].filter(k=>row[k]).map(k=>Date.parse(row[k])))).toISOString()});
      return [...(usage?.sessions||[]).map(r=>present(r,'session')),...(usage?.rests||[]).map(r=>present(r,'rest'))];
    }
    if (field==='daily') {
      const receipts=state.mode==='unified'?driverReceipts(user,state as UBState,own('transactions') as Transaction[]):undefined;
      return (state.daily||[]).map(r=>{
        const platformIncome=platformIncomeOf(r),status=dailySettlementStatus(platformIncome,(receipts?.allocated.get(r.id)||0)/100);
        return {...r,platform:r.platform||'uber',totalIncome:getActualTotalIncome(r),platformIncome,
          ...(receipts?.review.has(r.id)?{settlementStatus:'待核对',settledUsd:null,remainingSettlementUsd:null,excessSettlementUsd:null}:
            receipts?{settlementStatus:status.status,settledUsd:status.paid,remainingSettlementUsd:status.remaining,excessSettlementUsd:status.excess}:{})};
      });
    }
    return state[field] || [];
  }
  if (kind==='rewards') {
    const states=own('bank_rewards');
    if(states.length>1) throw Error('此资料的奖励档案重复，请先核对。');
    const state=states[0] as RewardState|undefined;
    if(!state) return [];
    const belongs=(r:Row)=>r.userId===user.id;
    if(field==='tasks') {
      const offers=new Map(state.offers.filter(belongs).map(o=>[o.id,o]));
      const entries=new Map(state.entries?.filter(belongs).map(e=>[e.id,e]));
      return (state.tasks??[]).filter(t=>belongs(t)&&offers.has(t.offerId)&&(!q.offerId||t.offerId===q.offerId)).map(task=>{
        const offer=offers.get(task.offerId)!;
        const candidate=entries.get(task.entryId??'reward-task:'+task.id);
        const earning=candidate?.offerId===task.offerId&&candidate.kind==='earning'?candidate:null;
        return {...task,bankName:offer.bankName,currency:offer.currency,
          earningId:earning?.id??null,earningCents:earning?.amountCents??null};
      });
    }
    if(field==='rules'||field==='entries') return (state[field]||[]).filter(r=>belongs(r)&&(!q.offerId||q.offerId===r.offerId));
    if(field!=='accounts') return (state[field]||[]).filter(belongs);
    const offers=new Map(state.offers.filter(belongs).map(o=>[o.id,o]));
    const scoped={...state,ddEvents:state.ddEvents.filter(belongs)};
    return state.accounts.filter(a=>belongs(a)&&(!q.offerId||a.offerId===q.offerId)&&
      (q.id===undefined||a.id===q.id)&&(!q.accountId||q.accountId===a.id)).map(a=>{
      const offer=offers.get(a.offerId);
        return {...a,rewardStatus:offer?accountStatus(a,offer,scoped).key:undefined,promoRedeemedOn:a.promoRedeemedOn??null,depositBalances:a.depositBalances??[],
        componentReceipts:a.componentReceipts??{},componentProgress:offer?rewardComponentProgress(a,offer,scoped):null,
        periods:offer?.rewardCycleCount&&!offer.cycleAnchor?ddProgress(a,offer,scoped).periods:undefined,
        ally300:offer?.cycleAnchor==='ally300_first_qualified_month'?ddProgress(a,offer,scoped).ally300:undefined};
    });
  }
  switch (source) {
    case '@categories': {
      const used=['transactions','finance_recurring','finance_budgets'].flatMap(k=>own(k).map(r=>r.category));
      return normalizeFinanceCatalog(user,used).financeCategoryDefinitions;
    }
    case '@appearance':return appearanceRows(user);
    case '@projects': return normalizeFinanceCatalog(user).financeProjects;
    case '@dailyClose': return closeState(user.id).rows;
    case '@accounts': {
      const accounts = user.financeAccounts || [];
      const rows = accounts.some(a => !a.bankSynced) ? collection('transactions') as Transaction[] : [];
      const today = localDateKey();
      return accountCardStates(user, rows, today).map(state => accountQueryView(state, today));
    }
    case '@walletCards': {
      if (q.merchant!==undefined) {
        return offerGroups(user,q.merchant.trim(),q.amountCents,q.channel,anchor).map(matches=>{
          const {node}=matches[0];
          refs?.set(node.id,matches.map(m=>m.offer?.id));
          return {
            id:node.id,accountId:node.accountId,name:offerLabel(node.name),cardType:node.cardType,active:node.active,date:anchor,
            revision:profileOf(user,node.id)?.revision??0,
            offerMatches:matches.map(({offer,eligible,savingsCents,reason})=>({
              ...(offer&&offerSummary(offer,anchor)),eligible,savingsCents,reason,
            })),
          };
        });
      }
      const {nodes,libraryArchivedIds}=readCardFlow(user);
      const archived=new Set(libraryArchivedIds),deleted=new Set(user.cardFlow?.libraryDeletedIds);
      const pending=new Set(walletQueue(user,nodes).pending.map(n=>n.id));
      const visible=nodes.filter(n=>!pending.has(n.id)&&n.inLibrary!==false && !deleted.has(n.id) && archived.has(n.id)===(q.archived??false)
        && (q.id===undefined||q.id===n.id) && (!q.accountId||q.accountId===n.accountId));
      const originals=new Map(user.financeAccounts?.map(a=>[a.id,a.originalWalletCardId]));
      return visible.map(n=>({...n,originalWalletCardId:n.accountId?originals.get(n.accountId):undefined,
        libraryArchived:archived.has(n.id),...walletView(user,n.id,anchor),
        offers:getOffers(user,n.id).map(o=>offerSummary(o,anchor))}));
    }
    case '@flowNodes': return readableFlowNodes(user);
    case '@archivedFlowNodes': return (user.cardFlow?.archivedNodes||[]).map(readableArchivedNode);
    case '@transfers': {
      const bankOwns = bankTransferOwnership(user.bankImport?.records);
      return (user.financeAccountTransfers || []).map(t => ({...t, source: bankOwns(t) ? 'bank' : 'manual'}));
    }
    case '@flowRecords': return user.cardFlow?.records || [];
    case '@archivedItems': return own('assistant_archive');
    case '@archivedFlowGroups': return (user.cardFlow?.archivedGroups||[]).map(g=>({id:g.id,archivedOn:g.archivedOn,reason:g.reason,
      parts:g.records.length,totalCents:g.records.reduce((a,r)=>a+r.amountCents,0)}));
    case '@flowActivity': return readCardFlowActivity(user,own('transactions') as Transaction[],q.date || localDateKey());
    case '@bankSpending': return bankSpendingPreview(user,own('transactions') as Transaction[],own('finance_recurring') as FinanceRecurring[]);
    case '@archiveCategories': case '@archiveGroups': {
      const catalog=own('archive_catalogs')[0] || defaultArchiveCatalog(user.id);
      return source==='@archiveCategories' ? catalog.categories : catalog.groups;
    }
    case '@calendarCategories': return getCalendarCategoriesForUser(user,user.language || 'zh');
    case '@journalMoods': {
      const custom=user.journalMoods || [];
      return [...['happy','energetic','neutral','stressed','sad'].filter(id=>!custom.some(m=>m.id===id)).map(id=>({id,label:id})),...custom];
    }
    case '@countdowns': {
      const now=new Date(), today=localDay(now);
      return (user.reminderBoard?.countdowns || []).map(r=>{
        const d=q.date || q.from || q.to ? nextDate(r,new Date(anchor+'T00:00:00Z')) : nextOccurrence(r,now,today);
        return Number.isFinite(+d) ? {...r,occurrence:isoDay(d),daysFromToday:Math.round((+d-+today)/DAY)} : r;
      });
    }
    case '@countdownCategories': {
      return countdownCategoryNames(user).map(name=>({id:name,name}));
    }
    case 'finance_recurring': return own(source).map(r=>({...r,dueDate:recurringSchedule(r as FinanceRecurring,anchor).date}));
    default: return own(source);
  }
}

const offerFields='title merchant category state start end channel rateBps rewardCents minCents capCents remainingCents remainingUses reviewReason';
const nestedFields:Record<string,string>={base:Object.keys(studioLimits).join(' '),narrow:Object.keys(studioLimits).join(' '),benefits:'id title kind sub detail value period limitCents amountCents used origin date uncertain optional sources',sources:'key amountCents',officialSources:'title url',
  offers:offerFields,offerMatches:offerFields+' cardOfferId eligible savingsCents reason',
  stages:'title timing date endDate afterDays completedOn remindDays',links:'transactionId role cents',
  schedule:'start end breakMinutes',
  hourlyJobs:'jobId name shiftCount minutes grossCents',
  rideSegments:'id start end minutes amountCents',
  timeReview:'status basis windowOnly overlaps durationOnlyShiftIds platformMinutes breakPlacementUnknown',
  overlaps:'firstShiftId secondShiftId firstJobId secondJobId firstJob secondJob firstDate secondDate overlapStart overlapEnd overlapMinutes includesPlatformWindow breakPlacementUnknown',
  businessJobs:'jobId name entryId grossCents costCents netCents',
  salaryJobs:'jobId name salaryCents basis monthlyCents',
  platforms:'platform minutes recordedCents cashTipsCents allocatedCents outstandingCents paidOnDateCents',
  payReceipts:'transactionId jobId name kind amountCents',
  arrivalPlan:'id at status reason',
  ally300:'firstDeadline anchorMonth firstMetOn thisMonthCents brokenIndex deadline unverifiedCount otherConditionsPending periods',
  periods:'start end deposits spending creditSpending metOn payoutBy',qualifyingTransactions:'id date note',
  depositBalances:'id date amountCents note',componentReceipts:'dd deposit',componentProgress:'dd deposit',receipt:'date cents',
  dd:'bonusCents qualified qualifiedOn receipt deadline targetOn totalCents late',
  deposit:'bonusCents qualified qualifiedOn receipt fundingDeadline missingAnchor fundedOn holdUntil holdMet blockedByDd broken amountCents',
  items:'id text isChecked order',alert:'daysBefore time count sound',recurrence:'frequency seriesId count index',expenseLinks:'dueDate transactionId',
  ubDailyExpense:'dailyId slot',linkedCosts:'transactionId slot accountId amountUsd ledgerAmount category',allocations:'dailyId amount'};
function safeText(value:string,key:string):string {
  const stripped=value.replace(/\bdata:[a-z]+\/[a-z0-9.+-]+[;,][^\s"'<>)]*/gi,'[媒体]');
  const clean=['content','notes','description'].includes(key) && /<\/?[a-z][^>]*>/i.test(stripped) ? plainText(stripped) : stripped;
  return redactAIText(clean);
}
function project(row:Row, fields:string[], detailed:boolean,parent?:string):Row {
  const record:Row={};
  for (const key of fields) {
    if (!detailed && ['phone','email'].includes(key)) continue;
    const value=row[key];
    if (value===undefined) continue;
    if(key==='periodRanges'&&value&&typeof value==='object'){
      record[key]=Object.fromEntries(Object.entries(value).filter(([n])=>/^(0|[1-9]\d?)$/.test(n)&&Number(n)<36)
        .map(([n,r])=>[n,project(r as Row,['start','end'],detailed)]));
    } else if (Object.hasOwn(nestedFields,key) && value && typeof value==='object') {
      const keys=(parent==='componentReceipts'?nestedFields.receipt:nestedFields[key]).split(' ');
      record[key]=Array.isArray(value) ? value.map(r=>project(r,keys,detailed,key)) : project(value,keys,detailed,key);
    } else if (Array.isArray(value)) record[key]=value.filter(v=>typeof v==='string').map(v=>safeText(v,key));
    else if (typeof value==='string') {
      const clean = safeText(value,key);
      // Keep exact IDs intact even for long provider identifiers.
      record[key]=!detailed && !['id','seriesId','transactionId','key'].includes(key) && clean.length>320 ? clean.slice(0,320)+'…' : clean;
    } else if (value===null || typeof value==='number' || typeof value==='boolean') record[key]=value;
  }
  return record;
}

function accountQueryView({account, bank, amounts}: ReturnType<typeof accountCardStates>[number], today:string) {
  const credit=account.accountType==='credit';
  const bill=credit?creditStatementSummary(account,bank,today):null;
  return project({...account,...amounts,name:accountCardDisplayName(account),...(bill&&{
    dueDate:bill.date??null,remainingDueCents:bill.due,billSource:bill.billSource,billNote:bill.billNote,
  })},['id', ...modules.accounts.fields.split(' ')],true);
}

// Never include the underlying bank snapshots, masks or provider identifiers in an edit preview.
export function accountChangeView(user:User,rows:Transaction[],account:FinanceAssetAccount){
  const today=localDateKey();
  return accountQueryView(accountCardStates(user,rows,today,[account])[0],today);
}

/** Use the same allowlist and redaction for the two sides of a reward preview.
 * Evidence images, promo codes and unrelated metadata stay in the local row. */
export function rewardChangeView(module:'rewardOffers'|'rewardAccounts'|'rewardTasks',row:Row,patch:Row) {
  return project(row,['id',...modules[module].fields.split(' '),...Object.keys(patch)],true);
}

function dayValue(value:unknown, useLocalTime:boolean):string {
  if (typeof value!=='string') return '';
  if (useLocalTime && value.includes('T')) {
    const parsed=new Date(value);
    return Number.isFinite(+parsed) ? localDateKey(parsed) : '';
  }
  return value.length===7 ? value+'-01' : value.slice(0,10);
}
const normalize=(v:string)=>v.normalize('NFKC').toLocaleLowerCase().trim();
function matchesText(value:unknown,needle:string):boolean {
  if (value && typeof value==='object') return Object.values(value).some(v=>matchesText(v,needle));
  return value!==null && value!==undefined && normalize(String(value)).includes(needle);
}

export function queryAssistantRecords(user:User,input:unknown,external=false) {
  return queryRecords(user,input,external);
}

// Keep extension pairing IDs outside projection, text filtering and serialization.
// Derive the same opaque handle as walletOfferUsage for the requested page only.
export async function queryAssistantRecordsWithOfferIds(user:User,input:unknown,external=false) {
  const refs:OfferRefs=new Map();
  const result=queryRecords(user,input,external,refs);
  if(refs.size)await Promise.all(result.records.map(async row=>{
    const ids=refs.get(row.id);
    if(!ids)return;
    await Promise.all(ids.map(async(id,index)=>{
      if(id)row.offerMatches[index].cardOfferId=await cardOfferKey(user.id,row.id,id);
    }));
  }));
  return result;
}

function queryRecords(user:User,input:unknown,external:boolean,refs?:OfferRefs) {
  const request=parseRequest(input);
  const q=request.module==='walletCards'&&typeof request.id==='string'?
    {...request,id:currentWalletCardId(user,request.id)}:request;
  const d=modules[q.module];
  if(!external&&d.source==='@payroll')throw Error('工作薪资仅面向已授权的外部助手。');
  const from=q.date || q.from, to=q.date || q.to;
  const needle=q.query && normalize(q.query);
  const businessQuery=q.query&&['accounts','flowNodes','archivedFlowNodes','walletCards'].includes(q.module)&&isBusinessSapphire(q.query);
  // A recurrence query starts at its lower bound; an upper-bound-only query starts at its stored anchor.
  const anchor=from || (to ? '0001-01-01' : localDateKey());
  const fields=q.merchant!==undefined?['id','name','cardType','active','date','revision','offerMatches']:['id',...d.fields.split(' ')];
  const localDayField=q.module==='journal' || ['start','createdAt','addedAt'].includes(d.day);
  const rows=selectedRows(user,q,anchor,refs).filter(row=>{
    if (q.id!==undefined && row.id!==q.id || q.vehicleId!==undefined && row.vehicleId!==q.vehicleId) return false;
    if (q.platform && (row.platform || (q.module==='workIncome'?'uber':null))!==q.platform) return false;
    if (q.accountId) {
      const ids=d.accounts.split(' ').map(k=>row[k]);
      if (q.module==='transactions') ids.push(...(row.statementLines || []).map(line=>line.accountId));
      if (!ids.includes(q.accountId) && !(['flowActivity','flowRecords'].includes(q.module) && ids.includes('account:'+q.accountId))) return false;
    }
    // payrollRows already chose the version in force on this date. A range
    // instead searches the dates on which versions took effect.
    if ((from || to) && !(q.module==='payroll' && q.date)) {
      const inRange=(v:string)=>!!v && (!from || v>=from) && (!to || v<=to);
      if (q.module==='events') {
        const start=dayValue(row.start,true), endTime=Date.parse(row.end);
        const last = endTime>Date.parse(row.start) ? localDateKey(new Date(endTime-1)) : start;
        if (!start || to && start>to || from && last<from) return false;
      } else if(q.module==='timeUsage') {
        if(![...timeFields,'homeEndedAt'].some(k=>row[k] && inRange(dayValue(row[k],true))) && !inRange(row.workDate)) return false;
      } else if (q.module==='habits') {
        if (![...(row.logs||[]),...(row.skips||[]),...(row.misses||[])].some(inRange)) return false;
      } else if (!inRange(dayValue(row[d.day],localDayField))) return false;
    }
    if(businessQuery) return row.product==='sapphireBusiness'||isBusinessSapphire(row.name??'');
    return !needle || matchesText(project(row,fields,true),needle);
  });
  const order=(r:Row)=>q.module==='timeUsage' ? r.lastAt : dayValue(r[d.day],localDayField);
  // Keep the same savings-first ordering as the card wallet, including across pages.
  if (q.merchant===undefined) rows.sort((a,b)=>order(b).localeCompare(order(a)) || (q.module==='flowActivity' ? (b.time || '').localeCompare(a.time || '') : 0) || String(a.id).localeCompare(String(b.id)));
  const offset=q.offset??0, limit=q.limit??25;
  return {userId:user.id,module:q.module,total:rows.length,offset,limit,
    ...(q.merchant!==undefined&&(q.amountCents===undefined||q.channel===undefined)?
      {candidateOnly:true,notice:offerCandidateNotice}:{}),
    records:rows.slice(offset,offset+limit).map(r=>project(r,fields,q.id!==undefined))};
}
