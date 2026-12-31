'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),asar=require('@electron/asar');
const base=path.resolve(process.argv[2]);
const file=path.join(base,'resources/app.asar');
const entries=asar.listPackage(file).map(s=>s.slice(1).replaceAll('\\','/'));
const cleanFiles=['electron/housekeeper.webp','assets/yu/home.svg','assets/yu/horizon.webp','assets/yu/stars.webp','assets/sponsor/ko-fi.webp'];
const allowed=cleanFiles.map(p=>fs.readFileSync(p));
const cardFiles=new Map(Object.values(require('../assets/cards/catalog.json')).map(({file,sha256})=>['dist/assets/cards/'+file,sha256]));
const paths=fs.readdirSync(base,{recursive:true}).map(k=>k.replaceAll('\\','/'));
const image=/\.(?:png|jpe?g|webp|svg|ico|bmp|gif|avif)$/i;
for(const p of [...entries,...paths])assert(!/(?:\.hkassets$|(?:^|\/)artwork-packs(?:\/|$))/i.test(p),'External artwork in public distribution: '+p);
for(const p of paths.filter(k=>image.test(k))){
  assert.equal(p,'resources/housekeeper.ico');
  assert(fs.readFileSync(path.join(base,p)).equals(fs.readFileSync('build-resources/yu/icon.ico')));
}
for(const p of entries){
  if(!image.test(p)&&!/^dist\/.*\.(?:js|css|html)$/.test(p))continue;
  const raw=asar.extractFile(file,path.normalize(p));
  if(cardFiles.has(p)){
    assert.equal(require('node:crypto').createHash('sha256').update(raw).digest('hex'),cardFiles.get(p),p);
    cardFiles.delete(p);
  } else if(image.test(p))assert(allowed.some(bytes=>bytes.equals(raw)), 'Unapproved artwork file: '+p);
  else {
    const src=raw.toString('utf8');
    assert(!/data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]{128}/i.test(src),'Embedded bitmap in '+p);
    assert(!src.includes('"format":"housekeeper.assets","schemaVersion":1,"id":'),'Embedded asset pack: '+p);
  }
}
for(const p of ['electron/artwork/ipc.cjs','electron/artwork/format.cjs','electron/artwork/library.cjs','electron/speech/windows.cjs','electron/speech/index.cjs'])assert(entries.includes(p),p);
assert.equal(cardFiles.size,0,'Missing issuer card artwork');
console.log('Verified card catalog, artwork distribution and runtime modules.');

