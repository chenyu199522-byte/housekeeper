import WheelInput from '../date/WheelInput';
import React,{useState} from 'react'
import {Check,Hotel,Landmark,Plane,Plus,UserRound} from 'lucide-react'
import {Modal,num} from './ui'
import {catalog,isCashUnit} from '../../services/pointsCenter'


const groups=[
  {id:'bank',label:'银行积分',Icon:Landmark},
  {id:'hotel',label:'酒店积分',Icon:Hotel},
  {id:'air',label:'航空里程',Icon:Plane}
]
const normalize=(v:string)=>(v||'').normalize('NFKC').toLowerCase().replace(/[\s·•.®™-]/g,'')
const defaultUnit=(id:string)=>id==='air'?'里程':'积分'

function Mark({plan,group}:any){
  const Icon=groups.find(g=>g.id===group)?.Icon||UserRound
  const mark=plan?.mark
  return <span aria-hidden="true" className="mf-mark" style={{'--mf-color':plan?.color||'var(--mint)'} as any}>
    {typeof mark==='string'&&mark.length<=5?mark:<Icon/>}
  </span>
}

export function MemberForm({row,initialGroup,rows,onSave,onClose,options=[]}:any){
  const [group,setGroup]=useState(row?.group||initialGroup||'bank')
  const used=(p:any)=>rows.some((r:any)=>r.code===p.code||(r.group===p.group&&normalize(r.title)===normalize(p.title)))
  const firstFree=(id:string)=>catalog.find(p=>p.group===id&&!used(p))?.code||''
  const [code,setCode]=useState(()=>row?row.code:firstFree(group))
  const [name,setName]=useState('')
  const [unit,setUnit]=useState(defaultUnit(group))
  const [points,setPoints]=useState('')
  const [links,setLinks]=useState<string[]>(()=>row?.links.map(c=>c.id)||[])
  const [changed,markChanged]=useState(false)
  const [profile,setProfile]=useState({alias:row?.alias||'',last4:String(row?.last4??'').slice(-4),tier:row?.tier||'',expires:row?.expires||''})
  const plan=catalog.find(p=>p.code===code&&p.group===group)
  const choices=catalog.filter(p=>p.group===group)
  const custom=!row&&!code
  const title=normalize(name)
  const duplicate=custom&&title&&rows.some((r:any)=>r.group===group&&normalize(r.title)===title)
  const preset=custom&&title&&choices.find(p=>normalize(p.title)===title)
  const invalidUnit=custom&&isCashUnit(unit)
  const warning=invalidUnit||custom&&isCashUnit(name)?'这里只能添加积分或里程计划。':duplicate?'此计划已添加，请在原账户中编辑。':preset?'此计划已在上方列出，请直接选择。':''
  const profileField=(key:string)=>(e:any)=>setProfile({...profile,[key]:e.target.value})
  function choose(id:string){
    if(id===group)return
    setGroup(id);setCode(firstFree(id));setName('');setUnit(defaultUnit(id))
  }
  function submit(e:React.FormEvent){
    e.preventDefault()
    const data={alias:profile.alias.trim(),last4:profile.last4.toUpperCase(),tier:profile.tier.trim(),expires:profile.expires}
    if(row)return onSave({...data,...(changed?{cardIds:links}:{})})
    if(warning||(!custom&&(!plan||used(plan)))||(custom&&(!title||!unit.trim())))return
    onSave({...data,code,group,name:plan?.title||name.trim(),unit:plan?.unit||unit.trim(),points:points===''?null:Number(points)})
  }
  return <Modal title={row?'编辑会员资料':'添加积分与里程账户'} width={row?520:640} onClose={onClose}>
    <form className="mf-form" onSubmit={submit} autoComplete="off">
      {row?<div className="mf-summary">
        <Mark plan={plan} group={group}/>
        <div><small>{groups.find(g=>g.id===group)?.label}</small><b>{row.title}</b></div>
        <div><small>当前余额</small><b>{row.points==null?'待校准':num(row.points)+' '+row.unit}</b></div>
      </div>:<>
        <div className="mf-groups" role="group" aria-label="计划类别">
          {groups.map(({id,label,Icon})=><button key={id} type="button" aria-pressed={group===id} onClick={()=>choose(id)}><Icon/>{label}</button>)}
        </div>
        <div className="mf-choices" role="group" aria-label="选择奖励计划">
          {choices.map(p=>{
            const taken=used(p)
            return <button key={p.code} type="button" disabled={taken} title={taken?'已有此计划，无需重复添加':p.title}
              aria-pressed={code===p.code} onClick={()=>setCode(p.code)}>
              <Mark plan={p} group={group}/>
              <span className="mf-plan"><b>{p.title}</b>{p.brand&&p.brand!==p.title&&<small>{p.brand}</small>}</span>
              {taken?<small>已添加</small>:code===p.code&&<Check/>}
            </button>
          })}
          <button type="button" className="mf-custom" aria-pressed={custom} onClick={()=>setCode('')}>
            <Plus/>自定义计划{custom&&<Check/>}
          </button>
        </div>
        {custom&&<div className="mf-fields mf-new">
          <label className="field">计划名称<input required maxLength={56} value={name} onChange={e=>setName(e.target.value)} placeholder="输入计划全名" aria-invalid={!!warning&&!invalidUnit}/></label>
          <label className="field">奖励单位<input required maxLength={12} value={unit} onChange={e=>setUnit(e.target.value)} placeholder="积分或里程" aria-invalid={invalidUnit}/></label>
          {warning&&<small className="mf-warning" role="alert">{warning}</small>}
        </div>}
      </>}
      <div className="mf-heading"><UserRound/>账户资料<small>选填</small></div>
      <div className="mf-fields">
        <label className="field">账户别名<input value={profile.alias} onChange={profileField('alias')} maxLength={40} placeholder="默认使用计划名称"/></label>
        <label className="field">会员号末四位<input value={profile.last4} maxLength={4} pattern="[a-zA-Z0-9]{4}" title="仅填写最后四位数字或字母" placeholder="仅填末四位" onChange={profileField('last4')}/></label>
        <label className="field">会员等级<input value={profile.tier} onChange={profileField('tier')} maxLength={24} placeholder="例如金卡会员"/></label>
        <label className="field">余额到期日<WheelInput type="date" min="1900-01-01" max="2099-12-31" value={profile.expires} onChange={profileField('expires')}/></label>
        {!row&&<label className="field mf-balance">期初余额
          <span><input inputMode="numeric" maxLength={12} pattern="[0-9]{1,12}" title="请填写非负整数" value={points} onChange={e=>setPoints(e.target.value.replace(/[,，]/g,''))} placeholder="留空待校准"/><small>{plan?.unit||unit}</small></span>
        </label>}
      </div>
      {row?.manual&&<div className="mf-links">
        <div className="mf-heading">关联卡片</div>
        <small>仅可关联尚无独立积分记录的兼容卡片。多张卡共用一份余额。</small>
        <div>{options.map(c=><label key={c.accountId}><input type="checkbox"
          checked={links.includes(c.accountId)}
          onChange={e=>{markChanged(true);setLinks(e.target.checked?[...links,c.accountId]:links.filter(id=>id!==c.accountId))}}/>{c.name}</label>)}</div>
        {!options.length&&<small>暂无可关联卡片。</small>}
      </div>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>取消</button>
        <button className="btn primary" type="submit" disabled={!!warning||!!(custom&&(!title||!unit.trim()))}>{row?'保存资料':'添加账户'}</button>
      </div>
    </form>
  </Modal>
}
