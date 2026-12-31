import GoldenBoard from './GoldenBoard';
import ActivityOverview,{EarningsStats} from './ActivityOverview';
import {activityDashboard,calendarDashboard,type ActivityGroup} from './ActivityDashboard';
import {isJobOffer} from '../../services/bank-rewards/tasks';
import {language} from './RewardTaskLabels';
import {Columns3,PanelsTopLeft,Repeat2,BookOpen,Landmark,BriefcaseBusiness,List} from 'lucide-react';
import DDActivityCheck from "./DDActivityCheck";
import AIAssistant from './AIAssistant';
import ReferenceSites from './ReferenceSites';
import ConditionProgress, {SplitProgress,hasMultipleConditions,CycleCompletion,hasFeeRequirement} from './ConditionProgress';
import SettingsSelect from "../../components/SettingsSelect";
import {useLocalToday} from '../../services/useLocalToday';
import React, { useEffect, useMemo, useState } from "react";
import {
  Gift,
  LayoutGrid,
  Plus,
  Sparkles,
  Link2,
  Download,
  Info,
  Search,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  CalendarDays,
  X,
  Archive,
  ArrowUpRight,
  Wallet,
} from "lucide-react";
import type { User } from "../../types";
import { bankRewardsName } from "../../services/financeButtonAppearance";
import ModalPortal from "../../components/ModalPortal";
import {Modal as WorkspaceDialog} from '../../components/ub/UI';
import {
  emptyOffer,
  type RewardAccount,
  type RewardOffer,
  type RewardState,
  type RewardDdEvent,
} from "../../services/bank-rewards/types";
import {
  accountStatus,
  countdown,
  ddRequirementLabel, qualificationProgress, rewardPayoutSchedule, payoutTermLabel, rewardComponentProgress, addDays,
  cycleBasisLabels,
  eligibility,
  primaryAccount,
  safeCloseOn,
  money,
  todayISO,
  daysBetween,
  formatDuration,
} from "../../services/bank-rewards/logic";
import {
  rewardRepository,
  toCsv,
} from "../../services/bank-rewards/repository";
import LongTermActivities from "./LongTermActivities";
import OfferEditor from "./OfferEditor";
import AccountPanel, {
  AccountDialog,
  type AccountAction,
} from "./AccountPanel";
import {
  Badge,
  BankMark,
  currencies,
  ErrorNote,
  Field,
  Modal,
  Progress,
} from "./ui";
import "./bank-rewards.css";
import "./compact-layout.css";
import "./references.css";
import "./golden.css";
import "./ActivityOverview.css";
import { compareRewardRows, rewardColumnSorts } from '../../services/bank-rewards/sorting';
export const columns = [
  {id:'bank', label:'机构 / 活动', width:215, priority:0},
  {id:'reward', label:'奖励金额', width:130, priority:0},
  {id:'requirements', label:'DD 要求', width:195, priority:1},
  {id:'progress', label:'进度 / 截止', width:260, priority:0},
  {id:'opened', label:'开户日期', width:140, priority:2},
  {id:'payout', label:'奖励到账期限', width:175, priority:1},
  {id:'hold', label:'最低持有', width:130, priority:2},
  {id:'close', label:'安全关户', width:140, priority:2},
  {id:'repeat', label:'重复奖励资格', width:170, priority:2},
  {id:'status', label:'状态', width:130, priority:1},
  {id:'actions', label:'操作', width:160, priority:0},
] as const;
type ColumnId = typeof columns[number]["id"];
const shown = columns;
const filters = [
  ["all", "全部"],
  ["active", "进行中"],
  ["received", "已到账"],
  ["closed", "已关户"],
  ["eligible", "可重奖"],
  ["archived", "已归档"],
];
export default function BankRewards({ user, focus, sample, viewMonth, onViewMonth }: {
  sample?:{area:'overview'|'one_time'|'long_term';nonce:number};
  viewMonth?:string;onViewMonth?:(month:string)=>void;
  user: User; focus?: {offerId?:string;accountId?:string;nonce:number};
}) {
  const today = useLocalToday();
  const pageName = bankRewardsName(user);
  const [aiCreate,setAICreate]=useState(false);
  const [ddCheck,setDdCheck]=useState(false);
  const english=user.language==='en',t=language(english)
  const [selectedDay,setSelectedDay]=useState<string>()
  const [calendar,setCalendar]=useState(false)
  const [gridMode,setGridMode]=useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [state, setState] = useState(() => rewardRepository.read(user.id)),
    [activityView,setActivityView] = useState<ActivityGroup|"guides">("overview"),
    [filter, setFilter] = useState(window.katanos?.demoMode?"all":"active"),
    [query, setQuery] = useState(""),
    [sort, setSort] = useState("size"),
    [currency, setCurrency] = useState("USD"),
    [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(20),
    [editor, setEditor] = useState<RewardOffer | null>(null),
    [detail, setDetail] = useState<{ offerId: string; accountId?: string; section?: "dd" } | null>(null),
    [longTermFocus, setLongTermFocus] = useState<{ offerId: string; taskId?:string; nonce: number } | undefined>(),
    [menu, setMenu] = useState<string | null>(null),
    [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 }),
    [action, setAction] = useState<{
      mode: AccountAction;
      offerId: string;
      account?: RewardAccount;
      ddEvent?: RewardDdEvent;
    } | null>(null),
    [confirmation, setConfirmation] = useState<{
      title: string;
      run: () => Promise<RewardState>;
    } | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [showRules, setShowRules] = useState(false),
    [showImport, setShowImport] = useState(false),
    [importUrl, setImportUrl] = useState("");
  useEffect(() => {
    if(!sample||!window.katanos?.demoMode)return;
    setCalendar(false);setActivityView(sample.area);setDetail(null);setEditor(null);setMenu(null);
  },[sample]);
  useEffect(()=>{
    if (!focus?.offerId) return;
    const offer = state.offers.find(o => o.id === focus.offerId);
    if (!offer) return;
    setEditor(null);
    setAction(null);
    setCurrency(offer.currency);
    setCalendar(false);
    setActivityView(isJobOffer(state,offer)?"jobs":offer.activityType || "one_time");
    setLongTermFocus(offer.activityType === "long_term" ? { offerId: offer.id, nonce: focus.nonce } : undefined);
    setDetail(offer.activityType === "long_term" ? null : { offerId: offer.id, accountId: focus.accountId });
  }, [focus]);
  useEffect(() => {
    const refresh = () => setState(rewardRepository.read(user.id));
    window.addEventListener("katanos:bank-rewards-changed", refresh);
    return () => {
      window.removeEventListener("katanos:bank-rewards-changed", refresh);
    };
  }, [user.id]);
  useEffect(() => {
    setPage(1);
  }, [query, sort, filter, currency, pageSize]);

  const data = useMemo(
    () =>
      state.offers
        .filter((o) => o.currency === currency && o.activityType !== "long_term")
        .map((o) => {
          const a = primaryAccount(o, state),
            status = accountStatus(a, o, state, today),
            e = eligibility(o, state, today);
          return {
            o,
            a,
            status,
            e,
            dd: a ? qualificationProgress(a, o, state, today) : null,
            safe: a ? safeCloseOn(a) : null,
          };
        }),
    [state, today, currency],
  );
  const dashboard=useMemo(()=>activityDashboard(data,state,today,currency,english),[data,state,today,currency,english])
  const visibleDashboard=useMemo(()=>calendar&&activityView!=='guides'
    ?calendarDashboard(dashboard,state,activityView):dashboard,[calendar,dashboard,state,activityView])
  const openOverview=(offer:RewardOffer,taskId?:string,accountId?:string)=>{
    setCalendar(false)
    setCurrency(offer.currency)
    if(offer.activityType==='long_term'){
      setLongTermFocus({offerId:offer.id,taskId,nonce:Date.now()})
      setActivityView(isJobOffer(state,offer)?'jobs':'long_term')
    }else {
      setQuery('')
      setFilter(offer.archived?'archived':'all')
      setGridMode(false)
      setDetail({offerId:offer.id,accountId})
      setActivityView('one_time')
    }
  }
  const openCalendar=(day?:string)=>{
    if(day){
      setSelectedDay(day)
      if(day.slice(0,7)!==viewMonth)onViewMonth?.(day.slice(0,7))
    }
    setCalendar(true)
  }
  const overview=activityView==="overview"
  const ongoing=activityView==="long_term"||activityView==="jobs"
  const match = (row: (typeof data)[number], f: string) =>
    f === "all"
      ? !row.o.archived
      : f === "closed"
        ? !!row.a?.closedOn && !row.o.archived
        : row.status.key === f;
  const rows = data
    .filter(
      (r) =>
        match(r, filter) &&
        `${r.o.bankName} ${r.o.productName} ${r.o.notes} ${r.o.requirements || ""} ${r.o.additionalConditions || ""} ${state.accounts
          .filter((a) => a.offerId === r.o.id)
          .map((a) => a.notes)
          .join(" ")}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) => compareRewardRows(a, b, sort));
  const pages = Math.max(1, Math.ceil(rows.length / pageSize)),
    current = Math.min(page, pages),
    visible = rows.slice((current - 1) * pageSize, current * pageSize);
  const save = (s: RewardState) => {
    setState(s);
    setError("");
  };
  const ask = (title: string, run: () => Promise<RewardState>) => {
    setMenu(null);
    setConfirmation({ title, run });
  };
  const runConfirm = async () => {
    setBusy(true);
    try {
      save(await confirmation!.run());
      setConfirmation(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const doAction = (mode: AccountAction, o: RewardOffer, a?: RewardAccount, ddEvent?: RewardDdEvent) => {
    if (a && a.offerId !== o.id) o = state.offers.find(offer => offer.id === a.offerId)!;
    if (mode === "open") { a = a || primaryAccount(o, state); if (a) mode = "edit"; }

    setMenu(null);
    if (["receipt", "dd", "balance", "balance-edit", "close"].includes(mode) && !a) {
      setAction({ mode: "open", offerId: o.id });
      return;
    }
    setAction({ mode, offerId: o.id, account: a, ddEvent });
  };
  const download = async () => {
    setError("");
    setNotice("");
    const fileName = pageName.replace(/[^\p{L}\p{N}._-]/gu, '_') + '-' + today + '.csv';
    if (window.katanos?.exportBankRewardsCsv) {
      try {
        const result = await window.katanos.exportBankRewardsCsv(
          toCsv(state),
          fileName,
        );
        if (!result.canceled) setNotice("CSV 已导出。");
      } catch (error) {
        setError(`导出失败：${(error as Error).message}`);
      }
      return;
    }
    const blob = new Blob([toCsv(state)], { type: "text/csv;charset=utf-8;" }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const renderActions=(o:RewardOffer,a?:RewardAccount)=><>
                      <div className="br-row-action-buttons">
                        {a && !a.historyOnly ? (!gridMode && o.depositGoalCents && !o.ddAmountCents && !o.ddCount ?
                          <button className="br-manage-dd" onClick={()=>doAction("balance",o,a)}>记录余额</button> :
                          <button
                            className="br-manage-dd"
                            aria-label={`${o.rewardCycleCount ? "按月核对" : "管理 DD"}：${o.bankName}`}
                            onClick={() => setDetail({ offerId: o.id, accountId: a.id, section: "dd" })}
                          >
                            {o.rewardCycleCount ? "按月核对" : "管理 DD"}
                          </button>
                        ) : <button className="br-manage-dd" onClick={()=>doAction("open",o,a)}>{a?"编辑账户":"记录开户"}</button>}
                        <button
                          className="br-icon-button"
                          aria-label={`操作 ${o.bankName}`}
                          onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect();
                            setMenuPosition({
                              top: Math.max(8, Math.min(box.top, window.innerHeight - 380)),
                              left: Math.max(8, box.left - 178),
                            });
                            setMenu(menu === o.id ? null : o.id);
                          }}
                        >
                          <MoreHorizontal size={18} />
                        </button>
                      </div>
                      <ModalPortal onEscape={() => setMenu(null)}>{menu === o.id && <>
                          <div
                            className="br-menu-dismiss"
                            onClick={() => setMenu(null)}
                          />
                          <div
                            className="br-row-menu"
                            role="menu"
                            style={menuPosition}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {event.preventDefault(); event.stopPropagation(); setMenu(null);}
                            }}
                          >
                            {[
                              [
                                "查看详情",
                                () => {
                                  setDetail({ offerId: o.id, accountId: a?.id });
                                  setMenu(null);
                                },
                              ],
                              [
                                "编辑活动",
                                () => {
                                  setEditor(o);
                                  setMenu(null);
                                },
                              ],
                              [a ? "编辑账户" : "记录开户", () => doAction("open", o, a)],
                              ...(a && !a.historyOnly ? [["管理 DD", () => {
                                setDetail({ offerId: o.id, accountId: a?.id, section: "dd" });
                                setMenu(null);
                              }]] : []),
                              ["记录 DD", () => doAction("dd", o, a)],
                              ...(o.depositGoalCents ? [["添加存款记录",()=>doAction("balance",o,a)]] : []),
                              [a?.bonusReceivedOn ? "修改到账" : "奖励到账", () => doAction("receipt", o, a)],
                              [a?.closedOn ? "修改关户" : "关户", () => doAction("close", o, a)],
                              ["新增历史账户", () => doAction("history", o)],
                              [
                                o.archived ? "取消归档" : "归档",
                                () =>
                                  ask(
                                    o.archived
                                      ? "取消归档？"
                                      : "归档活动？历史实收仍保留。",
                                    () =>
                                      rewardRepository.archive(user.id, o.id),
                                  ),
                              ],
                              [
                                "删除活动",
                                () =>
                                  ask(
                                    "删除该活动及全部参与账户、DD 记录？财务流水保持不变，此操作不可撤销。",
                                    () =>
                                      rewardRepository.deleteOffer(
                                        user.id,
                                        o.id,
                                      ),
                                  ),
                              ],
                            ].map(([label, fn]) => (
                              <button
                                role="menuitem"
                                key={label as string}
                                className={
                                  label === "删除活动" ? "br-danger" : ""
                                }
                                onClick={fn as () => void}
                              >
                                {label as string}
                              </button>
                            ))}
                          </div>
                        </>}</ModalPortal>
</>;
  const renderToolbar=(
      <div className="br-toolbar">
        <div className="br-filters" role="group" aria-label={t('银行开户奖励状态','Bank bonus status')}>
          {filters.map(([id, label]) => (
            <button
              key={id}
                data-bank-filter={id}
              className={filter === id ? "selected" : ""} aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              <span className={`br-filter-dot dot-${id}`} />
              {label} ({data.filter((r) => match(r, id)).length})
            </button>
          ))}
        </div>
        <div className="br-search-group">
          <button type="button" className="gf-check" onClick={()=>setDdCheck(true)}>DD 条件检测</button>
          <label className="br-search">
            <Search size={16} />
            <input
              aria-label={'搜索' + pageName}
              placeholder="搜索机构、活动或备注"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                className="br-icon-button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
              >
                <X size={14} />
              </button>
            )}
          </label>
          <SettingsSelect
            aria-label="统计币种"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          >
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </SettingsSelect>
          <SettingsSelect
            aria-label="排序"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="size">大卡优先</option><option value="updated">最近更新</option>
            <option value="bonus">奖励金额</option>
            <option value="ddAmount">DD 要求金额</option>
            <option value="open">开户日期</option>
            <option value="dd">进度 / 截止日期</option>
            <option value="safe">安全关户日期</option>
            <option value="repeat">可再次申请日期</option>
          </SettingsSelect>
          <button type="button" className="gf-view" onClick={()=>{setMenu(null);setGridMode(v=>!v)}} title={gridMode?"活动列表":"完整表格"}>
            {gridMode?<PanelsTopLeft size={17}/>:<Columns3 size={17}/>}{gridMode?"活动列表":"完整表格"}
          </button>
        </div>
      </div>
  );
  const emptyContent=(

            <div className="br-empty">
              <div className="br-empty-icon">
                <Gift size={38} />
              </div>
              <div className="br-empty-copy">
                <h2>{query ? "没有匹配的奖励活动" : data.length ? "当前状态下没有活动" : "暂无奖励活动"}</h2>
                <p>{query ? "可以搜索机构、平台、活动名称或备注。" : data.length ? "选择其他状态可查看相应的奖励。" : `用「新增奖励活动」记录第一项 ${currency} 奖励。`}</p>
              </div>
            </div>
  );
  const renderPager=(
        <footer className="br-table-footer">
          <span>
            显示 {rows.length ? (current - 1) * pageSize + 1 : 0}–
            {Math.min(current * pageSize, rows.length)}，共 {rows.length} 条活动
          </span>

          <div className="br-pagination">
            <button
              className="br-icon-button"
              aria-label="上一页"
              disabled={current === 1}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span>{current}</span>
            <button
              className="br-icon-button"
              aria-label="下一页"
              disabled={current === pages}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={17} />
            </button>
            <SettingsSelect
              aria-label="每页数量"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
            >
              {[10, 20, 50].map((n) => (
                <option value={n} key={n}>
                  {n} 条/页
                </option>
              ))}
            </SettingsSelect>
          </div>
        </footer>
  );
  const activeOffer = state.offers.find((o) => o.id === detail?.offerId);
  if (editor)
    return (
      <div className="br-root">
        <OfferEditor
          user={user}
          initial={editor}
          rules={state.rules.filter((r) => r.offerId === editor.id)}
          onClose={() => setEditor(null)}
          onSaved={(s) => {
            const saved = s.offers.find(o => editor.id ? o.id === editor.id : !state.offers.some(old => old.id === o.id));
            if(saved){
              setCurrency(saved.currency);
              setCalendar(false);
              setActivityView(isJobOffer(s,saved)?"jobs":saved.activityType || "one_time");
              if(saved.activityType==="long_term")setLongTermFocus({offerId:saved.id,nonce:Date.now()});
              else {setCurrency(saved.currency);setQuery("");setFilter(saved.archived?"archived":"all")}
            }
            save(s);
            setEditor(null);
          }}
        />
      </div>
    );
  return (
    <div
      className="br-root br-center gf-app" data-section={activityView} data-view={calendar?'calendar':'list'} data-layout="content"

    >
      <header className="br-page-header finance-section-heading">
        <h1 className="finance-section-title"><Gift size={18} aria-hidden="true"/>{pageName}</h1>
        <div className="br-activity-types" role="group" aria-label={t('活动类型切换','Switch reward type')}>

          <button type="button" aria-pressed={overview} onClick={()=>setActivityView("overview")}><LayoutGrid size={18}/>{t('全部活动','All activities')}</button>
          <button type="button" aria-pressed={activityView === "one_time"} onClick={()=>setActivityView("one_time")}><Landmark size={18}/>{t('银行开户奖励','Bank bonuses')}</button>
          <button type="button" aria-pressed={activityView === "long_term"} onClick={()=>setActivityView("long_term")}><Repeat2 size={18}/>{t('长期活动','Recurring')}</button>
          <button type="button" aria-pressed={activityView === "jobs"} onClick={()=>setActivityView("jobs")}><BriefcaseBusiness size={18}/>{t('兼职','Side gigs')}</button>
        </div>
        <div className="br-actions finance-section-tools">
          {activityView!=='guides'&&<div className="gfa-switch gfa-view-switch" role="group" aria-label={t('切换视图','View')}>
            <button type="button" aria-pressed={!calendar} onClick={()=>setCalendar(false)}><List size={17}/>{t('列表','List')}</button>
            <button type="button" aria-pressed={calendar} onClick={()=>openCalendar()}><CalendarDays size={17}/>{t('日历','Calendar')}</button>
          </div>}
          <button type="button" aria-label={t('活动工具','Activity tools')} aria-haspopup="dialog" onClick={()=>setToolsOpen(true)}><MoreHorizontal size={18}/></button>
          <button type="button" className="br-primary" onClick={()=>{
            setDetail(null);
            const offer=emptyOffer(user.id)
            setEditor({...offer,activityType:ongoing?'long_term':'one_time',currency,
              activityGroup:ongoing?(activityView==='jobs'?'jobs':'long_term'):undefined})
          }}><Plus size={16}/>{ongoing?t('新增平台','Add platform'):activityView==='one_time'?t('新增开户奖励','Add bank bonus'):t('新增活动','Add activity')}</button>
        </div>
      </header>
      {toolsOpen && <WorkspaceDialog title="活动工具" onClose={()=>setToolsOpen(false)}>
        <div className="br-root br-workspace-tools">
          <button type="button" onClick={()=>{setToolsOpen(false);setCalendar(false);setActivityView('guides')}}><BookOpen size={16}/>论坛与指南</button>
          <button type="button" onClick={()=>{setToolsOpen(false);setAICreate(true);}}><Sparkles size={16}/>AI 活动草稿</button>
          <button type="button" onClick={()=>{setToolsOpen(false);setShowImport(true);}}><Link2 size={16}/>导入链接</button>
          <button type="button" onClick={()=>{setToolsOpen(false);void download();}}><Download size={16}/>导出 CSV</button>
          <button type="button" onClick={()=>{setToolsOpen(false);setShowRules(true);}}><Info size={16}/>规则</button>
        </div>
      </WorkspaceDialog>}
      {ddCheck&&<Modal title="DD条件检测" wide onClose={()=>setDdCheck(false)}><DDActivityCheck pageName={pageName} state={state} onSaved={save}/></Modal>}
      {aiCreate&&<Modal title="AI 活动草稿" wide onClose={()=>setAICreate(false)}><AIAssistant kind="offer" pageName={pageName} state={state} onDraft={o=>{setAICreate(false);setDetail(null);setEditor(o);}}/></Modal>}
      {notice && (
        <p role="status" className="br-text-teal">
          {notice}
        </p>
      )}
      <ErrorNote error={error} />

      {activityView!=='guides'&&<EarningsStats model={dashboard} currency={currency} english={english} group={activityView}/>}
      {overview||calendar ? <ActivityOverview
          calendar={calendar} english={english} state={state} model={visibleDashboard} user={user} viewMonth={viewMonth}
          currency={currency} setCurrency={setCurrency} today={today} selectedDay={selectedDay}
          openCalendar={openCalendar} open={openOverview}/>
        : activityView === 'guides' ? <ReferenceSites kind={activityView} state={state}/>
        : ongoing ? <LongTermActivities key={activityView} jobs={activityView==='jobs'} currency={currency} setCurrency={setCurrency}
          user={user} state={state} today={today} focus={longTermFocus} onFocusHandled={() => setLongTermFocus(undefined)}
          onSaved={save} onEdit={setEditor} onDelete={o=>ask(t("删除该平台及全部关联项目和明细？财务账目保持不变。","Delete this platform, its projects and entries? Financial transactions are preserved."),()=>rewardRepository.deleteOffer(user.id,o.id))}/> : <>
      {!gridMode?<GoldenBoard user={user} onSaved={save} editOffer={setEditor} rows={visible} allRows={data} currency={currency} state={state}
         long={o=>openOverview(o)} today={today}
         open={(r,dd)=>setDetail({offerId:r.o.id,accountId:r.a?.id,section:dd?"dd":undefined})}
         act={doAction} actions={renderActions} toolbar={renderToolbar} footer={renderPager} empty={emptyContent}
         sort={setSort} resetKey={JSON.stringify([query,sort,filter,currency,current,pageSize])}/>:<>
      {renderToolbar}
      <div className="br-table-frame finance-section-panel">
        <div className="br-table-scroll" role="region" aria-label="奖励明细，可使用方向键滚动" tabIndex={0}>
          <table className="br-table" data-sizing="content">
            <thead>
              <tr>
                {shown.map(({id}) => {
                  const h = columns.find(c=>c.id===id)!.label;
                  const column = rewardColumnSorts[h];
                  const selected = column?.key === sort;
                  return <th key={h} scope="col" aria-sort={column ? (selected ? column.direction : 'none') : undefined}>
                    {column ? <button type="button" className="br-column-sort" title={column.hint}
                      onClick={() => { setSort(column.key); setPage(1); }}>
                      {h}<span aria-hidden="true" className={selected ? 'br-sort-active' : 'br-sort-idle'}>{column.direction === 'ascending' ? '↑' : '↓'}</span>
                    </button> : h}
                  </th>;
                })}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ o, a, status, e, dd, safe }) => {
                const ally = dd?.ally300;
                const payout = rewardPayoutSchedule(o, a?.openedOn, dd?.last);
                const parts = a ? rewardComponentProgress(a,o,state,today) : null;
                const nextDeadline=[(parts?.dd.qualified??dd?.done)?null:dd?.deadline,dd?.deposit?.done?null:dd?.deposit?.start?dd.deposit.end:dd?.deposit?.fundingDeadline,
                  dd?.transactions?.done?null:dd?.transactions?.deadline].filter((d):d is string=>!!d).sort()[0]||null;
                const deadlineLabel = parts && nextDeadline
                  ? !parts.dd.qualified && nextDeadline===parts.dd.deadline ? "DD 官方截止"
                    : !parts.deposit.holdMet && nextDeadline===parts.deposit.holdUntil ? "持有期"
                    : !parts.deposit.fundedOn && nextDeadline===parts.deposit.fundingDeadline ? "存入截止" : "交易截止"
                  : "";

                const hold =
                    a && !a.historyOnly && a.minHoldDays !== null
                      ? {
                          days: Math.max(
                            0,
                            daysBetween(a.openedOn, a.closedOn || today),
                          ),
                          total: a.minHoldDays,
                        }
                      : null,
                  progress = dd?.done ? 1 : dd?.ratio || 0;
                const cells: Record<ColumnId,React.ReactElement> = {
                  bank: <td>
                      <div className="br-bank-cell">
                        <BankMark name={o.bankName} />
                        <div>
                          <div className="br-bank-heading"><strong>{o.bankName}</strong>{o.productName && <span>{o.productName}</span>}</div>
                          <div className="br-mini-tags">
                            <em>{o.accountType || "账户"}</em>
                            {a?.historyOnly && <em>历史</em>}
                            {state.accounts.filter((a) => a.offerId === o.id)
                              .length > 1 && (
                              <em>
                                {
                                  state.accounts.filter(
                                    (a) => a.offerId === o.id,
                                  ).length
                                }{" "}
                                个账户
                              </em>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>,
                  reward: <td>
                      <strong className="br-money">
                        {money(o.bonusCents, o.currency)}
                      </strong>{o.rewardMode==="separate"&&<small>DD {money(o.ddBonusCents??null,o.currency)} + 存款 {money(o.depositBonusCents??null,o.currency)}</small>}
                    </td>,
                  requirements: <td>
                      {ally ? <><span>每月合格直存 ≥ {money(o.ddAmountCents,o.currency)}</span>
                        <small>首期达标后再连续 5 个月</small>
                        {ally.otherConditionsPending && <small className="br-text-amber">其他资格待核对</small>}</> : parts ? <><span>{ddRequirementLabel(o)}</span><small>合格存款 ≥ {money(o.depositGoalCents??null,o.currency)}</small></> : a && !a.historyOnly && hasMultipleConditions(o) ? <span>已在下方展示</span> : <>
                      <span>
                        {o.rewardCycleCount ? `每期工资 DD ≥ ${money(o.ddAmountCents,o.currency)}` : o.ddAmountCents!=null || o.ddCount!=null?ddRequirementLabel(o):o.cycleDebitCents?"借记卡消费 ≥ "+money(o.cycleDebitCents,o.currency):o.cycleCreditCents?"信用卡消费 ≥ "+money(o.cycleCreditCents,o.currency):o.depositGoalCents?"存款持有条件":o.transactionGoal?"合格交易条件":"要求待填写"}
                      </span>
                      {o.rewardCycleCount ? <><small>每期借记卡消费 ≥ {money(o.cycleDebitCents ?? 0,o.currency)}</small>{!!o.cycleCreditCents && <small>每期信用卡消费 ≥ {money(o.cycleCreditCents,o.currency)}</small>}<small>{cycleBasisLabels[o.cycleBasis || "opening"]} · 连续 {o.rewardCycleCount} 期</small></> : <small>{o.depositGoalCents?"保持余额 ≥ "+money(o.depositGoalCents,o.currency):"开户奖励 · 合格直接存款"}</small>}
                      {!!o.transactionGoal&&<small>{o.transactionMode==='periodic'?'每期完成':'累计完成'} {o.transactionGoal} 笔合格交易</small>}
                      {o.feeNote && <small className="br-fee-summary" title={'免月费 · '+o.feeNote+(o.monthlyFee?`（月费 ${o.monthlyFee}）`:'')}>免月费 · {o.feeNote}{o.monthlyFee && `（月费 ${o.monthlyFee}）`}</small>}
                      </> }
                    </td>,
                  progress: <td className="br-progress-cell">
                      {ally && dd ? <>
                        {ally.anchorMonth ? <>
                          <CycleCompletion periods={dd.periods}/>
                          {ally.brokenIndex!==null ? <small className="br-text-red">第 {ally.brokenIndex+1} 期中断 · 后续无奖励</small>
                            : dd.deadline && <small>下次达标截止 {dd.deadline}</small>}
                        </> : <>
                          <strong className={dd.late?'br-text-red':dd.near?'br-text-amber':'br-text-teal'}>{dd.late?'首期未达标':'首期月份待定'}</strong>
                          <small>首期资格截止 {ally.firstDeadline}（含）</small>
                        </>}
                        {ally.unverifiedCount>0 && <small className="br-text-amber">{ally.unverifiedCount} 笔直存待核实</small>}
                      </> : dd && !!dd.periods.length && !a?.historyOnly ? <CycleCompletion periods={dd.periods}/> : <strong
                        className={`br-text-${a?.bonusReceivedOn ? "purple" : dd?.late ? "red" : dd?.near || dd?.deposit?.missingAnchor ? "amber" : "teal"}`}
                      >
                        {a?.historyOnly
                          ? "历史账户"
                          : a?.bonusReceivedOn
                            ? `已到账 ${formatDuration(a.bonusReceivedOn, today)}`
                            : dd?.done
                              ? (o.rewardCycleCount ? "各期条件已完成" : o.cycleDebitCents || o.cycleCreditCents || o.depositGoalCents || o.transactionGoal ? "条件已完成" : "DD 已完成")
                              : dd?.deposit?.missingAnchor
                                ? "待补优惠码兑用日"
                              : nextDeadline
                                ? (deadlineLabel ? deadlineLabel+" · " : "")+countdown(nextDeadline, today)
                                : o.expiresOn
                                  ? `活动 ${countdown(o.expiresOn, today)}`
                                  : "开户后开始追踪"}
                      </strong>}
                      {a && !a.historyOnly && o.ddTargetDays!=null && <small>DD 内部目标 {parts?.dd.targetOn??addDays(a.openedOn,o.ddTargetDays)}{dd?.deadline && ` · 官方截止 ${dd.deadline}`}</small>}
                      {a && dd && !a.historyOnly && hasFeeRequirement(o) ? <SplitProgress offer={o} account={a} dd={dd} today={today} feeOnly={hasMultipleConditions(o)}/> : !(a && !a.historyOnly && hasMultipleConditions(o)) && !dd?.periods.length && <Progress
                        value={a?.bonusReceivedOn ? 1 : progress}
                        tone={
                          a?.bonusReceivedOn
                            ? "purple"
                            : dd?.late
                              ? "red"
                              : "teal"
                        }
                      />}
                      {!(a && !a.historyOnly && hasMultipleConditions(o)) && <small>
                        {nextDeadline || o.expiresOn || "—"}
                        {dd &&
                          !a?.historyOnly &&
                          (o.rewardCycleCount ? ` · ${dd.count}/${o.rewardCycleCount} 期` : ` · ${dd.count}/${o.ddCount ?? "—"} 笔`)}
                      </small>}
                    </td>,
                  opened: <td>
                      <span>{a?.openedOn || "—"}</span>
                      <small>
                        {a
                          ? `已开户 ${formatDuration(a.openedOn, today)}`
                          : "尚未开户"}
                      </small>
                    </td>,
                  payout: <td>
                      {ally ? <>
                        <span>符合条件每期 {money(5000,o.currency)}</span>
                        <small>各期达标后 30 天内</small>
                        {a?.bonusReceivedOn && <small>已记录实收 {money(a.bonusReceivedCents,o.currency)} · {a.bonusReceivedOn}</small>}
                      </> : parts ? <>
                        {o.payoutDays!=null && <span>{payout.anchorLabel} · {payoutTermLabel(o)}</span>}
                        {(['dd','deposit'] as const).map(kind=>{
                          const {receipt,qualified}=parts[kind];
                          return <small key={kind} className={receipt?"br-text-teal":""}>{kind==='dd'?'DD':'存款'} · {receipt ? `${receipt.date} 已到账 ${money(receipt.cents,o.currency)}` : qualified ? '已达标 · 待到账' : '未到账'}</small>;
                        })}
                      </> : <>
                      <span>{o.payoutDays != null && `${payout.anchorLabel} · `}{payoutTermLabel(o)}</span>
                      <small
                        className={a?.bonusReceivedOn ? "br-text-teal" : ""}
                      >
                        {a?.bonusReceivedOn
                          ? `已到账 ${a.bonusReceivedOn} · ${money(a.bonusReceivedCents, o.currency)}`
                          : payout.date ? `${payout.dateLabel} ${payout.date}` : dd?.done ? "已达标 · 未到账" : o.payoutDays != null ? payout.pendingLabel : "未到账"}
                      </small>
                      </>}
                    </td>,
                  hold: <td>
                      <span>
                        {hold
                          ? `${hold.days} / ${hold.total} 天`
                          : a?.historyOnly
                            ? "历史账户"
                            : "待记录"}
                      </span>
                      <small
                        className={
                          hold && hold.days >= hold.total ? "br-text-teal" : ""
                        }
                      >
                        {hold
                          ? hold.days >= hold.total
                            ? "已满足"
                            : "持有中"
                          : "规则待核对"}
                      </small>
                    </td>,
                  close: <td>
                      <strong
                        className={
                          a?.closedOn || (safe && safe <= today)
                            ? "br-text-teal"
                            : ""
                        }
                      >
                        {a?.closedOn
                          ? "✓ 已关户"
                          : safe
                            ? safe <= today
                              ? "✓ 已满足持有期"
                              : countdown(safe, today)
                            : "—"}
                      </strong>
                      <small>{a?.closedOn || safe || "未记录规则"}</small>
                    </td>,
                  repeat: <td>
                      <span>
                        {o.repeatable === false
                          ? "不可重复"
                          : o.repeatable === null
                            ? "资格未知"
                            : `${o.repeatIntervalMonths ?? "—"} 个月`}
                      </span>
                      <small>
                        {o.repeatAnchor
                          ? `从${{ open: "开户", close: "关户", bonus: "奖励到账" }[o.repeatAnchor]}起算`
                          : "基准待核对"}
                      </small>
                      <span
                        className={`br-eligibility br-text-${e.eligible ? "teal" : e.status === "waiting" ? "amber" : "muted"}`}
                      >
                        {e.date
                          ? countdown(e.date, today, true)
                          : e.status === "blocked"
                            ? "暂不满足"
                            : "需要核验"}
                      </span>
                    </td>,
                  status: <td>
                      <Badge tone={status.tone}>{status.label}</Badge>
                    </td>,
                  actions: <td
                      className="br-row-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {renderActions(o,a)}
                    </td>,
                };
                return (
                  <React.Fragment key={o.id}><tr
                    data-testid="reward-row"
                    tabIndex={0}
                    aria-label={`查看活动：${o.bankName} ${o.productName}`}
                    onKeyDown={event => {
                      if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                        event.preventDefault(); setDetail({ offerId: o.id, accountId: a?.id });
                      }
                    }}
                    onClick={() => setDetail({ offerId: o.id, accountId: a?.id })}
                  >
                    {shown.map(c=><React.Fragment key={c.id}>{cells[c.id]}</React.Fragment>)}
                  </tr>
                  {a && dd && !a.historyOnly && (!!dd.periods.length || !!o.cycleDebitCents || !!o.cycleCreditCents || !!o.depositGoalCents || !!o.transactionGoal || (hasMultipleConditions(o) && !!o.ddAmountCents)) && <tr className="br-condition-row"><td colSpan={shown.length}>
                    <ConditionProgress key={a.id} offer={o} account={a} dd={dd} parts={parts} today={today} onEditAccount={()=>doAction("edit",o,a)} onDepositAction={edit=>doAction(edit?"balance-edit":"balance",o,a)}/>
                  </td></tr>}</React.Fragment>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (emptyContent          )}
        </div>
        {renderPager}
      </div>
      </>}
      </>}
      {activeOffer && activeOffer.activityType !== "long_term" && (
        <div key={`${activeOffer.id}-${detail?.accountId || ""}-${detail?.section || "overview"}-${focus?.nonce || 0}`}><AccountPanel
          initialAccountId={detail?.accountId}
          initialSection={detail?.section}
          user={user}
          offer={activeOffer}
          state={state}
          onClose={() => setDetail(null)}
          onSaved={save}
          onEdit={() => {
            setEditor(activeOffer);
            setDetail(null);
          }}
          onAction={(m, a, event) => doAction(m, activeOffer, a, event)}
          onConfirm={ask}
        /></div>
      )}
      {action && state.offers.find((o) => o.id === action.offerId) && (
        <div key={`${action.mode}-${action.account?.id || "new"}-${action.ddEvent?.id || "new"}`}><AccountDialog
          user={user}
          offer={state.offers.find((o) => o.id === action.offerId)!}
          account={action.account}
          ddEvent={action.ddEvent}
          mode={action.mode}
          onClose={() => setAction(null)}
          onSaved={save}
        /></div>
      )}
      {confirmation && (
        <Modal title="确认操作" onClose={() => setConfirmation(null)}>
          <p className="br-confirm-text">{confirmation.title}</p>
          <ErrorNote error={error} />
          <footer className="br-modal-footer">
            <button onClick={() => setConfirmation(null)}>取消</button>
            <button
              className="br-danger-button"
              disabled={busy}
              onClick={runConfirm}
            >
              {busy ? "处理中…" : "确认"}
            </button>
          </footer>
        </Modal>
      )}
      {showRules && (
        <Modal title={pageName + '记录规则'} onClose={() => setShowRules(false)}>
          <div className="br-rule-help">
            <p>
              银行开户奖励按实际到账统计。长期活动只记录已到账收益，原有存入、提取历史保留。兼职待到账包含回款本金，收益按扣除成本后的金额统计。各币种分开计算。
            </p>
            <p>
              填写 DD 次数时，按每笔金额判断；未填写次数时按累计金额判断。超过
              DD 截止日的存款会保留但不计入达标。
            </p>
            <p>
              最低持有期从开户日期起算。达到该日期只表示满足你记录的天数，仍需核对提前关户费用和追回奖励条款。
            </p>
            <p>
              冷却期按日历月份计算，并使用同银行最近一次有效基准日期。所有资格规则必须共同满足，未知条件不会自动视为合格。
            </p>
            <p>
              历史账户影响资格与实收，不继承当前活动的 DD
              和持有要求。这里的活动与到账记录独立保存，新增、修改或撤销均不改变财务流水。
            </p>
            <p>这里仅统计已登记的活动奖励。实际收入请核对账单或手动记入财务。</p>
          </div>
        </Modal>
      )}
      {showImport && (
        <Modal title="导入活动来源链接" onClose={() => setShowImport(false)}>
          <div className="br-rule-help">
            <p>粘贴活动链接，将来源带入新活动，再核对条款并手动填写。</p>
            <div className="br-notice">
              当前版本不自动抓取或调用
              AI。自动提取将作为后续功能，手动录入始终可用。
            </div>
            <Field label="活动链接">
              <input
                type="url"
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                placeholder="https://…"
              />
            </Field>
            <ErrorNote error={error} />
          </div>
          <footer className="br-modal-footer">
            <button onClick={() => setShowImport(false)}>取消</button>
            <button
              className="br-primary"
              onClick={() => {
                try {
                  const u = new URL(importUrl);
                  if (!["https:", "http:"].includes(u.protocol)) throw Error();
                  setEditor({ ...emptyOffer(user.id), sourceUrl: u.href });
                  setShowImport(false);
                  setError("");
                } catch {
                  setError("请输入有效的 http / https 链接。");
                }
              }}
            >
              带入表单并审核
              <ArrowUpRight size={15} />
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}
