// Compile the packaged Windows helper offline. Never run a compiler on the user's machine.
const path = require('node:path');
const {execFileSync} = require('node:child_process');

function buildAssistantSpeech(appOutDir) {
  const framework = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const output = path.join(appOutDir, 'resources', 'Housekeeper.Speech.exe');
  execFileSync(path.join(framework, 'csc.exe'), [
    '/nologo', '/noconfig', '/target:exe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/reference:System.dll', '/reference:' + path.join(framework, 'WPF', 'System.Speech.dll'),
    '/out:' + output, path.join(__dirname, 'assistant-speech.cs'),
  ], {windowsHide: true, timeout: 30000, stdio: 'inherit'});
  return output;
}
module.exports = {buildAssistantSpeech};
