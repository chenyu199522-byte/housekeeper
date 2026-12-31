import { db } from "../db";
import { financeWrite } from "../financeWriteQueue";
import {currentFinanceUser,readCollection} from '../financeCatalog';
import type {Transaction} from '../../types';
import {reconcileTasks,taskView,validPayoutAccount} from './tasks';
import {
  emptyState,
  type RewardState,
  type RewardTask,
  type ActivityEntry,
  type RewardOffer,
  type RewardAccount,
  type RewardDdEvent,
  type EligibilityRule,
} from "./types";
import { componentReceiptTotals, validateOfferEdit, validateState, todayISO, isISO } from "./logic";
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();

export const rewardRepository = {
  read(userId: string): RewardState {
    return structuredClone(db.bankRewards.read(userId) || emptyState(userId));
  },
  async mutate(
    userId: string,
    change: (state: RewardState) => void,
  ): Promise<RewardState> {
    return financeWrite(async () => {
      const state = this.read(userId);
      const previous = structuredClone(state);
      change(state);
      if (state.tasks?.length||previous.tasks?.length||state.offers.some(o=>o.payoutAccountId)) {
        const owner=currentFinanceUser(userId);
        for (const o of state.offers) if(o.payoutAccountId&&o.payoutAccountId!==previous.offers.find(p=>p.id===o.id)?.payoutAccountId&&
          !validPayoutAccount(owner,o.payoutAccountId))throw Error('请指定本资料有效收款账户。');
        reconcileTasks(state,owner,readCollection<Transaction>('chronos_transactions'),previous);
      }
      validateState(state);
      await db.bankRewards.commit(state);
      window.dispatchEvent(new CustomEvent("katanos:bank-rewards-changed"));
      return state;
    });

  },
  saveOffer(userId: string, input: RewardOffer, rules: EligibilityRule[], opening?: {openedOn:string;promoRedeemedOn?:string|null}) {
    return this.mutate(userId, (s) => {
      const existing = s.offers.find((o) => o.id === input.id);
      if (input.id && !existing) throw new Error("活动不存在。");
      if (!existing && input.cycleAnchor) throw new Error('首期达标规则只用于指定的已有活动。');
      if (existing) validateOfferEdit(s,existing,input);
      const previousHold = existing?.minHoldDays;
      const offer = {
        ...input,
        id: existing?.id || id(),
        userId,
        bankName: input.bankName.trim(),
        createdAt: existing?.createdAt || now(),
        updatedAt: now(),
      };
      // Save the application and first account in the same validated commit.
      if (opening && offer.activityType !== "long_term" && offer.applicationStatus === "opened" &&
          !s.accounts.some(a => a.offerId === offer.id && !a.historyOnly)) {
        if (!isISO(opening.openedOn)) throw new Error("请填写实际开户日期。");
        s.accounts.push({id:id(),userId,offerId:offer.id,name:"",openedOn:opening.openedOn,
          ...(opening.promoRedeemedOn!==undefined?{promoRedeemedOn:opening.promoRedeemedOn}:{}),
          closedOn:null,bonusReceivedOn:null,bonusReceivedCents:null,minHoldDays:offer.minHoldDays,
          notes:"",closureMethod:offer.closureMethod,historyOnly:false,minHoldOverride:false,
          syncIncome:false,exchangeRate:null,incomeCurrency:"USD",createdAt:now(),updatedAt:now()});
      }
      if(offer.rewardMode==='separate')offer.bonusCents=(offer.ddBonusCents||0)+(offer.depositBonusCents||0);
      if (offer.applicationStatus !== "denied") {
        offer.deniedOn = null;
        if (
          offer.applicationStatus === "unreviewed" ||
          offer.applicationStatus === "opened"
        )
          offer.denialReason = "";
      }
      for (const account of s.accounts.filter(a => a.offerId === offer.id && !a.historyOnly)) {
        if (!account.minHoldOverride && account.minHoldDays === previousHold) account.minHoldDays = offer.minHoldDays;
      }
      s.offers = [...s.offers.filter((o) => o.id !== offer.id), offer];
      s.rules = [
        ...s.rules.filter((r) => r.offerId !== offer.id),
        ...rules.map((r) => ({
          ...r,
          id: r.id || id(),
          userId,
          offerId: offer.id,
        })),
      ];
    });
  },
  saveTask(userId:string,input:RewardTask) {
    return this.mutate(userId,s=>{
      const tasks=s.tasks??=[],old=tasks.find(t=>t.id===input.id);
      if(input.id&&(!old||old.offerId!==input.offerId||old.updatedAt!==input.updatedAt))
        throw Error('兼职项目已变化，请重新打开。');
      const time=now();
      const next={...structuredClone(input),id:old?.id||id(),createdAt:old?.createdAt||time,updatedAt:time,userId};
      const excluded=new Set([...(old?.excludedIds||[]),...(next.excludedIds||[])]);
      for(const l of old?.links||[])excluded.add(l.transactionId);
      for(const l of next.links||[])excluded.delete(l.transactionId);
      if(excluded.size)next.excludedIds=[...excluded];
      if(old)Object.assign(old,next);else tasks.push(next);
    });
  },
  deleteTask(userId:string,taskId:string){
    return this.mutate(userId,s=>{
      const t=s.tasks?.find(t=>t.id===taskId);
      if(!t)throw Error('项目不存在。');
      if(t.receivedOn||t.links?.length)throw Error('请先撤销到账或解除流水关联。');
      s.tasks=s.tasks!.filter(t=>t.id!==taskId);
    });
  },
  confirmTask(userId:string,taskId:string|string[],date=todayISO()){
    return this.mutate(userId,s=>{
      const ids=Array.isArray(taskId)?taskId:[taskId];
      const tasks=s.tasks?.filter(t=>ids.includes(t.id))||[];
      if(!ids.length||tasks.length!==ids.length)throw Error('项目不存在或重复选择。');
      const first=tasks[0],o=s.offers.find(o=>o.id===first.offerId);
      if(!o||o.archived)throw Error('项目平台不存在或已归档。');
      const stamp=now();
      for(const t of tasks){
        const v=taskView(t,date);
        if(v.received||t.status!=='active'||!t.expectedCents)throw Error('请确认项目尚未到账且已填写金额。');
        if(tasks.length>1&&(!v.awaitingPayment||first.offerId!==t.offerId||!first.payoutDate||
          first.payoutDate!==t.payoutDate||o.settlementMode!=='quarterly'||
          (t.payoutAccountId||o.payoutAccountId)!==(first.payoutAccountId||o.payoutAccountId)))
          throw Error('仅可合并同平台、同收款账户和同一结算日的待收项目。');
        t.receivedOn=date;t.receivedCents=t.expectedCents;t.updatedAt=stamp;
      }
    });
  },
  revokeTask(userId:string,taskId:string){
    return this.mutate(userId,s=>{
      const t=s.tasks?.find(t=>t.id===taskId);
      if(!t?.receivedOn||t.links?.some(l=>l.role==='payout'))throw Error('仅可撤销未关联银行收款的手工到账。');
      delete t.receivedCents;delete t.receivedOn;delete t.entryId;t.status='active';t.updatedAt=now();
    });
  },
  saveEntry(userId: string, input: ActivityEntry) {
    return this.mutate(userId, s => {
      const offer = s.offers.find(o => o.id === input.offerId);
      if (!offer || offer.activityType !== "long_term") throw new Error("请选择长期活动。");
      const previous = s.entries?.find(e => e.id === input.id);
      if (previous && previous.offerId !== input.offerId) throw new Error("不能把记录移到其他活动。");
      const entry = {...input, id: input.id || id(), userId, createdAt: previous?.createdAt || now(), updatedAt: now()};
      s.entries = [...(s.entries || []).filter(e => e.id !== entry.id), entry];
      offer.updatedAt = now();
    });
  },
  deleteEntry(userId: string, entryId: string) {
    return this.mutate(userId, s => {
      const entry = s.entries?.find(e => e.id === entryId);
      if (!entry) throw new Error("记录不存在。");
      s.entries = s.entries!.filter(e => e.id !== entryId);
      const offer = s.offers.find(o => o.id === entry.offerId);
      if (offer) offer.updatedAt = now();
    });
  },
  saveAccount(userId: string, offerId: string, input: Partial<RewardAccount>, options: { newAccount?: boolean; creationId?: string } = {}) {
    return this.mutate(userId, (s) => {
      const o = s.offers.find((o) => o.id === offerId);
      if (!o) throw new Error("活动不存在。");
      if (o.activityType === "long_term") throw new Error("长期活动请使用收益、存入或提取记录。");
      const previous = input.id
        ? s.accounts.find((a) => a.id === input.id && a.offerId === offerId)
        : options.creationId ? s.accounts.find(a => a.id === options.creationId)
        : !options.newAccount && !input.historyOnly ? s.accounts.filter(a => a.offerId === offerId && !a.historyOnly).sort((a,b) => b.openedOn.localeCompare(a.openedOn) || b.updatedAt.localeCompare(a.updatedAt))[0] : null;
      if (input.id && !previous) throw new Error("账户不存在。");
      const a: RewardAccount = {
        id: options.creationId || id(),
        userId,
        offerId,
        name: "",
        openedOn: todayISO(),
        closedOn: null,
        bonusReceivedOn: null,
        bonusReceivedCents: null,
        minHoldDays: input.historyOnly ? null : o.minHoldDays,
        notes: "",
        closureMethod: o.closureMethod,
        historyOnly: false,
        minHoldOverride: false,
        syncIncome: false,
        exchangeRate: null,
        incomeCurrency: "USD",
        createdAt: now(),
        updatedAt: now(),
        ...previous,
        ...input,
      };
      a.id = previous?.id || a.id;
      a.userId = userId;
      a.offerId = offerId;
      a.updatedAt = now();
      if (o.rewardMode==='separate') {
        if (a.componentReceipts!==undefined) {
          if (previous && !previous.componentReceipts && (previous.bonusReceivedOn || previous.bonusReceivedCents!=null))
            throw new Error('原账户有未分项的到账记录，请先核对并撤销原到账记录。');
          Object.assign(a,componentReceiptTotals(a.componentReceipts));
        } else if ((a.bonusReceivedOn || a.bonusReceivedCents!=null) &&
          (a.bonusReceivedOn!==previous?.bonusReceivedOn || a.bonusReceivedCents!==previous?.bonusReceivedCents)) {
          throw new Error('分开领奖的活动须按分项登记到账。');
        }
      } else if (!a.bonusReceivedOn) a.bonusReceivedCents = null;
      if (!a.bonusReceivedOn || a.bonusReceivedCents==null ||
          (input.bonusSettled===undefined && (a.bonusReceivedOn!==previous?.bonusReceivedOn ||
           a.bonusReceivedCents!==previous?.bonusReceivedCents))) delete a.bonusSettled;
      s.accounts = [...s.accounts.filter((x) => x.id !== a.id), a];
      o.updatedAt = now();
      if (!a.historyOnly) o.applicationStatus = "opened";
    });
  },
  saveDepositBalance(userId:string,accountId:string,row:import('./types').DepositBalance) {
    return this.mutate(userId,s=>{
      const a=s.accounts.find(a=>a.id===accountId);if(!a)throw new Error('账户不存在。');
      a.depositBalances=[...(a.depositBalances||[]).filter(r=>r.id!==row.id),row];
      a.updatedAt=now();
    });
  },
  deleteDepositBalance(userId:string,accountId:string,rowId:string) {
    return this.mutate(userId,s=>{
      const a=s.accounts.find(a=>a.id===accountId);if(!a)throw new Error('账户不存在。');
      a.depositBalances=(a.depositBalances||[]).filter(r=>r.id!==rowId);a.updatedAt=now();
    });
  },
  saveQualifyingTransaction(userId:string,accountId:string,row:{id:string;date:string;note:string}) {
    return this.mutate(userId,s=>{
      const a=s.accounts.find(a=>a.id===accountId);if(!a)throw new Error('账户不存在。');
      a.qualifyingTransactions=[...(a.qualifyingTransactions||[]).filter(r=>r.id!==row.id),row];a.updatedAt=now();
    });
  },
  deleteQualifyingTransaction(userId:string,accountId:string,rowId:string) {
    return this.mutate(userId,s=>{
      const a=s.accounts.find(a=>a.id===accountId);if(!a)throw new Error('账户不存在。');
      a.qualifyingTransactions=(a.qualifyingTransactions||[]).filter(r=>r.id!==rowId);a.updatedAt=now();
    });
  },
  saveDdSources(userId:string, changes:{id:string;note:string}[]) {
    return this.mutate(userId,s=>{
      for(const change of changes) {
        const event=s.ddEvents.find(e=>e.id===change.id);
        if(!event || event.kind && event.kind!=='dd')throw new Error('DD 记录已变化，请重新选择活动。');
        if(!change.note.trim())throw new Error('请补全每笔 DD 的来源备注。');
        event.sourceNote=change.note.trim();
        const account=s.accounts.find(a=>a.id===event.accountId)!;account.updatedAt=now();
        s.offers.find(o=>o.id===account.offerId)!.updatedAt=now();
      }
    });
  },
  saveRecordBatch(userId:string, accountId:string, rows:import('./types').NewAccountRecord[]) {
    return this.mutate(userId,s=>{
      const a=s.accounts.find(a=>a.id===accountId);
      if(!a || a.historyOnly)throw new Error('请选择可记录的开户账户。');
      if(!rows.length || rows.length>100)throw new Error('每次请添加 1–100 笔记录。');
      const offer=s.offers.find(o=>o.id===a.offerId)!;
      const ids=new Set([...s.ddEvents.map(e=>e.id),...(a.depositBalances||[]).map(r=>r.id)]);
      for(const [index,row] of rows.entries()) {
        if(!row.id || ids.has(row.id))throw new Error(`第 ${index+1} 笔记录重复，请重新打开窗口。`);
        ids.add(row.id);
        if(!['dd','debit','credit','balance'].includes(row.kind))throw new Error(`第 ${index+1} 笔类型无效。`);
        if(!isISO(row.date) || row.date<a.openedOn || row.date>todayISO() || a.closedOn && row.date>a.closedOn)throw new Error(`第 ${index+1} 笔日期须在账户存续期间，且不能晚于今天。`);
        if(!Number.isSafeInteger(row.amountCents) || row.amountCents<0 || row.kind!=='balance' && row.amountCents===0)throw new Error(`第 ${index+1} 笔请填写有效金额。`);
        if(row.kind==='balance') {
          if(!offer.depositGoalCents)throw new Error('该活动未设置存款要求。');
          if(a.depositBalances?.some(r=>r.date===row.date))throw new Error(`第 ${index+1} 笔：同一天只保留一条余额记录，请使用“修改金额”更正。`);
          a.depositBalances=[...(a.depositBalances||[]),{id:row.id,date:row.date,amountCents:row.amountCents,note:row.note}];
        } else s.ddEvents.push({id:row.id,userId,accountId,kind:row.kind,date:row.date,amountCents:row.amountCents,sourceNote:row.note,
          ...(row.qualifiedDirectDeposit ? {qualifiedDirectDeposit:true} : {})});
      }
      a.updatedAt=now();offer.updatedAt=now();
    });
  },
  saveDd(userId: string, input: RewardDdEvent) {
    return this.mutate(userId, (s) => {
      const a = s.accounts.find((a) => a.id === input.accountId);
      if (!a) throw new Error("账户不存在。");
      const previous = s.ddEvents.find(e => e.id === input.id);
      if (previous && previous.accountId !== input.accountId) throw new Error("不能把 DD 移到另一个账户。");
      s.ddEvents = [
        ...s.ddEvents.filter((e) => e.id !== input.id),
        { ...input, id: input.id || id(), userId },
      ];
      a.updatedAt = now();
      s.offers.find((o) => o.id === a.offerId)!.updatedAt = now();
    });
  },
  deleteDd(userId: string, eventId: string) {
    return this.mutate(userId, (s) => {
      s.ddEvents = s.ddEvents.filter((e) => e.id !== eventId);
    });
  },
  revokeReceipt(userId: string, account: RewardAccount) {
    return this.saveAccount(userId, account.offerId, { id: account.id, bonusReceivedOn: null, bonusReceivedCents: null, componentReceipts:undefined });
  },
  revokeClosure(userId: string, account: RewardAccount) {
    return this.saveAccount(userId, account.offerId, { id: account.id, closedOn: null });
  },
  // Explicit correction command. Callers choose the records; no fuzzy bank/name merging.
  mergeAccounts(userId: string, canonicalId: string, duplicateIds: string[]) {
    return this.mutate(userId, s => {
      const canonical = s.accounts.find(a => a.id === canonicalId);
      if (!canonical || duplicateIds.includes(canonicalId)) throw new Error('请选择保留的账户。');
      const duplicates = s.accounts.filter(a => duplicateIds.includes(a.id));
      if (duplicates.length !== new Set(duplicateIds).size || duplicates.some(a => a.offerId !== canonical.offerId)) throw new Error('只能合并同一活动的明确重复账户。');
      s.ddEvents = s.ddEvents.map(e => duplicateIds.includes(e.accountId) ? { ...e, accountId: canonicalId } : e);
      s.accounts = s.accounts.filter(a => !duplicateIds.includes(a.id));
      canonical.updatedAt = now();
    });
  },
  archive(userId: string, offerId: string) {
    return this.mutate(userId, (s) => {
      const o = s.offers.find((o) => o.id === offerId);
      if (o) {
        o.archived = !o.archived;
        o.updatedAt = now();
      }
    });
  },
  deleteOffer(userId: string, offerId: string) {
    return this.mutate(userId, (s) => {
      const accounts = new Set(
        s.accounts.filter((a) => a.offerId === offerId).map((a) => a.id),
      );
      s.offers = s.offers.filter((o) => o.id !== offerId);
      s.accounts = s.accounts.filter((a) => a.offerId !== offerId);
      s.ddEvents = s.ddEvents.filter((e) => !accounts.has(e.accountId));
      s.rules = s.rules.filter((r) => r.offerId !== offerId);
      if (s.entries) s.entries = s.entries.filter(e => e.offerId !== offerId);
      if (s.tasks) s.tasks=s.tasks.filter(t=>t.offerId!==offerId);
    });
  },
  deleteAccount(userId: string, accountId: string) {
    return this.mutate(userId, (s) => {
      s.accounts = s.accounts.filter((a) => a.id !== accountId);
      s.ddEvents = s.ddEvents.filter((e) => e.accountId !== accountId);
    });
  },
};
export function toCsv(state: RewardState): string {
  const cell = (v: unknown) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const rows: unknown[][] = [
    [
      "机构 / 平台",
      "活动 / 产品",
      "币种",
      "广告奖励",
      "账户",
      "开户日期",
      "实际到账金额",
      "到账日期",
      "关户日期",
      "最低持有天数",
      "历史账户",
      "活动来源",
      "备注", "活动类型", "记录类型", "记录金额", "记录日期", "记录名称", "推荐链接", "DD奖励到账金额", "DD奖励到账日期", "存款奖励到账金额", "存款奖励到账日期", "存款要求金额", "优惠码",
    ],
  ];
  for (const o of state.offers) {
    if (o.activityType === "long_term") {
      const entries = (state.entries || []).filter(e => e.offerId === o.id);
      for (const e of entries.length ? entries : [undefined]) rows.push([
        o.bankName, o.productName, o.currency, "", "", "", "", "", "", "", "", o.sourceUrl, e?.notes || o.notes,
        "长期活动", e ? {earning:"收益",deposit:"存入",withdrawal:"提取"}[e.kind] : "", e ? e.amountCents / 100 : "", e?.date, e?.title, o.referralUrl,
      ]);
      continue;
    }
    const accounts = state.accounts.filter((a) => a.offerId === o.id);
    for (const a of accounts.length ? accounts : [undefined])
      rows.push([
        o.bankName,
        o.productName,
        o.currency,
        o.bonusCents === null ? "" : o.bonusCents / 100,
        a?.name,
        a?.openedOn,
        a?.bonusReceivedCents === null || a?.bonusReceivedCents === undefined
          ? ""
          : a.bonusReceivedCents / 100,
        a?.bonusReceivedOn,
        a?.closedOn,
        a?.minHoldDays,
        a?.historyOnly ? "是" : "否",
        o.sourceUrl,
        a?.notes || o.notes, "一次性活动", "", "", "", "", o.referralUrl,
        a?.componentReceipts?.dd ? a.componentReceipts.dd.cents/100 : "",a?.componentReceipts?.dd?.date,
        a?.componentReceipts?.deposit ? a.componentReceipts.deposit.cents/100 : "",a?.componentReceipts?.deposit?.date,
        o.depositGoalCents!=null?o.depositGoalCents/100:"",o.promoCode,
      ]);
  }
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
