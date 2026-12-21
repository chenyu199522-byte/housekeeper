import type { ExtensionId, ModuleData, ModuleRecord, User } from '../types';
import type { ExtensionContract } from './modules';

// No page, React, database or IPC import belongs in this domain layer.
const contracts = new Map<ExtensionId, {contract:ExtensionContract; enabled:(user:User)=>boolean}>();

export function bindContract(id:ExtensionId, contract:ExtensionContract, enabled:(user:User)=>boolean) {
  if (contracts.has(id)) throw new Error('模块已注册。');
  contracts.set(id,{contract,enabled});
  return () => { contracts.delete(id); };
}

export function extension(id:string) {
  return contracts.get(id as ExtensionId)?.contract;
}

export function availableExtensions(user:User) {
  return Array.from(contracts.keys()).filter(id => contracts.get(id)!.enabled(user));
}

function validField(field:ExtensionContract['fields'][string], value:unknown) {
  switch (field.type) {
    case 'boolean': return typeof value === 'boolean';
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value) &&
      value >= (field.min ?? Number.MIN_SAFE_INTEGER) && value <= (field.max ?? Number.MAX_SAFE_INTEGER);
    case 'text': return typeof value === 'string' && value.length <= (field.maxLength ?? 4096) &&
      (!field.required || !!value.trim());
  }
}

export function recordSchema(id:string, action:string) {
  const contract = extension(id);
  if (!contract || (action !== 'create' && action !== 'update')) return;
  const fields = Object.entries(contract.fields);
  return {
    fields:Object.fromEntries(fields.map(([key,field]) => [key,(value:unknown) => validField(field,value)])),
    required:action === 'create' ? fields.filter(([,field]) => field.required).map(([name]) => name) : [],
  };
}

function checked(contract:ExtensionContract, record:ModuleRecord) {
  if (!record || typeof record.id !== 'string' || !/^[\w:.-]{1,180}$/.test(record.id))
    throw new Error('模块记录编号无效。');
  for (const key of Object.keys(record)) {
    if (key !== 'id' && !Object.hasOwn(contract.fields,key)) throw new Error('模块记录包含未知字段。');
  }
  for (const [key,field] of Object.entries(contract.fields)) {
    if ((!Object.hasOwn(record,key) && field.required) ||
        (Object.hasOwn(record,key) && !validField(field,record[key]))) throw new Error('模块字段无效：' + key);
  }
  contract.validate?.(Object.freeze({...record}));
  return record;
}

// Reads never persist migrations. Only a validated, previewed write promotes the version.
function readVersion(data:ModuleData, id:ExtensionId, contract:ExtensionContract) {
  const bucket = data[id];
  if (bucket === undefined) return [];
  if (!bucket || !Number.isSafeInteger(bucket.version) || bucket.version < 1 ||
      bucket.version > contract.version || !Array.isArray(bucket.records)) throw new Error('模块数据版本或格式无效。');
  const seen = new Set<string>();
  return bucket.records.map(row => {
    let next = {...row};
    for (let version = bucket.version; version < contract.version; version++) {
      if (!contract.migrate) throw new Error('模块缺少升级步骤。');
      next = contract.migrate(next,version);
    }
    checked(contract,next);
    if (next.id !== row.id || seen.has(next.id)) throw new Error('模块记录编号重复或迁移后改变。');
    seen.add(next.id);
    return next;
  });
}

export function validateModuleData(data:ModuleData|undefined) {
  if (data === undefined) return;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('模块数据格式无效。');
  for (const id of Object.keys(data) as ExtensionId[]) {
    if (!/^ext-[a-z][a-z0-9-]{0,47}$/.test(id)) throw new Error('模块编号无效。');
    const contract = extension(id);
    if (contract) readVersion(data,id,contract);
    // An uninstalled module is carried through backups without interpreting its bytes.
  }
}

export function readModuleRecords(user:User, id:ExtensionId) {
  const contract = extension(id);
  if (!contract || !contracts.get(id)?.enabled(user)) throw new Error('模块未安装或已停用。');
  return readVersion(user.moduleData ?? {},id,contract);
}

export function editModuleRecord(user:User, module:ExtensionId, action:string, id:string, data:Record<string,unknown>) {
  const records = readModuleRecords(user,module);
  const before = records.find(row => row.id === id);
  if (action === 'create' ? !!before : action !== 'update' || !before) throw new Error('模块记录已存在或目标不存在。');
  const contract = extension(module)!;
  const after = checked(contract,{...before,...data,id} as ModuleRecord);
  if (before) records[records.indexOf(before)] = after;
  else records.push(after);
  return {before,after,bucket:{version:contract.version,records}};
}
