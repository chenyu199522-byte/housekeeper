'use strict'
const path = require('node:path')
const fs = require('node:fs')
// Same contract in both the Electron main process and the packaged assistant.
// Never search other installations or a drive just because it happens to exist.
function storagePaths(execPath, env = process.env, exists = fs.existsSync) {
  if (env.KATANOS_DATA_DIR) {
    if (!path.isAbsolute(env.KATANOS_DATA_DIR)) throw Error('请使用绝对路径指定独立资料目录。')
    const root = path.normalize(env.KATANOS_DATA_DIR)
    return { dataRoot: root, serviceRoot: root, legacy: false, isolated: true }
  }
  const local = env.LOCALAPPDATA || (env.USERPROFILE && path.join(env.USERPROFILE, 'AppData', 'Local'))
  if (!local || !path.isAbsolute(local)) throw Error('无法定位当前用户的本机资料目录。')
  const serviceRoot = path.join(local, 'Housekeeper')
  return { dataRoot: path.join(serviceRoot, 'data'), serviceRoot, legacy: false, isolated: false }
}
module.exports = { storagePaths }
