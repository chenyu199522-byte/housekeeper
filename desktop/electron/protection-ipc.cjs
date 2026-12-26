'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {createLock}=require('./app-lock.cjs')
const {storageCipher,isSealed,openJson,sealJson,openPortable,protectionEnabled}=require('./protected-json.cjs')
const {atomicJson}=require('./backup-files.cjs')

async function convertMirrors(dataRoot,names) {
  const appDir=path.join(dataRoot,'katanos'), users=path.join(appDir,'users')
  const stat=async file=>fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})
  async function convert(file) {
    const info=await stat(file)
    if(!info)return
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1)throw Error('资料路径异常，已保留原文件。')
    const before=await fs.readFile(file,'utf8')
    const raw=JSON.parse(before),plain=openJson(raw)
    if(Boolean(isSealed(raw))===protectionEnabled())return
    const target=sealJson(plain)
    const expected=JSON.stringify(plain)
    if(JSON.stringify(openJson(target))!==expected||before!==await fs.readFile(file,'utf8'))throw Error('资料有变化，请重试。')
    await atomicJson(file,target,{compact:true})
    if(JSON.stringify(openJson(JSON.parse(await fs.readFile(file,'utf8'))))!==expected)throw Error('转换后读回不一致。')
  }
  for(const dir of [appDir,users])if((await stat(dir))?.isSymbolicLink())throw Error('不支持重定向的镜像目录。')
  await require('./profile-files.cjs').migrateProfileParts(dataRoot)
  if(await stat(users))for(const dir of await fs.readdir(users,{withFileTypes:true})){
    if(dir.isSymbolicLink())throw Error('请检查用户目录。')
    if(dir.isDirectory())for(const name of names)await convert(path.join(users,dir.name,name+'.json'))
  }
  for(const name of ['meta.json','users.json'])await convert(path.join(appDir,name))
}
function assistantAccessPaths({platform,execPath,resourcesPath}) {
  if (platform==='darwin') {
    const folder=path.posix.join(resourcesPath,'assistant')
    return {folder,cli:path.posix.join(folder,'scripts','housekeeper.cjs')}
  }
  const paths=platform==='win32'?path.win32:path
  const folder=paths.join(paths.dirname(execPath),'assistant')
  return {folder,cli:paths.join(folder,'housekeeper.cmd')}
}
function installProtection({ipcMain,getWindow,dataRoot,names,flush,onLock,shell,app}) {
  const lock=createLock(dataRoot,s=>{
    if(s.locked)onLock()
    const win=getWindow()
    if(win&&!win.isDestroyed())win.webContents.send('katanos:lockChange',s)
  })
  const send=(name,fn)=>ipcMain.handle('katanos:'+name,(_event,...args)=>fn(...args))
  const status=()=>({...lock.state(),advanced:lock.advanced()})
  const authorized=()=>{if(lock.check())throw Error('请先解锁管家。')}
  let writing=Promise.resolve()
  const serialize=fn=>{const t=writing.then(fn,fn);writing=t.catch(()=>{});return t}
  send('lockStatus',status)
  send('lockTouch',()=>{lock.touch()})
  send('lockNow',()=>lock.lock())
  send('unlock',async password=>{await lock.unlock(password);return status()})
  send('configureLock',async input=>{
    authorized()
    await flush()
    await serialize(()=>lock.configure(input))
    return status()
  })
  send('finishProtection',async()=>{
    authorized()
    await flush()
    await serialize(()=>lock.complete(()=>convertMirrors(dataRoot,names)))
    return status()
  })
  send('storageCipher',(action,rows)=>{
    if(lock.state().cold)throw Error('请先解锁管家。')
    return {...storageCipher(action,rows),migrating:lock.state().migrating}
  })
  send('openProtectedBackup',(data,password)=>{
    authorized()
    if(!isSealed(data)||data.kind!=='backup')throw Error('请选择加密备份。')
    return openPortable(data,password)
  })
  send('externalAccessFolder',async()=>{
    authorized()
    if(!app.isPackaged)throw Error('请在完整程序包里打开。')
    const {folder,cli}=assistantAccessPaths(process)
    await fs.access(cli)
    if(await shell.openPath(folder))throw Error('无法打开外部助手文件夹。')
    return true
  })
  setInterval(()=>lock.check(),1000).unref()
  return {lock,serialize}
}
module.exports={installProtection,convertMirrors,assistantAccessPaths}
