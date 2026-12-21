import type {CalendarEvent} from '../types'

type Occurrence=Pick<CalendarEvent,'id'|'userId'|'start'>
type Receipts=Record<string,number>

// Keep notification receipts local to this profile and device, outside the ledger.
// Neither a title edit nor an alternate ISO spelling creates a new occurrence.
export function calendarReminderCheck(userId:string){
  const key='katanos_calendar_notified_'+userId
  const receipts:Receipts=Object.create(null)
  try{
    const stored=JSON.parse(localStorage.getItem(key)||'{}')
    for(const [id,time] of Object.entries(stored)){
      if(typeof time==='number'&&Number.isFinite(time))receipts[id]=time
    }
  }catch{/* Storage may be unavailable. Keep deduplication for this session. */}

  return <T extends Occurrence>(events:readonly T[],now:number,advanceMinutes:number)=>{
    let dirty=false
    for(const id in receipts)if(receipts[id]<now){
      delete receipts[id]
      dirty=true
    }
    const due=events.flatMap(event=>{
      const start=Date.parse(event.start)
      const trigger=start-advanceMinutes*60000
      if(event.userId!==userId||!event.id||!(trigger<=now&&now<=start))return []
      const receipt=JSON.stringify([event.id,start,trigger])
      if(receipts[receipt]!==undefined)return []
      receipts[receipt]=start
      dirty=true
      return [{event,minutesUntil:Math.floor((start-now)/60000)}]
    })
    if(dirty)try{
      if(due.length||Object.keys(receipts).length)localStorage.setItem(key,JSON.stringify(receipts))
      else localStorage.removeItem(key)
    }catch{/* In-memory receipts remain active. */}
    return due
  }
}
