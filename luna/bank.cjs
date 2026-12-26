'use strict';
// All writes are made by the desktop adapters inside the same SQLite transaction.
// A caller may read a restored copy but cannot use one to authorize a commit.
const {withRuntime}=require('./runtime.cjs');

async function bank(argv,input) {
  const [op,...args]=argv;
  const status=op==='status';
  const write=['commit','review-commit','rules-commit'].includes(op);
  if(!status&&!write&&!['preview','review-preview','rules-preview'].includes(op))
    throw Error('Use bank status, preview, commit, review-preview, review-commit, rules-preview or rules-commit.');
  const options=new Map();
  const keys=['--user','--account',...(status?['--copy']:['--source-account']),...(write?['--revision','--digest']:[])];
  for(let i=0;i<args.length;i+=2){
    if(!keys.includes(args[i])||options.has(args[i])||!args[i+1]?.trim()||args[i+1].startsWith('--'))
      throw Error('Check bank options. Use bank status --user ID or see BANK.md.');
    options.set(args[i],args[i+1]);
  }
  const userId=options.get('--user'),accountId=options.get('--account'),sourceAccountId=options.get('--source-account');
  if(!userId||(!status&&(!accountId||!sourceAccountId)))throw Error('Specify --user ID and the local --account and --source-account for imports.');
  const baseRevision=options.get('--revision'),planDigest=options.get('--digest');
  if(write&&![baseRevision,planDigest].every(value=>/^[a-f0-9]{64}$/.test(value||'')))
    throw Error('Supply the confirmed preview --revision and --digest.');
  const raw=status?undefined:await input();
  return withRuntime({write,copy:options.get('--copy')},async rt=>{
    if(rt.userId!==userId)throw Error('Profile mismatch. Check status.');
    const result=await rt.bridge.lunaBankFile(userId,{op,accountId,sourceAccountId,raw,baseRevision,planDigest});
    return {userId,copy:options.get('--copy'),...result};
  });
}
module.exports={bank};
