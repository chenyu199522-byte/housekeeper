// Opt-in registration only. No project/user profile is loaded, and no command is delivered.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {packagedAssistant} = require('./assistant-paths.cjs');

async function install(assistant, home, codexHome) {
  if (!path.isAbsolute(home) || (codexHome && !path.isAbsolute(codexHome)))
    throw new Error('用户目录和 CODEX_HOME 应使用绝对路径。');
  const name='housekeeper-records';
  const {cli, executable}=packagedAssistant(assistant);
  const source=path.join(assistant, name);
  const agents=path.join(home,'.agents','skills');
  const codex=path.join(codexHome || path.join(home,'.codex'),'skills');
  const target=path.join(codexHome ? codex : agents, name);
  const files=['bank-classification.md','SKILL.md'];
  for(const file of [cli,executable,...files.map(n=>path.join(source,n))]){
    if(!(await fs.lstat(file)).isFile()) throw new Error('接入文件不完整。请先完整解压程序。');
  }
  // Do not shadow an older skill in a second discovery directory.
  for (const dir of [agents,codex]) {
    const existing=path.join(dir,name);
    try {
      await fs.lstat(existing);
      throw new Error('已有同名技能，未写入。Existing skill preserved: '+existing);
    } catch(error) { if(error.code!=='ENOENT')throw error; }
  }
  await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.mkdir(target);
  const created=[];
  try {
    const pointer=path.join(target,'housekeeper-path.txt');
    await fs.writeFile(pointer,cli+'\n',{encoding:'utf8',flag:'wx'});
    created.push(pointer);
    // SKILL.md is made visible only after both supporting files are present.
    for(const name of files) {
      const to=path.join(target,name);
      await fs.copyFile(path.join(source,name),to,require('node:fs').constants.COPYFILE_EXCL);
      created.push(to);
    }
  } catch(error) {
    for(const file of created) await fs.unlink(file).catch(()=>{});
    await fs.rmdir(target).catch(()=>{});
    throw error;
  }
  return target;
}
if(require.main===module) {
  const args=process.argv.slice(2);
  if(args.length>1 || args.length===1 && args[0]!=='--quiet'){
    console.error(process.platform==='darwin' ? 'Usage: node install-housekeeper-skill.cjs [--quiet]' : 'Usage: install-skill.cmd [--quiet]');
    process.exitCode=1;
  }else install(path.resolve(__dirname,'..'),os.homedir(),process.env.CODEX_HOME)
    .then(target=>console.log('Installed Housekeeper skill. Start a new Codex session.\n'+target))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={install};
