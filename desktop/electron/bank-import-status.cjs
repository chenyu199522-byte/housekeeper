const path = require('node:path');

// Only invoked on an explicit status read. The 30 s inbox check does not walk
// history. Jobs are small. Read the large batch receipt only for the most
// recent completed attempt, and read rejected receipts which have no job.
async function bankFileHistory(folders, list, safeRead) {
  const jobs = await list(folders.jobs);
  const receipts = new Set(await list(folders.receipts));
  let latest, committed, incomplete = false;
  const read = async (folder, name) => {
    try {
      const entry = JSON.parse((await safeRead(path.join(folder,name))).toString('utf8'));
      if (entry?.fileDigest === name.slice(0,-5)) return entry;
    } catch { /* A corrupt receipt cannot prove a commit. */ }
    incomplete = true;
  };
  const consider = (entry, name, job) => {
    if (!entry) return;
    const {status} = entry;
    const at = status === 'rejected' ? entry.at : entry.lastAttemptAt || entry.at;
    if (!Number.isFinite(Date.parse(at)) || !['completed','needs_review','retryable','processing','rejected'].includes(status)) {
      incomplete = true;
      return;
    }
    if (!latest || Date.parse(at) >= Date.parse(latest.at)) {
      latest = {status, at};
      if (['retryable','rejected'].includes(status)) latest.errorCode = entry.errorCode || 'operation_failed';
    }
    if (['completed','needs_review'].includes(status) && (!committed || Date.parse(at)>Date.parse(committed.at))) {
      committed = {name, at, status, receipt: job ? undefined : entry};
    }
  };
  // No user names, provider fields or error payloads leave this projection.
  for (const name of jobs) {
    const job = await read(folders.jobs, name);
    if (job) receipts.delete(name);
    consider(job, name, true);
  }
  for (const name of receipts) consider(await read(folders.receipts,name),name,false);
  let lastCommit;
  if (committed) {
    const receipt = committed.receipt || await read(folders.receipts,committed.name);
    if (receipt?.status === committed.status && Number.isFinite(Date.parse(receipt.at))) {
      lastCommit = {at:receipt.at,status:receipt.status,fileDigest:receipt.fileDigest};
    } else incomplete = true;
  }
  return {lastAttempt:latest || null,lastCommit:lastCommit || null,historyIncomplete:incomplete};
}

module.exports = {bankFileHistory};
