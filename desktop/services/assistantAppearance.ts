import type {User} from '../types'
import {fontKeys, studioFor, moduleSplitLimits, targetFor, type Setting, type StudioModule} from '../components/appearance/studioModel'
import {appearancePages, emptyAppearance, normalizeAppearance, studioLimits, type AppearancePage, type LayoutSettings} from './pageAppearance'
import {isDisplayDensity, normalizeDensity, type DisplayDensity} from './displayDensity'

const allowedLayer = (value:unknown) => value !== null && typeof value==='object' && !Array.isArray(value) && !!Object.keys(value).length
export const appearanceSchema = {
  fields:{density:(value:unknown)=>value===null || isDisplayDensity(value),base:allowedLayer,narrow:allowedLayer}, required:[] as string[],
}
const props = (page:AppearancePage,part?:StudioModule) => {
  const spec=studioFor(page)
  const keys:Setting[] = part ? [...(part.controls||[]),...(part.group?['order' as const]:[])] : ['margin','width',...(spec.controls||[])]
  return [...new Set<Setting>([...keys,...fontKeys.filter(k=>targetFor(spec,k)),'line',...(spec.rows?['row' as const]:[])])]
}
function range(page:AppearancePage,key:Setting,part?:StudioModule){
  if(key==='split'&&part?.split)return moduleSplitLimits
  if(key==='split'&&!part) return studioFor(page).splitLimits??[22,78]
  return studioLimits[key]
}
const readLayer = (obj:LayoutSettings|undefined,keys:Setting[]) => Object.fromEntries(
  keys.filter(k=>obj?.[k]!==undefined).map(k=>[k,obj![k]]))
function row(user:User,page:AppearancePage,part?:StudioModule) {
  const spec=studioFor(page),keys=props(page,part)
  const current=normalizeAppearance(user.pageAppearance?.[page])
  const get=(key:'base'|'narrow')=>{
    const l=current.studio?.[key]
    return readLayer(part?l?.modules?.[part.id]:l?.page,keys)
  }
  return {
    id:part?page+':'+part.id:page,page,name:spec.label+(part?' · '+part.label:''),
    ...(part?{}:{density:current.density??null}),
    controls:keys.map(k=>k+' '+range(page,k,part).join('–')),base:get('base'),narrow:get('narrow'),
  }
}
const globalRow=(user:User)=>({id:'global',name:'全局显示密度',density:normalizeDensity(user.displayDensity),controls:['auto','compact','comfortable','custom']})
export function appearanceRows(user:User){
  return [globalRow(user),...appearancePages.flatMap(p=>[row(user,p),...studioFor(p).modules.map(m=>row(user,p,m))])]
}
type AppearanceUpdate={density?:DisplayDensity|null,base?:LayoutSettings,narrow?:LayoutSettings}
export function updateAppearance(user:User,id:string,data:AppearanceUpdate){
  if (id==='global'){
    if (data.base || data.narrow || data.density===undefined) throw Error('全局仅支持显示密度。')
    const before=globalRow(user)
    if(data.density===null)delete user.displayDensity
    else user.displayDensity=data.density
    return {before,after:globalRow(user)}
  }
  const [root,section]=id.split(':')
  const page=appearancePages.find(p=>p===root)
  if (!page) throw Error('请先查询可编辑的页面。')
  const part=studioFor(page).modules.find(m=>m.id===section)
  if (id!==(part?page+':'+part.id:page))throw Error('请先查询当前页面可调的板块。')
  const before=row(user,page,part)
  const next=structuredClone(user.pageAppearance?.[page]??emptyAppearance())
  if (data.density!==undefined) {
    if(part) throw Error('显示密度只能在全局或页面上设置。')
    if(data.density===null) delete next.density
    else next.density=data.density
  }
  for(const layer of ['base','narrow'] as const) {
    if(!data[layer])continue
    const l=((next.studio??={})[layer]??={})
    const old=part?((l.modules??={})[part.id]??={}):(l.page??={})
    for(const [name,value] of Object.entries(data[layer]!)){
      const k=props(page,part).find(k=>k===name)
      if(!k)throw Error('该板块不支持设置 '+name)
      if(value===null){delete old[k];continue}
      const [min,max]=range(page,k,part)
      if(!Number.isFinite(value)||value<min||value>max||(['columns','order'].includes(k)&&!Number.isInteger(value)))
        throw Error(name+' 允许范围为 '+min+'–'+max+'，列数与顺序须为整数。')
      old[k]=value
    }
    if(!Object.keys(old).length){
      if(part)delete l.modules![part.id]
      else delete l.page
    }
    if(l.modules&&!Object.keys(l.modules).length)delete l.modules
    if(!Object.keys(l).length)delete next.studio![layer]
  }
  if(next.studio&&!Object.keys(next.studio).length)delete next.studio
  ;(user.pageAppearance??={})[page]=next
  return {before,after:row(user,page,part)}
}