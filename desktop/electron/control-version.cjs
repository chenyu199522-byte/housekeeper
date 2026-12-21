// Shared by the installed, standalone CLI and both app control processors.
// Accept only the release forms we ship. Unknown prerelease tags fail closed.
function parseVersion(value) {
  if (typeof value !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-rc\.\d{1,5})?$/.test(value)) return;
  const [core, rc] = value.split('-rc.');
  const fields = core.split('.');
  if (rc !== undefined) fields.push(rc);
  if (fields.some(field => field.length > 1 && field[0] === '0')) return;
  const parts = fields.map(Number);
  if (rc === undefined) parts.push(Infinity); // stable follows every RC of the same release
  return parts;
}

function versionFailure(appVersion, minimum) {
  const required = parseVersion(minimum), current = parseVersion(appVersion);
  if (!required) return {code:'invalid_request',message:'最低应用版本格式无效'};
  if (!current) return {code:'version_unknown',message:'无法核验当前应用版本，请核查原回执。'};
  const index = required.findIndex((part,i) => part !== current[i]);
  if (index !== -1 && current[index] < required[index])
    return {code:'app_too_old',message:'当前 Housekeeper 版本低于请求所需最低版本'};
}

module.exports = {parseVersion, versionFailure};
