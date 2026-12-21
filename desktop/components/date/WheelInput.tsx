import React, {forwardRef, useState} from 'react';
import WheelDialog, {type WheelKind} from './WheelDialog';

const supported = (type: string): type is WheelKind =>
  type === 'date' || type === 'month' || type === 'datetime-local' || type === 'time';

function fieldLabel(input: HTMLInputElement) {
  const owner = input.labels?.[0];
  const label = (owner?.querySelector(':scope > span') || owner)?.textContent?.trim();
  return input.getAttribute('aria-label') || (label && label.length < 32 ? label : '') ||
    (input.type === 'date' ? '选择日期' : input.type === 'month' ? '选择月份' :
      input.type === 'time' ? '选择时间' : '选择日期和时间');
}

// Keep the actual input as the form control. Native keyboard entry, refs, required,
// min/max, FormData and uncontrolled defaultValue continue to work. A wheel selection
// produces the same input/change events as a browser picker, including React onChange.
function commit(input: HTMLInputElement, next: string) {
  if (!input.isConnected || input.matches(':disabled') || input.readOnly || input.value === next) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, next);
  input.dispatchEvent(new Event('input', {bubbles:true}));
  input.dispatchEvent(new Event('change', {bubbles:true}));
}

const WheelInput = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function WheelInput(
  {type, onClick, onKeyDown, ...props}, ref
) {
  const [active, setActive] = useState<HTMLInputElement>();
  if (!supported(type)) return <input {...props} ref={ref} type={type} onClick={onClick} onKeyDown={onKeyDown}/>;
  const open = (event: React.SyntheticEvent<HTMLInputElement>) => {
    const field = event.currentTarget;
    if (event.defaultPrevented || field.readOnly || field.matches(':disabled')) return;
    event.preventDefault();
    setActive(field);
  };
  return <>
    <input {...props} type={type} ref={ref} data-hk-wheel={type} aria-haspopup="dialog" aria-expanded={!!active}
      onClick={e => {onClick?.(e); open(e);}}
      onKeyDown={e => {
        onKeyDown?.(e);
        if (e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown')) open(e);
      }}/>
    {active && !props.disabled && !props.readOnly && <WheelDialog label={fieldLabel(active)} kind={type}
      value={active.value} min={active.min} max={active.max} allowClear={!props.required}
      onChange={next => commit(active, next)} onClose={() => setActive(undefined)}/>}
  </>;
});
export default WheelInput;
