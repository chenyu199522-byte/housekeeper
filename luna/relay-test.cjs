'use strict';
// No real profile, OAuth config, bank connection or cloud executable.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {spawnSync}=require('node:child_process');
const {randomBytes,createHash}=require('node:crypto');
const os=require('node:os');
const path=require('node:path');
const {runRelay}=require('./relay.cjs');
const {createSyncStore,readVerifiedMirror}=require(require('node:fs').existsSync(path.join(__dirname,'sync-files.cjs'))
  ?'./sync-files.cjs':'../desktop/electron/sync-files.cjs');
const sha=b=>createHash('sha256').update(b).digest('hex');
const sample=[['c/transactions/a',{id:'a',description:'Sample lunch 7c74d',amount:4.27}]];
const scope='finance';
async function setup(t){
  const base=await fs.realpath(os.tmpdir());
  const root=await fs.mkdtemp(path.join(base,'luna-relay-'));
  t.after(async()=>{
    assert.equal(path.dirname(await fs.realpath(root)),base);
    assert.match(path.basename(root),/^luna-relay-[a-zA-Z0-9]+$/);
    await fs.rm(root,{force:true,recursive:true});
  });
  const [cloud,remote,pc,left,right]=await Promise.all(['云端 A','exchange','Windows B','userA','userB'].map(async name=>{
    const dir=path.join(root,name);
    await fs.mkdir(dir,{mode:0o700});
    return dir;
  }));
  const writer=createSyncStore({root:left}),reader=createSyncStore({root:right});
  const account='test.'+randomBytes(8).toString('hex'),password=randomBytes(24).toString('hex');
  const {key,spaceId}=await writer.command('A','create',{account,password,folder:cloud,mirror:true,scope});
  const auth={key,account,password};
  const mirror=folder=>path.join(folder,'Housekeeper-Mirror-'+spaceId);
  const join=()=>reader.command('B','join',{...auth,scope,mirror:true,folder:pc});
  async function exchange(store,id,records,mirrorReviewId){
    const info=await store.command(id,'exchange',{scope,records,mirrorReviewId});
    await store.command(id,'finish',{token:info.token});
    return info;
  }
  const announce=(rows=sample,review)=>exchange(writer,'A',rows,review);
  const receive=(rows=[])=>exchange(reader,'B',rows);
  const flags=(action,target=remote,folder=['push','review-pull','receipt-pull'].includes(action)?cloud:pc)=>[
    action,'--scope',scope,'--folder',folder,'--remote',target,
  ];
  const relay=(action,target,folder)=>runRelay(flags(action,target,folder),auth);
  const verify=(folder=pc)=>readVerifiedMirror(folder,{...auth,scope});
  const cli=(action,fail=false,body=auth,target=remote)=>{
    const child=spawnSync(process.execPath,[path.join(__dirname,'relay.cjs'),...flags(action,target)],{
      input:JSON.stringify(body),cwd:root,timeout:15000,encoding:'utf8',windowsHide:true,
      env:{HOME:root,USERPROFILE:root,SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR},
    });
    assert.equal(child.status,fail?1:0,child.stderr);
    for(const value of [...Object.values(body),...Object.values(auth),sample[0][1].description])
      assert.ok(![child.stdout,child.stderr].join('').includes(value));
    const info=JSON.parse(fail?child.stderr:child.stdout);
    assert.equal(info.ok,!fail);
    assert.equal(info.ledgerVerified,false);
    return info;
  };
  const receipts=()=>writer.command('A','receipts');
  return {root,cloud,remote,pc,auth,mirror,join,announce,receive,flags,relay,verify,cli,receipts};
}

test('A non-linkable transport uses exclusive copies and never replaces an existing object',async t=>{
  const a=await setup(t);
  await a.announce();
  const link=fs.link;
  let collision=false,existing;
  const fake=t.mock.method(fs,'link',async (src,dest)=>{
    if(path.dirname(dest)!==a.remote)return link(src,dest);
    if(collision){existing=dest;await fs.writeFile(dest,'other',{flag:'wx'});}
    throw Object.assign(Error('Drive mount'),{code:'EISDIR'});
  });
  assert.equal((await a.relay('push')).sent,1);
  assert.equal((await a.relay('pull')).received,1);
  await a.join();
  await a.receive();
  assert.equal((await a.relay('receipt-push')).markers,1);
  assert.equal((await a.relay('receipt-push')).markers,0);
  await a.announce([...sample,['c/transactions/b',{id:'b',amount:5}]]);
  collision=true;
  await assert.rejects(a.relay('push'),{code:'EEXIST'});
  fake.mock.restore();
  assert.equal(await fs.readFile(existing,'utf8'),'other');
  await assert.rejects(a.relay('pull'));
  assert.deepEqual((await a.verify()).records,sample);
});

