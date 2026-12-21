import React from 'react'
import {it,expect,vi,afterEach} from 'vitest'
import {act,render,cleanup} from '@testing-library/react'
import {NotificationSystem} from './NotificationSystem'
import type {User} from '../types'

const state=vi.hoisted(()=>({title:'例会',start:'2026-12-19T12:25:00Z'}))
vi.mock('../services/db',()=>({db:{events:{list:async(userId:string)=>[{id:'one',userId,...state}]}}}))
vi.mock('../services/currentUser',()=>({getCurrentUserSettings:()=>null}))
vi.mock('../services/useTranslation',()=>({useTranslation:()=>({t:(key:string)=>key})}))
vi.mock('./motion',()=>({useSurfacePresence:(open:boolean)=>open}))
const screen=(id:string)=><NotificationSystem user={{id,soundEnabled:false} as User}/>
afterEach(()=>{cleanup();vi.useRealTimers();localStorage.clear()})

it('polls an edited event, re-arms after a move, isolates old toasts and deduplicates on reopening',async()=>{
 vi.useFakeTimers()
 vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
 const poll=()=>act(async()=>{await vi.advanceTimersByTimeAsync(30000)})
 const ui=render(screen('a'))
 await poll()
 expect(ui.getAllByRole('status')).toHaveLength(1)
 state.title='复盘会'
 await poll()
 expect(ui.getAllByRole('status')).toHaveLength(1)
 state.start='2026-12-19T12:30:00Z'
 await poll()
 expect(ui.getAllByRole('status')).toHaveLength(2)
 ui.rerender(screen('b'))
 await poll()
 expect(ui.getAllByRole('status')).toHaveLength(1)
 expect(ui.container.textContent).toContain('复盘会')
 ui.unmount()
 const again=render(screen('a'))
 await poll()
 expect(again.queryAllByRole('status')).toHaveLength(0)
})
