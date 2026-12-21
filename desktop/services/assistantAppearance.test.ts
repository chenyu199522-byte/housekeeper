import {webcrypto} from 'node:crypto'
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest'
import {executeAssistantCommand} from './assistantEntryBridge'
import {getAgentRecords} from './aiAgentRecords'
import {previewToolActions} from './aiToolActions'
import {localDateKey} from './localDate'
import {db} from './db'
const owner='demo-test',other={id:'other',username:'other',displayDensity:'comfortable'}
const backup=vi.fn(async()=>({fileName:'synthetic',digest:'verified'}))
const profile=()=>JSON.parse(localStorage.getItem('chronos_current_user')!)
function setUser(user:any){
 localStorage.setItem('chronos_users',JSON.stringify([user,other]))
 localStorage.setItem('chronos_current_user',JSON.stringify(user))
}
beforeEach(()=>{
 vi.stubGlobal('crypto',webcrypto)
 vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)})
 vi.spyOn(db,'autosave').mockImplementation(()=>{})
 setUser({id:owner,username:'测试',currency:'USD',financeCustomCategories:['餐饮','美国超市'],pageAppearance:{journal:{version:1,fonts:{body:17},elements:{},layouts:{}}}})
})
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals()})
const run=async (action:string,payload:any={}):Promise<any>=>executeAssistantCommand(owner,{action,id:webcrypto.randomUUID(),version:1,
 expiresAt:new Date(Date.now()+60_000).toISOString(),payload:{expectedUserId:owner,...payload}},undefined,'external')
async function post(batchId:string,operations:any[]){
 const raw={version:1,batchId,operations}
 const {baseRevision,planDigest}=await run('preview',{raw})
 const data={raw,baseRevision,planDigest}
 const saved=await run('commit',data)
 expect(saved.applied).toBe(operations.length)
 expect((await run('commit',data)).applied).toBe(0)
 expect((await run('result',{batchId})).batch).toBeTruthy()
 expect(JSON.parse(localStorage.getItem('chronos_users')!)[1]).toEqual(other)
 return saved
}

const module='appearance',action='update',id='finance.cardFlow:flow-income'
const query={module,id}
const op={module,action,id,data:{narrow:{body:16,gap:5}}}
describe('page and section settings',()=>{
 it('publishes safe fields, previews, commits, replays and restores a single profile',async()=>{
   const original=profile()
   const caps=await run('capabilities')
   expect(caps.mutations.appearance.update.fields).toContain('narrow')
   const {records}=await run('query',{query})
   expect(records[0].controls).toContain('body 11–26')
   await post('display',[op,{module,action,id:'global',data:{density:'compact'}},{module,action,id:'finance.cardFlow',data:{base:{heading:22}}}])
   expect(profile().displayDensity).toEqual('compact')
   expect((await run('query',{query})).records[0].narrow).toEqual(op.data.narrow)
   expect(profile().pageAppearance.journal).toEqual(original.pageAppearance.journal)
   const undo={batchId:'display',reason:'restore'}
   const {baseRevision,planDigest}=await run('undo-preview',{undo})
   await run('undo-commit',{undo,baseRevision,planDigest})
   expect(profile().displayDensity).toBeUndefined()
   expect(profile().pageAppearance).toEqual(original.pageAppearance)
 })
 it('blocks out of range values, unknown scopes and stale or cross-profile writes',async()=>{
   const preview=(update:any)=>({raw:{version:1,batchId:'config',operations:[{...op,...update}]}})
   for(const item of [{id:'global'},{id:'whatever'},{data:{base:{body:200}}},{data:{base:{constructor:5}}},{data:{density:'auto'}},{data:{apiKey:'x'}}])
     await expect(run('preview',preview(item))).rejects.toThrow()
   await expect(run('query',{query,expectedUserId:other.id})).rejects.toThrow()
   const {baseRevision,planDigest}=await run('preview',preview({}))
   setUser({...profile(),displayDensity:'comfortable'})
   await expect(run('commit',{...preview({}),baseRevision,planDigest})).rejects.toThrow()
 })
 it('built-in AI resolves masked targets and requires deliberate confirmation',async()=>{
   const day=localDateKey()
   const db=await getAgentRecords(profile(),day,new AbortController().signal)
   expect(db.catalog).toContain('appearance')
   const [result]:any=await db.query([{module,filters:{query:'收入线路'}}])
   const ops=db.prepare([{...op,id:result.rows[0].id}])
   const plan=await previewToolActions(profile(),'窄窗口收入线路正文16，间距5',ops,day,db.revision)
   expect(plan.metadata.auto).toBe(false)
   expect(plan.summary).toContain('窄窗')
   await plan.commit()
   expect((await run('query',{query})).records[0].narrow).toEqual(op.data.narrow)
 })
})