test('Public CLI round trip, duplicate delivery, disconnected endpoint and missed generations',async t=>{
  const a=await setup(t);
  assert.equal(a.cli('push',true).code,'missing');
  await a.announce();
  await fs.writeFile(path.join(a.mirror(a.cloud),'personal.txt'),a.auth.key);
  const first=a.cli('push');
  assert.equal(first.sent,1);
  assert.equal(first.generation,1);
  assert.match(first.sha256,/^[a-f0-9]{64}$/);
  assert.equal(a.cli('push').sent,0);
  const names=await fs.readdir(a.remote);
  assert.equal(names.length,1);
  const bytes=await fs.readFile(path.join(a.remote,names[0]));
  assert.equal(sha(bytes),first.sha256);
  for(const value of [...Object.values(a.auth),sample[0][1].description])assert.ok(!bytes.includes(value));
  const receipt=a.cli('pull');
  assert.equal(receipt.received,1);
  assert.equal(receipt.sha256,first.sha256);
  assert.equal(a.cli('pull').received,0);
  assert.deepEqual((await a.verify()).records,sample);
  await a.join();
  assert.deepEqual((await a.receive()).changes,sample);
  assert.equal((await a.receive(sample)).received,0);
  const old=path.join(a.root,'offline');
  await fs.rename(a.remote,old);
  const next=[...sample,['c/transactions/b',{id:'b',amount:7.06}]];
  await a.announce(next);
  assert.equal(a.cli('push',true).code,'offline');
  assert.equal(a.cli('pull',true).code,'offline');
  assert.deepEqual((await a.verify()).records,sample);
  await fs.rename(old,a.remote);
  assert.equal(a.cli('push').generation,2);
  const third=[...next,['c/transactions/c',{id:'c',amount:7.06}]];
  await a.announce(third);
  assert.equal((await a.relay('push')).generation,3);
  assert.equal((await a.relay('pull')).generation,3);
  assert.deepEqual((await a.receive(sample)).changes,third.slice(1));
  assert.equal((await a.receive(third)).received,0);
  assert.deepEqual((await a.verify()).records,third);
});

test('Reject wrong account, key, password, scope, plaintext masquerading as ciphertext, and path confusion',async t=>{
  const a=await setup(t);
  await a.announce();
  const file=path.join(a.mirror(a.cloud),'latest.hkm'),original=await fs.readFile(file);
  await fs.writeFile(file,'not a mirror');
  assert.equal(a.cli('push',true).code,'denied');
  assert.deepEqual(await fs.readdir(a.remote),[]);
  await fs.writeFile(file,original);
  await a.relay('push');
  for(const override of [{account:'wrong.user'},{password:'wrong.secret.value'},{key:'fake-key'}])
    a.cli('pull',true,{...a.auth,...override});
  await assert.rejects(runRelay(a.flags('pull').map(x=>x==='finance'?'all':x),a.auth));
  await assert.rejects(a.relay('pull',a.pc));
  await assert.rejects(a.relay('pull',a.root));
  await assert.rejects(a.relay('pull','https://example.invalid'));
  await assert.rejects(a.relay('pull','test:../traversal'));
  await assert.rejects(a.relay('pull','test:folder,config=override'));
  await fs.writeFile(path.join(a.remote,'unrelated.txt'),'ignore');
  await assert.rejects(a.relay('pull'));
  await assert.rejects(a.relay('push'));
  assert.deepEqual(await fs.readdir(a.pc),[]);
});

