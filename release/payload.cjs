'use strict';
// Confirm the exact trust anchors made it into the installer payload.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const asar=require('../desktop/node_modules/@electron/asar');
const file=process.argv[2],version=require('../desktop/package.json').version;
const pkg=JSON.parse(asar.extractFile(file,'package.json'));
assert.equal(pkg.version,version);
assert.equal(pkg.housekeeperAppId,'app.yu.housekeeper');
const {pem,signers}=require('./version.cjs').trust(process.env);
assert.equal(asar.extractFile(file,path.join('electron','updates','public.pem')).toString('utf8'),pem);
assert.deepEqual(JSON.parse(asar.extractFile(file,path.join('electron','updates','signers.json'))),signers);
for(const name of ['public.pem','signers.json','client.cjs']){
  const source=path.join('electron','updates',name);
  assert(fs.readFileSync(path.join(__dirname,'../desktop',source)).equals(asar.extractFile(file,source)),source);
}
console.log('Verified update trust anchors in',file);
