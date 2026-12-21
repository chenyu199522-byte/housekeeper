import React from 'react'
import {PlayCircle,ArrowLeft} from 'lucide-react'
import {previewSizes,previewSize,switchPreview,type PreviewArea} from '../services/demoPreview'
import {navigateTo} from '../services/navigation'
import './demo-bar.css'
const routes=[
  ['cardFlow','收支流向'],['wallet','我的卡夹'],['rewardAssets','积分与里程'],
  ['bankRewards','一次性活动'],['long_term','长期活动']
] as const
export function DemoBar({guide,back}:{guide:boolean;back:()=>void}){
 if(window.katanos?.demoMode!==true)return null
 const visit=(preview:PreviewArea)=>navigateTo({page:'finance',preview})
 return <div className="hk-sample-bar">
  <strong title="演示窗口仅含模拟数据，关闭后重置"><PlayCircle size={17}/>演示模式</strong>
  <small>模拟数据 · 关闭即重置</small>
  <label><span>示例卡片</span><select aria-label="示例卡片数量" value={previewSize()} onChange={e=>switchPreview(Number(e.target.value))}>
    {previewSizes.map(n=><option key={n} value={n}>{n} 张</option>)}
  </select></label>
  <div className="hk-sample-links">{routes.map(([id,name])=><button type="button" key={id} onClick={()=>visit(id)}>{name}</button>)}</div>
  <select className="hk-sample-jump" aria-label="切换演示场景" value="" onChange={e=>visit(e.target.value as PreviewArea)}>
    <option disabled value="">切换场景</option>
    {routes.map(([id,name])=><option key={id} value={id}>{name}</option>)}
  </select>
  {!guide&&<button className="hk-demo-back" type="button" aria-label="返回指南" onClick={back}><ArrowLeft size={15}/><span>返回指南</span></button>}
 </div>
}