/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
const messages = {
    zh: '正在启动…',
    it: 'Avvio in corso…',
    en: 'Starting…',
    de: 'Wird gestartet…',
    fr: 'Démarrage…',
    es: 'Iniciando…',
};
const query = new URLSearchParams(window.location.search);
const lang = query.get('lang');
if (Object.hasOwn(messages, lang)) {
    document.documentElement.lang = lang;
    document.getElementById('loadingText').textContent = messages[lang];
}
const version = query.get('version');
if (version) document.getElementById('appVersion').textContent = 'v' + version;
