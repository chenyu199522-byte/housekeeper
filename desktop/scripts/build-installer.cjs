'use strict'
const {build,Platform,Arch}=require('electron-builder')
const {execFileSync}=require('node:child_process')
const path=require('node:path'), fs=require('node:fs')
const pkg=require('../package.json')
const root=path.resolve(__dirname,'..')
const out=path.resolve(root,process.argv[2]||'release-'+pkg.version)
const dir=path.join(out,'win-unpacked')
const signed=process.env.HK_SIGNED_BUILD==='1'
if(signed&&!/^[A-F0-9]{40}$/.test(process.env.HK_WINDOWS_THUMBPRINT||''))throw Error('Missing Windows signer')
if(pkg.name!=='yu-housekeeper'||pkg.build.appId!=='app.yu.housekeeper')throw Error('Use the public source tree only')
if(!fs.existsSync(dir))
 execFileSync(process.execPath,['scripts/build-portable.cjs',out],{cwd:root,stdio:'inherit',windowsHide:true})
const manifest=JSON.parse(require('@electron/asar').extractFile(path.join(dir,'resources/app.asar'),'package.json'))
if(manifest.name!=='yu-housekeeper'||manifest.version!==pkg.version||manifest.housekeeperAppId!=='app.yu.housekeeper')throw Error('Unexpected package')
execFileSync(process.execPath,['scripts/verify-public-artwork.cjs',dir],{cwd:root,stdio:'inherit',windowsHide:true})
for(const file of ['Readme.txt','开始使用.txt'])fs.copyFileSync(path.join(root,'scripts/installer/Readme.txt'),path.join(dir,file))
build({
 targets:Platform.WINDOWS.createTarget('nsis',Arch.x64),
 publish:'never',
 prepackaged:dir,
 config:{
  appId:'app.yu.housekeeper',productName:'Housekeeper',
  ...(signed?{forceCodeSigning:true,win:{certificateSha1:process.env.HK_WINDOWS_THUMBPRINT,
    signingHashAlgorithms:['sha256'],rfc3161TimeStampServer:'http://timestamp.digicert.com'}}:{}),
  directories:{output:out},
  artifactName:'Housekeeper-'+pkg.version+'-Windows-x64.exe',
  nsis:{oneClick:false,perMachine:false,packElevateHelper:false,allowToChangeInstallationDirectory:true,
   displayLanguageSelector:true,installerLanguages:['en_US','zh_CN'],multiLanguageInstaller:true,
   include:path.join(root,'scripts/installer/language.nsh'),createDesktopShortcut:true,createStartMenuShortcut:true,
   deleteAppDataOnUninstall:false}
 }
}).then(files=>console.log(files)).catch(e=>{console.error(e);process.exitCode=1})
