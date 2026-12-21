import type {BankImportState} from './bankImportState';

export const BANK_RUN_EVENT='katanos:bank-import-status';
export interface BankFileStatus {
  root:string; waiting:number; processing:number;
  lastSuccess:{at:string;fileDigest?:string}|null;
  unavailable?:boolean; running?:boolean; historyIncomplete?:boolean;
  lastAttempt?:{at:string;status:'processing'|'completed'|'needs_review'|'retryable'|'rejected';errorCode?:string}|null;
  lastCommit?:{at:string;status:'completed'|'needs_review';fileDigest:string}|null;
}

const validTime=(at?:string)=>at && Number.isFinite(Date.parse(at))?at:null;
const failureLabels:Record<string,string>={
  profile_mismatch:'资料与导入目录不匹配', conflict:'来源或已有记录发生变化',
  unavailable:'应用尚未就绪或等待回执超时',missing_evidence:'缺少有效凭据',
  invalid_source:'文件格式或银行来源无效', invalid_request:'导入格式无效',
  revalidation_failed:'再次验证来源失败',
};

// A durable file receipt can include review rows. Neither the latest fetch nor
// a scan of an empty folder constitutes a successful import.
export function bankRunStatus(state:BankImportState, file?:BankFileStatus, online=true, scanError=false) {
  const unavailable=!file||file.unavailable;
  const attempt=unavailable?null:file.lastAttempt;
  const commit=unavailable?null:file.lastCommit;
  const confirmed=commit && state.jobs.find(job=>job.key===commit.fileDigest && job.result.status===commit.status);
  const incomplete=!!(file?.historyIncomplete || (commit&&!confirmed));
  const processing=!!(file?.running && (file.waiting || file.processing));
  const status=unavailable?'unavailable':!state.enabled?'paused':processing?'processing':scanError?'failed':
    attempt?.status==='retryable'?'retryable':attempt?.status==='rejected'?'rejected':
    file.processing?'interrupted':file.waiting?'queued':incomplete?'unverified':confirmed?'committed':'idle';
  const problem=attempt && ['rejected','retryable'].includes(attempt.status)
    ? failureLabels[attempt.errorCode||'']||'未取得有效的导入回执' : null;
  const actions={
    unavailable:'请在当前资料的桌面版查看导入目录绑定和回执。',paused:'自动导入已暂停，现有文件保留。',
    processing:'正在核对来源和保存回执。',failed:'扫描未完成，请检查本机导入目录和最近回执。',
    retryable:'保留原文件，下次扫描按同一文件摘要重试。',rejected:'请核实失败文件及导出格式，勿重复发送原文件。',
    interrupted:'上次处理尚未收尾，下次扫描会先检查已有回执。',queued:'文件已接收，等待下一次本机扫描。',
    unverified:'作业与回执不完整，请按原文件摘要核对。',committed:'文件已处理，待核对和待入账分开统计。',idle:'等待本机收件。'
  };
  return {status,online,enabled:state.enabled,historyIncomplete:incomplete,
    lastAttemptAt:validTime(attempt?.at),lastAttemptStatus:attempt?.status||null,
    lastSuccessAt:confirmed?validTime(commit?.at):null,lastSuccessStatus:confirmed?.result.status??null,
    sourceFetchedAt:validTime(state.lastFetchedAt),problem,nextStep:actions[status],
    waiting:unavailable?null:file.waiting,claimed:unavailable?null:file.processing};
}
