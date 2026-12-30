import React,{useEffect,useId,useRef,useState} from 'react';
import {ArrowDownToLine,CheckCircle2,ChevronDown,FileKey2,FileSearch,LockKeyhole,TriangleAlert} from 'lucide-react';
import {commitLite,exportLite,liteStatus,measureExtras,previewLite,type LitePreview,type LiteScope,type LiteStats} from '../services/financeLite';
import {LITE_MAX_FILE_BYTES,LiteCodecError,validateLitePassword} from '../services/financeLiteCodec';
import './folder-backup.css';
import './finance-lite.css';

type Props={userId:string;lang:string;locked?:boolean};
type Extras=Awaited<ReturnType<typeof measureExtras>>;
type Mode='export'|'import'|'preview';

const englishMessages=new Map([
  ['资料有变动，请重新预览','Profile data changed. Preview the package again.'],
  ['本地镜像不可用','The local snapshot is unavailable.'],
  ['本地镜像写入失败，已回退本次变更','The snapshot could not be saved. Changes have been rolled back.'],
  ['请使用支持财务精简包的桌面版','Use a desktop release with compact finance packages.'],
  ['请先预览同一账本的有效文件','Preview a valid package for this ledger first.'],
  ['预览后资料已变化，请重新预览','Profile data changed since the preview. Preview the file again.'],
  ['合并内容已变化，请重新核对','The merge changed. Review the file again.'],
  ['本地合并前备份未通过校验，未写入','The backup failed verification. No changes were made.'],
  ['账本不匹配，请在独立空账本中首次导入完整包','This file belongs to a different ledger. Start with a full package in an empty ledger.'],
  ['同一批次的内容发生变化，未写入','The contents of this batch changed. Nothing was imported.'],
  ['币种不匹配，不会自动换算或合并','The currencies differ. No conversion or merge was made.'],
  ['记录缺少必要的账户、分类或来源，已停止合并','A required account, category or source is missing.'],
  ['财务精简包格式、金额或记录关联无效','The file format, amounts or links are invalid.'],
  ['同一账户内的记录标识重复，无法安全导出','Duplicate record IDs prevent this export.'],
  ['本地标识不唯一，已停止合并','Duplicate local IDs prevent this merge.'],
  ['增量包基准与本机不符，请先补齐缺失的批次或核对两端修改。','The base versions differ. Import missing batches or compare edits on both devices.'],
  ['本机记录已有修改，请核对两端版本。','There are local edits. Compare both versions.'],
  ['同一版本的内容不同，保留本机原值。','The contents differ for the same version. Local values are unchanged.'],
  ['同一记录在两端均有修改，整个批次未提交。','Both devices edited the same record. The whole batch remains pending.'],
  ['缺少被修改的原记录，请先导入完整版本。','An original record is missing. Import the full package first.'],
  ['原记录的版本不匹配，不覆盖本机资料。','The original versions differ. Local records are unchanged.'],
  ['已有相同来源的其他记录，请核对原始关联。','Another entry has the same source. Check the original link.'],
  ['已有银行、工作、分摊或系统关联的记录保持原值，请在来源端核对。','Linked bank, work, allocation or system records stay unchanged. Review them at the source.'],
  ['来源或拆分关联发生变化，不能直接覆盖。','The source or split links changed. Review them before merging.'],
  ['已有账户的快照仅用于核对，余额仍按本机账本计算。','Snapshots of existing accounts are for reference. Local records determine the balances.'],
  ['本机暂计来自银行或工作记录，须在来源端处理。','Handle pending bank and work entries at their source.'],
]);

function format(en:boolean) {
  const t=(zh:string,english:string)=>en?english:zh;
  const locale=en?'en-US':'zh-CN';
  const bytes=(value:number)=>value.toLocaleString(locale)+' B';
  const date=(value:string|null)=>value&&Number.isFinite(Date.parse(value))
    ?new Date(value).toLocaleString(locale,{dateStyle:'medium',timeStyle:'short'}):'—';
  const scope=(s:LiteScope)=>s==='assets'?t('仅资产','Assets only'):t('资产与流水','Assets and transactions');
  const amount=(value:number|null,currency:string)=>value==null?'—':(value/100).toLocaleString(locale,{
    style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2,
  });
  return {t,bytes,date,scope,amount};
}

