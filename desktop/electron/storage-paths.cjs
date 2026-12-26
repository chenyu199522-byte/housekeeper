'use strict'
const path = require('node:path')
const os = require('node:os')
// Same contract in both the Electron main process and the packaged assistant.
// Never search other installations or a drive just because it happens to exist.
function storagePaths(execPath, env = process.env, platform = process.platform) {
  const paths = platform === 'darwin' ? path.posix : path
  if (env.KATANOS_DATA_DIR) {
    if (!paths.isAbsolute(env.KATANOS_DATA_DIR)) throw Error('请使用绝对路径指定独立资料目录。')
    const root = paths.normalize(env.KATANOS_DATA_DIR)
    return { dataRoot: root, serviceRoot: root, legacy: false, isolated: true }
  }
  // Use the same stable per-user location in the GUI and standalone Node CLI.
  // The signed .app bundle can be on a read-only volume or moved between launches.
  const local = platform === 'darwin'
    ? paths.join(env.HOME || os.homedir(), 'Library', 'Application Support')
    : env.LOCALAPPDATA || (env.USERPROFILE && paths.join(env.USERPROFILE, 'AppData', 'Local'))
  if (!local || !paths.isAbsolute(local)) throw Error('无法定位当前用户的本机资料目录。')
  const serviceRoot = paths.join(local, 'Housekeeper')
  return { dataRoot: paths.join(serviceRoot, 'data'), serviceRoot, legacy: false, isolated: false }
}
module.exports = { storagePaths }
