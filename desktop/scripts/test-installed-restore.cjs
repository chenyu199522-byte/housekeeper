'use strict';
const path = require('node:path');
const {restorePage,verifyPage} = require('./test-migration.cjs');

async function test() {
  if(!process.argv[2]) throw Error('Provide the synthetic migration fixture folder');
  const dir=path.resolve(process.argv[2]);
  if(process.platform==='darwin') {
    const {withMacInstaller,exercise}=require('./test-mac.cjs');
    await withMacInstaller((bundle,temp)=>exercise(bundle,temp,dir));
  } else if(process.platform==='win32') {
    const {withWindowsInstaller}=require('./test-windows.cjs');
    await withWindowsInstaller(process.argv[3]||'release-windows',async ({launch,close})=>{
      for(const initial of [true,false]) {
        const {page}=await launch();
        try {
          if(initial) await restorePage(page,dir);
          await verifyPage(page);
        } finally {
          await close();
        }
      }
    });
  } else throw Error('Use the target desktop operating system');
  console.log('PASS restored data persisted after relaunch', process.platform, process.arch);
}
test().catch(error=>{console.error(error);process.exitCode=1;});
