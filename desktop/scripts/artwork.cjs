'use strict';
// Standalone pack maker. No Electron install, network, profile or app checkout required at runtime.
const fs=require('node:fs'),path=require('node:path');
const {parsePack,FORMAT}=require('../electron/artwork/format.cjs');
const slots=require('../docs/artwork/v1-slots.json');
const [operation,input,output]=process.argv.slice(2);
function build(folder,target){
  if(!folder || !target || !target.toLowerCase().endsWith('.hkassets'))throw Error('请提供素材目录及输出文件名 .hkassets。');
  const spec=JSON.parse(fs.readFileSync(path.join(folder,'pack.json'),'utf8').replace(/^\uFEFF/,''));
  const assets={};
  let sum=0;
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
    const ext=path.extname(entry.name),mime=({'.png':'png','.webp':'webp','.jpg':'jpeg','.jpeg':'jpeg'})[ext.toLowerCase()];
    if(!mime)continue;
    const key=path.basename(entry.name,ext);
    if(!entry.isFile()||!Object.hasOwn(slots,key))throw Error('未知图案标识，请对照 v1-slots.json 检查图片文件名。');
    if(assets[key])throw Error('同一个位置只能放一张图。');
    const file=path.join(folder,entry.name);
    const size=fs.statSync(file).size;
    sum+=size;
    if(size>2097152||sum>25165824)throw Error('素材文件过大。');
    assets[key]='data:image/'+mime+';base64,'+fs.readFileSync(file).toString('base64');
  }
  const {id,name,version}=spec;
  const pack=parsePack(JSON.stringify({format:FORMAT,schemaVersion:1,id,name,version,assets}));
  fs.writeFileSync(target,pack.body,{flag:'wx'});
  return pack.info;
}
try{
  if(operation==='list')console.log(JSON.stringify(slots,null,2));
  else if(operation==='make')console.log(build(input,output));
  else if(operation==='check' && input)console.log(parsePack(fs.readFileSync(input)).info);
  else throw Error('用法：node scripts/artwork.cjs list | make 目录 输出.hkassets | check 文件.hkassets');
}catch(error){console.error(error.code==='EEXIST'?'目标文件已存在，请换一个文件名。':error.message);process.exitCode=1}

