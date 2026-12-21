import React from 'react'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import HotelVoucher from './HotelVoucher'

afterEach(cleanup)
const voucher={id:'hotel',name:'凯悦 · 标准间免房券',expires:'2027-01-15'}
const props={voucher,today:'2026-12-20',busy:false,onOpen:vi.fn(),onToggle:vi.fn()}

it('separates the voucher editor and usage control, including while saving',()=>{
  const view=render(<HotelVoucher {...props}/>)
  expect(screen.getByText('剩 26 天')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:/凯悦 · 标准间免房券.*查看详情/}))
  expect(props.onOpen).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button',{name:'标记使用'}))
  expect(props.onToggle).toHaveBeenCalledOnce()
  view.rerender(<HotelVoucher {...props} busy/>)
  fireEvent.click(screen.getByRole('button',{name:'标记使用'}))
  expect(props.onToggle).toHaveBeenCalledOnce()
})

it('keeps the last day usable and allows reversal even after expiry',()=>{
  const view=render(<HotelVoucher {...props} today="2027-01-15"/>)
  expect(screen.getByText('今天到期')).toBeTruthy()
  expect(screen.getByRole('button',{name:'标记使用'})).toBeTruthy()
  view.rerender(<HotelVoucher {...props} today="2027-01-16"/>)
  expect(screen.getByText('已过期')).toBeTruthy()
  expect(screen.queryByRole('button',{name:'标记使用'})).toBeNull()
  view.rerender(<HotelVoucher {...props} today="2027-01-16" voucher={{...voucher,used:'2027-01-10'}}/>)
  expect(screen.getByText('已使用')).toBeTruthy()
  expect(screen.getByText('2027/01/10 使用')).toBeTruthy()
  expect(screen.getByRole('button',{name:'撤销使用'})).toBeTruthy()
})

it('keeps the full name available to assistive technology and on hover',()=>{
  const name='酒店'.repeat(32)
  render(<HotelVoucher {...props} voucher={{...voucher,name}}/>)
  expect(screen.getByRole('button',{name:/查看详情/}).getAttribute('title')).toBe(name)
})
