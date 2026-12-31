'use strict'

// Rebuild the portable notices from a clean npm ci checkout. No network by
// default. --fetch retrieves only the six pinned missing upstream texts.
// --check verifies without writing, optionally against a packaged directory.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
const out = path.join(root, 'docs', 'distribution-licenses')
const lock = require('../package-lock.json').packages
const hash = b => crypto.createHash('sha256').update(b).digest('hex')
const text = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const read = relative => text(path.join(root, relative))
const pinned = [
  // Match each local font's embedded copyright, including the Inter commit
  // in its OpenType version record. Different releases can carry other years.
  ['fonts/Inter-OFL.txt', 'rsms/inter/66647c0bbbe41a850d79d9c76fb13add3378940f/LICENSE.txt',
    '262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a',
    'inter-latin.woff2', '3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62'],
  ['fonts/Outfit-OFL.txt', 'google/fonts/29e94d990c84a54f83644e7c43f42dfc9e1a4ac7/ofl/outfit/OFL.txt',
    'c676351bf8576b9aba743cd5eaa8c0e7ee0d51f805d720447b4df4ddb6a2e416',
    'outfit-latin.woff2', '6c18d579fd87c3776be068b762cbc83fde3acb543d49eabd3ade842eb987e887'],
  ['fonts/PressStart2P-OFL.txt', 'google/fonts/dbd72d6ef9ebea750d33c02c7189633e972d6a40/ofl/pressstart2p/OFL.txt',
    '705960c3281a5765ecc0b59bd4ed7ca59eed165748076bc2fc3e8fdbfeb944b0',
    'press-start-2p-latin.ttf', '7b939b816f8ce185dd8c2c59e85fb05d3dcd5cde0c0b0de4a1651cb5af9c2c2b'],
  ['npm/discord-rpc.txt', 'discordjs/RPC/9e7de2a6d917591f10a66389e62e1dc053c04fec/LICENSE',
    '8da8a6da9b427205773d41ae92b47657c2f587edd91831b50f903db514685fd1'],
  ['npm/tr46.txt', 'jsdom/tr46/feff5a1db5fbae23242c15efa4e64f71c9750af0/LICENSE.md',
    '499d6d466d064e0460427967a344e2a32fcb86ea8c6cd1a285ec4f1fa03fba67'],
  ['other/discord-rpc-native.txt', 'discord/discord-rpc/aa79c70bf98c9ca96e445d5ea8db1da60e641f9b/LICENSE',
    '12054cc15e274c9a10966fd7d8740c12dbd679dec2468e370818d899f9a3a634'],
]
const extra = new Set(['node_modules/emoji-datasource', 'node_modules/tailwindcss', 'node_modules/vite'])
const fallback = new Set(['discord-rpc@4.0.1', 'tr46@0.0.3'])
const omitted = 'register-scheme@0.0.2'
// npm can omit the optional register-scheme dependency tree on a clean runner.
// Keep the exact original notices in the package even on those platforms.
const optionalNotices = new Map([
  ['bindings@1.5.0','85fde19744c84cfacb04aed732c0392ba221231b26090d3271d2ed865bfc0792'],
  ['file-uri-to-path@1.0.0','75070206e4ee2a749be52444cecc05101ca8d314c9d6d335ff914046cbf086a0'],
  ['node-addon-api@1.7.2','4fcf69bbecb999ec8fa0ece62bc8934b7cdd45061ac1a8b1939a09be64cd4352']
])
const files = new Map()
function include(file, contents) {
  assert(/^[\w./-]+$/.test(file) && !file.includes('..') && !path.isAbsolute(file))
  assert(!files.has(file) && contents.trim().length && !contents.includes('\uFFFD'), 'Invalid notice ' + file)
  files.set(file, contents)
}
async function originals(download) {
  const table = []
  for (const [file, origin, digest, font, fingerprint] of pinned) {
    const url = 'https://raw.githubusercontent.com/' + origin
    if (font) {
      assert.equal(hash(fs.readFileSync(path.join(root, 'public', 'fonts', font))), fingerprint, 'Check revision of ' + font)
    }
    let data
    if (download) {
      const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(20000)})
      assert(response.ok, url + ' HTTP ' + response.status)
      data = (await response.text()).replace(/\r\n/g, '\n')
    } else data = text(path.join(out, file))
    assert.equal(hash(data), digest, 'Check original ' + file)
    include(file, data)
    table.push('| ' + (font || file.split('/').pop()) + ' | [' + (font ? 'OFL 1.1' : 'MIT') + '](' + file + ') | [上游原件](' + url + ') |')
  }
  return table.join('\n')
}

