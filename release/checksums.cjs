'use strict';
const fs=require('node:fs'), crypto=require('node:crypto'), path=require('node:path');
const input=process.argv[2],data=fs.readFileSync(path.join(input,'SHA256SUMS.txt'));
const signature=crypto.sign(null,data,process.env.HK_UPDATE_PRIVATE_KEY);
const key=fs.readFileSync(path.join(__dirname,'../desktop/electron/updates/public.pem'));
if (!crypto.verify(null,data,key,signature)) throw Error('Unexpected checksum signer');
fs.writeFileSync(path.join(input,'SHA256SUMS.txt.sig'),signature,{flag:'wx'});
