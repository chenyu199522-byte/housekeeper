'use strict';
// Integration from a pristine build. Only disposable installations use this
// one-time key and loopback endpoint. The shipped client has no test flag.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const http=require('node:http');
const {execFile,execFileSync}=require('node:child_process');
const run=require('node:util').promisify(execFile);
const {randomUUID,generateKeyPairSync,sign,createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const hash=b=>createHash('sha256').update(b).digest('hex');
const target='linux-'+process.arch;
async function test(){
  const source=path.resolve(process.argv[2]);
  const {version:current}=JSON.parse(fs.readFileSync(path.join(source,'release.json'),'utf8'));
  const [major,minor,patch]=current.split('.').map(Number);
  const previous=patch?[major,minor,patch-1].join('.'):minor?[major,minor-1,0].join('.'):[major-1,0,0].join('.');
  const failed=[major,minor,patch+1].join('.');
  assert(!fs.existsSync(path.join(source,'data'))&&!fs.existsSync(path.join(source,'.luna-updates')),'Use a pristine Luna build.');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'luna-update-'));
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const pem=publicKey.export({type:'spki',format:'pem'});
  const base=path.join(root,'old install');
  const stage=path.join(root,'package');
  let envelope,archive,route,requests=0,downloads=0;
  const server=http.createServer((req,res)=>{
    requests++;
    if(req.url==='/releases/latest/download/housekeeper-updates.json')res.end(JSON.stringify(envelope));
    else if(req.url===route){downloads++;res.end(archive);}
    else{res.writeHead(404);res.end();}
  });
  try{
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/releases';
    const fixture=(dir,version)=>{
      fs.cpSync(source,dir,{recursive:true});
      const client=path.join(dir,'updates','client.cjs');
      const text=fs.readFileSync(client,'utf8').replace('https://github.com/chenyu199522-byte/housekeeper/releases',url);
      assert(text.includes(url));
      fs.writeFileSync(client,text);
      fs.writeFileSync(path.join(dir,'updates','public.pem'),pem);
      fs.writeFileSync(path.join(dir,'release.json'),JSON.stringify({version}));
    };
    function publish(version,fail=false){
      const dir=path.join(stage,version);
      fixture(dir,version);
      if(fail)fs.appendFileSync(path.join(dir,'bridge.cjs'),'\n// failed build\n');
      archive=execFileSync('tar',['-czf','-',...fs.readdirSync(dir)],{cwd:dir,maxBuffer:32*1024*1024,windowsHide:true});
      const name='Housekeeper-'+version+'-'+target+'.tar.gz';
      route='/releases/download/v'+version+'/'+name;
      const payload=Buffer.from(JSON.stringify({format:1,app:'app.yu.housekeeper',version,
        schema:{min:1,max:1},notes:{zh:'测试',en:'Test'},assets:{[target]:{name,size:archive.length,sha256:hash(archive)}}}));
      envelope={payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
    }
    const env={HOME:root,USERPROFILE:root,TZ:'UTC',TEMP:root,TMP:root,TMPDIR:root};
    for(const k of ['PATH','WINDIR','SystemRoot','LANG'])if(process.env[k])env[k]=process.env[k];
    const cli=async(args,expectedError,input)=>{
      try{
        const running=run(process.execPath,['--no-warnings','luna.cjs',...args],{cwd:base,env,timeout:30000,windowsHide:true});
        running.child.stdin.end(input?JSON.stringify(input):'');
        const {stdout}=await running;
        assert(!expectedError,'Expected a rejection');
        const r=JSON.parse(stdout);
        assert.equal(r.ok,true);
        return r;
      }catch(error){
        if(!expectedError||!error.stderr)throw error;
        assert.match(JSON.parse(error.stderr).error,expectedError);
      }
    };
    fixture(base,previous);
    const {userId}=await cli(['init']);
    await cli(['account','register','--user',userId],null,{account:'owner-demo',password:randomUUID()});
    const act=(id,...args)=>cli(['action',...args,'--source',id,'--user',userId,'--apply']);
    const card=(await act('card','account','--type','credit','--name','Test','--limit','500','--balance','500','--date','2024-01-01')).targets[0].id;
    await act('lunch','expense','--account',card,'--amount','18.20','--description','Lunch');
    const ledger=path.join(base,'data','ledger.sqlite');
    const before=hash(fs.readFileSync(ledger));
    const verify=async version=>{
      const state=await cli(['status']);
      assert.equal(state.version,version);
      assert.equal(state.userId,userId);
      assert.equal((await cli(['account','status'])).loggedIn,true);
      const result=await cli(['query','--user',userId],null,{query:{module:'transactions'}});
      assert.deepEqual(result.records.map(r=>r.amount),[18.2]);
      assert.equal(hash(fs.readFileSync(ledger)),before);
    };
    const install=(v,error)=>cli(['update','install','--version',v,'--confirm'],error);
    publish(current);
    const wrongHome=path.join(root,'unsupported');
    fs.mkdirSync(wrongHome);
    const wrong=path.join(wrongHome,'ledger.sqlite');
    fs.copyFileSync(ledger,wrong);
    const incompatible=new DatabaseSync(wrong);
    incompatible.exec('PRAGMA user_version=2');
    incompatible.close();
    const unchanged=hash(fs.readFileSync(wrong));
    env.LUNA_HOME=wrongHome;
    await install(current,/schema version/);
    assert.equal(hash(fs.readFileSync(wrong)),unchanged);
    delete env.LUNA_HOME;
    const signature=envelope.signature;
    envelope.signature=Buffer.alloc(64).toString('base64');
    await cli(['update','check'],/trust/);
    envelope.signature=signature;
    assert.equal((await cli(['update','check'])).available,true);
    await install(failed,/changed/);
    assert.equal((await cli(['update','download'])).result,'downloaded');
    const installed=await install(current);
    assert.equal(installed.version,current);
    assert.equal(downloads,1);
    const backup=path.join(base,'data','snapshots',installed.backup+'.sqlite');
    assert.equal(hash(fs.readFileSync(backup)),fs.readFileSync(backup+'.sha256','utf8').trim());
    const contents=p=>{
      const db=new DatabaseSync(p,{readOnly:true});
      try{return db.prepare('SELECT k,v FROM kv ORDER BY k').all();}finally{db.close();}
    };
    assert.deepEqual(contents(backup),contents(ledger));
    await verify(current);
    const db=new DatabaseSync(ledger,{readOnly:true});
    const rows=JSON.parse(db.prepare("SELECT v FROM kv WHERE k='chronos_transactions'").get().v);
    db.close();
    assert.deepEqual(rows.map(row=>row.amount),[18.2]);
    publish(failed,true);
    await install(failed,/rolled back/);
    await verify(current);
    // Simulate process death inside an uncommitted activation transaction.
    const file=path.join(base,'.luna-updates','catalog.sqlite');
    execFileSync(process.execPath,['--no-warnings','-e',
      'const db=new (require("node:sqlite").DatabaseSync)(process.argv[1]);db.exec("BEGIN IMMEDIATE; UPDATE activation SET current=previous");process.exit(0)',file],
      {windowsHide:true,env});
    await verify(current);
    assert.equal((await cli(['update','rollback','--confirm'])).result,'rollback');
    await verify(previous);
    console.log(JSON.stringify({ok:true,host:process.platform,target,requests,downloads,versions:[previous,current,previous],
      signedLoopback:true,checkedAfterRestart:true,failedHealthRollback:true,transactionInterrupted:true,ledgerUnchanged:true,signedIn:true,incompatibleSchemaRejected:true}));
  }finally{
    server.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
