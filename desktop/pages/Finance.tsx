/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import WheelInput from '../components/date/WheelInput';
import {accountLabels} from '../services/cardFlowPresentation';
import { type WorkPlatform } from "../services/ub-ledger/types";
import SettingsSelect from "../components/SettingsSelect";
import SubscriptionManager from "../components/SubscriptionManager";
import '../components/finance-planning.css';
import { bankRewardsName, financeButtonStyle } from '../services/financeButtonAppearance';
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import FinanceOverview from "../components/FinanceOverview";
import CardFlowWorkspace, {type AssetView} from "../components/CardFlowWorkspace";
import "../components/finance-dashboard-layout.css";
import "../components/finance-workspace.css";
import "../components/finance-compact.css";
import { subscriptionMoney } from '../services/subscriptionPresentation';
import { financePeriodStatement } from '../services/financePeriodStatement';
import { budgetExpenseScope, budgetSpent, budgetStatus } from '../services/financeBudgetTrace';
import { financeAIContext } from '../services/financeAIContext';
import DailyBrief from "../components/DailyBrief";
import { WorkNavigation, type FinanceOrigin, type LedgerView } from "../components/WorkNavigation";
import { modulesService } from "../services/modules";
import FinanceStatementImport from "../components/FinanceStatementImport";
import BankAutoImport from "../components/BankAutoImport";
import FinanceTransactionLedger from "../components/FinanceTransactionLedger";
import { legacyRepayment } from "../services/debtPayments";
import { bankSpendingPreview } from "../services/financeBankSpending";
import { FinanceAccountManager, FinanceAccountSelect, LinkedAccountAssignment } from '../components/FinanceAssets';
import { useLocalToday } from '../services/useLocalToday';
import { monthRange, shiftMonth } from '../services/ub-ledger/view';
import { localToday, validDate } from '../services/ub-ledger/state';
import {
  classifyIncome,
  sourceLabel,
} from "../services/financeIncome";
import FinanceCatalogManager from "../components/FinanceCatalogManager";
import FinanceFilterMenu from "../components/FinanceFilterMenu";
import FinanceCatalogPicker from "../components/FinanceCatalogPicker";
import FinanceProjectFields from "../components/FinanceProjectFields";
import { Button as UBButton, Modal as UBModal, ErrorNote } from "../components/ub/UI";
import {
  projectDefinitions,
  categoryDefinitions,
  projectLabel,
  PERSONAL_PROJECT,
  normalizeFinanceCatalog,
} from "../services/financeCategories";
import { FINANCE_EVENT } from "../services/financeCatalog";
import { navigateTo, peekNavigation, takeNavigation, type NavigationRequest } from "../services/navigation";
import React, {
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
} from "react";
import {
  User,
  Transaction,
  FinanceBudget,
  FinanceDebt,
  FinanceGoal,
  FinanceRecurring,
} from "../types";
import { db } from "../services/db";
import { lastFinanceView, loadFinanceView } from "../services/financeViewData";
import {useAIContext} from '../services/aiContext';
import { useTranslation } from "../services/useTranslation";
import {
  getFinanceCategoryLabel,
} from "../services/financeCategories";
import DatePicker from "../components/DatePicker";
import { DateWheel, type DateWheelHandle } from "../components/date/WheelDatePicker";
import NumberInput from "../components/NumberInput";
import RequiredInput from "../components/RequiredInput";
import RequiredNumberInput from "../components/RequiredNumberInput";
import {
  Search,
  SlidersHorizontal,
  Tags,
  Layers,
  LayoutDashboard,
  Landmark,
  ArrowRightLeft,
  Folder,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Calendar,
  Coins,
  CreditCard,
  Download,
  Info,
  Minus,
  PiggyBank,
  Plus,
  Sparkles,
  Target,
  Wallet,
  X,
} from "lucide-react";

import ModalPortal from "../components/ModalPortal";

import BankRewards from "./bank-rewards/BankRewards";
import { createCurrencyFormatter } from "./finance/utils";

interface FinanceProps {
  user: User;
}

type TxType = "income" | "expense";

type FinanceRangeDraft = { start: string; end: string; field: 'start' | 'end' };

function validFinanceRange({start, end}: FinanceRangeDraft) {
  return validDate(start) && validDate(end) && start <= end;
}

type ViewTab = LedgerView["tab"];

// Resolve before mounting the workspace so targeted links open directly on their destination.
function financeDestination(request: NavigationRequest | null): ViewTab {
  if (!request) return 'cardFlow';
  if (window.katanos?.demoMode && request.preview)
    return ['cardFlow','rewardAssets','wallet'].includes(request.preview) ? 'cardFlow' : 'bankRewards';
  if (request.budgetId || request.goalId) return 'planning';
  if (request.recurringId) return 'overview';
  if (request.assetAccountId) return 'cardFlow';
  if (request.rewardOfferId) return 'bankRewards';
  if (request.transactionId || request.financeFilter || request.expense ||
      request.incomeClass || request.action === 'newTransaction') return 'overview';
  return 'cardFlow';
}

