import WheelInput from '../date/WheelInput';
import React,{useState} from 'react'
import {CalendarClock,CheckCircle2,Clock3,XCircle,LockKeyhole,Trash2} from 'lucide-react'
import {Modal,usePlannerDate} from './ui'

const states=[
  {key:'plan',name:'计划中',icon:CalendarClock,tone:'blue'},
  {key:'pending',name:'审批中',icon:Clock3,tone:'gold'},
  {key:'approved',name:'已获批',icon:CheckCircle2,tone:'mint'},
  {key:'declined',name:'已拒绝',icon:XCircle,tone:'red'}
] as const
type Status=typeof states[number]['key']
type Entry={
  id:string,name:string,date:string,note:string,bank?:string,status?:Status,resultDate?:string
}
type Props={initialStatus?:Status,item?:Entry|null,close:()=>void,save:(item:Entry|null)=>void,hidden?:boolean}

export function ApplyRecord({item,close,save,hidden,initialStatus='plan'}:Props){
  const today=usePlannerDate()
  const [status,setStatus]=useState<Status>(item?.status||initialStatus)
  const [name,setName]=useState(item?.name||'')
  const [bank,setBank]=useState(item?.bank||'')
  const [note,setNote]=useState(item?.note||'')
  const [planned,setPlanned]=useState(status==='plan'?item?.date||'':'')
  const [filed,setFiled]=useState(status!=='plan'?item?.date||today:'')
  const [result,setResult]=useState(item?.resultDate||'')
  const [confirm,setConfirm]=useState(false)
  const plan=status==='plan',decided=status==='approved'||status==='declined'
  const date=plan?planned:filed
  const warning=!plan&&filed>today?'申请日不能晚于今天。':
    decided&&result&&filed&&result<filed?'结果日不能早于申请日。':
    decided&&result>today?'结果日不能晚于今天。':''

  function select(key:Status){
    if(plan&&key!=='plan'&&!filed&&planned<=today)setFiled(planned)
    if(!plan&&key==='plan'&&!planned)setPlanned(filed)
    setStatus(key)
    setConfirm(false)
  }
  function submit(e:React.FormEvent){
    e.preventDefault()
    if(warning||!name.trim()||!date)return
    save({...item,id:item?.id||'plan-'+crypto.randomUUID(),name:name.trim(),bank:bank.trim(),
      note:hidden?item?.note||'':note.trim(),status,date,resultDate:decided?result:''})
  }
  return <Modal title={(item?'编辑':'添加')+(plan?'申请计划':'申请记录')} onClose={close} width={514}>
    <form className="apply-record" onSubmit={submit} onChange={()=>setConfirm(false)} autoComplete="off">
      <div className="apply-status" role="group" aria-label="申请状态">
        {states.map(({key,name,icon:Icon,tone})=>
          <button key={key} type="button" aria-pressed={key===status} style={key===status?{color:'var(--'+tone+')'}:undefined}
            onClick={()=>select(key)}><Icon/>{name}</button>)}
      </div>
      <div className="apply-fields">
        <label className="field apply-wide">信用卡名称
          <input name="name" required maxLength={80} value={name} onChange={e=>setName(e.target.value)}
            placeholder="例如 Marriott Bonvoy Boundless"/>
        </label>
        <label className={'field'+(decided?' apply-wide':'')}>发卡行（选填）
          <input name="bank" value={bank} maxLength={50} onChange={e=>setBank(e.target.value)} placeholder="例如 Chase"/>
        </label>
        <label className="field">{plan?'计划申请日期':'申请日期'}
          <WheelInput name="date" type="date" required value={date} min="1900-01-01" max={plan?'2099-12-31':today}
            onChange={e=>(plan?setPlanned:setFiled)(e.target.value)}/>
        </label>
        {decided&&<label className="field">{status==='approved'?'获批':'拒绝'}日期（选填）
          <WheelInput name="resultDate" type="date" value={result} min={filed||'1900-01-01'} max={today}
            onChange={e=>setResult(e.target.value)}/>
        </label>}
        {warning&&<small role="alert" className="red apply-wide">{warning}</small>}
        <label className="field apply-wide">备注（选填）
          {hidden?<span className="apply-lock"><LockKeyhole/>显示金额后可查看和编辑备注</span>:
            <textarea name="note" rows={2} value={note} maxLength={250} onChange={e=>setNote(e.target.value)}
              placeholder={plan?'想申请的原因、需要比较的权益':'申请渠道、跟进事项或审批结果'}/>}
        </label>
      </div>
      <small className="apply-hint" aria-live="polite">{confirm?'移除后，卡夹中的卡片和历史记录不受影响。':
        plan?'提交申请后，可在这里更新审批进度。':'仅保存申请记录，开卡后请在卡夹中添加卡片。'}</small>
      <div className="actions">
        {item&&<button type="button" className="red apply-remove" onClick={()=>confirm?save(null):setConfirm(true)}>
          <Trash2/>{confirm?'确认移除':'移除'}
        </button>}
        <button type="button" className="btn" onClick={close}>取消</button>
        <button type="submit" className="btn primary" disabled={!!warning||!name.trim()}>保存</button>
      </div>
    </form>
  </Modal>
}
