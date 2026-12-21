'use strict';
// Housekeeper public Windows build. The existing private installer keeps its
// GUID, Windows startup identity and target paths. Never reuse it to publish.
const path = require('node:path');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const out = path.resolve(root, process.argv[2] || 'release-portable-' + require('../package.json').version);
const dest = path.join(out, 'win-unpacked');
if (fs.existsSync(dest)) throw Error('Choose a new, empty output path.');
const env = {...process.env,VITE_HOUSEKEEPER_PUBLIC:'1'};
function node(file,...args) {
  execFileSync(process.execPath, [path.join(root,file),...args],{cwd:root,env,stdio:'inherit',windowsHide:true});
}
execFileSync(process.execPath,['--test','tests/artwork/storage.test.cjs'],{cwd:root,env,stdio:'inherit',windowsHide:true});
node('node_modules/vitest/vitest.mjs','run','components/financeArtwork.test.tsx','components/AboutHousekeeper.test.tsx','--maxWorkers=1');
node('scripts/collect-licenses.cjs','--check');
node('node_modules/vite/bin/vite.js','build');
node('node_modules/electron-builder/cli.js','--win','--dir','--x64',
  '--config.directories.output='+out,'--config.electronDist=node_modules/electron/dist',
  '--config.npmRebuild=false','--config.extraMetadata.name=yu-housekeeper',
  '--config.extraMetadata.housekeeperAppId=app.yu.housekeeper','--config.appId=app.yu.housekeeper');
node('scripts/collect-licenses.cjs','--check',dest);
node('scripts/verify-public-artwork.cjs',dest);

