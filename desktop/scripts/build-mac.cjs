'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const manifest = require('../package.json');
const out = path.join(root, 'release-mac');
const imageName = 'Housekeeper-' + manifest.version + '-macOS-' + process.arch + '.dmg';
const image = path.join(out, imageName);
const outputApp = path.join(out, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Housekeeper.app');
const signed = process.env.HK_SIGNED_BUILD === '1';

function macConfig() {
  const base = manifest.build;
  const notices = base.extraFiles.filter(item => !item.from.startsWith('distribution/') &&
    item.from !== 'scripts/assistant-tools' && item.from !== 'scripts/portable-demo.cjs');
  return {
    ...base,
    directories: { ...base.directories, output: out },
    electronDist: path.join(root, 'node_modules/electron/dist'),
    npmRebuild: false,
    icon: 'build-resources/yu/icon.png',
    mac: {
      ...(signed ? { hardenedRuntime: true, notarize: { teamId: process.env.HK_APPLE_TEAM_ID } } : {identity:null}),
      category: 'public.app-category.productivity',
      minimumSystemVersion: '12.0',
      extendInfo: {
        CFBundleLocalizations: ['en', 'zh-Hans'],
        NSLocationUsageDescription: 'Use your location only when you request it for a journal entry.',
      },
    },
    extraFiles: [],
    extraResources: [
      ...notices,
      { from: 'build-resources/yu/icon.png', to: 'housekeeper.png' },
      { from: 'node_modules/electron/dist/LICENSE', to: 'LICENSE.electron.txt' },
      { from: 'node_modules/electron/dist/LICENSES.chromium.html', to: 'LICENSES.chromium.html' },
    ],
  };
}

function host() {
  if (process.platform !== 'darwin' || !['arm64','x64'].includes(process.arch))
    throw Error('Run on macOS with a native Apple silicon or Intel Node.js installation.');
}
function run(command, ...args) {
  execFileSync(command, args, { cwd: root, stdio: 'inherit' });
}
function node(...args) { run(process.execPath, ...args); }

async function buildDisk() {
  host();
  process.chdir(root);
  const {build, Platform, Arch} = require('electron-builder');
  process.env.VITE_HOUSEKEEPER_PUBLIC = '1';
  if (signed) {
    for (const k of ['CSC_LINK','CSC_KEY_PASSWORD','APPLE_ID','APPLE_APP_SPECIFIC_PASSWORD','HK_APPLE_TEAM_ID'])
      if (!process.env[k]) throw Error('Missing release credential: '+k);
    if (!/^[A-Z0-9]{10}$/.test(process.env.HK_APPLE_TEAM_ID)) throw Error('Invalid Apple team');
    process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'true';
  } else process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  node('scripts/collect-licenses.cjs', '--check');
  node('node_modules/vite/bin/vite.js', 'build');
  await build({
    targets: Platform.MAC.createTarget('dir', Arch[process.arch]),
    // Build the signed disk before electron-builder disposes its signing keychain.
    config: {...macConfig(), forceCodeSigning:signed, ...(signed ? {afterSign:packageDisk} : {})},
    publish: 'never',
  });
  if (!signed) await packageDisk();
  if (!fs.statSync(image).size) throw Error('Missing Mac disk image');
}
async function packageDisk(context) {
  const resources = path.join(outputApp, 'Contents/Resources');
  node('scripts/collect-licenses.cjs', '--check', resources);
  for (const file of ['assistant/scripts/housekeeper.cjs', 'assistant/electron/storage-paths.cjs',
                      'housekeeper.png', 'app.asar']) fs.accessSync(path.join(resources, file));
  if (fs.existsSync(path.join(resources, 'Housekeeper.Speech.exe'))) throw Error('Unexpected Windows helper');
  if (signed) {
    const req = 'anchor apple generic and identifier "app.yu.housekeeper" and certificate leaf[subject.OU] = "'+process.env.HK_APPLE_TEAM_ID+'"';
    run('codesign','--verify','--strict','-R='+req,outputApp);
    run('xcrun','stapler','validate',outputApp);
    run('spctl','--assess','--type','execute','--verbose=2',outputApp);
  } else {
    run('codesign', '--force', '--deep', '--sign', '-', '--timestamp=none', outputApp);
  }
  run('codesign', '--verify', '--deep', '--strict', '--verbose=2', outputApp);
  const staging = fs.mkdtempSync(path.join(out, 'image-'));
  try {
    run('ditto', outputApp, path.join(staging, 'Housekeeper.app'));
    fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
    let readme=fs.readFileSync('distribution/ReadMe-mac.txt','utf8');
    if (signed) readme=readme.replace(/This build has a local[\s\S]*?from opening\./,'This application is signed with Developer ID and notarized by Apple.')
      .replace(/本版本只有本地[\s\S]*?阻止打开。/,'此应用已通过 Developer ID 签名和 Apple 公证。');
    fs.writeFileSync(path.join(staging,'ReadMe.txt'),readme);
    run('hdiutil', 'create', '-ov', '-volname', 'Housekeeper', '-format', 'UDZO',
        '-fs', 'HFS+', '-srcfolder', staging, image);
    if (signed) {
      const {keychainFile}=await context.packager.codeSigningInfo.value;
      const {findIdentity}=require('app-builder-lib/out/codeSign/macCodeSign');
      const identity=await findIdentity('Developer ID Application',null,keychainFile);
      if (!keychainFile || !identity?.hash) throw Error('Missing Developer ID for disk image');
      run('codesign','--force','--timestamp','--keychain',keychainFile,'--sign',identity.hash,image);
      // Never include credential-bearing arguments in a thrown command string.
      const ticket=require('node:child_process').spawnSync('xcrun',['notarytool','submit',image,
        '--apple-id',process.env.APPLE_ID,'--team-id',process.env.HK_APPLE_TEAM_ID,
        '--password',process.env.APPLE_APP_SPECIFIC_PASSWORD,'--wait','--output-format','json'],
        {encoding:'utf8',timeout:1200000});
      if(ticket.status!==0 || JSON.parse(ticket.stdout).status!=='Accepted') throw Error('Disk image notarization failed');
      run('xcrun','stapler','staple',image);
      run('xcrun','stapler','validate',image);
      run('codesign','--verify','--strict',image);
      run('spctl','--assess','--type','open','--context','context:primary-signature',image);
    }
    run('hdiutil', 'verify', image);
    const digest = createHash('sha256').update(fs.readFileSync(image)).digest('hex');
    fs.writeFileSync(image + '.sha256', digest + '  ' + imageName + '\n');
    console.log(digest, imageName);
  } finally {
    fs.rmSync(staging, {recursive:true, force:true});
  }
}
module.exports = {macConfig, image, host, run, root};
if (require.main === module) buildDisk().catch(err => {console.error(err);process.exitCode = 1;});