function packages() {
  const list = []
  for (const [dir, item] of Object.entries(lock)) {
    if (!dir || (item.dev && !extra.has(dir))) continue
    assert(/^node_modules\/(?:[\w@.-]+\/)*[\w.-]+$/.test(dir) && !dir.includes('..'))
    const name = dir.split('node_modules/').pop()
    const id = name + '@' + item.version
    if (id === omitted) continue
    const filename = 'npm/' + name.replace(/^@/, '').replace('/', '-') + '.txt'
    if (item.optional && optionalNotices.has(id) && !fs.existsSync(path.join(root,dir))) {
      const original = text(path.join(out,filename))
      assert.equal(hash(original), optionalNotices.get(id), 'Check optional notice ' + id)
      include(filename, original)
    } else {
      const pkg = JSON.parse(read(dir + '/package.json'))
      assert.equal(pkg.name, name)
      assert.equal(pkg.version, item.version, 'Run npm ci for ' + id)
      assert(pkg.license && pkg.license === item.license, 'Check license ' + id)
      if (!fallback.has(id)) {
        const candidates = fs.readdirSync(path.join(root, dir)).filter(n => /^licen[cs]e(\.txt|\.md)?$/i.test(n))
        assert.equal(candidates.length, 1, 'Check original license ' + id)
        include(filename, read(dir + '/' + candidates[0]))
      } else assert(files.has(filename))
    }
    const kind = extra.has(dir) ? '构建与资源' : Object.hasOwn(lock[''].dependencies, name) ? '直接依赖' : '间接依赖'
    const license = name === 'lucide-react' ? 'ISC + Feather MIT' : item.license
    list.push('| ' + id + ' | ' + kind + ' | [' + license + '](' + filename + ') |')
  }
  return list.sort().join('\n')
}

const editionLicense = 'LicenseRef-YU-NonCommercial-1.1'
const attributionFiles = [
  ['LICENSE', 'LICENSE'],
  ['LICENSE-KatanOS', 'LICENSE-KatanOS'],
  ['NOTICE', 'NOTICE-KatanOS'],
  ['AUTHORS', 'AUTHORS-KatanOS.txt'],
  ['HOUSEKEEPER-CHANGES.txt', 'HOUSEKEEPER-CHANGES.txt'],
  ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
  ['docs/bank-rewards/Bank-Bonus-Tracker-LICENSE', 'LICENSE-Bank-Bonus-Tracker'],
  ['vendor/sql.js/LICENSE', 'LICENSE-sql-js.txt'],
  ['vendor/sql.js/AUTHORS', 'AUTHORS-sql-js.txt'],
  ['vendor/sql.js/LICENSE-types-sql.js.txt', 'LICENSE-types-sql.js.txt'],
]
function checkAttribution() {
  const manifest = require('../package.json')
  assert.equal(manifest.license, editionLicense)
  assert.equal(lock[''].license, editionLicense)
  assert(read('LICENSE').includes(editionLicense), 'Missing Housekeeper rules')
  for (const [src, dst] of attributionFiles) {
    assert(read(src).trim(), 'Empty ' + src)
    assert(manifest.build.extraFiles.some(f => f.from === src && f.to === dst), 'Missing distribution notice ' + dst)
  }
  // Match the upstream notices and the exact vendored declaration, ignoring line endings.
  const originals = {
    'LICENSE-KatanOS': '4a1147b6a6c34b8e77d7dfac4e48401e1a9384465f8845bae63ca7e7b5240efb',
    'NOTICE': 'cc95849981f6ebcd02631caef4a0088ba72a3507ed351dd3d860eb6ca4657c1d',
    'AUTHORS': '5cca4f0acda255f4ac43e82031aa79873ca381e2c3a1ada3b21e747e5564ca53',
    'vendor/sql.js/LICENSE': '60a3f6e4d7b29b4321359e683b36cf198d24f58e24582070f56e6fa89d5ee2be',
    'vendor/sql.js/AUTHORS': '2bb11c65286bd0f2919022e119671036ff8d85c6cd1522b6ebcc1362e67f2ce5',
    'vendor/sql.js/LICENSE-types-sql.js.txt': 'c2cfccb812fe482101a8f04597dfc5a9991a6b2748266c47ac91b6a5aae15383',
    'vendor/sql.js/sql-wasm.d.ts': 'eac73686325efdcedec47e6022d916fca7f886409160e0bf1a6f3ac74b67d30f',
  }
  for (const [file, digest] of Object.entries(originals)) assert.equal(hash(read(file)), digest, file)
}

