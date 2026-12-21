const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const execute = promisify(execFile);

async function copyUploadFile(filePath) {
  if (process.platform !== 'win32') throw new Error('此系统请从已打开的文件夹拖入文件。');
  // FileDropList lets compatible desktop/browser upload fields accept Ctrl+V.
  // The path comes exclusively from a completed, registered local export.
  const literal = filePath.replace(/'/g, "''");
  const script = `$ErrorActionPreference='Stop'\nAdd-Type -AssemblyName System.Windows.Forms\n$uploadFiles=New-Object System.Collections.Specialized.StringCollection\n[void]$uploadFiles.Add('${literal}')\n[System.Windows.Forms.Clipboard]::SetFileDropList($uploadFiles)`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  try {
    await execute(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {windowsHide:true, timeout:15000});
  } catch { throw new Error('文件暂时无法复制，请从资源包文件夹直接拖入对话。'); }
}

function installAIPackageIPC({ipcMain,getWindow,outputRoot,appVersion,shell,clipboard}) {
  const generated = new Map();
  let exporting = false;
  const trusted = event => {
    const window = getWindow();
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('请求来源无效。');
  };
  ipcMain.handle('katanos:exportAIReading', async (event, payload) => {
    trusted(event);
    if (exporting) throw new Error('正在生成资源包，请稍候。');
    exporting = true;
    try {
      const {verifyBackup} = await import('./backup-format.mjs');
      await verifyBackup(payload);
      if (payload.scope !== 'user' || !payload.currentUser?.id) throw new Error('请选择当前个人资料后再导出。');
      const {writeAIPackage} = await import('./ai-package.mjs');
      const {ASSISTANT_ENTRY_PROTOCOL} = await import('./assistant-protocol.mjs');
      const result = await writeAIPackage(payload, outputRoot, {appVersion,assistantProtocol:ASSISTANT_ENTRY_PROTOCOL});
      generated.set(result.path,result);
      while (generated.size > 32) generated.delete(generated.keys().next().value);
      let folderOpened = true;
      try { shell.showItemInFolder(result.path); } catch { folderOpened = false; }
      return {...result,canceled:false,folderOpened};
    } finally { exporting = false; }
  });
  ipcMain.handle('katanos:aiPackageAction', async (event, packagePath, action) => {
    trusted(event);
    const result = generated.get(packagePath);
    if (!result) throw new Error('请重新导出最新资料。');
    if (action === 'copyPrompt') { clipboard.writeText(result.prompt); return true; }
    if (action === 'chatgpt') {
      clipboard.writeText(result.prompt);
      await shell.openExternal('https://chatgpt.com/');
      return true;
    }
    if (action === 'folder') {
      await fs.access(result.path); shell.showItemInFolder(result.path); return true;
    }
    if (action === 'copyFile' || action === 'copyReading') {
      const target = action === 'copyReading' ? result.readingPath : result.path;
      await fs.access(target); await copyUploadFile(target); return true;
    }
    throw new Error('未知的资源包操作。');
  });
}
module.exports = {installAIPackageIPC};
