import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { automationEngine } from './services/automationEngine';

// Initialize the Smart Automation Engine
automationEngine.init();

// Benign & third-party browser extension error suppression
const suppressBenign = (e: any) => {
  const errStr = [
    e?.message,
    e?.filename,
    e?.error?.message,
    e?.error?.stack,
    e?.reason?.message,
    e?.reason?.stack,
    e?.reason,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const suppress = [
    'the user aborted a request',
    'failed to fetch',
    'load failed',
    'signal is aborted without reason',
    'aborterror',
    'domexception',
    'chrome-extension://',
    'frame_ant',
    'cannot set property fetch of #<window>',
  ].some(s => errStr.includes(s));
  if (suppress) {
    if (e?.preventDefault) e.preventDefault();
    if (e?.stopImmediatePropagation) e.stopImmediatePropagation();
  }
  return suppress;
};

window.addEventListener('unhandledrejection', suppressBenign, true);
window.addEventListener('error', suppressBenign, true);

createRoot(document.getElementById('root')!).render(
  <App />
);
