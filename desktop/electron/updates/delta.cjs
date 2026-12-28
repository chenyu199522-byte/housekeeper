'use strict';
// Content-defined chunks re-synchronize after insertions in a ZIP. A patch
// references offsets in one exact, previously verified distribution archive.
// Never patch installed executables, profiles or an in-use database.
const fs=require('node:fs');
const crypto=require('node:crypto');
const magic=Buffer.from('HKP1');
const gear=Array.from({length:256},(_,i)=>crypto.createHash('sha256').update(String(i)).digest().readUInt32LE());
function* chunks(bytes){
  let start=0,h=0;
  for(let i=0;i<bytes.length;i++){
    h=((h<<1)+gear[bytes[i]])>>>0;
    if((i-start>=4095&&!(h&16383))||i-start>=65535||i+1===bytes.length){
      const size=i-start+1;
      yield {start,size,id:crypto.createHash('sha256').update(bytes.subarray(start,i+1)).digest('hex')};
      start=i+1;h=0;
    }
  }
}
function makePatch(old,next){
  const index=new Map();
  for(const x of chunks(old))index.set(x.id,x.start);
  const parts=[magic];
  for(const x of chunks(next)){
    const header=Buffer.alloc(8),offset=index.get(x.id);
    header.writeUInt32LE(offset??0xffffffff);header.writeUInt32LE(x.size,4);
    parts.push(header);
    if(offset===undefined)parts.push(next.subarray(x.start,x.start+x.size));
  }
  return Buffer.concat(parts);
}
function applyPatch(base,patch,out,expected){
  const old=fs.openSync(base,'r');
  let dest;
  try{
    const size=fs.fstatSync(old).size;
    dest=fs.openSync(out,'wx',0o600);
    const buffer=Buffer.alloc(65536);
    if(!patch.subarray(0,4).equals(magic))throw Error('patch');
    let written=0;
    for(let i=4;i<patch.length;){
      const off=patch.readUInt32LE(i),len=patch.readUInt32LE(i+4);i+=8;
      if(!len||len>buffer.length||written+len>expected)throw Error('patch');
      if(off===0xffffffff){
        if(i+len>patch.length)throw Error('patch');
        patch.copy(buffer,0,i,i+len);i+=len;
      }else if(off+len>size||fs.readSync(old,buffer,0,len,off)!==len)throw Error('patch');
      if(fs.writeSync(dest,buffer,0,len)!==len)throw Error('storage');
      written+=len;
    }
    if(written!==expected)throw Error('patch');
    fs.fsyncSync(dest);
  }finally{fs.closeSync(old);if(dest!==undefined)fs.closeSync(dest);}
}
module.exports={makePatch,applyPatch};
