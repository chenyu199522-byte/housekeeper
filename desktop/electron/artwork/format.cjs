'use strict';
// This is the file contract. Do not couple its version to app.getVersion().
const {createHash} = require('node:crypto');
const MAX_BYTES=32*1024*1024;
const FORMAT='housekeeper.assets';
const isObject=x=>!!x && typeof x==='object' && !Array.isArray(x);
const validSlot=k=>/^[a-z][a-z0-9-]{0,23}\.[a-z0-9][a-z0-9_-]{0,63}$/.test(k);
const isKey=k=>typeof k==='string' && /^[a-f0-9]{64}$/.test(k);
class PackError extends Error {}
function check(ok,msg){if(!ok) throw new PackError(msg)}
function metadata(p){
  check(isObject(p) && typeof p.id==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(p.id),'素材包标识无效。');
  check(typeof p.name==='string' && p.name.trim()===p.name && p.name.length>0 && p.name.length<=48 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u.test(p.name),'素材包名称无效。');
  check(typeof p.version==='string' && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(p.version),'素材包版本需要三段数字。');
  return {id:p.id,name:p.name,version:p.version};
}
function dimensions(mime,b) {
  // Read dimensions before decoding. Only still raster images may reach the UI.
  if(mime==='png' && b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) &&
    b.length>=45 && b.readUInt32BE(8)===13 && b.toString('latin1',12,16)==='IHDR'){
    let pixels=false;
    for(let i=8;i+12<=b.length;){
      const name=b.toString('latin1',i+4,i+8), length=b.readUInt32BE(i);
      i+=length+12;
      if(name==='acTL'||name==='fdAT')break;
      if(name==='IDAT')pixels=true;
      if(name==='IEND' && pixels && i===b.length && length===0)return [b.readUInt32BE(16),b.readUInt32BE(20)];
    }
  }
  if(mime==='jpeg' && b.length>=12 && b.readUInt16BE(0)===0xffd8 && b.readUInt16BE(b.length-2)===0xffd9){
    for(let i=2;i+8<b.length && b[i]===255;){
      while(b[i]===255)i++;
      const marker=b[i++];
      if(i+7>b.length || marker===0xda)break;
      const length=b.readUInt16BE(i);
      if(length<2 || i+length>b.length)break;
      if([0xc0,0xc1,0xc2].includes(marker) && length>=8)return [b.readUInt16BE(i+5),b.readUInt16BE(i+3)];
      i+=length;
    }
  }
  if(mime==='webp' && b.length>=25 && b.toString('latin1',0,4)==='RIFF' &&
    b.toString('latin1',8,12)==='WEBP' && b.readUInt32LE(4)===b.length-8){
    let canvas,frame;
    for(let pos=12;pos+8<=b.length;){
      const tag=b.toString('latin1',pos,pos+4),n=b.readUInt32LE(pos+4),i=pos+8;
      if(i+n>b.length || tag==='ANIM' || tag==='ANMF')return;
      if(tag==='VP8X'){
        if(n!==10 || b[i]&2)return;
        canvas=[1+b.readUIntLE(i+4,3),1+b.readUIntLE(i+7,3)];
      }
      if(tag==='VP8 ' && n>=10)frame=[b.readUInt16LE(i+6)&16383,b.readUInt16LE(i+8)&16383];
      if(tag==='VP8L' && n>=5 && b[i]===47){
        const size=b.readUInt32LE(i+1);
        frame=[1+(size&16383),1+((size>>>14)&16383)];
      }
      pos=i+n+(n&1);
    }
    if(frame && (!canvas || String(canvas)===String(frame)))return frame;
  }
}
function parsePack(input) {
  const bytes=Buffer.isBuffer(input)?input:Buffer.from(input);
  check(bytes.length>0&&bytes.length<=MAX_BYTES,'请选择不超过 32 MB 的素材包。');
  let p;
  try{p=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
  catch{throw new PackError('文件损坏或格式无法识别。')}
  check(p?.format===FORMAT,'请选择 Housekeeper 素材包。');
  check(p.schemaVersion===1,'此素材包使用不支持的格式版本，原有素材已保留。');
  check(Object.keys(p).every(k=>['format','schemaVersion','id','name','version','assets'].includes(k)),'文件包含不支持的字段。');
  const meta=metadata(p);
  check(isObject(p.assets),'缺少素材列表。');
  const keys=Object.keys(p.assets).sort();
  check(keys.length>0 && keys.length<=256,'每个包需含 1 至 256 张图片。');
  const assets={};let area=0;
  for(const key of keys){
    const url=p.assets[key];
    check(validSlot(key) && typeof url==='string' && url.length<2800000,'图片名称或大小无效。');
    const header=/^data:image\/(png|jpeg|webp);base64,/.exec(url);
    check(header && (key!=='app.tray'||header[1]==='png'),'仅支持 PNG、JPEG、WebP 静态图片，托盘图标请用 PNG。');
    const payload=url.slice(header[0].length),b=Buffer.from(payload,'base64');
    check(b.length<=2097152 && b.toString('base64')===payload,'图片内容错误或超过 2 MB。');
    const dims=dimensions(header[1],b);
    check(dims && dims.every(n=>n>0 && n<=2048),'仅支持边长不超过 2048 像素的有效静态图片。');
    area+=dims[0]*dims[1];
    check(area<=32*1024*1024,'图片总像素过多，请缩小后再导入。');
    assets[key]=url;
  }
  const body=JSON.stringify({format:FORMAT,schemaVersion:1,...meta,assets});
  check(Buffer.byteLength(body)<=MAX_BYTES,'素材包超过 32 MB。');
  const key=createHash('sha256').update(body).digest('hex');
  return {info:{key,...meta,count:keys.length},assets,body};
}
module.exports={PackError,parsePack,metadata,isKey,check,MAX_BYTES,FORMAT,dimensions};

