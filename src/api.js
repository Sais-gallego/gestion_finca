import {
  loadLocalSyncConfig,
  saveLocalSyncConfig,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  enqueueOfflineOp,
  prepareOfflineOp,
  applyOpToLocalSnapshot,
  computeOfflineResumen,
  getOfflineTrabajadoresWithTotals,
  getOfflineAbonadosWithStatus,
  getOfflineAbonosPagosWithStatus,
  syncMobileWithSupabase,
  syncPcLocalWithSupabase,
  verifyRoomAccess,
  getLocalConnectedDevices,
  removeLocalConnectedDevice,
} from './offline-sync';

const API_BASE = '/api';

let csrfToken = null;

export function setCsrfToken(token) {
  csrfToken = token || null;
}

export function isTauriApp() {
  return (
    typeof window !== 'undefined' &&
    (Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__) ||
      /^tauri\.localhost$/i.test(window.location?.hostname || '') ||
      window.location?.protocol === 'tauri:')
  );
}

export function isNativeApp() {
  return (
    typeof window !== 'undefined' &&
    (isTauriApp() ||
      Boolean(
        window.Capacitor &&
          typeof window.Capacitor.isNativePlatform === 'function' &&
          window.Capacitor.isNativePlatform()
      ))
  );
}

function isNetworkFailure(err) {
  return !navigator.onLine || (err && (err.name === 'TypeError' || /fetch|network/i.test(err.message || '')));
}

async function request(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/set-pin') {
      window.dispatchEvent(new CustomEvent('fc:unauthorized'));
    }
    const err = new Error(data.error || 'Error en la solicitud');
    err.status = res.status;
    err.code = data.code || null;
    throw err;
  }
  return data;
}

async function withOfflineRead(fn, offlineFallback) {
  if (isNativeApp()) {
    return offlineFallback();
  }
  try {
    return await fn();
  } catch (err) {
    if (isNetworkFailure(err)) {
      return offlineFallback();
    }
    throw err;
  }
}

async function withOfflineWrite(fn, offlineOp) {
  if (isTauriApp()) {
    const prepared = prepareOfflineOp(offlineOp);
    applyOpToLocalSnapshot(prepared, { isLocalInteractive: true });
    window.dispatchEvent(new CustomEvent('fc:offline-queued'));
    return { offline: false, local: true, id: prepared.payload?.id ?? prepared.id };
  }
  if (isNativeApp()) {
    enqueueOfflineOp(offlineOp);
    window.dispatchEvent(new CustomEvent('fc:offline-queued'));
    return { offline: true, queued: true };
  }
  try {
    return await fn();
  } catch (err) {
    if (isNetworkFailure(err)) {
      enqueueOfflineOp(offlineOp);
      window.dispatchEvent(new CustomEvent('fc:offline-queued'));
      return { offline: true, queued: true };
    }
    throw err;
  }
}

