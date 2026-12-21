/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/tailwind.css';
import './styles/material-themes.css';
import App from './App';
import {ProtectionGate} from './components/Protection';
import './styles/apple-system.css';
import './styles/workspace.css';
import './styles/display-density.css';
import './styles/fleece.css';
import './styles/fleece-finance-work.css';
import './styles/adaptive-controls.css';

// The main process already records console severity. Never forward arbitrary
// console arguments, user text, filenames or rejection values over IPC.
function report(type:string, location?:{lineno:number;colno:number}) {
  try { void window.katanos?.logError?.({type,...location}).catch(()=>{}); }
  catch { /* Error reporting cannot cause another error. */ }
}
window.addEventListener('error', ({lineno,colno}) => report('error',{lineno,colno}));
window.addEventListener('unhandledrejection', () => report('unhandledrejection'));

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const finish = window.katanos?.classicResult;
if (finish) {
  void import('./services/storage').then(service => service.restoreClassicStorage())
    .then(() => finish(true), () => finish(false));
} else {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <ProtectionGate><App /></ProtectionGate>
    </React.StrictMode>
  );
}
