import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            background: '#F6F4EF',
            color: '#102820',
            fontFamily: 'Inter, system-ui, sans-serif',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <h2 style={{ margin: 0 }}>Cargando Finca Cafetera...</h2>
          <p style={{ margin: 0, color: '#5C5549', fontSize: 14 }}>
            Hubo un pequeño problema al abrir. Pulsa el botón para recargar.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '10px 22px',
              borderRadius: 12,
              border: 'none',
              background: '#4C6444',
              color: '#FFFFFF',
              fontSize: 14,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Recargar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);

// Solicitar almacenamiento persistente en Android/iPhone para que el celular guarde los datos sin borrarlos
if (navigator.storage && typeof navigator.storage.persist === 'function') {
  navigator.storage.persist().catch(() => {});
}

// Registrar service worker SOLO en navegador web normal (no en Electron, Tauri ni APK Android)
const isNativeContainer =
  typeof window !== 'undefined' &&
  (/Electron/i.test(navigator.userAgent) ||
    Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__) ||
    Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()));

if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator && !isNativeContainer) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
