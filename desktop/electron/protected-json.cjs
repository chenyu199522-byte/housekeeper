'use strict'
// One process session. Keys never cross into the renderer. Portable backups carry
// the password-wrapped key used at backup time, not the password or a clear key.
const {randomBytes,createCipheriv,createDecipheriv,scrypt,createHash}=require('node:crypto')
const derive = require('node:util').promisify(scrypt)
const format = 'housekeeper-aes256gcm-v1'
const error = () => Error('密码错误或加密资料不完整。')
const isSealed = x => x && typeof x==='object' && Object.hasOwn(x,'housekeeperEncryption')
async function stretch(password,salt) {
  if(typeof password!=='string'||password.length>256||!password.length||!/^[0-9a-f]{32}$/.test(salt))throw error()
  return derive(password,Buffer.from(salt,'hex'),32,{N:32768,r:8,p:3,maxmem:64*1024*1024})
}
function encrypt(key, bytes, purpose) {
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv)
  c.setAAD(Buffer.from(format+'|'+purpose))
  const data=Buffer.concat([c.update(bytes),c.final()])
  return Buffer.concat([iv,c.getAuthTag(),data]).toString('base64')
}
function decrypt(key,body,purpose) {
  try{
    if(!key||typeof body!=='string')throw error()
    const data=Buffer.from(body,'base64')
    if(data.length<28||data.toString('base64')!==body)throw error()
    const c=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
    c.setAuthTag(data.subarray(12,28))
    c.setAAD(Buffer.from(format+'|'+purpose))
    return Buffer.concat([c.update(data.subarray(28)),c.final()])
  }catch{throw error()}
}
const fingerprint = value=>createHash('sha256').update(value).digest('hex')
async function createKeys(password, previous) {
  const salt=randomBytes(16).toString('hex')
  const wrapping=await stretch(password,salt)
  try {
    const key=previous ? Buffer.from(previous) : randomBytes(32)
    const wrapped=encrypt(wrapping,key,'master')
    return {key,wrapper:{salt,wrapped},hash:fingerprint(wrapped)}
  }finally{wrapping.fill(0)}
}
async function recover(password,{salt,wrapped}){
  const wrapping=await stretch(password,salt)
  try{
    const key=decrypt(wrapping,wrapped,'master')
    if(key.length!==32)throw error()
    return key
  }finally{wrapping.fill(0)}
}
let active={level:'free'}
function setProtection(level,keys) {
  if(!['free','standard','advanced'].includes(level))throw error()
  active={level,...keys}
}
const protectionEnabled=(kind='local')=>active.level==='advanced'||kind==='backup'&&active.level==='standard'
function sealJson(value,kind='local'){
  if(!protectionEnabled(kind))return value
  if(!active.key)throw error()
  const backup=kind==='backup'
  return {housekeeperEncryption:format,kind,...(backup?{wrapper:active.wrapper}:{}),body:encrypt(active.key,Buffer.from(JSON.stringify(value)),kind)}
}
function openJson(value,key=active.key) {
  if(!isSealed(value))return value
  if(value.housekeeperEncryption!==format||!['local','backup'].includes(value.kind))throw error()
  return JSON.parse(decrypt(key,value.body,value.kind).toString('utf8'))
}
async function openPortable(value,password) {
  if(!isSealed(value))return value
  if(!value.wrapper||value.kind!=='backup')throw error()
  const k=await recover(password,value.wrapper)
  try{return openJson(value,k)}finally{k.fill(0)}
}
function storageCipher(action,rows){
  const enabled=protectionEnabled()
  if(!['read','write'].includes(action)||!Array.isArray(rows))throw error()
  return {protected:enabled,rows:rows.map(row=>{
    if(!Array.isArray(row)||row.length!==2||row.some(x=>typeof x!=='string'))throw error()
    const [name,v]=row,purpose='db:'+name
    if(action==='write') {
      if(enabled&&!active.key)throw error()
      return [name,enabled?'hkenc1:'+encrypt(active.key,Buffer.from(v),purpose):v]
    }
    return [name,v.startsWith('hkenc1:')?decrypt(active.key,v.slice(7),purpose).toString('utf8'):v]
  })}
}
module.exports={createKeys,recover,setProtection,sealJson,openJson,isSealed,protectionEnabled,storageCipher,openPortable,fingerprint}
