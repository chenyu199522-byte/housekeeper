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
      identity: null,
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
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  node('scripts/collect-licenses.cjs', '--check');
  node('node_modules/vite/bin/vite.js', 'build');
  await build({
    targets: Platform.MAC.createTarget('dir', Arch[process.arch]),
    config: macConfig(),
    publish: 'never',
  });
  const resources = path.join(outputApp, 'Contents/Resources');
  node('scripts/collect-licenses.cjs', '--check', resources);
  for (const file of ['assistant/scripts/housekeeper.cjs', 'assistant/electron/storage-paths.cjs',
                      'housekeeper.png', 'app.asar']) fs.accessSync(path.join(resources, file));
  if (fs.existsSync(path.join(resources, 'Housekeeper.Speech.exe'))) throw Error('Unexpected Windows helper');
  // Local ad hoc signature for the test build. Never claim a Developer ID or notarization.
  run('codesign', '--force', '--deep', '--sign', '-', '--timestamp=none', outputApp);
  run('codesign', '--verify', '--deep', '--strict', '--verbose=2', outputApp);
  const staging = fs.mkdtempSync(path.join(out, 'image-'));
  try {
    run('ditto', outputApp, path.join(staging, 'Housekeeper.app'));
    fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
    fs.copyFileSync('distribution/ReadMe-mac.txt', path.join(staging, 'ReadMe.txt'));
    run('hdiutil', 'create', '-ov', '-volname', 'Housekeeper', '-format', 'UDZO',
        '-fs', 'HFS+', '-srcfolder', staging, image);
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
