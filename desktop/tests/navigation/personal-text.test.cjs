'use strict';
// Run after a Vite build. The production JSX runtime translates labels at render time.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {_electron} = require('playwright');

test('English labels preserve the Chinese text entered in each personal module', async t => {
  const root = path.resolve(__dirname,'../..');
  const html = path.join(root,'dist/index.html');
  await fs.access(html);
  // Keep Chromium's Unix socket path below macOS sun_path limits.
  const mac = process.platform === 'darwin';
  const tmp = await fs.realpath(mac ? '/private/tmp' : os.tmpdir());
  const work = await fs.mkdtemp(path.join(tmp,'hk-language-'));
  const data = path.join(work,'data');
  const env = {KATANOS_DATA_DIR:data, VITE_DEV_SERVER_URL:pathToFileURL(html).href,
    HOME:work, USERPROFILE:work, APPDATA:work, LOCALAPPDATA:work, TEMP:work, TMP:work, TMPDIR:work+path.sep};
  for (const key of ['PATH','SystemRoot','SystemDrive','WINDIR','COMSPEC','PATHEXT','DISPLAY','XAUTHORITY','LANG','TZ']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  let app;
  t.after(async () => {
    await app?.close();
    assert.equal(await fs.realpath(work),work);
    assert.equal(path.dirname(work),tmp);
    assert(path.basename(work).startsWith('hk-language-'));
    await fs.rm(work,{recursive:true,force:true,maxRetries:5});
  });
  app = await _electron.launch({executablePath:require('electron'),cwd:work,env,args:[
    root,'--bank-import-background',...(mac ? ['--use-mock-keychain'] : []),'--mute-audio','--disable-background-networking',
    '--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server',
  ]});
  await app.context().route(/^https?:/i,route => route.abort());
  const page = await app.firstWindow();
  assert.equal(await app.evaluate(({app}) => app.getPath('userData')),data);
  await app.evaluate(({BrowserWindow}) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setBackgroundThrottling(false);
    win.setContentSize(1440,900);
  });
  page.setDefaultTimeout(8000);
  const first = selector => page.locator(selector).first();
  const main = first('#hk-main-content');
  const click = element => element.evaluate(el => el.click());
  const button = name => page.getByRole('button',{name,exact:true}).first();
  const visit = async route => {
    await click(first('[data-hk-route="'+route+'"]'));
    await first('[data-hk-module="'+route+'"]').waitFor();
  };
  const enter = async (input,text) => {await input.fill(text); await input.press('Enter');};
  const shown = text => main.getByText(text,{exact:true}).first().waitFor();
  const language = first('[data-hk-language-switch]');
  await language.waitFor({state:'attached'});
  if (await language.locator('[lang=en][data-current=true]').count()) await click(language);
  await language.locator('[lang=zh][data-current=true]').waitFor({state:'attached'});
  await visit('todo');
  await enter(main.locator('textarea').first(),'便签 1 会议');
  await shown('便签 1 会议');
  await click(button('清单'));
  await enter(main.locator('input:visible').first(),'清单 2 工作');
  await shown('清单 2 工作');
  await enter(main.locator('input:visible').last(),'条目 2 医疗');
  await shown('条目 2 医疗');
  await visit('journal');
  await click(button('新日记'));
  await first('.journal-editor').fill('日记 3 原文保留。');
  await click(first('button[title=保存]'));
  await shown('日记 3 原文保留。');
  await visit('habits');
  await click(button('新习惯'));
  await first('[role=dialog] input').fill('习惯 4 阅读');
  await click(first('[role=dialog] [type=submit]'));
  await shown('习惯 4 阅读');
  await visit('agenda');
  await click(button('新活动'));
  await first('[aria-labelledby=agenda-editor-title] input').fill('日程 5 会议');
  await click(button('保存日程'));
  await shown('日程 5 会议');
  await visit('bookshelf');
  await click(button('添加图书'));
  await first('[role=dialog] input').fill('书名 6 工作');
  await click(first('[role=dialog]').getByRole('button',{name:'待读',exact:true}));
  await click(button('加入书架'));
  await shown('书名 6 工作');
  await visit('archives');
  await click(button('添加档案'));
  await first('dialog input').fill('档案 7 医疗');
  await click(button('保存档案'));
  await shown('档案 7 医疗');
  await click(button('关闭档案'));

  await click(language);
  await language.locator('[lang=en][data-current=true]').waitFor({state:'attached'});
  await shown('Health');
  await shown('档案 7 医疗');
  await visit('todo');
  await click(button('Board'));
  await shown('便签 1 会议');
  await click(button('Checklists'));
  await shown('清单 2 工作');
  await shown('条目 2 医疗');
  await visit('journal');
  await shown('New Entry');
  assert.equal(await first('.journal-entry-preview').textContent(),'日记 3 原文保留。');
  for (const [route,label,text] of [
    ['habits','New Habit','习惯 4 阅读'],
    ['agenda','New Event','日程 5 会议'],
    ['bookshelf','Add Book','书名 6 工作'],
  ]) {
    await visit(route);
    await shown(label);
    await shown(text);
  }
});