test('Interrupted staging, damaged objects, version conflicts, duplicate names and rollback leave local copy intact',async t=>{
  const a=await setup(t);
  await a.announce();
  await a.relay('push');
  await a.relay('pull');
  const old=(await fs.readdir(a.remote))[0];
  const stage=path.join(a.remote,'.hk-stage-'+'a'.repeat(32));
  await fs.writeFile(stage,'incomplete');
  await a.announce([...sample,['c/transactions/b',{id:'b',amount:12.48}]]);
  assert.equal((await a.relay('push')).generation,2);
  const name=(await fs.readdir(a.remote)).find(x=>x.includes('-s-2-'));
  const file=path.join(a.remote,name),bytes=await fs.readFile(file);
  await fs.writeFile(file,bytes.subarray(0,64));
  await assert.rejects(a.relay('pull'));
  await assert.rejects(a.relay('push'));
  assert.deepEqual((await a.verify()).records,sample);
  await fs.writeFile(file,bytes);
  const conflict=path.join(a.remote,old.replace('-s-1-','-s-2-'));
  await fs.copyFile(path.join(a.remote,old),conflict);
  await assert.rejects(a.relay('pull'));
  await fs.unlink(conflict);
  const renamed=path.join(a.remote,name.replace('-s-2-','-s-9-'));
  await fs.rename(file,renamed);
  await assert.rejects(a.relay('pull'));
  await fs.rename(renamed,file);
  assert.equal((await a.relay('pull')).generation,2);
  await fs.unlink(file);
  await assert.rejects(a.relay('pull'));
  assert.equal((await a.verify()).generation,2);
  await fs.mkdir(path.join(a.pc,'.hk-relay.lock'));
  assert.equal(a.cli('pull',true).code,'busy');
});

test('A receipt needs a completed receive, travels separately, and cannot acknowledge a new generation',async t=>{
  const a=await setup(t);
  await a.announce();
  await a.relay('push');
  await a.relay('pull');
  await a.join();
  assert.equal((await a.relay('receipt-push')).markers,0);
  assert.equal((await a.receive()).received,1);
  const names=async folder=>(await fs.readdir(a.mirror(folder))).filter(n=>n.endsWith('.hkd'));
  const [name]=await names(a.pc);
  assert.match(name,/^[a-f0-9]{64}\.hkd$/);
  const bytes=await fs.readFile(path.join(a.mirror(a.pc),name));
  for(const value of [...Object.values(a.auth),sample[0][1].description])assert.ok(!bytes.includes(value));
  const damaged=Buffer.from(bytes);
  damaged[0]^=1;
  await fs.writeFile(path.join(a.mirror(a.pc),name),damaged);
  await assert.rejects(a.relay('receipt-push'));
  await fs.writeFile(path.join(a.mirror(a.pc),name),bytes);
  await a.relay('review-push');
  assert.equal((await a.relay('receipt-pull')).markers,0);
  const sent=a.cli('receipt-push');
  assert.equal(sent.markers,1);
  assert.equal(sent.sent+sent.received,0);
  assert.equal((await a.relay('receipt-push')).markers,0);
  await a.relay('review-pull');
  assert.deepEqual(await names(a.cloud),[]);
  assert.deepEqual((await a.receipts()).acknowledged,[]);
  const received=a.cli('receipt-pull');
  assert.equal(received.markers,1);
  assert.equal(received.sent+received.received,0);
  assert.deepEqual(await fs.readFile(path.join(a.mirror(a.cloud),name)),bytes);
  assert.equal((await a.relay('receipt-pull')).markers,0);
  const first=await a.receipts();
  assert.equal(first.acknowledged.length,1);
  await a.announce([...sample,['c/transactions/b',{id:'b',amount:3}]]);
  await a.relay('push');
  await a.relay('pull');
  assert.equal((await a.relay('receipt-push')).markers,0);
  assert.equal((await a.relay('receipt-pull')).markers,0);
  assert.deepEqual((await a.receipts()).acknowledged,[]);
  assert.equal((await a.receive(sample)).received,1);
  assert.equal((await a.relay('receipt-push')).markers,1);
  assert.equal((await a.relay('receipt-pull')).markers,1);
  assert.notDeepEqual(await fs.readFile(path.join(a.mirror(a.cloud),name)),bytes);
  assert.deepEqual((await a.receipts()).acknowledged,first.acknowledged);
});

test('One-way review round trip does not upload PC records or authorize replacement on its own',async t=>{
  const a=await setup(t);
  await a.announce();
  await a.relay('push');
  await a.relay('pull');
  await a.join();
  const ours=[['c/transactions/private',{id:'private',description:'Local only',amount:21.50}]];
  const first=await a.receive(ours);
  assert.ok(first.localReview);
  assert.equal((await a.relay('receipt-push')).markers,0);
  assert.equal((await a.relay('review-push')).markers,1);
  assert.equal((await a.relay('review-push')).markers,0);
  assert.equal((await a.relay('review-pull')).markers,1);
  assert.equal((await a.relay('review-pull')).markers,0);
  const reviews=(await a.announce()).localReviews;
  assert.equal(reviews.length,1);
  assert.equal(reviews[0].reviewId,first.localReview.reviewId);
  assert.equal(reviews[0].approved,false);
  assert.deepEqual((await a.receive(ours)).changes,[]);
  assert.deepEqual((await a.verify(a.cloud)).records,sample);
  await a.announce(sample,reviews[0].reviewId);
  assert.equal((await a.relay('push')).markers,1);
  assert.equal((await a.relay('pull')).markers,1);
  const accepted=await a.receive(ours);
  assert.equal(accepted.conflicts,0);
  assert.deepEqual(accepted.changes.map(x=>x[0]).sort(),['c/transactions/a','c/transactions/private']);
  await a.relay('review-push');
  await a.relay('review-pull');
  assert.deepEqual((await a.announce()).localReviews,[]);
  const again=await a.receive(ours);
  assert.ok(again.conflicts>0);
  assert.notEqual(again.localReview.reviewId,first.localReview.reviewId);
});

