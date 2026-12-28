'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const exec=require('node:util').promisify(execFile);
const {atomic,space,validFile}=require('./client.cjs');
const mac=process.platform==='darwin';
const command=(file,args,options={})=>exec(file,args,{windowsHide:true,timeout:240000,...options});
const system=name=>path.join(process.env.SystemRoot,'System32',name);
async function platformTrust(dir){
  try{
    const pins=JSON.parse(fs.readFileSync(path.join(__dirname,'signers.json'),'utf8'));
    // The installed release selects its trust policy. A feed or a
    // candidate cannot opt out of a paid installation's OS signer checks.
    if(pins.mode==='community'&&Object.keys(pins).length===1){
      if(mac)await command('/usr/bin/codesign',['--verify','--deep','--strict',dir]);
      return;
    }
    if(mac){
      if(!/^[A-Z0-9]{10}$/.test(pins.mac))throw Error();
      await command('/usr/bin/codesign',['--verify','--deep','--strict','-R=anchor apple generic and certificate leaf[subject.OU] = "'+pins.mac+'" and identifier "app.yu.housekeeper"',dir]);
      await command('/usr/sbin/spctl',['--assess','--type','execute',dir]);
    }else{
      if(!/^[A-F0-9]{40}$/.test(pins.windows))throw Error();
      const script='$s=Get-AuthenticodeSignature -LiteralPath $env:HK_CANDIDATE; if ($s.Status -ne "Valid" -or $s.SignerCertificate.Thumbprint -ne "'+pins.windows+'") { exit 1 }';
      await command(system('WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],
        {env:{...process.env,HK_CANDIDATE:path.join(dir,'Housekeeper.exe')}});
    }
  }catch{throw Error('trust');}
}
function rootOf(exe){
  return mac?path.resolve(path.dirname(exe),'../..'):path.dirname(exe);
}
async function stage({file,asset,dataRoot,version,dir,app,current}){
  const root=rootOf(process.execPath),parent=path.dirname(root);
  if(!app.isPackaged||!(mac||process.platform==='win32')||root===parent||
    path.basename(process.execPath)!==(mac?'Housekeeper':'Housekeeper.exe')||
    mac&&(!root.endsWith('/Housekeeper.app')||root.startsWith('/Volumes/')||root.includes('/AppTranslocation/')))throw Error('platform');
  const inside=(a,b)=>!path.relative(a,b).startsWith('..'+path.sep)&&path.relative(a,b)!=='..'&&!path.isAbsolute(path.relative(a,b));
  if(inside(root,dataRoot)||inside(dataRoot,root)||inside(root,dir)||fs.lstatSync(root).isSymbolicLink())throw Error('storage');
  // Verify the pinned manifest again at the installer boundary.
  const {verifyEnvelope}=require('./client.cjs');
  const target=process.platform+'-'+process.arch;
  const trusted=verifyEnvelope(JSON.parse(fs.readFileSync(path.join(dir,'release-'+target+'.json'))),target);
  if(trusted.version!==version||JSON.stringify(asset)!==JSON.stringify(trusted.assets[target]))throw Error('trust');
  if(!await validFile(file,asset))throw Error('trust');
  space(parent,asset.size*6);
  const work=await fs.promises.mkdtemp(path.join(parent,'.hk-update-'));
  // Work stays on the installation volume. Extract from a second, private
  // verified copy so another download cannot replace a file during extraction.
  const archive=path.join(work,'payload.zip');
  await fs.promises.copyFile(file,archive,fs.constants.COPYFILE_EXCL);
  if(!await validFile(archive,asset))throw Error('trust');
  const next=mac?path.join(work,'Housekeeper.app'):path.join(work,'next');
  const runtime=path.join(work,mac?'Helper.app':'helper');
  const rel=path.relative(root,process.execPath);
  if(mac){
    await command('/usr/bin/ditto',['-x','-k',archive,work]);
    await command('/usr/bin/ditto',[root,runtime]);
  }else{
    // .NET reads Unicode filenames without depending on the console code page.
    // The pinned command receives paths as data, never as a PowerShell expression.
    const unzip="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.IO.Compression.FileSystem;"+
      "[IO.Compression.ZipFile]::ExtractToDirectory($env:HK_ZIP,$env:HK_STAGE,[Text.Encoding]::UTF8)";
    await command(system('WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',unzip],
      {env:{...process.env,HK_ZIP:archive,HK_STAGE:next}});
    fs.mkdirSync(runtime);
    for(const f of fs.readdirSync(root)){
      if(!/^(Housekeeper\.exe|icudtl\.dat|.*\.dll|.*\.bin)$/i.test(f))continue;
      await fs.promises.copyFile(path.join(root,f),path.join(runtime,f));
    }
    for(const f of ['Uninstall Housekeeper.exe','resources/housekeeper-language.txt','resources/housekeeper-legacy-v1','resources/elevate.exe']){
      if(fs.existsSync(path.join(root,f)))await fs.promises.copyFile(path.join(root,f),path.join(next,f));
    }
  }
  fs.unlinkSync(archive);
  await platformTrust(next);
  // Electron's ASAR reader runs only after both archive and platform checks.
  const pkg=JSON.parse(fs.readFileSync(path.join(next,mac?'Contents/Resources':'resources','app.asar','package.json'),'utf8'));
  if(pkg.housekeeperAppId!=='app.yu.housekeeper'||pkg.version!==version)throw Error('trust');
  const worker=path.join(work,'worker.cjs');
  fs.writeFileSync(worker,fs.readFileSync(path.join(__dirname,'worker.cjs')),{flag:'wx'});
  const transaction={root,rel,dir,dataRoot,version,current,isolated:Boolean(process.env.KATANOS_DATA_DIR),parentPid:process.pid,id:crypto.randomUUID()};
  atomic(path.join(work,'plan.json'),transaction);
  // Escape hatch for power loss in the short gap between directory renames.
  // No registry entry, daemon, password, URL or user-supplied argument.
  const recovery=mac?
    '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nELECTRON_RUN_AS_NODE=1 ELECTRON_NO_ASAR=1 exec ./Helper.app/Contents/MacOS/Housekeeper ./worker.cjs --recover\n':
    '@echo off\r\nsetlocal DisableDelayedExpansion\r\ncd /d "%~dp0" || exit /b 1\r\nset ELECTRON_RUN_AS_NODE=1\r\nset ELECTRON_NO_ASAR=1\r\n".\\helper\\Housekeeper.exe" ".\\worker.cjs" --recover\r\n';
  fs.writeFileSync(path.join(work,mac?'Recover-Housekeeper.command':'Recover-Housekeeper.cmd'),recovery,{flag:'wx',mode:0o700,flush:true});
  return async()=>{
    const child=spawn(path.join(runtime,rel),[worker],{cwd:work,detached:true,windowsHide:true,
      env:{...process.env,ELECTRON_RUN_AS_NODE:'1',ELECTRON_NO_ASAR:'1'},stdio:'ignore'});
    child.unref();
    let failed=false;
    child.once('error',()=>{failed=true;});
    for(let i=0;i<100;i++){
      if(failed||child.exitCode!==null)break;
      if(fs.existsSync(path.join(work,'listening'))){
        app.once('will-quit',()=>fs.writeFileSync(path.join(work,'approved'),transaction.id,{flush:true}));
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('install');
  };
}
module.exports={stage};
