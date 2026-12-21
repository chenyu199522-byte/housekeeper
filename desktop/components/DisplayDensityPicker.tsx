import React, {useId} from 'react';
import {Check, Monitor, Rows2, Rows3, SlidersHorizontal} from 'lucide-react';
import type {DisplayDensity} from '../services/displayDensity';
import './display-density-picker.css';

const choices = [
  ['auto', '自动适配', Monitor],
  ['comfortable', '舒适', Rows2],
  ['compact', '紧凑', Rows3],
  ['custom', '自定义', SlidersHorizontal],
] as const;

interface Props {
  value: DisplayDensity;
  onChange: (value: DisplayDensity) => void;
}

export default function DisplayDensityPicker({value, onChange}: Props) {
  const group = useId();
  const size=()=>[window.innerWidth,window.innerHeight].join(' × ');
  const [viewport,setViewport]=React.useState(size);
  React.useEffect(()=>{
    let frame=0;
    const measure=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;setViewport(size())})};
    window.addEventListener('resize',measure)
    return ()=>{window.removeEventListener('resize',measure);cancelAnimationFrame(frame)}
  },[]);
  const captions={auto:'跟随窗口宽度',comfortable:'更大字号和间距',compact:'一屏查看更多',custom:'保留手动排版'};
  return (
    <section className="hk-density-picker">
      <h3 id={group}>显示密度<small>当前窗口 {viewport} · 逻辑像素</small></h3>
      <div className="hk-density-options" role="radiogroup" aria-labelledby={group} aria-describedby={group + '-help'}>
        {choices.map(([id, label, Icon]) => (
          <label key={id} data-density-option={id}>
            <input type="radio" name={group} value={id} checked={value === id} onChange={() => onChange(id)} />
            <Icon size={17} aria-hidden="true"/>
            <span>{label}</span>
            {value === id && <Check className="hk-density-check" size={15} aria-hidden="true"/>}
            <small>{captions[id]}</small>
          </label>
        ))}
      </div>
      <p id={group + '-help'}>
        可在各页的「编辑布局」中单独调节字号和分栏。单页设置优先，缩放窗口不会改写已保存的布局。
      </p>
    </section>
  );
}