function Stats({value,en}:{value:LiteStats;en:boolean}){
  const {t,bytes,scope}=format(en);
  const mode=value.mode==='delta'?t('增量包','Changes'):t('完整包','Full package');
  return <div className="lite-stats">
    <div>{scope(value.scope)} · {mode}</div>
    <dl className="lite-grid">
      <div><dt>{t('记录数','Records')}</dt><dd>{value.count.toLocaleString(en?'en-US':'zh-CN')}</dd></div>
      <div><dt>{t('原始大小','Original')}</dt><dd>{bytes(value.rawSize)}</dd></div>
      <div><dt>{t('压缩后','Compressed')}</dt><dd>{bytes(value.compressedSize)}</dd></div>
      <div><dt>{t('加密文件','Encrypted file')}</dt><dd>{bytes(value.fileSize)}</dd></div>
    </dl>
  </div>;
}

function Preview({value,en}:{value:LitePreview;en:boolean}) {
  const {t,amount,date}=format(en);
  const assets=value.scope==='assets';
  const counts=[
    [t('新增','New'),value.added],[t('修改','Modified'),value.modified],[t('删除','Deleted'),value.deleted],
    [t('重复','Duplicates'),value.duplicates],[t('冲突','Conflicts'),value.conflicts],[t('跳过','Skipped'),value.skipped],
  ] as const;
  return <div className="lite-preview" data-testid="lite-preview">
    <Stats value={value} en={en}/>
    <p>{t('导出时间','Exported')} · {date(value.at)}</p>
    {assets?<p>{t('仅供查看和核对余额。不会写入账本或新增收支。','For checking balances only. No entries or balances will be written.')}</p>:
      <dl className="lite-grid lite-counts">{counts.map(([label,n])=><div key={label}><dt>{label}</dt><dd>{n}</dd></div>)}</dl>}
    {value.conflicts>0&&<p className="fb-warning"><TriangleAlert size={15}/>{t('有冲突，合并已暂停。本机账目保持原样。','Conflicts prevent this merge. Your ledger remains unchanged.')}</p>}
    {!assets&&value.issues.length>0&&<ul className="lite-issues">{value.issues.map((text,i)=>
      <li key={i}>{en?englishMessages.get(text)??'Check the affected records before merging.':text}</li>)}</ul>}
    {!!value.balances.length&&<div className="lite-balances">
      <h4>{t('账户余额','Account balances')}</h4>
      <p>{t('横线表示未提供。信用额度不计入资产。','A dash means unknown. Credit limits are excluded from assets.')}</p>
      <ul>{value.balances.map((b,i)=><li key={i}>
        <bdi>{b.name}</bdi> · {b.currency}
        <dl className="lite-grid">
          <div><dt>{t('借记余额','Debit balance')}</dt><dd>{amount(b.balance,b.currency)}</dd></div>
          <div><dt>{t('信用卡已欠','Card debt')}</dt><dd>{amount(b.debt,b.currency)}</dd></div>
          <div><dt>{t('账单待还','Statement due')}</dt><dd>{amount(b.due,b.currency)}</dd></div>
          <div><dt>{t('信用额度','Credit limit')}</dt><dd>{amount(b.limit,b.currency)}</dd></div>
        </dl>
        <small>{t('还款日','Due date')} {b.dueDate||'—'} · {t('余额截至','As of')} {date(b.asOf)}</small>
      </li>)}</ul>
    </div>}
  </div>;
}

