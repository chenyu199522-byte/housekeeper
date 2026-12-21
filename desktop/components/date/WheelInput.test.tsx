import React, {useState} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {ClockFormat} from './ClockFormat';
import WheelInput from './WheelInput';
import DateTimePicker from '../DateTimePicker';
import CalendarPopover from '../CalendarPopover';
import CountdownEditor from '../CountdownEditor';
import {Input} from '../work/WorkSetup';

const proto = HTMLDialogElement.prototype;
beforeEach(() => {
  if (!proto.showModal) proto.showModal = function () { this.open = true; };
  if (!proto.close) proto.close = function () { this.open = false; };
});
afterEach(cleanup);
const wheel = (name: string) => screen.getByRole('spinbutton', {name});
const press = (name: string, key: string) => fireEvent.keyDown(wheel(name), {key});
const confirm = () => fireEvent.click(screen.getByRole('button', {name: '确定'}));

describe('shared date and time wheels', () => {
  it('delivers a single ordinary change to the controlled work field, keeps keyboard entry, and does not submit the form', () => {
    const submit = vi.fn(), change = vi.fn();
    function Form() {
      const [time, setTime] = useState('23:58');
      return <form onSubmit={submit}><Input type="time" label="下班时间" value={time}
        onChange={v => {change(v); setTime(v);}}/></form>;
    }
    render(<Form/>);
    const field = screen.getByLabelText('下班时间') as HTMLInputElement;
    fireEvent.keyDown(field, {key:'ArrowDown', altKey:true});
    press('下班时间·时', 'Home');
    press('下班时间·分', 'End');
    expect(change).not.toHaveBeenCalled();
    confirm();
    expect(change.mock.calls).toEqual([['00:59']]);
    expect(field.value).toBe('00:59');
    fireEvent.change(field, {target: {value:'02:11'}});
    expect(field.value).toBe('02:11');
    expect(submit).not.toHaveBeenCalled();
  });

  it('keeps unset and required inputs, read-only data, form reset and uncontrolled FormData', () => {
    const {container} = render(<form>
      <WheelInput type="date" name="expires" aria-label="到期" defaultValue="2028-02-29" required/>
      <WheelInput type="time" aria-label="可选" name="time"/>
      <WheelInput type="date" aria-label="同步" readOnly value="2028-02-28"/>
      <fieldset disabled><WheelInput type="time" aria-label="禁用"/></fieldset>
    </form>);
    const form = container.querySelector('form')!;
    fireEvent.click(screen.getByLabelText('同步'));
    fireEvent.click(screen.getByLabelText('禁用'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByLabelText('到期'));
    expect(screen.queryByRole('button', {name:'清除'})).toBeNull();
    press('到期·年', 'ArrowDown');
    confirm();
    expect(new FormData(form).get('expires')).toBe('2029-02-28');
    expect(form.checkValidity()).toBe(true);
    form.reset();
    expect(new FormData(form).get('expires')).toBe('2028-02-29');
    fireEvent.click(screen.getByLabelText('可选'));
    press('可选·时', 'Home');
    press('可选·分', 'Escape');
    expect(new FormData(form).get('time')).toBe('');
  });

  it('respects day limits during month changes and reads the final center even before scroll dispatch', () => {
    const change = vi.fn();
    render(<WheelInput defaultValue="2028-01-31" type="date" aria-label="日期"
      min="2028-01-10" max="2028-02-29" onChange={e=>change(e.target.value)}/>);
    fireEvent.click(screen.getByLabelText('日期'));
    press('日期·月','PageDown');
    expect((screen.getByRole('button',{name:'确定'}) as HTMLButtonElement).disabled).toBe(true);
    press('日期·月','Home');
    wheel('日期·月').scrollTop = 40;
    confirm();
    expect(change.mock.calls).toEqual([['2028-02-29']]);
  });

  it('supports 12-hour noon and midnight, combined date/time, and no timezone conversion', () => {
    const change = vi.fn();
    render(<ClockFormat.Provider value>
      <DateTimePicker value="2028-01-31T12:30" lang="zh" placeholder="日程" onChange={change}/>
    </ClockFormat.Provider>);
    fireEvent.click(screen.getByRole('button'));
    expect(wheel('日程·时').getAttribute('aria-valuenow')).toBe('12');
    expect(wheel('日程·时段').getAttribute('aria-valuenow')).toBe('1');
    press('日程·月','ArrowDown');
    press('日程·时段','Home');
    press('日程·分','Enter');
    expect(change.mock.calls).toEqual([['2028-02-29T00:30']]);
  });

  it('preserves whole-hour scheduling and month-only expiry fields', () => {
    const change = vi.fn();
    render(<><CalendarPopover kind="hour" value="04:00" placeholder="每天生成时间" allowClear={false} lang="zh" onChange={change}/>
      <WheelInput type="month" aria-label="有效期" defaultValue="2029-11"/></>);
    fireEvent.click(screen.getByLabelText('每天生成时间'));
    expect(screen.getAllByRole('spinbutton')).toHaveLength(1);
    press('每天生成时间·时','End'); confirm();
    expect(change.mock.calls).toEqual([['23:00']]);
    const expiry = screen.getByLabelText('有效期') as HTMLInputElement;
    fireEvent.click(expiry);
    expect(screen.getAllByRole('spinbutton')).toHaveLength(2);
    press('有效期·月','ArrowDown'); confirm();
    expect(expiry.value).toBe('2029-12');
  });

  it('edits nested countdown alerts without dismissing the outer dialog or keeping cleared event times', () => {
    const close = vi.fn();
    render(<CountdownEditor entry={{id:'sample', title:'提醒示例', date:'2028-04-01', time:'19:00', repeat:'once', pinned:false}}
      existing={false} categories={[]} onClose={close} onSave={async()=>true} onCreateCategory={async()=>true}/>);
    const field = screen.getByLabelText('事件时间') as HTMLInputElement;
    fireEvent.click(field);
    fireEvent.click(screen.getByRole('button', {name:'清除'}));
    expect(field.value).toBe('');
    fireEvent.click(screen.getByLabelText('事件提醒'));
    const alert = screen.getByLabelText('提醒时间') as HTMLInputElement;
    fireEvent.click(alert);
    const dialog = screen.getByRole('dialog',{name:'提醒时间'});
    expect(within(dialog).queryByRole('button',{name:'清除'})).toBeNull();
    fireEvent.wheel(wheel('提醒时间·时'), {deltaY:120});
    confirm();
    expect(alert.value).toBe('10:00');
    expect(close).not.toHaveBeenCalled();
  });
});
