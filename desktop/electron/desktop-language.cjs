const {readFileSync} = require('node:fs');
const path = require('node:path');

// Installation hint only. A saved user's language is applied separately by the renderer.
function readInstallerLanguage(isPackaged, resourcesPath) {
  if (isPackaged) {
    try {
      const value = readFileSync(path.join(resourcesPath, 'housekeeper-language.txt'), 'utf8');
      if (value.trim().toLowerCase() === 'en') return 'en';
    } catch { /* Local builds or older installations without the optional hint. */ }
  }
  return 'zh';
}

const translations = new Map([
  ['导出银行奖励 CSV', 'Export bank rewards as CSV'],
  ['CSV 表格', 'CSV file'],
  ['导出 Housekeeper 备份', 'Export Housekeeper backup'],
  ['选择 Housekeeper 备份导出文件夹', 'Choose where to export the Housekeeper backup'],
  ['选择 Housekeeper 备份导入文件夹', 'Select a Housekeeper backup folder to import'],
  ['选择备份文件夹', 'Select a backup folder'],
  ['选择跑单账本备份（仅读取）', 'Select a driver ledger backup (read-only)'],
  ['账本备份', 'Ledger backup'],
  ['导出 工作收入', 'Export work income'],
  ['添加活动截图', 'Add offer screenshots'],
  ['图片', 'Images'],
  ['导入素材包', 'Import artwork pack'],
  ['Housekeeper 素材包', 'Housekeeper artwork pack'],
]);

// Preserve both Electron overloads (with and without a parent window). Only
// translate app-owned copy, never user paths, typed names, or returned values.
function localizeDialogs(nativeDialog, getLanguage) {
  const create = method => (...args) => {
    const options = {...args.pop()};
    const english = getLanguage() === 'en';
    const translate = text => english ? translations.get(text) ?? text : text;
    if (english && options.title === '导出 工作收入' && /^工作收入-\d{4}-\d\d-\d\d\.\w+$/.test(options.defaultPath)) {
      options.defaultPath = options.defaultPath.replace('工作收入-', 'work-income-');
    }
    if (options.title) options.title = translate(options.title);
    if (options.filters) options.filters = options.filters.map(filter => ({...filter, name:translate(filter.name)}));
    if (!options.buttonLabel) {
      if (options.properties?.includes('openDirectory')) options.buttonLabel = english ? 'Select folder' : '选择文件夹';
      else if (method === 'showSaveDialog') options.buttonLabel = english ? 'Save' : '保存';
      else options.buttonLabel = english ? 'Open' : '打开';
    }
    return nativeDialog[method](...args, options);
  };
  return {showOpenDialog:create('showOpenDialog'), showSaveDialog:create('showSaveDialog')};
}

module.exports = {readInstallerLanguage, localizeDialogs};