const Finance: React.FC<FinanceProps> = ({ user }) => {
  const today = useLocalToday();
  const accountNames = React.useMemo(()=>accountLabels(user.financeAccounts),[user.financeAccounts]);
  const { origin, visit } = React.useContext(WorkNavigation);
  const [returned] = useState(() => origin?.userId === user.id ? origin : undefined);
  const costLink = useRef<HTMLButtonElement>(null);
  const { t } = useTranslation();
  const [initial] = useState(() => lastFinanceView(user));
  const [allTransactions, setTransactions] = useState<Transaction[]>(initial?.data[0] ?? []);
  const [budgets, setBudgets] = useState<FinanceBudget[]>(initial?.data[1] ?? []);
  const [goals, setGoals] = useState<FinanceGoal[]>(initial?.data[2] ?? []);
  const [debts, setDebts] = useState<FinanceDebt[]>(initial?.data[3] ?? []);
  const [recurring, setRecurring] = useState<FinanceRecurring[]>(initial?.data[4] ?? []);

  const [activeTab, setActiveTab] = useState<ViewTab>(()=>returned?.tab ?? financeDestination(peekNavigation('finance')));
  const [previewFocus,setPreviewFocus]=useState<{view:AssetView;nonce:number}>();
  const showAsset=(view:AssetView)=>{
    setPreviewFocus(previous=>({view,nonce:(previous?.nonce??0)+1}));
    setActiveTab('cardFlow');
  };
  const [sampleView,setSampleView]=useState<{area:'overview'|'one_time'|'long_term';nonce:number}>();
  const ledgerRef = useRef<HTMLElement>(null);
  const [ledgerVisit, setLedgerVisit] = useState(0);
  const openLedger = () => {
    setActiveTab('overview');
    setLedgerVisit(visit => visit + 1);
  };
  useEffect(() => {
    if (ledgerVisit) ledgerRef.current?.scrollIntoView?.({block:'nearest'});
  }, [ledgerVisit]);
  const [headerDialog, setHeaderDialog] = useState<"filters" | "more" | null>(null);
  const [bankFocus, setBankFocus] = useState<{offerId?:string;accountId?:string;nonce:number}>();
  const [planFocus, setPlanFocus] = useState<{id:string;nonce:number}>();
  const [subscriptionFocus,setSubscriptionFocus]=useState<{id:string;nonce:number}>();
  const showPlanning=user.showFinancePlanning===true;
  const previousPlanning=useRef(showPlanning);
  React.useLayoutEffect(()=>{
    if(previousPlanning.current&&!showPlanning&&activeTab==='planning')setActiveTab('overview');
    previousPlanning.current=showPlanning;
  },[showPlanning,activeTab]);
  const financeNavigation = ([
    ['cardFlow','资产',CreditCard], ['overview','支出明细',LayoutDashboard],
    ['bankRewards',bankRewardsName(user),Landmark], ['planning','规划',Calendar],
  ] as const).filter(([tab])=>tab!=='planning'||showPlanning||activeTab==='planning').map(([tab,label,Icon]) =>
    <button type="button" key={tab} data-finance-button={tab}
      style={financeButtonStyle(user.financeButtonColors,tab)} aria-current={activeTab === tab ? 'page' : undefined}
      onClick={() => {
        if(tab==='cardFlow'){showAsset('flow');return;}
        if(tab==='bankRewards'){setBankFocus(undefined);setSampleView({area:'overview',nonce:Date.now()})}
        setActiveTab(tab);
      }}
      className="fo-nav-button px-4 py-2 border text-xs font-bold">
      <Icon size={15} strokeWidth={1.7} aria-hidden="true" />{label}
    </button>);

  useEffect(() => {
    if (activeTab !== 'planning' || !planFocus) return;
    const target = planFocus.id.startsWith('goal:') ? `finance-goal-${planFocus.id.slice(5)}`
      : planFocus.id.startsWith('budget:') ? `finance-budget-${planFocus.id.slice(7)}`
      : ["goals","budgets"].includes(planFocus.id) ? `finance-${planFocus.id}` : `finance-recurring-${planFocus.id}`;
    const el=document.getElementById(target);
    if (el) {
      // A jump from a reminder is a one-time visit. Refreshes and later
      // manual visits to Planning should not pull focus back to that row.
      el.scrollIntoView({block:'center'});
      el.focus({preventScroll:true});
      setPlanFocus(undefined);
    }
  },[activeTab,planFocus,recurring,goals,budgets]);

  const [linkedTransaction, setLinkedTransaction] =
    useState<Transaction | null>(null);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [searchAccountId, setSearchAccountId] = useState<string>();
  const [showFinanceInfo, setShowFinanceInfo] = useState(false);
  const [goalContributionId, setGoalContributionId] = useState<string | null>(
    null,
  );
  const [goalContributionAmount, setGoalContributionAmount] = useState("");
  const [debtPaymentId, setDebtPaymentId] = useState<string | null>(null);
  const [debtPaymentAmount, setDebtPaymentAmount] = useState("");
  const [planningError, setPlanningError] = useState("");
  const [planEntry, setPlanEntry] = useState<'budget' | 'goal' | 'debt' | null>(null);
  const [planningSaving, setPlanningSaving] = useState(false);
  const planEntryAction = (kind: 'budget' | 'goal' | 'debt', label: string) => (
    <button type="button" className="plan-add-action" data-plan-new-text={`toggle-${kind}`}
      aria-expanded={planEntry === kind} aria-controls={`plan-entry-${kind}`} disabled={planningSaving}
      onClick={() => setPlanEntry(current => current === kind ? null : kind)}>
      {planEntry === kind ? <Minus size={14} aria-hidden="true"/> : <Plus size={14} aria-hidden="true"/>}
      {planEntry === kind ? '收起' : label}
    </button>
  );
  const planningWritePending = useRef(false);
  const runPlanningWrite = async (work: () => Promise<void>) => {
    if (planningWritePending.current) return false;
    planningWritePending.current = true;
    setPlanningSaving(true);
    setPlanningError("");
    try {
      await work();
      return true;
    } catch (error) {
      setPlanningError(error instanceof Error ? error.message : "保存失败，请重试。输入内容已保留。");
      return false;
    } finally {
      planningWritePending.current = false;
      setPlanningSaving(false);
    }
  };

  const [association, setAssociation] = useState<Partial<Transaction> & {walletCardId?:string}>({
    projectId: PERSONAL_PROJECT,
  });
  const [filterProject, setFilterProject] = useState(returned?.project ?? "all");
  const [filterIncome, setFilterIncome] = useState(returned?.income ?? "all");
  const [linkedFilter, setLinkedFilter] = useState<{
    vehicleId?: number;
    platform?: WorkPlatform;
  }>(returned?.linked ?? {});
  const transactions = useMemo(
    () => filterProject === "all" ? allTransactions
      : allTransactions.filter(tx => (tx.projectId || PERSONAL_PROJECT) === filterProject),
    [allTransactions, filterProject],
  );
  const [budgetProject, setBudgetProject] = useState<string>();
  const [showCatalog, setShowCatalog] = useState(false),
    [saveError, setSaveError] = useState(""),
    [saving, setSaving] = useState(false);
  const [amount, setAmount] = useState("");
  const [desc, setDesc] = useState("");
  const [type, setType] = useState<TxType>("expense");
  const [category, setCategory] = useState<string>("food");
  const [tagsInput, setTagsInput] = useState("");
  const [date, setDate] = useState(
    localToday,
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [amountError, setAmountError] = useState(false);
  const [descError, setDescError] = useState(false);

  const [startDate, setStartDate] = useState(() => returned?.start ?? monthRange(localToday()).start);
  const [endDate, setEndDate] = useState(() => returned?.end ?? monthRange(localToday()).end);
  const [rangePreset, setRangePreset] = useState<
    "thisMonth" | "custom"
  >(returned && returned.start.slice(0, 7) !== today.slice(0, 7) ? "custom" : returned?.preset ?? "thisMonth");
  useEffect(()=>{
    if(rangePreset==='custom') return;
    const range=monthRange(today);
    setStartDate(range.start);setEndDate(range.end);
  },[today,rangePreset]);
  const selectMonth = useCallback((month:string) => {
    if(!/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/.test(month))return;
    const range = monthRange(month+'-01');
    setStartDate(range.start);
    setEndDate(range.end);
    setRangePreset(range.start.slice(0, 7) === today.slice(0, 7) ? "thisMonth" : "custom");
  },[today]);
  const selectAdjacentMonth = (direction: -1 | 1) => selectMonth(shiftMonth(startDate,direction).slice(0,7));
  const [rangeDraft, setRangeDraft] = useState<FinanceRangeDraft | null>(null);
  const wheelRef = useRef<DateWheelHandle>(null);
  const readRangeDraft = (draft: FinanceRangeDraft) => ({
    ...draft, [draft.field]: wheelRef.current?.readValue() ?? draft[draft.field],
  });
  const rangeDraftError = rangeDraft && !validFinanceRange(rangeDraft) ? "请选择有效日期，开始日期不能晚于结束日期" : "";
  const [searchTerm, setSearchTerm] = useState(returned?.search ?? "");
  const [filterType, setFilterType] = useState<"all" | TxType>(returned?.type ?? "all");
  const [filterCategory, setFilterCategory] = useState(returned?.category ?? "all");
  const [filterTag, setFilterTag] = useState(returned?.tag ?? "all");
  const [filterAccount, setFilterAccount] = useState(returned?.account ?? "all");
  const [showLedgerFilters,setShowLedgerFilters] = useState(!!returned);
  const [budgetTrace, setBudgetTrace] = useState<FinanceOrigin["budgetTrace"]>(returned?.budgetTrace);
  const currentLedgerView = (): LedgerView => ({
    tab: activeTab, project: filterProject, income: filterIncome, type: filterType,
    category: filterCategory, tag: filterTag, account: filterAccount, search: searchTerm,
    linked: linkedFilter, start: startDate, end: endDate, preset: rangePreset,
  });
  const visitCost = () => {
    const ledger = ledgerRef.current?.querySelector('.ledger-scroll');
    visit?.('ubLedger', {
      ...currentLedgerView(), userId: user.id, budgetTrace,
      top: document.getElementById('hk-main-content')?.scrollTop ?? 0,
      ledgerTop: ledger?.scrollTop ?? 0, ledgerLeft: ledger?.scrollLeft ?? 0,
    });
  };
  React.useLayoutEffect(() => {
    if (!returned) return;
    const frame = requestAnimationFrame(() => {
      const button = costLink.current;
      if (!button || !button.isConnected) return;
      const main = button.closest('main');
      const ledger = ledgerRef.current?.querySelector('.ledger-scroll');
      if (main) main.scrollTop = returned.top;
      if (ledger) {
        ledger.scrollTop = returned.ledgerTop;
        ledger.scrollLeft = returned.ledgerLeft;
      }
      button.focus({preventScroll: true});
      button.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
    });
    return () => cancelAnimationFrame(frame);
  }, [returned]);

  const [budgetCategory, setBudgetCategory] = useState("food");
  const [budgetAmount, setBudgetAmount] = useState("");
  const [budgetAmountError, setBudgetAmountError] = useState(false);

  const [goalName, setGoalName] = useState("");
  const [goalEmoji, setGoalEmoji] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalCurrent, setGoalCurrent] = useState("");
  const [goalDate, setGoalDate] = useState("");
  const [goalNameError, setGoalNameError] = useState(false);
  const [goalTargetError, setGoalTargetError] = useState(false);

  const [debtName, setDebtName] = useState("");
  const [debtBalance, setDebtBalance] = useState("");
  const [debtRate, setDebtRate] = useState("");
  const [debtMin, setDebtMin] = useState("");
  const [debtDueDay, setDebtDueDay] = useState("");
  const [debtNameError, setDebtNameError] = useState(false);
  const [debtBalanceError, setDebtBalanceError] = useState(false);


  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const editingTx = editingId ? allTransactions.find(tx => tx.id === editingId) : undefined;
  const editingDebt = editingTx?.repaymentDebtId ? debts.find(d => d.id === editingTx.repaymentDebtId) : undefined;
  const paymentDebt = debtPaymentId ? debts.find(d => d.id === debtPaymentId) : undefined;

  const lang = user.language || "zh";
  const currencyCode = user.currency || "EUR";

  const formatCurrency = useMemo(() => createCurrencyFormatter(lang, currencyCode), [lang, currencyCode]);
  const transactionMoney = useMemo(() =>
    currencyCode === "USD" ? createCurrencyFormatter("en-US", currencyCode) : formatCurrency,
    [currencyCode, formatCurrency]);
  const projects = useMemo(() => projectDefinitions(user), [user]);
  const ledgerProjects = useMemo(() => new Map(projects.map(p => [p.id,p.name])), [projects]);
  const ledgerCategories = useMemo(() => new Map(categoryDefinitions(user).map(c => [c.id,
    c.name===c.id && (c.id==='shopping'||c.id==='medical') ? getFinanceCategoryLabel(c.id,lang,user) : c.name])), [user,lang]);

  const ledgerLabel = useCallback((id: string) =>
    ledgerCategories.get(id) || getFinanceCategoryLabel(id, lang, user), [ledgerCategories,lang,user]);

  const parseTags = (input: string) =>
    input
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);

  const toMonthKey = (value: string) => value.slice(0, 7);

  const categoryLabel = (value: string) =>
    getFinanceCategoryLabel(value, lang, user);

  const loadRevision = useRef(0);
  const loadFinanceData = async () => {
    const request = ++loadRevision.current;
    const [txs, budgetItems, goalItems, debtItems, recurringItems] = await loadFinanceView(user);
    if (request !== loadRevision.current) return;
    setTransactions(txs);
    setBudgets(budgetItems);
    setGoals(goalItems);
    setDebts(debtItems);
    setRecurring(recurringItems);
  };

  useEffect(() => {
    // Activity reconnects this subscription on return. The first fetch also
    // creates a valid snapshot even when none existed during initial render.
    if (lastFinanceView(user)?.data[0] !== allTransactions) void loadFinanceData();
    const refresh = () => void loadFinanceData();
    window.addEventListener(FINANCE_EVENT, refresh);
    window.addEventListener("katanos:bank-rewards-changed", refresh);
    return () => {
      ++loadRevision.current;
      window.removeEventListener(FINANCE_EVENT, refresh);
      window.removeEventListener("katanos:bank-rewards-changed", refresh);
    };
  }, [user.id]);

  useEffect(() => {
    const jump = () => {
      const r = takeNavigation("finance");
      if (!r) return;
      setBudgetTrace(undefined);
      if(window.katanos?.demoMode===true&&r.preview){
        if(r.preview==='cardFlow'||r.preview==='rewardAssets'||r.preview==='wallet')showAsset(r.preview==='cardFlow'?'flow':r.preview==='wallet'?'wallet':'points')
        else {setBankFocus(undefined);setSampleView({area:r.preview==='long_term'?'long_term':'one_time',nonce:Date.now()});setActiveTab('bankRewards')}
        return;
      }
      if (r.budgetId || r.goalId) {
        setActiveTab('planning');
        setPlanFocus({id:r.budgetId ? `budget:${r.budgetId}` : `goal:${r.goalId}`,nonce:Date.now()});
        return;
      }
      if (r.recurringId) {
        setActiveTab('overview');
        setSubscriptionFocus({id:r.recurringId,nonce:Date.now()});
        return;
      }
      if (r.assetAccountId) {
        setActiveTab('cardFlow');
        setSearchAccountId(r.assetAccountId);
        return;
      }
      if (r.rewardOfferId) {
        setActiveTab('bankRewards');
        setBankFocus({offerId:r.rewardOfferId,accountId:r.rewardAccountId,nonce:Date.now()});
        return;
      }
      if (financeDestination(r)==='cardFlow') {
        showAsset('flow');
        document.getElementById('hk-main-content')?.scrollTo?.(0,0);
        return;
      }
      openLedger();
      setFilterAccount('all');
      if (r.incomeClass === 'unclassified') {
        setFilterIncome('unclassified'); setFilterType('income');
        setFilterProject('all'); setLinkedFilter({}); setFilterCategory('all');
        setFilterTag('all'); setSearchTerm('');
        setStartDate('1900-01-01'); setEndDate('9999-12-31'); setRangePreset('custom');
      }
      if (r.action === 'newTransaction') {
        setEditingId(null); setAmount(''); setDesc(''); setTagsInput('');
        setType('expense'); setCategory('food'); setDate(localToday());
        setAssociation({projectId:PERSONAL_PROJECT}); setSaveError('');
        setShowQuickAdd(true);
      }
      if (r.financeFilter) {
        setLinkedFilter(r.financeFilter);
        setFilterProject(r.financeFilter.projectId || "all");
        setFilterIncome("all");
        setFilterType("all");
        setSearchTerm("");
        setFilterCategory("all");
        setFilterTag("all");
        if (r.financeFilter.date) {
          setStartDate(r.financeFilter.date);
          setEndDate(r.financeFilter.date);
          setRangePreset("custom");
        }
      }
      if (r.expense) {
        setAssociation({
          projectId: normalizeFinanceCatalog(user).uberProjectId,
          vehicleId: r.expense.vehicleId,
          platform: r.expense.platform,
        });
        setType("expense");
        setCategory("energy-electric");
        setDate(r.expense.date);
        setEditingId(null);
        setAmount("");
        setDesc("");
        setShowQuickAdd(true);
      }
      if (r.transactionId)
        void db.transactions.list(user.id).then((rows) => {
          const t = rows.find((t) => t.id === r.transactionId);
          if (!t) {
            window.dispatchEvent(new CustomEvent('katanos:notify',{detail:{title:'无法打开记录',message:'该交易已不存在，请重新搜索。',type:'error'}}));
            return;
          }
          if (t.sourceType === "uber_daily")
            setLinkedTransaction(t);
          else {
            handleEditTransaction(t);
            setShowQuickAdd(true);
          }
        });
    };
    jump();
    window.addEventListener("katanos:navigate", jump);
    return () => window.removeEventListener("katanos:navigate", jump);
  }, [user.id]);

  const bankSpending = useMemo(() => bankSpendingPreview(user, allTransactions, recurring), [user, allTransactions, recurring]);
  // Only switching into or out of an actual account filter changes the period totals.
  const statementAccount = activeTab === 'overview' && filterAccount !== 'all' ? filterAccount : undefined;
  const statement = useMemo(() => financePeriodStatement(allTransactions, recurring,
    { userId: user.id, start: startDate, end: endDate, today },
    { project: filterProject, type: filterType, income: filterIncome, category: filterCategory,
      tag: filterTag, search: searchTerm, categoryNames:ledgerCategories,
      account:statementAccount, ...linkedFilter }, bankSpending),
  [allTransactions, recurring, user.id, startDate, endDate, today, filterProject, filterType,
    filterIncome, filterCategory, filterTag, searchTerm, linkedFilter, statementAccount, ledgerCategories, bankSpending]);
  const filteredTransactions = statement.rows;

  const sortedTransactions = useMemo(() => [...filteredTransactions, ...statement.bankRows].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  ), [filteredTransactions, statement.bankRows]);

  const allTags = useMemo(() => {
    if (!showLedgerFilters) return [];
    const set = new Set<string>();
    transactions.forEach((tx) =>
      (tx.tags || []).forEach((tag) => set.add(tag)),
    );
    return Array.from(set).sort();
  }, [transactions, showLedgerFilters]);

  const stats = useMemo(() => {
    const incomeRange = statement.recorded.total;
    const expenseRange = statement.expense;
    const savingsRate =
      incomeRange > 0 ? ((incomeRange - expenseRange) / incomeRange) * 100 : 0;

    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    let currentMonthIncome = 0;
    let currentMonthExpense = 0;
    for (const tx of transactions) {
      if (tx.type === "income" && tx.date.startsWith(currentMonthKey)) currentMonthIncome += tx.amount;
      if (tx.type === "expense" && tx.date.startsWith(currentMonthKey)) currentMonthExpense += tx.amount;
    }

    // Totale debiti
    const totalDebt = debts.reduce((sum, d) => sum + d.balance, 0);

    // Totale risparmiato negli obiettivi
    const totalSaved = goals.reduce((sum, g) => sum + g.currentAmount, 0);
    const totalGoalTarget = goals.reduce((sum, g) => sum + g.targetAmount, 0);

    // Media giornaliera spese (ultimo mese)
    const daysInRange = Math.max(
      1,
      Math.ceil(
        (new Date(endDate).getTime() - new Date(startDate).getTime()) /
          (1000 * 60 * 60 * 24),
      ) + 1,
    );
    const dailyAverage = expenseRange / daysInRange;

    // Proiezione fine mese
    const daysInMonth = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
    ).getDate();
    const dayOfMonth = now.getDate();
    const projectedMonthlyExpense =
      (currentMonthExpense / dayOfMonth) * daysInMonth;

    return {
      incomeRange,
      expenseRange,
      savingsRate,
      totalDebt,
      totalSaved,
      totalGoalTarget,
      dailyAverage,
      projectedMonthlyExpense,
      currentMonthIncome,
      currentMonthExpense,
    };
  }, [transactions, statement, debts, goals, startDate, endDate, today]);

  const budgetsWithProgress = useMemo(() => {
    const monthKey = toMonthKey(endDate);
    return budgets.map((budget) => {
      const spent = budgetSpent(allTransactions, budget, monthKey);
      const pct =
        budget.amount > 0 ? Math.min(100, (spent / budget.amount) * 100) : 0;
      const remaining = Math.max(0, budget.amount - spent);
      const status = budgetStatus(spent, budget.amount);
      return { ...budget, spent, pct, remaining, status, isOverBudget: status === 'over' };
    });
  }, [budgets, allTransactions, endDate]);

  const budgetAlerts = useMemo(() => {
    return budgetsWithProgress.filter((b) => b.status !== 'normal');
  }, [budgetsWithProgress]);

  // Calcolo giorni rimanenti per obiettivi
  const goalsWithProgress = useMemo(() => {
    return goals.map((goal) => {
      const pct =
        goal.targetAmount > 0
          ? Math.min(100, (goal.currentAmount / goal.targetAmount) * 100)
          : 0;
      const remaining = Math.max(0, goal.targetAmount - goal.currentAmount);
      let daysRemaining: number | null = null;
      let monthlyNeeded: number | null = null;

      if (goal.targetDate && remaining > 0) {
        daysRemaining = Math.round((Date.parse(goal.targetDate.slice(0, 10)) - Date.parse(today)) / 86400000);
        if (daysRemaining > 0) {
          monthlyNeeded = (remaining / daysRemaining) * 30;
        }
      }

      return { ...goal, pct, remaining, daysRemaining, monthlyNeeded };
    });
  }, [goals, today]);

  const reloadLedger = async (withDebts: boolean) => {
    const [transactions, balances] = await Promise.all([
      db.transactions.list(user.id),
      withDebts ? db.financeDebts.list(user.id) : undefined,
    ]);
    setTransactions(transactions);
    if (balances) setDebts(balances);
  };

  const handleAddTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    const isAmountMissing = !amount;
    const isDescMissing = !desc.trim();
    setAmountError(isAmountMissing);
    setDescError(isDescMissing);
    if (isAmountMissing || isDescMissing) return;
    const {walletCardId,...fields}=association;
    const payload = {
      ...fields,
      amount: parseFloat(amount),
      type,
      category,
      description: desc,
      date,
      tags: parseTags(tagsInput),
    };
    setSaving(true);
    setSaveError("");
    try {
      if (editingId) {
        await db.transactions.update(editingId, payload);
      } else {
        await db.transactions.add({ userId: user.id, ...payload },walletCardId);
      }
      setAmount("");
      setDesc("");
      setTagsInput("");
      setEditingId(null);
      setAmountError(false);
      setDescError(false);
      await reloadLedger(!!editingTx?.repaymentDebtId);
      setShowQuickAdd(false);
    } catch (e) {
      setSaveError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleEditTransaction = (tx: Transaction) => {
    setAssociation({
      projectId: tx.projectId || PERSONAL_PROJECT,
      vehicleId: tx.vehicleId,
      platform: tx.platform,
      businessType: tx.businessType,
      incomeClass: tx.incomeClass,
      incomeType: tx.incomeType,
      assetAccountId: tx.assetAccountId,
      assetDate: tx.assetDate,
    });
    setSaveError("");
    setEditingId(tx.id);
    setAmount(tx.amount.toString());
    setDesc(tx.description);
    setAmountError(false);
    setDescError(false);
    setType(tx.type);
    setCategory(tx.category);
    setTagsInput((tx.tags || []).join(", "));
    setDate(tx.date.slice(0, 10));
  };

  const handleDeleteTransaction = async () => {
    if (!deleteTarget || saving) return;
    setSaving(true);
    setDeleteError("");
    try {
      await db.transactions.delete(deleteTarget.id, deleteTarget);
      await reloadLedger(!!deleteTarget.repaymentDebtId);
      setDeleteTarget(null);
      if (editingId === deleteTarget.id) resetQuickAddForm();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "删除失败，请重新核对。");
    } finally {
      setSaving(false);
    }
  };

  const handleAddBudget = async () => {
    const isAmountMissing = !budgetAmount;
    setBudgetAmountError(isAmountMissing);
    if (isAmountMissing) return;
    await runPlanningWrite(async () => {
      await db.financeBudgets.add({
        userId: user.id,
        category: budgetCategory,
        projectId: budgetProject,
        amount: parseFloat(budgetAmount),
        period: "monthly",
        startMonth: toMonthKey(endDate),
      });
      setBudgets(await db.financeBudgets.list(user.id));
      setBudgetAmount("");
      setBudgetAmountError(false);
      setPlanEntry(null);
    });
  };

  const handleAddGoal = async () => {
    const isNameMissing = !goalName.trim();
    const isTargetMissing = !goalTarget;
    setGoalNameError(isNameMissing);
    setGoalTargetError(isTargetMissing);
    if (isNameMissing || isTargetMissing) return;
    await runPlanningWrite(async () => {
    await db.financeGoals.add({
      userId: user.id,
      name: goalName,
      targetAmount: parseFloat(goalTarget),
      currentAmount: parseFloat(goalCurrent || "0"),
      targetDate: goalDate || undefined,
      emoji: goalEmoji || undefined,
    });
    const updated = await db.financeGoals.list(user.id);
    setGoals(updated);
    setGoalName("");
    setGoalTarget("");
    setGoalCurrent("");
    setGoalDate("");
    setGoalEmoji("");
    setGoalNameError(false);
    setGoalTargetError(false);
    setPlanEntry(null);
    });
  };

  const handleAddGoalContribution = async (
    goal: FinanceGoal,
    amountValue: number,
  ) => {
    if (!amountValue) return;
    return runPlanningWrite(async () => {
    const nextAmount = Math.max(0, goal.currentAmount + amountValue);
    await db.financeGoals.update(goal.id, { currentAmount: nextAmount });
    const updated = await db.financeGoals.list(user.id);
    setGoals(updated);
    });
  };

  const handleCustomGoalContribution = async () => {
    if (!goalContributionId || !goalContributionAmount) return;
    const goal = goals.find((g) => g.id === goalContributionId);
    if (!goal) return;
    const amountValue = parseFloat(goalContributionAmount);
    if (isNaN(amountValue)) return;
    if (!await handleAddGoalContribution(goal, amountValue)) return;
    setGoalContributionId(null);
    setGoalContributionAmount("");
  };

  const handleDebtPayment = async () => {
    if (!paymentDebt || !debtPaymentAmount) return;
    await runPlanningWrite(async () => {
      await db.financeDebts.repay(paymentDebt.id, Number(debtPaymentAmount), localToday(), `${t("debtPayment", lang)}: ${paymentDebt.name}`);
      await reloadLedger(true);
      setDebtPaymentId(null);
      setDebtPaymentAmount("");
    });
  };

  const resetQuickAddForm = useCallback(() => {
    setAssociation({ projectId: PERSONAL_PROJECT });
    setSaveError("");
    setAmount("");
    setDesc("");
    setType("expense");
    setCategory("food");
    setTagsInput("");
    setDate(localToday());
    setEditingId(null);
    setAmountError(false);
    setDescError(false);
    setShowQuickAdd(false);
  }, []);

  const handleAddDebt = async () => {
    const isNameMissing = !debtName.trim();
    const isBalanceMissing = !debtBalance;
    setDebtNameError(isNameMissing);
    setDebtBalanceError(isBalanceMissing);
    if (isNameMissing || isBalanceMissing) return;
    await runPlanningWrite(async () => {
    await db.financeDebts.add({
      userId: user.id,
      name: debtName,
      balance: parseFloat(debtBalance),
      rate: debtRate ? parseFloat(debtRate) : undefined,
      minPayment: debtMin ? parseFloat(debtMin) : undefined,
      dueDay: debtDueDay ? parseInt(debtDueDay, 10) : undefined,
    });
    const updated = await db.financeDebts.list(user.id);
    setDebts(updated);
    setDebtName("");
    setDebtBalance("");
    setDebtRate("");
    setDebtMin("");
    setDebtDueDay("");
    setDebtNameError(false);
    setDebtBalanceError(false);
    setPlanEntry(null);
    });
  };

  const scopeName = {overview:'支出明细',planning:'财务规划',cardFlow:'资产',bankRewards:bankRewardsName(user)}[activeTab];
  const scopeKey = [activeTab,startDate,endDate,filterType,filterProject,filterCategory,filterIncome,filterTag,searchTerm,
    statementAccount,linkedFilter.vehicleId,linkedFilter.platform,bankFocus?.nonce,planFocus?.nonce];
  const privateTab=activeTab==='bankRewards'||activeTab==='cardFlow';
  const handleAiInsight=useAIContext({
    id:user.id,key:JSON.stringify(scopeKey),label:scopeName+(privateTab?'':' · '+startDate+' 至 '+endDate),
    task:privateTab?'ask':'finance',
    missing:privateTab?'仅使用你选取或填写的内容。':'本期暂无收支、银行记录、应付订阅或预算，请调整日期或筛选。',
    text:privateTab?'':financeAIContext(statement, {start:startDate, end:endDate, currencyCode}, budgetsWithProgress),
  });

  const escapeCsvValue = (value: string) => {
    if (value.includes('"') || value.includes(",") || value.includes("\n")) {
      return `"${value.replace(/"/g, '""')}"`;
    }
    return value;
  };

  const handleExportCsv = () => {
    if (filteredTransactions.length === 0) {
      window.dispatchEvent(
        new CustomEvent("katanos:notify", {
          detail: {
            title: t("transactions", lang),
            message: t("noTransactions", lang),
            type: "info",
          },
        }),
      );
      return;
    }

    const headers = [
      t("date", lang),
      t("typeCode", lang),
      t("typeLabel", lang),
      t("categoryId", lang),
      t("categoryLabel", lang),
      t("description", lang),
      t("amount", lang),
      t("currency", lang),
      t("tags", lang),
      "incomeClass",
      "incomeType",
      "来源",
      "项目",
    ];

    const projectNames = new Map<string, string>();
    for (const { id, name } of projectDefinitions(user)) {
      // Historical duplicates use the first project in display order.
      if (!projectNames.has(id)) projectNames.set(id, name);
    }
    const rows = sortedTransactions
      .map((tx) => [
        tx.date,
        tx.type,
        t(tx.type === "income" ? "income" : "expenses", lang),
        tx.category,
        categoryLabel(tx.category),
        tx.description,
        tx.amount.toFixed(2),
        currencyCode,
        (tx.tags || []).join("; "),
        classifyIncome(tx).incomeClass || "",
        classifyIncome(tx).incomeType || "",
        sourceLabel(tx),
        projectNames.get(tx.projectId || PERSONAL_PROJECT) || tx.projectId || '个人',
      ]);

    const csv = [headers, ...rows]
      .map((row) => row.map((value) => escapeCsvValue(String(value))).join(","))
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = localToday().replace(/-/g, "");
    link.href = url;
    link.download = `katanos-finance-${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const incomeOptions = [
    ["all","全部收入分类"],["labor","劳动收入"],["extra","额外收益"],["unclassified","待分类收入"],
    ["bank_reward","银行奖励"],["cashback","返现"],["interest","利息"],["investment","投资收益"],
    ["promotion","活动奖励"],["other_extra","其他额外收益"],
  ].map(([value,label]) => ({value,label}));
  const projectOptions = [{value:"all",label:"全部项目"},...projects.map(p=>({value:p.id,label:p.name}))];
  const extraFilterCount = [filterIncome,filterCategory,filterProject,filterTag].filter(value=>value !== 'all').length + Number(!!linkedFilter.vehicleId) + Number(!!linkedFilter.platform);
  const activeFilterCount = extraFilterCount + Number(filterType !== 'all') + Number(filterAccount !== 'all') + Number(!!searchTerm);
  const showPeriodSummary = activeTab === 'overview' || activeTab === 'planning';
  const clearTransactionFilters = () => {
    setSearchTerm(""); setFilterType("all"); setFilterIncome("all"); setFilterCategory("all"); setFilterProject("all"); setFilterTag("all"); setFilterAccount("all"); setLinkedFilter({});
  };
  const openBudgetTransactions = (budget: FinanceBudget) => {
    const month = toMonthKey(endDate), scope = budgetExpenseScope(budget, month);
    setBudgetTrace({budget, month, previous:currentLedgerView()});
    clearTransactionFilters();
    setFilterType('expense'); setFilterCategory(scope.category); setFilterProject(scope.projectId);
    setStartDate(scope.start); setEndDate(scope.end); setRangePreset('custom'); openLedger();
  };
  const returnFromBudgetTrace = () => {
    if (!budgetTrace) return;
    const p=budgetTrace.previous;
    setFilterProject(p.project);setFilterIncome(p.income);setFilterType(p.type);setFilterCategory(p.category);
    setFilterTag(p.tag);setFilterAccount(p.account);setSearchTerm(p.search);setLinkedFilter(p.linked);
    setStartDate(p.start);setEndDate(p.end);setRangePreset(p.preset);setActiveTab(p.tab);
    if(p.tab==='planning')setPlanFocus({id:`budget:${budgetTrace.budget.id}`,nonce:Date.now()});
    setBudgetTrace(undefined);
  };
  const traceScope=budgetTrace ? budgetExpenseScope(budgetTrace.budget,budgetTrace.month) : undefined;
  const exactBudgetScope=!!traceScope && startDate===traceScope.start && endDate===traceScope.end &&
    filterCategory===traceScope.category && filterProject===traceScope.projectId && filterType==='expense' &&
    filterIncome==='all' && filterTag==='all' && filterAccount==='all' && !searchTerm && !linkedFilter.vehicleId && !linkedFilter.platform;

  const rangeLabel = startDate.replaceAll("-", "/") + " — " + endDate.replaceAll("-", "/");
  const selectedMonth = monthRange(startDate);
  const shortMonth = selectedMonth.start === startDate && selectedMonth.end === endDate;
  const money = useCallback((value: number) => subscriptionMoney(value, currencyCode, lang), [currencyCode, lang]);
  const expenseParts = useMemo(() => (
    <small data-header-text="subscription-note" className="hk-statement-split">
      <span>已记账支出 <b>{money(statement.recorded.expense)}</b></span>
      <span>应付订阅未抵扣 <b>{money(statement.subscriptions.remainingCents / 100)}</b></span>
      {statement.bankTotals.pending > 0 && <span data-warning>待入账暂计 <b>{money(statement.bankTotals.pending / 100)}</b></span>}
      {statement.bankTotals.postedReview > 0 && <span data-warning>银行已入账待核对 <b>{money(statement.bankTotals.postedReview / 100)}</b></span>}
      {statement.bankTotals.refunds > 0 && <span>已确认退款 <b>−{money(statement.bankTotals.refunds / 100)}</b></span>}
    </small>
  ), [money, statement]);
  // The finance filter is independent of the flow board's date and mode.
  const assetBreakdown = useMemo(() => (
    <aside className="af-period-summary" aria-label="支出构成">
      <div className="af-breakdown-heading"><strong>支出构成</strong>
        <span title={rangeLabel}>{shortMonth ? startDate.slice(0,7).replace('-', '/') : rangeLabel}</span>
      </div>
      {expenseParts}
    </aside>
  ), [expenseParts, rangeLabel, shortMonth, startDate]);
  const quickEntryButton = (
    <button
      data-finance-button="quick" style={financeButtonStyle(user.financeButtonColors,"quick")}
      onClick={() => {
        setEditingId(null);
        setAmount("");
        setDesc("");
        setTagsInput("");
        setAssociation({ projectId: PERSONAL_PROJECT });
        setSaveError("");
        setShowQuickAdd(true);
      }}
      className="finance-quick-entry px-4 py-2 rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 text-white text-xs font-bold shadow-lg shadow-emerald-500/30 hover:scale-[1.02] transition-transform flex items-center gap-2"
    >
      <Plus size={14} /> {t("quickEntry", lang)}
    </button>
  );
  const viewMonth=startDate.slice(0,7);
  const currentMonth=shortMonth&&viewMonth===today.slice(0,7);
  const monthLabel=lang==='en'
    ?new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',timeZone:'UTC'}).format(new Date(viewMonth+'-01T12:00:00Z'))
    :viewMonth.slice(0,4)+'年'+Number(viewMonth.slice(5))+'月';
  const dateControls = (
    <div role="group" aria-label="财务日期范围" className="finance-month-controls" data-finance-button="last30" data-current={currentMonth}>
      <button type="button" aria-label="上个月" title="上个月" disabled={viewMonth <= '0001-01'} onClick={()=>selectAdjacentMonth(-1)}>
        <ChevronLeft size={16} aria-hidden="true"/>
      </button>
      <button type="button" className="finance-period-button" aria-label="自选时间" aria-haspopup="dialog"
        style={financeButtonStyle(user.financeButtonColors,"last30")} aria-pressed={rangePreset==="custom"}
        title={rangeLabel} aria-description={rangeLabel} onClick={()=>setRangeDraft({start:startDate,end:endDate,field:'start'})}>
        <Calendar size={16} aria-hidden="true"/>
        <span className="finance-selected-range" aria-live="polite">{shortMonth?monthLabel:rangeLabel}</span>
      </button>
      <button type="button" aria-label="下个月" title="下个月" disabled={viewMonth >= '9999-12'} onClick={()=>selectAdjacentMonth(1)}>
        <ChevronRight size={16} aria-hidden="true"/>
      </button>
      {!currentMonth&&<button type="button" className="finance-current-jump" title={t("thisMonth", lang)}
        onClick={()=>selectMonth(today.slice(0,7))}>{t("thisMonth", lang)}</button>}
    </div>
  );
  const thisMonthButton = (
    <button type="button"
      onClick={() => {
        selectMonth(today.slice(0,7));
        setRangeDraft(null);
      }}
      data-finance-button="month" style={financeButtonStyle(user.financeButtonColors,"month")} aria-pressed={rangePreset === "thisMonth"}
      className={`px-4 py-2 rounded-full border text-xs font-bold transition-colors ${
        rangePreset === "thisMonth"
          ? "bg-white/20 text-white border-white/30"
          : "bg-white/5 text-slate-200 border-white/10 hover:bg-white/10"
      }`}
    >
      {t("thisMonth", lang)}
    </button>
  );
  const infoButton = (
    <button
      data-finance-button="info" style={financeButtonStyle(user.financeButtonColors,"info")} onClick={() => { setHeaderDialog(null); setShowFinanceInfo(true); }}
      title={t("financeInfoButton", lang)}
      aria-label={t("financeInfoButton", lang)}
      className="px-3 py-2 rounded-full bg-white/10 text-white border border-white/10 text-xs font-bold flex items-center gap-2 hover:bg-white/20"
    >
      <Info size={14} /> {t("financeInfoButton", lang)}
    </button>
  );
  const insightButton = (
    <button
      data-finance-button="ai" style={financeButtonStyle(user.financeButtonColors,"ai")} onClick={() => { setHeaderDialog(null); void handleAiInsight(); }}
      className="px-4 py-2 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-xs font-bold shadow-lg shadow-primary/30 hover:scale-[1.02] transition-transform flex items-center gap-2"
    >
      <Sparkles size={14} />{" "}
      {t("financeAiInsights", lang)}
    </button>
  );
  const exportButton = (
    <button
      data-finance-button="export" style={financeButtonStyle(user.financeButtonColors,"export")} onClick={() => { setHeaderDialog(null); handleExportCsv(); }}
      className="fo-header-export px-4 py-2 rounded-full bg-white/10 text-white border border-white/10 text-xs font-bold flex items-center gap-2 hover:bg-white/20"
    >
      <Download size={14} /> {t("exportCsv", lang)}
    </button>
  );

  return (
    <PageAppearanceEditor user={user} page={(`finance.${activeTab}`) as import("../services/pageAppearance").AppearancePage}>
    <div
      className="finance-shell min-h-0 flex flex-col gap-4 pb-4" data-finance-view={activeTab} data-card-flow={activeTab === "cardFlow" || undefined}
    >
      <div className="finance-header finance-header--overview finance-header--compact flex flex-col">
        <div className="finance-header-top">
          <h2 className="finance-header-intro"><Wallet size={18} aria-hidden="true"/>{t("financeCenterTitle", lang)}</h2>
          <div className="finance-header-actions">
            <span className="finance-edit-slot" />
            <button type="button" aria-haspopup="dialog" onClick={()=>setHeaderDialog("filters")} data-header-text="filters" data-filtered={activeFilterCount > 0 || undefined}>
              筛选{activeFilterCount > 0 && `（${activeFilterCount}）`}
            </button>
            <button type="button" aria-haspopup="dialog" onClick={()=>setHeaderDialog("more")} data-header-text="more">
              更多 <span aria-hidden="true">···</span>
            </button>
            {dateControls}
            {quickEntryButton}
          </div>
        </div>
        {showPeriodSummary && <dl className="finance-header-summary" aria-label="财务期间汇总">
          <div data-header-text="balance"><dt>期间结余</dt><dd data-balance={statement.balance < 0 ? "negative" : "positive"}>{statement.balance < 0 ? "−" : ""}{money(Math.abs(statement.balance))}</dd></div>
          <div data-header-text="income"><dt>本期收入</dt><dd>{money(statement.recorded.total)}</dd></div>
          <div data-header-text="expense"><dt>本期总支出</dt><dd>{money(statement.expense)}</dd></div>
        </dl>}
        <div className="finance-header-bottom">
          <nav aria-label="财务视图" className="finance-button-row">{financeNavigation}</nav>
          {showPeriodSummary && expenseParts}
        </div>

        {/* Alert Budget */}
        {showPlanning && activeTab !== "overview" && budgetAlerts.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex items-start gap-3">
            <AlertTriangle
              className="text-amber-400 shrink-0 mt-0.5"
              size={18}
            />
            <div className="flex-1">
              <p className="text-sm font-bold text-amber-300">
                {t("budgetAlertTitle", lang)}
              </p>
              <p className="text-xs text-amber-200/80 mt-1">
                {budgetAlerts
                  .map(
                    (b) =>
                      `${categoryLabel(b.category)} (${b.pct.toFixed(0)}%)`,
                  )
                  .join(", ")}
              </p>
            </div>
          </div>
        )}

      </div>

      {headerDialog === "filters" && <UBModal title="财务筛选" onClose={()=>setHeaderDialog(null)}>
        <div className="fo-header-filters finance-header-dialog">
          <label>收入分类<SettingsSelect aria-label="收入分类筛选" value={filterIncome} onChange={e=>{
            setFilterIncome(e.target.value);
            if (e.target.value !== "all" && filterType === "expense") setFilterType("all");
          }}>{incomeOptions.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</SettingsSelect></label>
          <label>归属项目<SettingsSelect aria-label="财务项目筛选" value={filterProject} onChange={e=>setFilterProject(e.target.value)}>
            {projectOptions.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
          </SettingsSelect></label>
          {(linkedFilter.vehicleId || linkedFilter.platform) && <UBButton onClick={()=>setLinkedFilter({})}>清除车辆 / 平台关联筛选</UBButton>}
          <UBButton aria-disabled={!activeFilterCount} onClick={()=>{if (activeFilterCount) clearTransactionFilters();}}>
            清除全部筛选（{activeFilterCount}）
          </UBButton>
        </div>
      </UBModal>}
      {headerDialog === "more" && <UBModal title="更多操作" onClose={()=>setHeaderDialog(null)}>
        <div className="finance-header-dialog finance-more-actions">
          <UBButton onClick={()=>{setHeaderDialog(null);setShowCatalog(true);}}>管理类别与项目</UBButton>
          {exportButton}{infoButton}{insightButton}
        </div>
      </UBModal>}
      {rangeDraft && <UBModal title="自选时间" onClose={()=>setRangeDraft(null)}>
        <form className="ub ub-stack" onSubmit={event=>{
          event.preventDefault();
          const selected = readRangeDraft(rangeDraft);
          if (!validFinanceRange(selected)) { setRangeDraft(selected); return; }
          setStartDate(selected.start);
          setEndDate(selected.end);
          setRangePreset("custom");
          setRangeDraft(null);
        }}>
          <div className="finance-range-fields" role="group" aria-label="选择要调整的日期">
            {(['start', 'end'] as const).map(field => {
              const label = field === 'start' ? '开始日期' : '结束日期';
              return <button key={field} type="button" aria-label={`自选${label}`} aria-pressed={rangeDraft.field === field}
                className="ub-button finance-range-field" onClick={() => setRangeDraft({...readRangeDraft(rangeDraft),field})}>
                <span>{label}</span><time dateTime={rangeDraft[field]}>{rangeDraft[field]}</time>
              </button>;
            })}
          </div>
          <DateWheel key={rangeDraft.field} ref={wheelRef} value={rangeDraft[rangeDraft.field]} label={rangeDraft.field === 'start' ? '自选开始日期' : '自选结束日期'}
            onChange={value => setRangeDraft(current => current?.field === rangeDraft.field ? {...current,[current.field]:value} : current)} />
          <ErrorNote message={rangeDraftError}/>
          <div className="ub-actions">
            {thisMonthButton}
            <button type="button" className="ub-button" onClick={()=>setRangeDraft(null)}>取消</button>
            <button type="submit" className="ub-button ub-primary" disabled={!!rangeDraftError}>应用时间</button>
          </div>
        </form>
      </UBModal>}
      {/* Tab Content */}
      {activeTab === "bankRewards" && (
        <div className="flex-1 min-h-0">
          <BankRewards user={user} focus={bankFocus} sample={sampleView} viewMonth={viewMonth} onViewMonth={selectMonth} />
        </div>
      )}
      {searchAccountId && <FinanceAccountManager user={user} initialAccountId={searchAccountId} onClose={()=>setSearchAccountId(undefined)}/>}
      {linkedTransaction && (
        <UBModal
          title="自动关联收入"
          onClose={() => setLinkedTransaction(null)}
        >
          <div className="ub-stack">
            <p>该收入与UB每日运营记录保持同步。请修改原始记录，避免两个界面分别修改同一笔钱。</p>
            <LinkedAccountAssignment key={linkedTransaction.id} user={user} transaction={linkedTransaction} onSaved={()=>{setLinkedTransaction(null);void loadFinanceData();}}/>
            <button
              className="ub-button ub-primary"
              onClick={() => {
                navigateTo({page: "ubLedger", dailyId: Number(linkedTransaction.sourceId?.replace(/:cash$/, ""))});
                setLinkedTransaction(null);
              }}
            >
              打开
              UB原始记录
            </button>
          </div>
        </UBModal>
      )}
      {showCatalog && (
        <UBModal
          title="管理财务类别与项目"
          wide
          onClose={() => setShowCatalog(false)}
        >
          <FinanceCatalogManager user={user} />
        </UBModal>
      )}
      <CardFlowWorkspace previewFocus={previewFocus} key={user.id} visible={activeTab === "cardFlow"} user={user} expenseBreakdown={assetBreakdown}
        transactions={allTransactions} plans={recurring} debts={debts} bankSpending={bankSpending}/>
      {activeTab === "overview" && (
        <FinanceOverview
          user={user}
          statement={statement}
          recurring={recurring}
          range={{start:startDate,end:endDate}}
          onSubscriptionsChanged={loadFinanceData}
          subscriptionFocus={subscriptionFocus}
          onSubscriptionFocusHandled={()=>setSubscriptionFocus(undefined)}
        >
          <section ref={ledgerRef} data-layout-box="transactions-0" aria-label="交易明细"
            className="finance-transactions-panel finance-section-panel flex flex-col gap-4">
          {(showPlanning || budgetTrace?.previous.tab==="planning") && budgetTrace && <div className="finance-budget-trace" role="status">
            <div><strong>{budgetTrace.month} · {categoryLabel(budgetTrace.budget.category)}预算明细</strong>
              <span>{budgetTrace.budget.projectId ? projectLabel(user,budgetTrace.budget.projectId) : '全部项目'} · {exactBudgetScope ? '与预算已用金额相同的实际支出' : '筛选已调整，当前列表不再等于预算已用金额'}</span></div>
            <button type="button" className="ub-button" onClick={returnFromBudgetTrace}>返回预算</button>
          </div>}
            <div className="finance-transactions-toolbar finance-section-heading">
              <div className="finance-transactions-heading">
                <h3 className="finance-section-title text-lg"><ArrowRightLeft size={17} aria-hidden="true"/>交易明细 <small className="finance-section-meta">{sortedTransactions.length} 条</small></h3>
                <DailyBrief key={user.id} user={user}/>
              </div>
              <div className="ledger-tools">
              <div className="finance-transaction-search-wrap"><Search size={15} aria-hidden="true"/><input aria-label="搜索交易" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} placeholder="搜索交易" className="finance-transaction-search" /></div>
              <div className="ledger-toolbar-menu"><FinanceFilterMenu label="交易收支类型" value={filterType} options={[{value:"all",label:"全部类型"},{value:"income",label:"收入"},{value:"expense",label:"支出"}]} onChange={value=>{setFilterType(value as "all" | TxType);setFilterIncome("all");setFilterCategory("all");}}/></div>
              <div className="ledger-toolbar-menu"><FinanceFilterMenu label="交易关联账户" searchable value={filterAccount} options={[{value:"all",label:"全部账户"},...(user.financeAccounts || []).map(a=>({value:a.id,label:accountNames.get(a.id)!+(a.deleted?'（已删除）':a.active===false?'（停用）':'')}))]} onChange={setFilterAccount}/></div>
              <button className="ub-button" aria-expanded={showLedgerFilters} aria-controls="ledger-more-filters" onClick={()=>setShowLedgerFilters(v=>!v)}><SlidersHorizontal size={15} aria-hidden="true"/>更多筛选{extraFilterCount>0 && <span> · {extraFilterCount}</span>}</button>
              {activeFilterCount > 0 && <button className="ub-button" onClick={clearTransactionFilters}><X size={14} aria-hidden="true"/>清除筛选</button>}
              </div>
            </div>
                {showLedgerFilters && <div id="ledger-more-filters" className="finance-filter-fields ub" aria-label="交易筛选">
                  {filterType !== "expense" && <label className="finance-setting-field"><span className="finance-setting-label"><Coins aria-hidden="true"/>收入细分</span><FinanceFilterMenu label="收入分类筛选" value={filterIncome} options={incomeOptions} onChange={value=>{setFilterIncome(value);if (value !== "all") setFilterType("income");}}/></label>}
                  <div className="finance-setting-field"><span className="finance-setting-label"><Layers aria-hidden="true"/>交易类别</span><FinanceCatalogPicker user={user} kind="category" presentation="menu" value={filterCategory} onChange={setFilterCategory} label="筛选类别" allLabel="全部类别" allValue="all" /></div>
                  <label className="finance-setting-field"><span className="finance-setting-label"><Folder aria-hidden="true"/>归属项目</span><FinanceFilterMenu label="财务项目筛选" value={filterProject} options={projectOptions} onChange={setFilterProject} searchable/></label>
                  <label className="finance-setting-field"><span className="finance-setting-label"><Tags aria-hidden="true"/>标签</span><FinanceFilterMenu label="交易标签筛选" value={filterTag} options={[{value:"all",label:"全部标签"},...allTags.map(tag=>({value:tag,label:tag}))]} onChange={setFilterTag} searchable/></label>
                  <button className="finance-settings-manage" onClick={()=>setShowCatalog(true)}><SlidersHorizontal aria-hidden="true"/><span>管理类别与项目</span><ChevronRight aria-hidden="true"/></button>
                  {visit && modulesService.isRouteAccessible(user, 'ubLedger') && (
                    <button type="button" className="ub-button" ref={costLink} onClick={visitCost}>消费折合工时</button>
                  )}
                  <FinanceStatementImport user={user} />
                  <BankAutoImport user={user} />
                  {(linkedFilter.vehicleId || linkedFilter.platform) && <button className="ub-button" onClick={()=>setLinkedFilter({})}>清除车辆 / 平台关联筛选</button>}
                </div>}
            <FinanceTransactionLedger rows={sortedTransactions} bankRows={statement.bankRows} plans={recurring} displayOverrides={user.transactionDisplay}
              categoryLabel={ledgerLabel}
              projectName={id=>ledgerProjects.get(id || PERSONAL_PROJECT) || id || "个人"}
              money={transactionMoney}
              onEdit={tx=>{
                if (tx.sourceType === "uber_daily") setLinkedTransaction(tx);
                else {handleEditTransaction(tx);setShowQuickAdd(true);}
              }}
              onDelete={tx=>{setDeleteError(""); tx.sourceType === "uber_daily" ? setLinkedTransaction(tx) : setDeleteTarget(tx);}}
            />
          </section>
        </FinanceOverview>
      )}

      {activeTab === "planning" && (
        <>
          <ErrorNote message={planningError} />
          <SubscriptionManager user={user} recurring={recurring} today={today} focusedId={planFocus?.id} onChanged={loadFinanceData} />
          {/* Planning Tab - Budgets, Goals, Debts, Recurring */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Budgets */}
            <div id="finance-budgets" tabIndex={-1} className="glass-panel finance-section-panel plan-section">
              <header className="finance-section-heading">
                <div><h3 className="finance-section-title"><PiggyBank size={17} aria-hidden="true"/>{t("budgets", lang)}</h3>
                  <span className="finance-section-meta" data-plan-new-text="budget-month">{toMonthKey(endDate)} · {budgetsWithProgress.length} 项预算</span></div>
                <div className="finance-section-tools">{planEntryAction('budget', t('addBudget', lang))}</div>
              </header>
              <div>
                <form id="plan-entry-budget" className="plan-entry-form space-y-3" data-plan-entry-form="" hidden={planEntry !== 'budget'}
                  onSubmit={event => {event.preventDefault();void handleAddBudget();}}>
                <fieldset disabled={planningSaving} className="space-y-3">
                <FinanceProjectFields
                  user={user}
                  value={{ projectId: budgetProject }}
                  onChange={(v) => setBudgetProject(v.projectId)}
                  all
                  details={false}
                />
                <div className="plan-budget-fields">
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] uppercase font-bold text-slate-400">
                      {t("category", lang)}
                    </label>
                    <FinanceCatalogPicker user={user} kind="category" value={budgetCategory} onChange={setBudgetCategory} label="预算类别" />
                  </div>
                  <RequiredNumberInput
                    value={budgetAmount}
                    onChange={setBudgetAmount}
                    error={budgetAmountError}
                    onErrorClear={() => setBudgetAmountError(false)}
                    label={t("amount", lang)}
                    labelClassName="text-slate-400"
                    className="flex flex-col gap-1"
                    step={0.01}
                    placeholder={t("amount", lang)}
                    lang={lang}
                    inputClassName="bg-slate-900/50 rounded-xl px-3 py-2 text-white text-sm"
                  />
                  <button
                    type="submit"
                    className="plan-save-action"
                  >
                    {t('addBudget', lang)}
                  </button>
                </div>
                </fieldset></form>
                <div className="plan-records">
                  {budgetsWithProgress.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-4">
                      {t("noBudgets", lang)}
                    </p>
                  ) : (
                    budgetsWithProgress.map((budget) => (
                      <div
                        key={budget.id}
                        id={`finance-budget-${budget.id}`} tabIndex={-1}
                        data-plan-focused={planFocus?.id===`budget:${budget.id}` || undefined}
                        className="plan-record" data-over-budget={budget.isOverBudget || undefined}
                      >
                        <div className="flex justify-between items-center text-xs text-slate-300 mb-2">
                          <span className="font-medium">
                            {categoryLabel(budget.category)} ·{" "}
                            {budget.projectId
                              ? projectLabel(user, budget.projectId)
                              : "全部项目"}
                          </span>
                          <span
                            className={
                              budget.isOverBudget ? "text-rose-300" : ""
                            }
                          >
                            <button type="button" className="fo-budget-spent" aria-label={`查看${categoryLabel(budget.category)}预算已用明细`} onClick={()=>openBudgetTransactions(budget)}>{formatCurrency(budget.spent)}</button> /{" "}
                            {formatCurrency(budget.amount)}
                          </span>
                        </div>
                        <div className="plan-progress">
                          <div
                            className={`h-full transition-all ${budget.pct > 90 ? "bg-rose-400" : budget.pct > 70 ? "bg-amber-400" : "bg-emerald-400"}`}
                            style={{ width: `${Math.min(100, budget.pct)}%` }}
                          />
                        </div>
                        <div className="flex justify-between items-center mt-2">
                          <span className="text-[10px] text-slate-400">
                            {budget.isOverBudget
                              ? `${t("overBudgetBy", lang)} ${formatCurrency(budget.spent - budget.amount)}`
                              : `${t("remaining", lang)} ${formatCurrency(budget.remaining)}`}
                          </span>
                          <button
                            disabled={planningSaving} onClick={() => runPlanningWrite(async () => {
                              await db.financeBudgets.delete(budget.id);
                              setBudgets(await db.financeBudgets.list(user.id));
                            })}
                            className="text-[10px] text-rose-300 hover:text-rose-200"
                          >
                            {t("delete", lang)}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Goals */}
            <div id="finance-goals" tabIndex={-1} className="glass-panel finance-section-panel plan-section">
              <header className="finance-section-heading">
                <div><h3 className="finance-section-title"><Target size={17} aria-hidden="true"/> {t("goals", lang)}</h3>
                {goals.length > 0 && (
                  <span className="finance-section-meta">
                    已存 {formatCurrency(stats.totalSaved)} /{" "}
                    {formatCurrency(stats.totalGoalTarget)}
                  </span>
                )}</div>
                <div className="finance-section-tools">{planEntryAction('goal', t('addGoal', lang))}</div>
              </header>
              <div>
                <form id="plan-entry-goal" className="plan-entry-form" data-plan-entry-form="" hidden={planEntry !== 'goal'}
                  onSubmit={event => {event.preventDefault();void handleAddGoal();}}>
                  <fieldset disabled={planningSaving} className="grid grid-cols-1 gap-2">
                  <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
                    <RequiredInput
                      value={goalName}
                      onChange={setGoalName}
                      error={goalNameError}
                      onErrorClear={() => setGoalNameError(false)}
                      label={t("goalName", lang)}
                      labelClassName="text-slate-400"
                      className="flex flex-col gap-1"
                      inputClassName="bg-slate-900/50 rounded-xl px-3 py-2 text-white text-sm"
                      placeholder={t("goalName", lang)}
                    />
                    <input
                      value={goalEmoji}
                      onChange={(e) => setGoalEmoji(e.target.value)}
                      placeholder="🎯"
                      className="bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2 text-white text-sm w-16 text-center"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <RequiredNumberInput
                      value={goalTarget}
                      onChange={setGoalTarget}
                      error={goalTargetError}
                      onErrorClear={() => setGoalTargetError(false)}
                      label={t("goalTarget", lang)}
                      labelClassName="text-slate-400"
                      className="flex flex-col gap-1"
                      step={0.01}
                      placeholder={t("goalTarget", lang)}
                      lang={lang}
                      inputClassName="bg-slate-900/50 rounded-xl px-3 py-2 text-white text-sm"
                    />
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] uppercase font-bold text-slate-400">
                        {t("goalCurrent", lang)}
                      </label>
                      <NumberInput
                        value={goalCurrent}
                        onChange={setGoalCurrent}
                        step={0.01}
                        placeholder={t("goalCurrent", lang)}
                        lang={lang}
                        inputClassName="bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] uppercase font-bold text-slate-400">
                        {t("date", lang)}
                      </label>
                      <DatePicker
                        value={goalDate}
                        onChange={setGoalDate}
                        lang={lang}
                        placeholder={t("date", lang)}
                        inputClassName="bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="plan-save-action"
                  >
                    <Plus size={14} /> {t("addGoal", lang)}
                  </button>
                  </fieldset></form>

                <div className="plan-records">
                  {goalsWithProgress.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-4">
                      {t("noGoals", lang)}
                    </p>
                  ) : (
                    goalsWithProgress.map((goal) => (
                      <div
                        key={goal.id}
                        id={`finance-goal-${goal.id}`} tabIndex={-1}
                        data-plan-focused={planFocus?.id===`goal:${goal.id}` || undefined}
                        className="plan-record"
                      >
                        <div className="flex justify-between items-center text-sm text-white mb-1">
                          <span className="font-medium">
                            {goal.emoji ? `${goal.emoji} ` : ""}
                            {goal.name}
                          </span>
                          <span className="text-xs text-slate-300">
                            {goal.pct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-2">
                          <span>
                            {formatCurrency(goal.currentAmount)} /{" "}
                            {formatCurrency(goal.targetAmount)}
                          </span>
                          {goal.daysRemaining !== null &&
                            goal.daysRemaining > 0 && (
                              <span>
                                {goal.daysRemaining} {t("daysLeft", lang)}
                              </span>
                            )}
                        </div>
                        <div className="plan-progress">
                          <div
                            className={`h-full transition-all ${goal.pct >= 100 ? "bg-emerald-400" : "bg-sky-400"}`}
                            style={{ width: `${goal.pct}%` }}
                          />
                        </div>
                        {goal.monthlyNeeded && goal.monthlyNeeded > 0 && (
                          <p className="text-[10px] text-slate-400 mt-1">
                            {t("saveMonthly", lang)}:{" "}
                            {formatCurrency(goal.monthlyNeeded)}
                          </p>
                        )}
                        <div className="flex items-center justify-between mt-2 gap-1">
                          <div className="flex gap-1">
                            <button
                              onClick={() =>
                                handleAddGoalContribution(goal, 10)
                              }
                              className="text-[10px] px-2 py-1 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30"
                            >
                              +{formatCurrency(10)}
                            </button>
                            <button
                              onClick={() =>
                                handleAddGoalContribution(goal, 50)
                              }
                              className="text-[10px] px-2 py-1 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30"
                            >
                              +{formatCurrency(50)}
                            </button>
                            <button
                              onClick={() => {
                                setGoalContributionId(goal.id);
                                setGoalContributionAmount("");
                              }}
                              className="text-[10px] px-2 py-1 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30"
                            >
                              +{t("custom", lang)}
                            </button>
                          </div>
                          <button
                            onClick={() => runPlanningWrite(async () => {
                              await db.financeGoals.delete(goal.id);
                              setGoals(await db.financeGoals.list(user.id));
                            })}
                            className="text-[10px] text-rose-300 hover:text-rose-200"
                          >
                            {t("delete", lang)}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Debts */}
            <div id="finance-debts" className="glass-panel finance-section-panel plan-section">
              <header className="finance-section-heading">
                <div><h3 className="finance-section-title"><CreditCard size={17} aria-hidden="true"/>{t("debts", lang)}</h3>
                {debts.length > 0 && (
                  <span className="finance-section-meta">
                    {t("total", lang)} {formatCurrency(stats.totalDebt)}
                  </span>
                )}</div>
                <div className="finance-section-tools">{planEntryAction('debt', t('addDebt', lang))}</div>
              </header>
              <div>
                <form id="plan-entry-debt" className="plan-entry-form" data-plan-entry-form="" hidden={planEntry !== 'debt'}
                  onSubmit={event => {event.preventDefault();void handleAddDebt();}}>
                <fieldset disabled={planningSaving} className="space-y-3">
              <p className="text-xs text-slate-400">
                {t("debtFormHelp", lang)}
              </p>
                <RequiredInput
                  value={debtName}
                  onChange={setDebtName}
                  error={debtNameError}
                  onErrorClear={() => setDebtNameError(false)}
                  label={t("debtName", lang)}
                  placeholder={t("debtName", lang)}
                  className="space-y-1"
                  inputClassName="w-full bg-slate-900/50 rounded-xl px-3 py-2 text-white text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <RequiredNumberInput
                    value={debtBalance}
                    onChange={setDebtBalance}
                    error={debtBalanceError}
                    onErrorClear={() => setDebtBalanceError(false)}
                    label={t("debtBalance", lang)}
                    className="space-y-1"
                    step={0.01}
                    placeholder={`${t("debtBalance", lang)} (${currencyCode})`}
                    lang={lang}
                    inputClassName="bg-slate-900/50 rounded-xl px-3 py-2 text-white text-sm"
                  />
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-slate-300">
                      {t("debtRate", lang)}
                    </label>
                    <NumberInput
                      value={debtRate}
                      onChange={setDebtRate}
                      step={0.1}
                      placeholder={`${t("debtRate", lang)} (%)`}
                      lang={lang}
                      inputClassName="bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-slate-300">
                      {t("debtMin", lang)}
                    </label>
                    <NumberInput
                      value={debtMin}
                      onChange={setDebtMin}
                      step={0.01}
                      placeholder={`${t("debtMin", lang)} (${currencyCode})`}
                      lang={lang}
                      inputClassName="bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-slate-300">
                      {t("debtDueDay", lang)}
                    </label>
                    <NumberInput
                      value={debtDueDay}
                      onChange={setDebtDueDay}
                      step={1}
                      min={1}
                      max={31}
                      placeholder={`${t("debtDueDay", lang)} (1-31)`}
                      lang={lang}
                      inputClassName="bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="plan-save-action"
                >
                  <Plus size={14} /> {t("addDebt", lang)}
                </button>

                </fieldset></form>
                <div className="plan-records">
                  {debts.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-4">
                      {t("noDebts", lang)}
                    </p>
                  ) : (
                    debts.map((debt) => (
                      <div
                        key={debt.id}
                        className="plan-record"
                      >
                        <div className="flex justify-between items-center text-sm text-white">
                          <span className="font-medium">{debt.name}</span>
                          <span className="text-rose-300 font-bold">
                            {formatCurrency(debt.balance)}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1 flex justify-between">
                          <span>
                            {debt.rate
                              ? `${debt.rate}% APR`
                              : t("noRate", lang)}
                            {debt.minPayment
                              ? ` · ${t("min", lang)}: ${formatCurrency(debt.minPayment)}`
                              : ""}
                          </span>
                          {debt.dueDay && (
                            <span>
                              {t("dueDay", lang)}: {debt.dueDay}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between mt-2 gap-1">
                          <button
                            disabled={planningSaving || debt.balance <= 0}
                            onClick={() => {
                              setPlanningError("");
                              setDebtPaymentId(debt.id);
                              setDebtPaymentAmount(
                                debt.minPayment ? String(Math.min(debt.minPayment, debt.balance)) : "",
                              );
                            }}
                            className="text-[10px] px-2 py-1 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 flex items-center gap-1"
                          >
                            <Minus size={10} /> {debt.balance === 0 ? "已还清" : t("makePayment", lang)}
                          </button>
                          <button
                            onClick={() => runPlanningWrite(async () => {
                              await db.financeDebts.delete(debt.id);
                              setDebts(await db.financeDebts.list(user.id));
                            })}
                            className="text-[10px] text-rose-300 hover:text-rose-200"
                          >
                            {t("delete", lang)}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

          </div>
        </>
      )}

      {/* Finance Info Modal */}
      <ModalPortal onEscape={() => setShowFinanceInfo(false)}>{showFinanceInfo && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
            <div role="dialog" aria-modal="true" aria-label={t("financeInfoTitle", lang)} data-hk-modal-focus tabIndex={-1} className="bg-slate-900/95 border border-white/10 rounded-2xl p-6 w-full max-w-2xl max-h-[85vh] overflow-y-auto custom-scrollbar">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <Info size={18} className="text-indigo-300" />
                  {t("financeInfoTitle", lang)}
                </h3>
                <button
                  aria-label={t('vaultInfoClose', lang)} onClick={() => setShowFinanceInfo(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X size={20} />
                </button>
              </div>
              <p className="text-sm text-slate-200 mb-3">期间结余按本期收入减去本期总支出计算，其中总支出含本期应付订阅。总资产和总负债可在「资产」的卡夹底部查看。</p>
              <p className="text-sm text-slate-200 whitespace-pre-line">
                {t("financeInfoBody", lang)}
              </p>
            </div>
          </div>
        </>}</ModalPortal>

      {/* Quick Add Modal */}
      <ModalPortal onEscape={() => { if (!saving) resetQuickAddForm(); }}>{showQuickAdd && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
            <div role="dialog" aria-modal="true" aria-label={editingId ? t("updateEntry", lang) : t("quickEntry", lang)} data-hk-modal-focus tabIndex={-1} className="finance-entry-dialog bg-slate-900/95 border border-white/10 rounded-2xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <Plus size={18} className="text-emerald-300" />
                  {editingId ? t("updateEntry", lang) : t("quickEntry", lang)}
                </h3>
                <button
                  aria-label={t('vaultInfoClose', lang)} onClick={resetQuickAddForm}
                  className="text-slate-400 hover:text-white"
                >
                  <X size={20} />
                </button>
              </div>
              <form onSubmit={handleAddTransaction} className="finance-entry-form">
                <div className="finance-entry-fields space-y-3">
                <ErrorNote message={saveError} />
                {editingDebt && <p className="text-sm text-slate-300">
                  {editingDebt.name} · 当前待还 {formatCurrency(editingDebt.balance)}，改动金额将同步调整待还余额。
                </p>}
                {legacyRepayment(editingTx) && <p className="text-sm text-amber-300">
                  旧还款没有关联具体债务，已锁定金额和类型。请保留 debito 标签。
                </p>}
                <div className="grid grid-cols-2 gap-3">
                  <RequiredNumberInput
                    disabled={legacyRepayment(editingTx)}
                    value={amount}
                    onChange={setAmount}
                    error={amountError}
                    onErrorClear={() => setAmountError(false)}
                    label={t("amount", lang)}
                    labelClassName="text-slate-300"
                    className="flex flex-col gap-1"
                    step={0.01}
                    lang={lang}
                    inputClassName="w-full bg-slate-800/50 rounded-xl px-3 py-2 text-white"
                    autoFocus
                  />
                  <div>
                    <label className="text-[10px] uppercase font-bold text-slate-300">
                      {t("date", lang)}
                    </label>
                    <DatePicker
                      value={date}
                      onChange={setDate}
                      lang={lang}
                      allowClear={false}
                      inputClassName="w-full bg-slate-800/50 border border-white/10 rounded-xl px-3 py-2 text-white"
                    />
                  </div>
                </div>
                <RequiredInput
                  value={desc}
                  onChange={setDesc}
                  error={descError}
                  onErrorClear={() => setDescError(false)}
                  label={t("description", lang)}
                  labelClassName="text-slate-300"
                  className="flex flex-col gap-1"
                  inputClassName="w-full bg-slate-800/50 rounded-xl px-3 py-2 text-white"
                />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] uppercase font-bold text-slate-300">
                      {t("type", lang)}
                    </label>
                    <SettingsSelect
                      value={type}
                      disabled={!!editingTx?.repaymentDebtId || legacyRepayment(editingTx)}
                      onChange={e=>{setType(e.target.value as TxType);setAssociation(a=>({...a,walletCardId:undefined}))}}
                      className="w-full bg-slate-800/50 border border-white/10 rounded-xl px-3 py-2 text-white"
                    >
                      <option value="expense">{t("expenses", lang)}</option>
                      <option value="income">{t("income", lang)}</option>
                    </SettingsSelect>
                  </div>
                  <div>
                    <label className="text-[10px] uppercase font-bold text-slate-300">
                      {t("category", lang)}
                    </label>
                    <FinanceCatalogPicker user={user} kind="category" value={category} onChange={setCategory} label="交易类别" />
                  </div>
                </div>
                <FinanceProjectFields
                  user={user}
                  value={association}
                  onChange={setAssociation}
                  type={type}
                />
                <FinanceAccountSelect user={user} type={type} value={association.assetAccountId}
                  originalAccountId={editingTx?.assetAccountId}
                  allowWalletCards={!editingId} walletCardId={association.walletCardId}
                  onChange={(assetAccountId,walletCardId)=>setAssociation(a=>({...a,assetAccountId,walletCardId,assetDate:undefined}))}/>
                {association.assetDate && <label className="ub-field"><span>实际到账 / 扣款日期</span><WheelInput type="date" value={association.assetDate} onChange={e=>setAssociation(a=>({...a,assetDate:e.target.value || undefined}))}/></label>}
                <button
                  type="button"
                  className="text-xs text-indigo-300"
                  onClick={() => setShowCatalog(true)}
                >
                  管理类别与项目
                </button>
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-300">
                    {t("tags", lang)}
                  </label>
                  <input
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder={t("tagsPlaceholder", lang)}
                    className="w-full bg-slate-800/50 border border-white/10 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                </div>
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={resetQuickAddForm}
                    className="flex-1 py-2.5 rounded-xl bg-white/10 text-slate-200 font-bold"
                  >
                    {t("cancel", lang)}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 text-white font-bold shadow-lg shadow-emerald-500/30"
                  >
                    {editingId ? t("updateEntry", lang) : t("addEntry", lang)}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </>}</ModalPortal>

      {/* Goal Contribution Modal */}
      <ModalPortal onEscape={() => { if (!planningSaving) setGoalContributionId(null); }}>{goalContributionId && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
            <div role="dialog" aria-modal="true" aria-label={t("addContribution", lang)} data-hk-modal-focus tabIndex={-1} className="bg-slate-900/95 border border-white/10 rounded-2xl p-6 w-full max-w-xs max-h-[calc(100dvh-2rem)] overflow-y-auto">
              <h3 className="text-lg font-bold text-white mb-4">
                {t("addContribution", lang)}
              </h3>
              <ErrorNote message={planningError} />
              <NumberInput
                value={goalContributionAmount}
                onChange={setGoalContributionAmount}
                step={0.01}
                placeholder={t("amount", lang)}
                lang={lang}
                className="mb-4"
                inputClassName="w-full bg-slate-800/50 border border-white/10 rounded-xl px-3 py-2 text-white"
                autoFocus
              />
              <div className="flex gap-2">
                <button
                  onClick={() => setGoalContributionId(null)}
                  className="flex-1 px-4 py-2 rounded-lg bg-white/10 text-slate-200 text-sm"
                >
                  {t("cancel", lang)}
                </button>
                <button
                  onClick={handleCustomGoalContribution}
                  disabled={planningSaving}
                  className="flex-1 px-4 py-2 rounded-lg bg-sky-500 text-white text-sm"
                >
                  {t("add", lang)}
                </button>
              </div>
            </div>
          </div>
        </>}</ModalPortal>

      {/* Debt Payment Modal */}
      <ModalPortal onEscape={() => { if (!planningSaving) setDebtPaymentId(null); }}>{debtPaymentId && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
            <div role="dialog" aria-modal="true" aria-label={t("makePayment", lang)} data-hk-modal-focus tabIndex={-1} className="bg-slate-900/95 border border-white/10 rounded-2xl p-6 w-full max-w-xs max-h-[calc(100dvh-2rem)] overflow-y-auto">
              <h3 className="text-lg font-bold text-white mb-4">
                {t("makePayment", lang)}
              </h3>
              <ErrorNote message={planningError} />
              {paymentDebt && <p className="text-sm text-slate-300 mb-2">{paymentDebt.name} · 待还 {formatCurrency(paymentDebt.balance)}</p>}
              <NumberInput
                value={debtPaymentAmount}
                min={0.01}
                max={paymentDebt?.balance}
                onChange={setDebtPaymentAmount}
                step={0.01}
                placeholder={t("amount", lang)}
                lang={lang}
                className="mb-4"
                inputClassName="w-full bg-slate-800/50 border border-white/10 rounded-xl px-3 py-2 text-white"
                autoFocus
              />
              <p className="text-[10px] text-slate-400 mb-4">
                {t("debtPaymentNote", lang)}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setDebtPaymentId(null)}
                  className="flex-1 px-4 py-2 rounded-lg bg-white/10 text-slate-200 text-sm"
                >
                  {t("cancel", lang)}
                </button>
                <button
                  onClick={handleDebtPayment}
                  disabled={planningSaving || !debtPaymentAmount || !paymentDebt}
                  className="flex-1 px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm"
                >
                  {t("pay", lang)}
                </button>
              </div>
            </div>
          </div>
        </>}</ModalPortal>

      {/* Delete Confirmation Modal */}
      <ModalPortal onEscape={() => { if (!saving) setDeleteTarget(null); }}>{deleteTarget && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
            <div role="dialog" aria-modal="true" aria-label={t("confirmDelete", lang)} data-hk-modal-focus tabIndex={-1} className="bg-slate-900/95 border border-white/10 rounded-2xl p-6 w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto">
              <h3 className="text-lg font-bold text-white mb-2">
                {t("confirmDelete", lang)}
              </h3>
              <ErrorNote message={deleteError} />
              <p className="text-sm text-slate-300 mb-4">
                {deleteTarget.repaymentDebtId
                  ? `删除这笔还款后，${debts.find(d => d.id === deleteTarget.repaymentDebtId)?.name || "关联债务"}的待还余额将增加 ${formatCurrency(deleteTarget.amount)}。`
                  : t("actionCannotBeUndone", lang)}
              </p>
              <div className="flex justify-end gap-2">
                <button
                  disabled={saving}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-lg bg-white/10 text-slate-200 text-sm"
                >
                  {t("cancel", lang)}
                </button>
                <button
                  onClick={handleDeleteTransaction}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-rose-500 text-white text-sm"
                >
                  {t("delete", lang)}
                </button>
              </div>
            </div>
          </div>
        </>}</ModalPortal>
    </div>
    </PageAppearanceEditor>
  );
};

// A profile switch must never paint the previous ledger, even for one frame.
export default function FinancePage({user}: FinanceProps) {
  return <Finance key={user.id} user={user}/>;
}
