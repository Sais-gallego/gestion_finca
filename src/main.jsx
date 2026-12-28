import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Solicitar almacenamiento persistente en Android/iPhone para que el celular guarde los datos sin borrarlos
if (navigator.storage && typeof navigator.storage.persist === 'function') {
  navigator.storage.persist().catch(() => {});
}

if (
  import.meta.env.PROD &&
  window.isSecureContext &&
  'serviceWorker' in navigator &&
  !/Electron/i.test(navigator.userAgent)
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
