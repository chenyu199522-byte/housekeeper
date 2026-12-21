// Legacy session key retained only for old backup/storage compatibility.
// No session or credential is checked when the application starts.
export const LOGIN_SESSION_KEY = 'housekeeper_login_session_v1';
export const clearedLoginSession = (): [string, string] => [LOGIN_SESSION_KEY, 'null'];
