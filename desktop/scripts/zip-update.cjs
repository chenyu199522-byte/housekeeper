'use strict';
// Use the same locked archiver as the NSIS acceptance tests. The inbox
// bsdtar on some Windows Server runners crashes while writing these ZIPs.
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {path7za}=require('7zip-bin');
function zipWindows(folder,archive){
  const out=path.resolve(archive);
  if(!out.endsWith('.zip')||fs.existsSync(out)||!fs.existsSync(path.join(folder,'Housekeeper.exe')))throw Error('Unexpected Windows ZIP paths');
  execFileSync(path7za,['a','-tzip','-mx=5','-mcu=on',out,'.'],{cwd:folder,windowsHide:true,timeout:240000,stdio:['ignore','ignore','inherit']});
}
if(require.main===module)zipWindows(...process.argv.slice(2));
module.exports={zipWindows};
