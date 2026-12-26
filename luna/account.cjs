'use strict';
// Local CLI session. Sync also validates a separate, per-space credential.
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {accountName,credential}=require('./sync-files.cjs');
const key='luna_owner_auth_v1';
function check(ok,msg){if(!ok)throw Error(msg)}
function get(rt){
  const raw=rt.kv.getItem(key);
  if(!raw)return;
  const state=JSON.parse(raw);
  check(state?.owner===rt.userId&&typeof state.loggedIn==='boolean','Account identity mismatch');
  return state;
}
async function authorize(rt,credentials){
  const {account:input,password}=credentials;
  const account=accountName(input);
  const current=get(rt);
  const salt=current?Buffer.from(current.salt,'base64url'):randomBytes(32);
  const verifier=await credential(account,password,salt);
  if(current)check(current.account===account&&timingSafeEqual(Buffer.from(current.verifier,'base64url'),verifier),
    '账户或密码不正确 / Check your local account and password');
  const ttl=Object.hasOwn(credentials,'sessionMinutes')?credentials.sessionMinutes:current?.sessionMinutes??null;
  check(ttl===null||Number.isSafeInteger(ttl)&&ttl>0&&ttl<=525600,'Set sessionMinutes to 1–525600 or null.');
  return ()=>rt.kv.setItem(key,JSON.stringify({owner:rt.userId,account,salt:salt.toString('base64url'),
    ...(ttl===null?{}:{sessionMinutes:ttl,expiresAt:Date.now()+ttl*60000}),
    verifier:verifier.toString('base64url'),loggedIn:true}));
}
async function accountCommand(args,input){
  const {withRuntime}=require('./runtime.cjs');
  const [command='status',flag,id,...rest]=args;
  check(['register','login','status','logout'].includes(command)&&!rest.length&&
    (command==='status'?flag===undefined:flag==='--user'&&id),'Use account status or account register|login|logout --user <id>');
  const creds=['register','login'].includes(command)?await input():null;
  if(creds)check(Object.keys(creds).every(k=>k==='account'||k==='password'||k==='sessionMinutes'),'Use {"account":"...","password":"..."} on stdin.');
  return withRuntime({write:command!=='status',sessionCommand:true},async rt=>{
    check(command==='status'||id===rt.userId,'Profile mismatch');
    const current=get(rt);
    if(command==='register')check(!current,'Account already registered');
    if(command==='login'||command==='logout')check(current,'No account configured');
    if(creds)(await authorize(rt,creds))();
    if(command==='logout')rt.kv.setItem(key,JSON.stringify({...current,loggedIn:false}));
    const user=get(rt);
    const loggedIn=!!user?.loggedIn && (user.expiresAt===undefined||user.expiresAt>Date.now());
    return {userId:rt.userId,registered:!!user,loggedIn,account:loggedIn?user.account:undefined,
      ...(user?.expiresAt?{expiresAt:new Date(user.expiresAt).toISOString(),sessionMinutes:user.sessionMinutes}:{}),
      storage:{encryptedDatabase:false,manualCopiesEncrypted:false,automaticBackupsEncrypted:true,
        privateDirectory:process.platform==='win32'?null:(require('node:fs').statSync(require('./runtime.cjs').root).mode&0o077)===0}};
  });
}
module.exports={accountCommand,authorize};
