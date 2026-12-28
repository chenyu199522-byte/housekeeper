'use strict';
// The launcher only reads this catalog. A FULL SQLite commit changes the
// selector in one operation. A hot journal restores it after interrupted work.
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
function ordinary(p,dir){
  const st=fs.lstatSync(p);
  if(!(dir?st.isDirectory():st.isFile()&&st.nlink===1)||st.isSymbolicLink()||
     (process.getuid && (st.uid!==process.getuid() || (st.mode&0o022))))
    throw Error('Use a private, writable Luna installation.');
  return p;
}
function privateDir(p){
  if(!fs.existsSync(p))fs.mkdirSync(p,{mode:0o700});
  return ordinary(p,true);
}
function slots(base){return path.join(base,'.luna-updates');}
function resolveSlot(base,id){
  if(id==='base')return base;
  if(typeof id!=='string'||!/^release-[a-f0-9-]{36}$/.test(id))throw Error('Invalid Luna release selector.');
  return ordinary(path.join(slots(base),id),true);
}
function open(base,write){
  const folder=write?privateDir(slots(base)):ordinary(slots(base),true);
  const file=path.join(folder,'catalog.sqlite');
  for(const ext of ['','-journal','-shm','-wal'])if(fs.existsSync(file+ext))ordinary(file+ext,false);
  const db=new DatabaseSync(file,{allowExtension:false});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL;');
    // First-run creation is also crash-safe. A missing row means the base.
    db.exec('CREATE TABLE IF NOT EXISTS activation (id INTEGER PRIMARY KEY CHECK(id=1), current TEXT NOT NULL, previous TEXT) STRICT;');
    if(write)db.exec('BEGIN IMMEDIATE;');
    return db;
  }catch(error){db.close();throw error;}
}
function read(db){
  return db.prepare('SELECT current,previous FROM activation WHERE id=1').get()||{current:'base',previous:null};
}
function selected(base){
  const db=open(base,false);
  try{return resolveSlot(base,read(db).current);}finally{db.close();}
}
module.exports={privateDir,slots,resolveSlot,open,read,selected};