test('Offline fake Drive adapter stages and reads back before promotion, rejects duplicate names and avoids command secrets',async t=>{
  const a=await setup(t);
  const binary=path.join(a.root,process.platform==='win32'?'rclone.exe':'rclone');
  await fs.writeFile(binary,'never executed');
  const files=new Map(),prefix='test_drive:Private/Cloud Mirror/',calls=[];
  let interrupted=true,dupes=false,backend='drive';
  async function fake(exe,args,limit,body){
    assert.equal(exe,binary);
    calls.push(args);
    for(const x of Object.values(a.auth))assert.ok(!JSON.stringify(args).includes(x));
    const [cmd,target,other]=args;
    if(cmd==='listremotes')return Buffer.from('test_drive: '+backend+' Test\n');
    assert.ok(args.includes('--drive-skip-shortcuts'));
    if(cmd==='lsjson'){
      const rows=[...files].map(([name,data])=>({Name:name,Path:name,Size:data.length,IsDir:false}));
      if(dupes)rows.push(...rows);
      return Buffer.from(JSON.stringify(rows));
    }
    assert.ok(target.startsWith(prefix));
    const name=target.slice(prefix.length);
    if(cmd==='rcat'){
      assert.match(name,/^\.hk-stage-/);
      assert.equal(Number(args[3]),body.length);
      files.set(name,body);
      return Buffer.alloc(0);
    }
    if(cmd==='cat'){
      if(interrupted)throw Error('offline');
      assert.ok(files.get(name).length<=limit);
      return files.get(name);
    }
    assert.equal(cmd,'moveto');
    assert.ok(args.includes('--immutable')&&args.includes('--ignore-existing'));
    files.set(other.slice(prefix.length),files.get(name));
    files.delete(name);
    return Buffer.alloc(0);
  }
  const call=cmd=>runRelay([...a.flags(cmd,prefix.slice(0,-1)),'--rclone',binary],a.auth,fake);
  await a.announce();
  await assert.rejects(call('push'),/offline/);
  assert.ok([...files.keys()].every(n=>n.startsWith('.hk-stage-')));
  interrupted=false;
  await assert.rejects(call('pull'));
  assert.equal((await call('push')).sent,1);
  assert.equal((await call('pull')).received,1);
  assert.deepEqual((await a.verify()).records,sample);
  dupes=true;
  await assert.rejects(call('pull'));
  dupes=false;
  backend='local';
  await assert.rejects(call('push'));
  assert.equal(calls.at(-1)[0],'listremotes');
});

test('Synthetic large mirror, local folders only, verified bytes and zero replay',async t=>{
  const a=await setup(t);
  const rows=Array.from({length:352},(_,i)=>['c/transactions/r'+i,{id:'r'+i,amount:1,description:randomBytes(36000).toString('base64')}]);
  await a.announce(rows);
  const sent=await a.relay('push');
  const names=await fs.readdir(a.remote);
  assert.equal(names.length,1);
  const bytes=await fs.readFile(path.join(a.remote,names[0]));
  assert.equal(sha(bytes),sent.sha256);
  const pulled=await a.relay('pull');
  assert.equal(pulled.generation,sent.generation);
  assert.equal(pulled.sha256,sent.sha256);
  await a.join();
  const first=await a.receive();
  assert.equal(first.changes.length,rows.length);
  assert.equal(sha(Buffer.from(JSON.stringify((await a.verify()).records))),sha(Buffer.from(JSON.stringify(rows))));
  assert.equal((await a.relay('pull')).received,0);
  assert.equal((await a.receive(rows)).received,0);
  console.log(JSON.stringify({localOnly:true,bytes:bytes.length,generation:sent.generation,sha256:sent.sha256,push:sent.verifiedAt,pull:pulled.verifiedAt,received:first.changes.length,replay:0,nativeReadback:false}));
});