function checkPackage(directory) {
  const asar = require('@electron/asar')
  const resources = path.basename(directory) === 'Resources' ? directory : path.join(directory, 'resources')
  const archive = path.resolve(resources, 'app.asar')
  const entries = asar.listPackage(archive).map(x => x.replace(/\\/g, '/'))
  const excluded = entries.filter(name => /\/node_modules\/(?:register-scheme(?:\/|$)|discord-rpc\/browser\.js$)|\/emoji-sheet-32[^/]*\.webp$/.test(name))
  assert(!excluded.length, 'Check excluded material ' + excluded.slice(0,3).join(', '))
  const app = JSON.parse(asar.extractFile(archive,'package.json').toString('utf8'))
  if (app.housekeeperAppId) {
    assert.equal(app.housekeeperAppId, 'app.yu.housekeeper')
    assert.equal(app.name, 'yu-housekeeper')
    assert.equal(app.author, 'YU')
    assert(!app.housekeeperDiscordAppId)
  }
  assert.equal(app.license, editionLicense)
  for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    assert(fs.statSync(path.join(directory, name)).size > 0, 'Missing ' + name)
  }
  for (const [src,dst] of attributionFiles) {
    assert.equal(hash(fs.readFileSync(path.join(directory,dst))), hash(fs.readFileSync(path.join(root,src))), dst)
  }
  assert(!entries.some(name => /\/(?:finance-icons|subscription-icons|transaction-icons)(?:\/|$)|\/electron\/icon\.webp$|\/(?:app-bg|login-bg)-[^/]*\.webp$|\.mp3$/i.test(name)), 'Unapproved reference assets in distribution')
  for (const entry of entries) {
    if (!entry.startsWith('/node_modules/') || !entry.endsWith('/package.json')) continue
    const key = entry.slice(1, -'/package.json'.length)
    const pkg = JSON.parse(asar.extractFile(archive, path.normalize(entry.slice(1))).toString('utf8'))
    if (pkg.private && !pkg.version && /^node_modules\/chart\.js\/(auto|helpers)$/.test(key)) continue
    assert(lock[key] && !lock[key].dev && lock[key].version === pkg.version, 'Unexpected runtime ' + entry)
  }
  for (const [file, content] of files) assert.equal(hash(text(path.join(directory, 'licenses', file))), hash(content), file)
  for (const [,, ,font, fingerprint] of pinned) {
    if (font) assert.equal(hash(asar.extractFile(archive, path.join('dist', 'fonts', font))), fingerprint)
  }
}

async function main() {
  const [mode, directory, ...rest] = process.argv.slice(2)
  assert(!rest.length && (mode === '--check' || (!directory && (!mode || mode === '--fetch'))),
    'node scripts/collect-licenses.cjs [--fetch | --check [package-directory]]')
  checkAttribution()
  const inputs = await originals(mode === '--fetch')
  const software = packages()
  include('other/paodan-ledger-MIT.txt',read('docs/distribution-licenses/other/paodan-ledger-MIT.txt'))
  include('INDEX.md', [
    '# Housekeeper 随附许可与来源',
    '',
    '根目录 LICENSE 为 YU 原创部分的使用守则与许可。上游 KatanOS 仍适用 LICENSE-KatanOS。Windows 目录另附 Bank Bonus Tracker、sql.js、@types/sql.js、Electron 与 Chromium 声明。详细来源见 THIRD_PARTY_NOTICES.md。',
    '',
    '## 字体及上游补充原件',
    '',
    '| 字体文件或许可文件 | 本地原文 | 核对来源 |',
    '| --- | --- | --- |',
    inputs,
    '',
    '三款字体均保留其上游版权和 OFL 1.1 许可。Inter 采用字体内标出的 4.001 版本提交。',
    '',
    'discord-rpc 4.0.1 和 tr46 0.0.3 的 npm 包声明 MIT，发行包中没有单列许可文件。这里附上各项目后来补入的 MIT 原文。',
    '',
    '锁文件中的可选依赖 register-scheme 0.0.2 声明 MIT，未找到单独的授权原件。此组件不纳入分发。其文档引用的 Discord 原生库许可单独列出，不能代替包装组件自己的版权说明。',
    '',
    '## 图标与表情数据',
    '',
    '银行卡图案及标识仅用于辨认产品，权利归原权利人。来源和横版适配见 assets/cards/catalog.json。随附 YU 提供的 Ko-fi 赞助二维码，标识权利归原权利人。界面图标使用 Lucide，表情按系统字形显示，emoji-datasource 的 MIT 声明只涵盖所用数据。原创图案与音效使用本地代码生成。',
    '',
    '跑单账本（paodan-ledger 1.0.1）源包声明作者为跑单账本、许可为 MIT。分发时另附[原包声明及 MIT 标准许可条款](other/paodan-ledger-MIT.txt)。',
    '',
    '## 运行库及构建资源',
    '',
    '以下文本取自锁定版本的依赖包或上文注明的项目原件。Vite 的完整许可文件也包含它在构建时使用的库，不代表这些库全部在应用中运行。',
    '',
    '| 名称与版本 | 用途 | 许可原文 |',
    '| --- | --- | --- |',
    software, '',
  ].join('\n'))

  for (const [file, contents] of files) {
    const target = path.join(out, file)
    if (mode === '--check') {
      assert.equal(hash(text(target)), hash(contents), file)
    } else if (!fs.existsSync(target) || text(target) !== contents) {
      fs.mkdirSync(path.dirname(target), {recursive:true})
      fs.writeFileSync(target, contents)
    }
  }
  if (directory) checkPackage(directory)
  console.log((mode === '--check' ? 'Verified ' : 'Prepared ') + files.size + ' license files' +
    (directory ? ' including packaged copies.' : '.'))
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })

