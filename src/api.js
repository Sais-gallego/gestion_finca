const API_BASE = '/api';

let csrfToken = null;

export function setCsrfToken(token) {
  csrfToken = token || null;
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
    throw new Error(data.error || 'Error en la solicitud');
  }
  return data;
}

export const api = {
  getAppInfo: () => request('/app-info'),
  checkUpdates: () => request('/check-updates', { method: 'POST' }),

  getAuthStatus: () => request('/auth/status'),
  login: (password) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
  setPin: (password) =>
    request('/auth/set-pin', { method: 'POST', body: JSON.stringify({ password }) }),
  logout: () => request('/auth/logout', { method: 'POST' }),

  getResumen: (desde = '', hasta = '') => {
    const q = new URLSearchParams();
    if (desde) q.set('desde', desde);
    if (hasta) q.set('hasta', hasta);
    const qs = q.toString();
    return request(`/resumen${qs ? `?${qs}` : ''}`);
  },
  getTrabajadores: () => request('/trabajadores'),
  createTrabajador: (payload) =>
    request('/trabajadores', { method: 'POST', body: JSON.stringify(payload) }),
  updateTrabajador: (id, payload) =>
    request(`/trabajadores/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteTrabajador: (id) => request(`/trabajadores/${id}`, { method: 'DELETE' }),

  getRecolecciones: () => request('/recolecciones'),
  createRecoleccion: (payload) =>
    request('/recolecciones', { method: 'POST', body: JSON.stringify(payload) }),
  updateRecoleccion: (id, payload) =>
    request(`/recolecciones/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  pagarRecoleccion: (id, payload) =>
    request(`/recolecciones/${id}/pagar`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteRecoleccion: (id) => request(`/recolecciones/${id}`, { method: 'DELETE' }),

  getVentas: () => request('/ventas'),
  createVenta: (payload) =>
    request('/ventas', { method: 'POST', body: JSON.stringify(payload) }),
  updateVenta: (id, payload) =>
    request(`/ventas/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteVenta: (id) => request(`/ventas/${id}`, { method: 'DELETE' }),

  getMovimientos: () => request('/movimientos'),
  createMovimiento: (payload) =>
    request('/movimientos', { method: 'POST', body: JSON.stringify(payload) }),
  updateMovimiento: (id, payload) =>
    request(`/movimientos/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteMovimiento: (id) => request(`/movimientos/${id}`, { method: 'DELETE' }),

  getAbonados: () => request('/abonados'),
  createAbonado: (payload) =>
    request('/abonados', { method: 'POST', body: JSON.stringify(payload) }),
  updateAbonado: (id, payload) =>
    request(`/abonados/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteAbonado: (id) => request(`/abonados/${id}`, { method: 'DELETE' }),

  getAbonosPagos: () => request('/abonos-pagos'),
  createAbonoPago: (payload) =>
    request('/abonos-pagos', { method: 'POST', body: JSON.stringify(payload) }),
  updateAbonoPago: (id, payload) =>
    request(`/abonos-pagos/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteAbonoPago: (id) => request(`/abonos-pagos/${id}`, { method: 'DELETE' }),
};
