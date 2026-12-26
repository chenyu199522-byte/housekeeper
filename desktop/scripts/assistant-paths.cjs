const path = require('node:path');
const fs = require('node:fs/promises');

// Resolve the executable relative to this specific installation, even if renamed.
function packagedAssistant(assistant, platform = process.platform) {
  return platform === 'darwin'
    ? { executable: path.join(assistant,'..','..','MacOS','Housekeeper'), cli: path.join(assistant,'scripts','housekeeper.cjs') }
    : { executable: path.join(assistant,'..','Housekeeper.exe'), cli: path.join(assistant,'housekeeper.cmd') };
}
const parent = path.dirname(__dirname);
const bundled = path.basename(parent) === 'assistant';
const mac = process.platform === 'darwin';
const executable = bundled ? packagedAssistant(parent).executable : mac ? null : path.join(parent,'app','Housekeeper.exe');

function controlRoot(name) {
  // Keep the portable client and the embedded application on one profile,
  // even if the installation was moved.
  const root = bundled || mac
    ? require('../electron/storage-paths.cjs').storagePaths(executable).serviceRoot
    : process.env.KATANOS_DATA_DIR || parent;
  return path.join(root, name);
}
function requestRoot(name, explicit, start) {
  if (start && !executable) throw new Error('请先打开个人管家，或使用应用内的命令行入口运行 --start。');
  const configured = path.resolve(controlRoot(name));
  if (explicit !== undefined && !explicit.trim()) throw new Error('--root 不能为空');
  const selected = explicit === undefined ? configured : path.resolve(explicit);
  if (start && path.relative(configured, selected) !== '')
    throw new Error('--root 与待启动应用的控制目录不一致。请保持隔离目录并取消 --start。');
  return selected;
}
async function offlineLockDirectories(root) {
  // Validate the actual target too: --root and older standalone clients may
  // reach the same service without going through the portable executable.
  const actual = await fs.realpath(root).catch(error => {
    if (error.code === 'ENOENT') return path.resolve(root);
    throw error;
  });
  const service = path.dirname(actual);
  const candidates = new Set([service, path.join(service, 'data')]);
  if (bundled || mac || process.env.KATANOS_DATA_DIR) {
    candidates.add(require('../electron/storage-paths.cjs').storagePaths(executable).dataRoot);
  }
  return candidates;
}
async function requestDirectory(root) {
  const control = path.join(root,'control'), requests = path.join(control,'requests');
  for (const dir of [root,control,requests]) {
    await fs.mkdir(dir,{recursive:true,mode:0o700});
    const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('控制目录必须是普通文件夹。');
  }
  return requests;
}
function backgroundOptions(env = process.env) {
  const clean = {...env};
  // The launcher borrows Electron's Node runtime. The app itself needs GUI mode.
  for (const k of Object.keys(clean))
    if (/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_PATH)$/i.test(k)) delete clean[k];
  return {detached:true, stdio:'ignore', windowsHide:true, env:clean};
}
module.exports = {executable, packagedAssistant, controlRoot, requestRoot, requestDirectory, backgroundOptions, offlineLockDirectories};
