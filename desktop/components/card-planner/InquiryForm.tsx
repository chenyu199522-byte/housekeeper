import WheelInput from '../date/WheelInput';
import React,{useState} from 'react'
import {CreditCard,Landmark,LockKeyhole,Trash2} from 'lucide-react'
import {Modal,usePlannerDate} from './ui'

const sources={
  credit:['Experian','Equifax','TransUnion','其他','待核实'],
  bank:['ChexSystems','Early Warning Services','其他','待核实']
}
type Kind=keyof typeof sources
type Method='hard'|'soft'|'unknown'
type Entry={id:string,kind:Kind,date:string,name:string,bureau:string,method:Method,note:string}
type Props={item?:Entry|null,kind?:Kind,close:()=>void,save:(row:Entry|null)=>void,hidden?:boolean}

export function InquiryForm({item,kind='credit',close,save,hidden}:Props){
  const today=usePlannerDate()
  const [type,setType]=useState<Kind>(item?.kind||kind)
  const [name,setName]=useState(item?.name||'')
  const [date,setDate]=useState(item?.date||today)
  const [channels,setChannels]=useState(()=>({
    credit:item?.kind==='credit'&&item.bureau||'待核实',
    bank:item?.kind==='bank'&&item.bureau||'待核实'
  }))
  const [method,setMethod]=useState<Method>(item?.method||'unknown')
  const [note,setNote]=useState(item?.note||'')
  const [confirm,setConfirm]=useState(false)
  const credit=type==='credit',bureau=channels[type]
  const warn=date>today?'查询日期不能晚于今天。':''
  const invalid=!name.trim()||!date||!!warn
  function choose(value:Kind){
    setType(value)
    setConfirm(false)
  }
  function submit(e:React.FormEvent){
    e.preventDefault()
    if(invalid)return
    save({id:item?.id||'inquiry-'+crypto.randomUUID(),kind:type,name:name.trim(),date,bureau,
      method:credit?method:'unknown',note:hidden?item?.note||'':note.trim()})
  }

  return <Modal title={item?'编辑查询记录':'登记查询记录'} onClose={close} width={510}>
    <form className="inq-form" onSubmit={submit} autoComplete="off" onChange={()=>setConfirm(false)}>
      <div className="inq-toggle" role="group" aria-label="查询类别">
        <button type="button" aria-pressed={credit} onClick={()=>choose('credit')}><CreditCard/>信用卡查询</button>
        <button type="button" aria-pressed={!credit} onClick={()=>choose('bank')}><Landmark/>银行开户查询</button>
      </div>
      <div className="inq-fields">
        <label className="field">发起机构
          <input name="name" value={name} onChange={e=>setName(e.target.value)}
            maxLength={80} required placeholder={credit?'例如 Chase':'例如 Ally Bank'}/>
        </label>
        <label className="field">查询日期
          <WheelInput name="date" type="date" value={date} required min="1900-01-01" max={today}
            aria-invalid={!!warn} onChange={e=>setDate(e.target.value)}/>
        </label>
        {warn&&<small className="red inq-wide" role="alert">{warn}</small>}
        <label className={credit?'field':'field inq-wide'}>查询渠道
          <select name="bureau" value={bureau} onChange={e=>setChannels({...channels,[type]:e.target.value})}>
            {!sources[type].includes(bureau)&&<option>{bureau}</option>}
            {sources[type].map(b=><option key={b}>{b}</option>)}
          </select>
        </label>
        {credit&&<label className="field">查询方式
          <select name="method" value={method} onChange={e=>setMethod(e.target.value as Method)}>
            <option value="hard">硬查询</option>
            <option value="soft">软查询</option>
            <option value="unknown">待核实</option>
          </select>
        </label>}
        {hidden?<small className="inq-lock inq-wide"><LockKeyhole/>显示金额后可查看和编辑备注</small>:
          <label className="field inq-wide">备注（选填）
            <textarea name="note" value={note} onChange={e=>setNote(e.target.value)}
              placeholder="关联产品、查询原因或核实情况" rows={2} maxLength={250}/>
          </label>}
      </div>
      <small aria-live="polite">{confirm?'确认移除这条查询记录？':'仅登记已有记录，不会发起实际查询。'}</small>
      <div className="actions">
        {item&&<button type="button" className="red inq-remove" onClick={()=>confirm?save(null):setConfirm(true)}>
          <Trash2/>{confirm?'确认移除':'移除'}
        </button>}
        <button type="button" className="btn" onClick={close}>取消</button>
        <button type="submit" className="btn primary" disabled={invalid}>保存</button>
      </div>
    </form>
  </Modal>
}
