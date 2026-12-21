'use strict'
// The standalone Windows shortcut uses Housekeeper's bundled Node runtime.
// Keep this process alive until Chromium releases its files. Unlike the
// in-app launcher, this parent has no other event sources or active profile.
const {spawn} = require('node:child_process')
const {launchOptions} = require('../electron/demo-launch.cjs')
const {createDemoProfile} = require('../electron/demo-isolation.cjs')

function startDemo() {
  const [exe,args,options] = launchOptions({isPackaged:true})
  const profile = createDemoProfile()
  options.env.HK_DEMO_RESERVATION = profile.reservation
  let child
  try {
    child = spawn(exe,args,options)
  } catch {
    profile.cleanup()
    process.exitCode = 1
    return
  }
  child.once('error', () => { process.exitCode = 1 })
  child.once('close', code => {
    if (!profile.cleanup() || code !== 0) process.exitCode = 1
  })
}
if (require.main === module) startDemo()

