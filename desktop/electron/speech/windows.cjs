const {execFile} = require('node:child_process');
const options = {windowsHide:true, maxBuffer:16384, encoding:'utf8', shell:false};
const supported = ['zh-CN','en-US'];

/** @returns {import('./provider').SpeechProvider} */
function windowsSpeech(helper, run = execFile) {
  function languages() {
    if (!helper) return Promise.resolve([]);
    return new Promise(resolve => {
      run(helper,['--check'],{...options, timeout:6000},(error,output) => {
        const loaded = error ? [] : output.trim().split(/\s+/);
        resolve(supported.filter(locale => loaded.includes(locale)));
      });
    });
  }
  function start({language,onReady}) {
    if (!helper || !supported.includes(language)) throw Error('无法使用此语言。');
    let child, finish, ended = false, stopping = false;
    const result = new Promise(resolve => { finish = resolve; });
    child = run(helper,[],{...options,timeout:18000},(error,output) => {
      if (ended) return;
      ended = true;
      if (error) return finish({status:error.code === 3 ? 'empty' : 'unavailable'});
      const text = output.trim();
      finish(text ? {status:'recognized',text} : {status:'empty'});
    });
    child.stderr.once('data', data => {
      if (!ended && !stopping && String(data).trim() === 'READY') onReady();
    });
    child.stdin.on('error', () => {}); // A disconnected or timed out helper reports via the callback.
    child.stdin.write('listen ' + language + '\n');
    return {
      result,
      stop() {
        if (ended || stopping) return;
        stopping = true;
        child.stdin.end('stop\n');
      },
      cancel() {
        if (ended) return;
        ended = true;
        finish({status:'cancelled'});
        child.kill();
      },
    };
  }
  return {id:'windows-sapi',name:'Windows 本机语音',offline:true,languages,start};
}
module.exports = {windowsSpeech};