function ExtrasList({userId,en}:{userId:string;en:boolean}){
  const {t,bytes}=format(en);
  const [extras,setExtras]=useState<Extras>();
  const [failed,setFailed]=useState(false);
  const names={benefits:t('卡片权益','Card benefits'),offers:t('专属优惠','Personal offers'),
    points:t('积分里程','Points and miles'),subscriptions:t('固定订阅','Subscriptions')};
  useEffect(()=>{
    let active=true;
    measureExtras(userId).then(rows=>{if(active)setExtras(rows);}).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[userId]);
  if(failed)return <p className="fb-warning" role="alert">{t('暂时无法计算大小，请稍后重试。','Sizes are unavailable. Try again later.')}</p>;
  if(!extras)return <p role="status">{t('正在计算…','Calculating…')}</p>;
  return <>
    <p>{t('这些模块保留在电脑上。下列大小按模块分别估算，不计入导出文件。','These modules stay on this computer. Estimates are per module and excluded from the exported file.')}</p>
    <div className="lite-table-wrap">
      <table><thead><tr><th>{t('模块','Module')}</th><th>{t('记录数','Records')}</th><th>{t('原始大小','Original')}</th><th>{t('压缩后','Compressed')}</th><th>{t('加密后','Encrypted')}</th></tr></thead>
        <tbody>{extras.map(row=><tr key={row.id}><th scope="row">{names[row.id]}</th><td>{row.count}</td>
          <td>{bytes(row.rawSize)}</td><td>{bytes(row.compressedSize)}</td><td>{bytes(row.fileSize)}</td></tr>)}</tbody>
      </table>
    </div>
  </>;
}

export default function FinanceLitePanel({userId,lang,locked}:Props) {
  const en=lang==='en';
  const {t}=format(en);
  const id=useId();
  const demo=!!window.katanos?.demoMode;
  return <section className="hk-fb hk-lite" aria-labelledby={id} data-testid="lite-panel" translate="no">
    <div className="fb-row">
      <h3 id={id}><FileKey2 size={18}/>{t('财务精简包','Compact finance package')}</h3>
      <span className="fb-pill"><LockKeyhole size={13}/>{t('本地加密','Local encryption')}</span>
    </div>
    {locked||demo?<p>{demo?t('示例模式下无法导入或导出。','Import and export are unavailable in demo mode.'):
      t('请先解锁当前资料。','Unlock this profile to continue.')}</p>:
      <PanelBody key={userId} userId={userId} en={en}/>}
  </section>;
}

function PanelBody({userId,en}:{userId:string;en:boolean;key?:string}){
  const {t,scope,date}=format(en);
  const id=useId();
  const [choice,setChoice]=useState<LiteScope>('assets');
  const [full,setFull]=useState(false);
  const [extras,setExtras]=useState(false);
  const [mode,setMode]=useState<Mode>();
  const [file,setFile]=useState<File>();
  const [last,setLast]=useState(()=>liteStatus(userId));
  const [value,setValue]=useState<LitePreview>();
  const [bind,setBind]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const picker=useRef<HTMLInputElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const password=useRef<HTMLInputElement>(null);
  const repeat=useRef<HTMLInputElement>(null);
  const pending=useRef(false);
  const live=useRef(false);
  const canMerge=!!value&&value.scope==='ledger'&&!value.conflicts&&value.added+value.modified+value.deleted>0;
  const clearPassword=()=>{
    for(const el of [password.current,repeat.current])if(el)el.value='';
  };
  const reset=()=>{
    clearPassword();setError('');setMode(undefined);setFile(undefined);setValue(undefined);setBind(false);
  };
  const open=(selected?:File)=>{
    if(pending.current)return;
    reset();setMessage('');
    if(selected&&(selected.size>LITE_MAX_FILE_BYTES||selected.size===0)){
      setError(t('文件为空或超出大小限制。请选择有效的 .hkfin 文件。','File is empty or too large. Choose a valid .hkfin file.'));return;
    }
    setFile(selected);setMode(selected?'import':'export');
  };
  useEffect(()=>{
    live.current=true;
    return ()=>{live.current=false;clearPassword();};
  },[]);
  useEffect(()=>{
    const modal=dialog.current;
    if(!modal||!mode)return;
    modal.showModal();
    if(mode==='preview')modal.querySelector('h3')?.focus();
    else password.current?.focus();
    return ()=>modal.close();
  },[mode]);
  async function submit(){
    if(!mode||pending.current)return;
    setError('');setBusy(true);pending.current=true;
    try{
      if(mode==='preview'){
        if(!value||!canMerge||value.first&&!bind)return;
        const latest=await commitLite(userId,value);
        if(!live.current)return;
        setLast(latest);reset();setMessage(t('合并完成。','Merge complete.'));
        return;
      }
      const secret=password.current?.value||'';
      validateLitePassword(secret);
      if(mode==='export'&&secret.normalize('NFC')!==repeat.current?.value.normalize('NFC')){
        repeat.current?.focus();
        setError(t('两次输入的口令不一致。','Passphrases do not match.'));
        return;
      }
      clearPassword();
      if(mode==='export'){
        const latest=await exportLite(userId,choice,secret,full);
        if(!live.current)return;
        reset();
        if(latest==='unchanged')setMessage(t('此范围内没有变更，未生成新文件。','No changes in this scope. No new file was created.'));
        else if(latest!=='cancelled'){
          setLast(latest);setFull(false);setMessage(t('已保存加密文件。','Encrypted file saved.'));
        }
      }else if(file){
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(!live.current)return;
        const next=await previewLite(userId,bytes,secret);
        if(live.current){setValue(next);setFile(undefined);setMode('preview');}
      }
    }catch(reason){
      if(!live.current)return;
      const fallback=mode==='export'?t('导出未完成，请检查保存位置后重试。','Export failed. Check the destination and try again.'):
        mode==='preview'?t('合并未完成，请重新预览。','Merge failed. Preview the file again.'):
        t('无法预览，请核对口令、文件及账本。','Cannot preview. Check the passphrase, file and ledger.');
      const detail=reason instanceof LiteCodecError?(en?reason.english:reason.message):
        reason instanceof Error&&englishMessages.has(reason.message)?(en?englishMessages.get(reason.message)!:reason.message):fallback;
      if(mode==='preview')reset();
      setError(detail);
      password.current?.focus();
    }finally{
      pending.current=false;
      if(live.current)setBusy(false);
    }
  }
  const warning=error&&<p role="alert" data-testid="lite-error" className="fb-warning"><TriangleAlert size={16}/>{error}</p>;
  const exporting=mode==='export';
  return <>
    <div className="lite-choices">
      <h4>{t('导出范围','Export scope')}</h4>
      <div role="group" aria-label={t('导出范围','Export scope')} className="fb-scope">
        {(['assets','ledger'] as const).map(s=><button type="button" key={s} data-testid={'lite-'+s} aria-pressed={choice===s}
          disabled={busy} onClick={()=>{setChoice(s);setFull(false);setMessage('');setError('');}}>{scope(s)}</button>)}
      </div>
    </div>
    <p>{choice==='assets'?t('仅供核对余额、账单和还款日，导入时只读。','Read-only balances, statements and due dates.'):
      t('包含账户、收支、退款、转账和分类。导入前会显示差异。','Includes accounts, income, expenses, refunds, transfers and categories. Review changes before merging.')}</p>
    <label className="lite-check">
      <input type="checkbox" data-testid="lite-full" checked={full} onChange={e=>setFull(e.target.checked)}/>
      <span>{t('本次重新导出完整包','Export a full package this time')}
        <small>{t('首次导出所选范围的全部记录，之后只发送变更。','The first export includes all records in this scope. Later exports include only changes.')}</small>
      </span>
    </label>
    <div className="fb-actions">
      <button type="button" className="lite-primary" data-testid="lite-export" aria-haspopup="dialog" disabled={busy} onClick={()=>open()}>
        <ArrowDownToLine size={16}/>{t('导出财务','Export finances')}</button>
      <input type="file" ref={picker} accept=".hkfin" hidden data-testid="lite-file"
        onChange={e=>{const selected=e.currentTarget.files?.[0];e.currentTarget.value='';if(selected)open(selected);}}/>
      <button type="button" data-testid="lite-import" aria-haspopup="dialog" disabled={busy} onClick={()=>picker.current?.click()}>
        <FileSearch size={16}/>{t('预览导入','Preview import')}</button>
    </div>
    {!mode&&warning}
    <div className="lite-history" aria-live="polite" data-testid="lite-status">
      {message&&<p className="fb-ok"><CheckCircle2 size={15}/>{message}</p>}
      {last?<><div className="fb-row"><h4>{last.direction==='export'?t('上次成功导出','Last successful export'):t('上次成功导入','Last successful import')}</h4>
        <small>{date(last.at)}</small></div><Stats value={last} en={en}/></>:
        <p>{t('尚无成功导出或导入的记录。','No successful exports or imports yet.')}</p>}
    </div>
    <button className="lite-more" type="button" data-testid="lite-extras" aria-expanded={extras} aria-controls={id+'-extras'} onClick={()=>setExtras(v=>!v)}>
      {t('仅保留在电脑上的模块','Modules kept on this computer')}<ChevronDown size={15}/>
    </button>
    <div id={id+'-extras'} hidden={!extras}>{extras&&<ExtrasList userId={userId} en={en}/>}</div>
    {mode&&<dialog ref={dialog} className="fb-dialog lite-dialog" aria-labelledby={id+'-label'}
      onCancel={event=>{event.preventDefault();if(!pending.current)reset();}}>
      <h3 id={id+'-label'} tabIndex={-1}><FileKey2 size={18}/>{exporting?t('导出财务','Export finances'):t('预览导入','Preview import')}</h3>
      {value?<><Preview value={value} en={en}/>
        {canMerge&&value.first&&<label className="lite-check"><input type="checkbox" data-testid="lite-bind" disabled={busy} checked={bind} onChange={e=>setBind(e.target.checked)}/>
          <span>{t('将当前空账本与文件中的账本关联，并导入记录。','Link this empty ledger to the ledger in the file and import its records.')}</span>
        </label>}
        {canMerge&&!value.first&&<p>{t('确认后将把上述变更合并到当前账本。','Confirm to merge these changes into the current ledger.')}</p>}
        {!canMerge&&value.scope==='ledger'&&!value.conflicts&&<p>{t('没有可合并的变更。','There are no changes to merge.')}</p>}
      </>:<>
        <p>{exporting?scope(choice)+' · '+(full?t('完整包','Full package'):t('首次完整，后续增量','Full first, then changes')):<bdi>{file?.name}</bdi>}</p>
        <p id={id+'-help'}>{exporting?t('设置至少 10 个字符的文件口令。电脑不保存口令，遗忘后无法解密。','Choose a passphrase of at least 10 characters. It is never saved and cannot be recovered.'):
          t('请输入导出时的文件口令。预览不会更改账本。','Enter the file passphrase. Previewing does not change the ledger.')}</p>
        <label>{t('文件口令','File passphrase')}
          <input ref={password} data-testid="lite-password" type="password" aria-describedby={id+'-help'} autoComplete="off" disabled={busy}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();if(exporting)repeat.current?.focus();else void submit();}}}/>
        </label>
        {exporting&&<label>{t('确认口令','Confirm passphrase')}
          <input ref={repeat} data-testid="lite-repeat" type="password" autoComplete="off" disabled={busy}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void submit();}}}/>
        </label>}
      </>}
      {warning}
      <div className="fb-actions">
        <button type="button" disabled={busy} data-testid="lite-cancel" onClick={reset}>{value&&!canMerge?t('完成','Done'):t('取消','Cancel')}</button>
        {(!value||canMerge)&&<button className="lite-primary" type="button" disabled={busy||!!(value?.first&&!bind)}
          data-testid={value?'lite-commit':'lite-open'} onClick={()=>void submit()}>
          {busy?t('处理中…','Working…'):value?t('确认合并','Confirm merge'):exporting?t('加密并保存','Encrypt and save'):t('解密并预览','Decrypt and preview')}
        </button>}
      </div>
    </dialog>}
  </>;
}
