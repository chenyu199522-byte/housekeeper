const quit = () => window.katanos.confirmClose('exit');
document.querySelector('button').addEventListener('click', quit);
window.katanos.onRequestClose(quit);
