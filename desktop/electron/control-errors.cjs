const appVersionDefault = require('../package.json').version;
const {versionFailure} = require('./control-version.cjs');

function coded(code,message) { return Object.assign(new Error(message),{code}); }
function checkVersions(command,appVersion) {
  if(command.version!==1&&!(command.version===2&&command.minAppVersion!==undefined))throw coded('unsupported_protocol','Unsupported control protocol version');
  if(command.minAppVersion!==undefined) {
    const failure=versionFailure(appVersion,command.minAppVersion);
    if(failure)throw coded(failure.code,failure.message);
  }
}
// A disabled external interface must issue a final, data-free receipt, never
// leave the command in the queue to execute once the owner unlocks.
function externalPermitted(allowed, receivedAt) {
  if (allowed === undefined) return true;
  try { return allowed(receivedAt) === true; } catch { return false; }
}
function externalFailure(dispatched) {
  return dispatched
    ? coded('external_lock_changed','处理期间管家已锁定，未返回结果。请解锁并核对原记录，勿直接重复提交。')
    : coded('external_locked','管家已锁定，本次请求未执行。请解锁后重新发起。');
}
function errorCode(error) {
  const known=['invalid_request','expired_request','unsupported_protocol','unsupported_action','app_too_old','version_unknown','conflict','missing_evidence','profile_mismatch','unavailable','external_locked','external_lock_changed'];
  if(known.includes(error?.code))return error.code;
  if(error instanceof SyntaxError)return 'invalid_request';
  const msg=String(error?.message||error);
  if(/目标.*资料不一致|绑定其他资料|profile mismatch|个人资料.*已变化|个人资料不存在/i.test(msg))return 'profile_mismatch';
  if(/冲突|已变化|已改变|已变更|重新预览|重新试跑|不同内容|已被.*使用|不一致|不符|重复|已存在|已关联|already used|conflict/i.test(msg))return 'conflict';
  if(/缺少|缺失|未确认|证据不足|没有.*证据|需要.*证据|须.*证据|未提供|未绑定|待核[对实]|missing evidence|fingerprint required/i.test(msg))return 'missing_evidence';
  if(/格式|无效|不支持|invalid|Unknown option|unsupported/i.test(msg))return 'invalid_request';
  if(/尚未就绪|处理超时|处理尚无回执|尚未打开个人资料|窗口不可用|未连接|timed out|not ready/i.test(msg))return 'unavailable';
  return 'operation_failed';
}
module.exports={appVersionDefault,coded,checkVersions,errorCode,externalPermitted,externalFailure};
