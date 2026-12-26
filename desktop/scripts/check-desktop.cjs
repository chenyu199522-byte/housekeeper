'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const pkg = require('../package.json');
const lock = require('../package-lock.json');
const {macConfig, image, root} = require('./build-mac.cjs');
const mac = macConfig();
assert.equal(pkg.version, lock.version);
assert.equal(pkg.version, lock.packages[''].version);
assert.equal(pkg.housekeeperAppId, pkg.build.appId);
assert.equal(mac.appId, pkg.build.appId);
assert.equal(mac.productName, pkg.build.productName);
assert.deepEqual(mac.files, pkg.build.files);
assert(path.basename(image).includes('-'+pkg.version+'-'));
const canonical = path.join(root,'../LICENSE');
const license = file => fs.readFileSync(file, 'utf8').replaceAll('\r','').trim();
if(fs.existsSync(canonical)) assert.equal(license(canonical),license(path.join(root,'LICENSE')));
for(const file of ['LICENSE','LICENSE-KatanOS','NOTICE','THIRD_PARTY_NOTICES.md']) {
  assert(fs.statSync(path.join(root,file)).isFile());
  for(const list of [pkg.build.extraFiles,mac.extraResources]) assert(list.some(item=>item.from===file), file);
}
for(const mapping of [...pkg.build.extraFiles,...mac.extraResources]) {
  assert(!mapping.from.startsWith('electron/'),'Do not exclude app modules from the archive: '+mapping.from);
}
console.log('PASS desktop version, application identity, shared sources and notices',pkg.version);
