import {afterEach,expect,it,vi} from 'vitest'
import {calendarReminderCheck} from './calendarReminder'

afterEach(()=>{vi.restoreAllMocks();localStorage.clear()})
const now=Date.parse('2026-12-19T00:00:00Z')
const minute=60000
const event={id:'one',userId:'a',start:'2026-12-19T00:25:00Z',title:'注射预约'}

it('only notifies once per user, actual start and alert point even after reloads',()=>{
 const check=calendarReminderCheck('a')
 expect(check([event,event],now,30)).toEqual([{event,minutesUntil:25}])
 const edited={...event,title:'改名',start:'2026-12-18T16:25:00-08:00'}
 expect(check([edited],now,30)).toHaveLength(0)
 expect(calendarReminderCheck('a')([edited],now,30)).toHaveLength(0)
 const b={...edited,userId:'b'}
 expect(calendarReminderCheck('b')([edited,b],now,30).map(d=>d.event)).toEqual([b])
 expect(check([edited],now,5)).toHaveLength(0)
 expect(check([edited],now+20*minute,5)).toHaveLength(1)
})

it('handles rescheduling, series members, timestamps, invalid dates and expiry',()=>{
 const check=calendarReminderCheck('a')
 const moved={...event,start:'2026-12-19T01:00:00Z'}
 const another={...event,id:'two'}
 expect(check([event,another,{...event,start:'invalid'}],now,30)).toHaveLength(2)
 expect(check([moved,another],now+30*minute-1,30)).toHaveLength(0)
 expect(check([moved,another],now+30*minute,30).map(d=>d.event)).toEqual([moved])
 expect(check([moved],now+61*minute,30)).toHaveLength(0)
 expect(localStorage.length).toBe(0)
})

it('still suppresses repeat polls if persistent storage is unavailable',()=>{
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('full')})
 const check=calendarReminderCheck('a')
 expect(check([event],now,30)).toHaveLength(1)
 expect(check([event],now,30)).toHaveLength(0)
})
