'use strict';
// Package from a clean checkout. Never touch a user's loaded extension.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {version} = require('./version.cjs');
const app = version(require('../desktop/package.json').version);
const src = path.resolve(__dirname,'../extension');
const dest = path.resolve(process.argv[2]);
fs.mkdirSync(dest);
for(const name of fs.readdirSync(src)) {
  if(name==='tests') continue;
  assert(/^(?:banks|icons|LICENSE|[\w-]+\.(?:css|html|json|md|mjs))$/.test(name));
  fs.cpSync(path.join(src,name),path.join(dest,name),{recursive:true,filter:entry=>!fs.lstatSync(entry).isSymbolicLink()});
}
const file = path.join(dest,'manifest.json');
const manifest = JSON.parse(fs.readFileSync(file));
assert.equal(manifest.manifest_version,3);
assert.equal(manifest.update_url,undefined);
const original = manifest.version;
// Existing extension 1.2.8 sorts above desktop 1.0.x. Start a new numeric epoch.
assert.equal(original.split('.')[0],'1','Revisit store version mapping before changing epoch');
manifest.version = '2.'+app;
manifest.version_name = manifest.version+' (Housekeeper '+app+')';
fs.writeFileSync(file,JSON.stringify(manifest,null,2)+'\n');
const readme=path.join(dest,'README.md');
fs.writeFileSync(readme,fs.readFileSync(readme,'utf8').replace('# Card Offers '+original,'# Card Offers '+manifest.version).replace('确认版本为 '+original,'确认版本为 '+manifest.version));
console.log('Card Offers',manifest.version,'for Housekeeper',app);
