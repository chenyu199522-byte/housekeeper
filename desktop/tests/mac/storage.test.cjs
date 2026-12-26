'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { storagePaths } = require('../../electron/storage-paths.cjs');
const { packagedAssistant } = require('../../scripts/assistant-paths.cjs');
const { install } = require('../../scripts/install-housekeeper-skill.cjs');

test('macOS uses a single per-user profile when moved, renamed or launched from a DMG', () => {
  const env = { HOME:'/Users/小明 Lee', LOCALAPPDATA:'/unrelated', USERPROFILE:'/other' };
  const serviceRoot = '/Users/小明 Lee/Library/Application Support/Housekeeper';
  const expected = { serviceRoot, dataRoot: serviceRoot+'/data', isolated:false, legacy:false };
  for (const location of ['/Volumes/Housekeeper', '/Applications', '/Users/小明 Lee/Applications']) {
    assert.deepEqual(storagePaths(location+'/My Copy.app/Contents/MacOS/Housekeeper',env,'darwin'),expected);
  }
  assert.throws(() => storagePaths('/app',{HOME:'relative'},'darwin'));
});

test('isolated macOS data and control files stay under the explicit absolute path', () => {
  const env = { HOME:'/Users/another', KATANOS_DATA_DIR:'/tmp/fixture/../isolated' };
  assert.deepEqual(storagePaths('/app',env,'darwin'),{
    serviceRoot:'/tmp/isolated', dataRoot:'/tmp/isolated', isolated:true, legacy:false,
  });
  for (const dir of ['relative', 'C:\\somewhere']) {
    assert.throws(() => storagePaths('/app',{KATANOS_DATA_DIR:dir},'darwin'));
  }
});

test('packaged clients use the executable next to their own resources on each platform', () => {
  const contents = path.join('custom path','Renamed.app','Contents');
  const assistant = path.join(contents,'Resources','assistant');
  assert.deepEqual(packagedAssistant(assistant,'darwin'), {
    executable:path.join(contents,'MacOS','Housekeeper'),
    cli:path.join(assistant,'scripts','housekeeper.cjs'),
  });
  assert.deepEqual(packagedAssistant(path.join('app','assistant'),'win32'), {
    executable:path.join('app','Housekeeper.exe'),
    cli:path.join('app','assistant','housekeeper.cmd'),
  });
  const local = path.join(os.tmpdir(),'Local');
  assert.equal(storagePaths('Housekeeper.exe',{LOCALAPPDATA:local},'win32').dataRoot,
    path.join(local,'Housekeeper','data'));
});

test('packaged assistant and bank control roots follow the GUI, including isolated profiles', async t => {
  // Node resolves the loaded CLI through /private/var on macOS, even when
  // tmpdir() uses the system /var symlink. Compare the same canonical path.
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hk bundled ')));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const assistant = path.join(root,'Test.app','Contents','Resources','assistant');
  for (const file of ['scripts/assistant-paths.cjs','electron/storage-paths.cjs']) {
    await fs.mkdir(path.dirname(path.join(assistant,file)),{recursive:true});
    await fs.copyFile(path.resolve(__dirname,'../..',file),path.join(assistant,file));
  }
  const saved = process.env;
  process.env = {...saved, HOME:root, LOCALAPPDATA:root};
  delete process.env.KATANOS_DATA_DIR;
  t.after(() => { process.env=saved; });
  const client = require(path.join(assistant,'scripts','assistant-paths.cjs'));
  assert.equal(client.executable,packagedAssistant(assistant).executable);
  for (const isolated of [false,true]) {
    if (isolated) process.env.KATANOS_DATA_DIR=path.join(root,'isolated');
    const gui = storagePaths(client.executable);
    for (const name of ['assistant-entry','bank-import']) {
      const control = client.requestRoot(name,undefined,true);
      assert.equal(control,path.join(gui.serviceRoot,name));
      assert.throws(() => client.requestRoot(name,path.join(root,'other'),true),/--root/);
      assert.equal(await client.requestDirectory(control),path.join(control,'control','requests'));
      assert((await client.offlineLockDirectories(control)).has(gui.dataRoot));
    }
  }
  assert.deepEqual((await fs.readdir(assistant)).sort(),['electron','scripts']);
});

test('skill installation writes a plain path in the selected home and preserves existing skills', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'hk profile '));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const app = path.join(root,'Local Copy.app','Contents');
  const assistant = path.join(app,'Resources','assistant');
  const home = path.join(root,'home');
  const { executable,cli } = packagedAssistant(assistant);
  const docs = path.join(assistant,'housekeeper-records');
  for (const file of [executable,cli,path.join(docs,'SKILL.md'),path.join(docs,'bank-classification.md')]) {
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,'fixture');
  }
  const target = await install(assistant,home);
  assert.equal(target,path.join(home,'.agents','skills','housekeeper-records'));
  assert.equal(await fs.readFile(path.join(target,'housekeeper-path.txt'),'utf8'),cli+'\n');
  await assert.rejects(install(assistant,home,path.join(home,'custom')),/Existing skill preserved/);
  await fs.unlink(executable);
  await assert.rejects(install(assistant,path.join(root,'second home')),{code:'ENOENT'});
});
