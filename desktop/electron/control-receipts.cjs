const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

// The UUID remains occupied even if the original acknowledgement became
// unreadable. Never follow a link, parse an unrelated receipt or replay a write.
async function receiptExists(file) {
  try { await fs.lstat(file); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function archiveDuplicate(folders, id) {
  const name = id+'.json';
  if (!await receiptExists(path.join(folders.responses,name))) return false;
  // Keep the original archived request intact too, including legacy UUID names.
  await fs.rename(path.join(folders.processing,name),path.join(folders.processed,id+'-'+crypto.randomUUID()+'.json'));
  return true;
}

module.exports = {receiptExists, archiveDuplicate};
