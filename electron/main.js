const path = require('node:path');
const http = require('node:http');
const { app, BrowserWindow, dialog, Notification } = require('electron');
const { autoUpdater } = require('electron-updater');
const { createSecureDb } = require('../server/secure-db');
const { createExpressApp } = require('../server/app');
const { getLocalToday } = require('../server/security');
const { loadUpdateConfig } = require('../server/update-config');

app.setAppUserModelId('com.fincacafetera.gestion');

let mainWindow = null;
let server = null;
let manualCheckPending = false;
const PREFERRED_PORT = 3847;

function showSafeMessageBox(options) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return dialog.showMessageBox(mainWindow, options);
  }
  return dialog.showMessageBox(options);
}

function notifyUpcomingAbonos(db) {
  if (!Notification.isSupported()) return;
  const today = getLocalToday();
  const rows = db.all(
    `SELECT lote, proximo_abono
     FROM (
       SELECT a.lote, a.proximo_abono,
              ROW_NUMBER() OVER (
                PARTITION BY LOWER(TRIM(a.lote))
                ORDER BY a.fecha_abono DESC, a.id DESC
              ) AS rn
       FROM abonados a
     ) ranked
     WHERE rn = 1`
  );

  const alerts = [];
  for (const row of rows) {
    const diffMs = new Date(`${row.proximo_abono}T12:00:00`) - new Date(`${today}T12:00:00`);
    const days = Math.round(diffMs / (1000 * 60 * 60 * 24));
    if (days <= 7) {
      if (days < 0) alerts.push(`${row.lote}: vencido hace ${Math.abs(days)} d`);
      else if (days === 0) alerts.push(`${row.lote}: ¡toca abonar HOY!`);
      else alerts.push(`${row.lote}: falta(n) ${days} día(s)`);
    }
  }

  if (alerts.length > 0) {
    const notif = new Notification({
      title: 'Recordatorio de Abonado — Finca Cafetera',
      body: alerts.join(' | '),
      icon: path.join(__dirname, '..', 'build', 'icon.png'),
    });
    notif.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
    notif.show();
  }
}

function setupAutoUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  try {
    const cfg = loadUpdateConfig(path.join(__dirname, '..', 'config', 'update.enc'));
    if (cfg && cfg.owner && cfg.repo) {
      autoUpdater.setFeedURL({
        provider: cfg.provider || 'github',
        owner: cfg.owner,
        repo: cfg.repo,
        ...(cfg.token ? { token: cfg.token } : {}),
      });
    }
  } catch {
    // Fallback to default build publish config
  }

  autoUpdater.on('update-available', (info) => {
    if (manualCheckPending) {
      manualCheckPending = false;
      showSafeMessageBox({
        type: 'info',
        title: 'Actualización disponible',
        message: `Se encontró la versión ${info.version} de Finca Cafetera.`,
        detail: 'Se está descargando en segundo plano. Te avisaremos apenas esté lista para instalar.',
        buttons: ['Aceptar'],
      });
    }
  });

  autoUpdater.on('update-not-available', () => {
    if (manualCheckPending) {
      manualCheckPending = false;
      showSafeMessageBox({
        type: 'info',
        title: 'Sin actualizaciones',
        message: `Ya tienes la última versión (${app.getVersion()}).`,
        buttons: ['Aceptar'],
      });
    }
  });

  autoUpdater.on('update-downloaded', async (info) => {
    const choice = await showSafeMessageBox({
      type: 'question',
      title: 'Actualización lista',
      message: `La versión ${info.version} ya está lista para instalarse.`,
      detail: 'Todos tus datos de la finca se mantienen intactos. ¿Deseas reiniciar ahora para aplicar la actualización?',
      buttons: ['Reiniciar e instalar ahora', 'Más tarde'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response === 0) {
      autoUpdater.quitAndInstall(false, true);
    }
  });

  autoUpdater.on('error', (err) => {
    if (manualCheckPending) {
      manualCheckPending = false;
      const msg = String(err?.message || '');
      const noReleaseYet = /no published versions|404|cannot find latest/i.test(msg);
      if (noReleaseYet) {
        showSafeMessageBox({
          type: 'info',
          title: 'Estás al día',
          message: 'No hay actualizaciones nuevas por ahora.',
          detail: `Ya tienes la versión más reciente (${app.getVersion()}).`,
          buttons: ['Aceptar'],
        });
      } else {
        showSafeMessageBox({
          type: 'info',
          title: 'No se pudo revisar ahora',
          message: 'Revisa tu conexión a internet e intenta de nuevo más tarde.',
          buttons: ['Aceptar'],
        });
      }
    }
  });
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    if (manual) {
      showSafeMessageBox({
        type: 'info',
        title: 'Modo desarrollo',
        message: 'Las actualizaciones automáticas solo se ejecutan en el instalador .exe empaquetado.',
        buttons: ['Aceptar'],
      });
    }
    return { status: 'dev', message: 'Disponible solo en la app instalada (.exe).' };
  }
  manualCheckPending = manual;
  await autoUpdater.checkForUpdates();
  return { status: 'checking', message: 'Buscando actualizaciones...' };
}

function listenWithFallback(httpServer, preferredPort) {
  return new Promise((resolve, reject) => {
    const onErrorFirst = (err) => {
      if (err && err.code === 'EADDRINUSE') {
        httpServer.once('error', reject);
        httpServer.listen(0, '0.0.0.0', () => {
          httpServer.removeListener('error', reject);
          resolve(httpServer.address().port);
        });
      } else {
        reject(err);
      }
    };
    httpServer.once('error', onErrorFirst);
    httpServer.listen(preferredPort, '0.0.0.0', () => {
      httpServer.removeListener('error', onErrorFirst);
      resolve(httpServer.address().port);
    });
  });
}

async function startDesktopApp() {
  const userDataDir = path.join(app.getPath('userData'), 'datos-finca');
  const wasmPath = path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  const distDir = path.join(__dirname, '..', 'dist');

  const db = await createSecureDb({
    dataDir: userDataDir,
    wasmPath,
  });

  const expressApp = createExpressApp(db, {
    distDir,
    appMeta: {
      version: app.getVersion(),
      isDesktop: true,
      checkForUpdates,
      getPort: () => (server && server.address() ? server.address().port : null),
    },
  });
  server = http.createServer(expressApp);

  const port = await listenWithFallback(server, PREFERRED_PORT);
  const localOrigin = `http://127.0.0.1:${port}`;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 380,
    minHeight: 620,
    title: 'Finca Cafetera',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    fullscreenable: true,
    backgroundColor: '#F6F4EF',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.maximize();

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(localOrigin)) {
      event.preventDefault();
    }
  });

  mainWindow.loadURL(localOrigin);

  mainWindow.webContents.on('did-fail-load', (_event, code, desc) => {
    dialog.showErrorBox('Error al cargar la interfaz', `Código ${code}: ${desc}`);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  setupAutoUpdater();

  setTimeout(() => notifyUpcomingAbonos(db), 2500);
  setInterval(() => notifyUpcomingAbonos(db), 1000 * 60 * 60 * 6);

  if (app.isPackaged) {
    setTimeout(() => {
      checkForUpdates(false).catch(() => {});
    }, 4000);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    startDesktopApp().catch((err) => {
      dialog.showErrorBox(
        'No se pudo abrir Finca Cafetera',
        `${err.message}\n\nSi copiaste los archivos desde otro computador, no pueden descifrarse fuera del PC original.`
      );
      app.quit();
    });
  });
}

app.on('window-all-closed', () => {
  if (server) {
    server.close();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