export const api = {
  getAppInfo: () =>
    withOfflineRead(
      () => request('/app-info'),
      () => ({
        version: '1.0.0',
        isDesktop: isTauriApp(),
        isLocalHost: isTauriApp(),
        mobileAccessEnabled: true,
        lanUrls: [],
        offlineMode: true,
      })
    ),
  setMobileAccess: (enabled) => {
    if (isNativeApp()) {
      return Promise.resolve({ ok: true, mobileAccessEnabled: Boolean(enabled) });
    }
    return request('/mobile-access', { method: 'POST', body: JSON.stringify({ enabled }) });
  },
  checkUpdates: async () => {
    if (isNativeApp()) {
      try {
        const res = await fetch('https://api.github.com/repos/Sais-gallego/gestion_finca/releases/latest', {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) {
          return { status: 'up_to_date', message: 'Estás al día — tienes la versión más reciente (1.0.0).' };
        }
        const data = await res.json();
        const latest = String(data.tag_name || '').replace(/^v/i, '').trim();
        if (!latest || latest === '1.0.0') {
          return { status: 'up_to_date', message: 'Estás al día — tienes la versión más reciente (1.0.0).' };
        }
        return {
          status: 'available',
          message: `Hay una nueva versión disponible (${latest}). Abre el enlace de descarga en Ajustes para actualizar.`,
        };
      } catch {
        return { status: 'offline', message: 'Revisa tu conexión a internet para buscar actualizaciones.' };
      }
    }
    return request('/check-updates', { method: 'POST' });
  },

  // Sincronización Supabase cifrada y comprimida
  getSyncConfig: () =>
    withOfflineRead(
      async () => {
        const cfg = await request('/sync/config');
        saveLocalSyncConfig(cfg);
        return cfg;
      },
      () => loadLocalSyncConfig()
    ),
  saveSyncConfig: (payload) =>
    withOfflineRead(
      async () => {
        const cfg = await request('/sync/config', { method: 'POST', body: JSON.stringify(payload) });
        saveLocalSyncConfig(cfg);
        return cfg;
      },
      () => saveLocalSyncConfig(payload)
    ),
  verifySyncCode: (syncCode) => verifyRoomAccess(syncCode),
  syncNow: (isLocalHost, syncCodeOverride = '') => {
    if (isTauriApp()) {
      return syncPcLocalWithSupabase(syncCodeOverride);
    }
    if (isLocalHost && !isNativeApp()) {
      return request('/sync/now', {
        method: 'POST',
        body: JSON.stringify({ syncCode: syncCodeOverride }),
      });
    }
    return syncMobileWithSupabase(syncCodeOverride);
  },
  getSyncDevices: () =>
    withOfflineRead(
      () => request('/sync/devices'),
      () => ({ devices: isTauriApp() ? getLocalConnectedDevices() : [] })
    ),
  removeSyncDevice: (deviceId) => {
    if (isNativeApp()) {
      return Promise.resolve({ ok: true, devices: removeLocalConnectedDevice(deviceId) });
    }
    return request(`/sync/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
  },
  cacheSnapshotFromServer: (data) => {
    if (data && typeof data === 'object') {
      saveOfflineSnapshot({
        ...loadOfflineSnapshot(),
        ...data,
      });
    }
  },

  // Autenticación desactivada por solicitud del usuario (acceso directo)
  getAuthStatus: () =>
    withOfflineRead(
      () => request('/auth/status'),
      () => ({
        lockEnabled: false,
        isLocalHost: isTauriApp(),
        authenticated: true,
        csrfToken: null,
        offlineMode: true,
      })
    ),
  login: (password) => {
    if (isNativeApp()) return Promise.resolve({ ok: true, authenticated: true });
    return request('/auth/login', { method: 'POST', body: JSON.stringify({ password }) });
  },
  setPin: (password, currentPassword = '') => {
    if (isNativeApp()) return Promise.resolve({ ok: true, lockEnabled: false });
    return request('/auth/set-pin', {
      method: 'POST',
      body: JSON.stringify({ password, currentPassword }),
    });
  },
  disablePin: (currentPassword) => {
    if (isNativeApp()) return Promise.resolve({ ok: true, lockEnabled: false });
    return request('/auth/set-pin', {
      method: 'POST',
      body: JSON.stringify({ disable: true, currentPassword }),
    });
  },
  logout: () => {
    if (isNativeApp()) return Promise.resolve({ ok: true });
    return request('/auth/logout', { method: 'POST' });
  },

  getResumen: (desde = '', hasta = '') => {
    const q = new URLSearchParams();
    if (desde) q.set('desde', desde);
    if (hasta) q.set('hasta', hasta);
    const qs = q.toString();
    return withOfflineRead(
      () => request(`/resumen${qs ? `?${qs}` : ''}`),
      () => computeOfflineResumen(desde, hasta)
    );
  },
  getLotes: () =>
    withOfflineRead(
      async () => {
        const rows = await request('/lotes');
        saveOfflineSnapshot({ ...loadOfflineSnapshot(), lotes: rows });
        return rows;
      },
      () => loadOfflineSnapshot().lotes || []
    ),
  createLote: (nombre) =>
    withOfflineWrite(
      () => request('/lotes', { method: 'POST', body: JSON.stringify({ nombre }) }),
      { entity: 'lotes', action: 'create', payload: { nombre } }
    ),

  getTrabajadores: () =>
    withOfflineRead(
      async () => {
        const rows = await request('/trabajadores');
        saveOfflineSnapshot({ ...loadOfflineSnapshot(), trabajadores: rows });
        return rows;
      },
      () => getOfflineTrabajadoresWithTotals()
    ),
  createTrabajador: (payload) =>
    withOfflineWrite(
      () => request('/trabajadores', { method: 'POST', body: JSON.stringify(payload) }),
      { entity: 'trabajadores', action: 'create', payload }
    ),
  updateTrabajador: (id, payload) =>
    withOfflineWrite(
      () => request(`/trabajadores/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
      { entity: 'trabajadores', action: 'update', id, payload }
    ),
  deleteTrabajador: (id) =>
    withOfflineWrite(
      () => request(`/trabajadores/${id}`, { method: 'DELETE' }),
      { entity: 'trabajadores', action: 'delete', id }
    ),

  getRecolecciones: () =>
    withOfflineRead(
      async () => {
        const rows = await request('/recolecciones');
        saveOfflineSnapshot({ ...loadOfflineSnapshot(), recolecciones: rows });
        return rows;
      },
      () => loadOfflineSnapshot().recolecciones || []
    ),
  createRecoleccion: (payload) =>
    withOfflineWrite(
      () => request('/recolecciones', { method: 'POST', body: JSON.stringify(payload) }),
      { entity: 'recolecciones', action: 'create', payload }
    ),
  updateRecoleccion: (id, payload) =>
    withOfflineWrite(
      () => request(`/recolecciones/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
      { entity: 'recolecciones', action: 'update', id, payload }
    ),
  pagarRecoleccion: (id, payload) =>
    withOfflineWrite(
      () => request(`/recolecciones/${id}/pagar`, { method: 'PATCH', body: JSON.stringify(payload) }),
      { entity: 'recolecciones', action: 'pagar', id, payload }
    ),
  deleteRecoleccion: (id) =>
    withOfflineWrite(
      () => request(`/recolecciones/${id}`, { method: 'DELETE' }),
      { entity: 'recolecciones', action: 'delete', id }
    ),

  getVentas: () =>
    withOfflineRead(
      async () => {
        const rows = await request('/ventas');
        saveOfflineSnapshot({ ...loadOfflineSnapshot(), ventas_cafe: rows });
        return rows;
      },
      () => loadOfflineSnapshot().ventas_cafe || []
    ),
  createVenta: (payload) =>
    withOfflineWrite(
      () => request('/ventas', { method: 'POST', body: JSON.stringify(payload) }),
      { entity: 'ventas', action: 'create', payload }
    ),
  updateVenta: (id, payload) =>
    withOfflineWrite(
      () => request(`/ventas/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
      { entity: 'ventas', action: 'update', id, payload }
    ),
  deleteVenta: (id) =>
    withOfflineWrite(
      () => request(`/ventas/${id}`, { method: 'DELETE' }),
      { entity: 'ventas', action: 'delete', id }
    ),

  getMovimientos: () =>
    withOfflineRead(
      async () => {
        const rows = await request('/movimientos');
        saveOfflineSnapshot({ ...loadOfflineSnapshot(), movimientos_dinero: rows });
        return rows;
      },
      () => loadOfflineSnapshot().movimientos_dinero || []
    ),
  createMovimiento: (payload) =>
    withOfflineWrite(
      () => request('/movimientos', { method: 'POST', body: JSON.stringify(payload) }),
      { entity: 'movimientos', action: 'create', payload }
    ),
  updateMovimiento: (id, payload) =>
    withOfflineWrite(
      () => request(`/movimientos/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
      { entity: 'movimientos', action: 'update', id, payload }
    ),
  deleteMovimiento: (id) =>
    withOfflineWrite(
      () => request(`/movimientos/${id}`, { method: 'DELETE' }),
      { entity: 'movimientos', action: 'delete', id }
    ),

  getAbonados: () =>
    withOfflineRead(
      async () => {
        const rows = await request('/abonados');
        saveOfflineSnapshot({ ...loadOfflineSnapshot(), abonados: rows });
        return rows;
      },
      () => getOfflineAbonadosWithStatus()
    ),
  createAbonado: (payload) =>
    withOfflineWrite(
      () => request('/abonados', { method: 'POST', body: JSON.stringify(payload) }),
      { entity: 'abonados', action: 'create', payload }
    ),
  updateAbonado: (id, payload) =>
    withOfflineWrite(
      () => request(`/abonados/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
      { entity: 'abonados', action: 'update', id, payload }
    ),
  deleteAbonado: (id) =>
    withOfflineWrite(
      () => request(`/abonados/${id}`, { method: 'DELETE' }),
      { entity: 'abonados', action: 'delete', id }
    ),

  getAbonosPagos: () =>
    withOfflineRead(
      async () => {
        const rows = await request('/abonos-pagos');
        saveOfflineSnapshot({ ...loadOfflineSnapshot(), abonos_pagos: rows });
        return rows;
      },
      () => getOfflineAbonosPagosWithStatus()
    ),
  createAbonoPago: (payload) =>
    withOfflineWrite(
      () => request('/abonos-pagos', { method: 'POST', body: JSON.stringify(payload) }),
      { entity: 'abonos_pagos', action: 'create', payload }
    ),
  abonarCuotaPago: (id, payload) =>
    withOfflineWrite(
      () => request(`/abonos-pagos/${id}/abonar`, { method: 'POST', body: JSON.stringify(payload) }),
      { entity: 'abonos_pagos', action: 'cuota', id, payload }
    ),
  updateAbonoPago: (id, payload) =>
    withOfflineWrite(
      () => request(`/abonos-pagos/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
      { entity: 'abonos_pagos', action: 'update', id, payload }
    ),
  deleteAbonoPago: (id) =>
    withOfflineWrite(
      () => request(`/abonos-pagos/${id}`, { method: 'DELETE' }),
      { entity: 'abonos_pagos', action: 'delete', id }
    ),
};
