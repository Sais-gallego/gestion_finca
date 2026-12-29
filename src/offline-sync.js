// Motor offline-first + puente cifrado y comprimido hacia Supabase para Android y iPhone
// Compatible byte a byte con server/supabase-relay.js (DEFLATE raw + PBKDF2-SHA256 + AES-256-GCM + Base64URL)

const SNAPSHOT_KEY = 'fc_offline_snapshot_v1';
const QUEUE_KEY = 'fc_offline_queue_v1';
const SYNC_CFG_KEY = 'fc_sync_cfg_v1';

const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export const DEFAULT_SUPABASE_URL = 'https://xvvjvhghwunrbxymxjlw.supabase.co';
export const DEFAULT_SUPABASE_KEY = 'sb_publishable_dW1zcnUGk4WLIwgAgyLOIQ_3hGTGxxq';
export const DEFAULT_SYNC_CODE = 'FINCA-YHAJDF';

const aesKeyCache = new Map();

function getLocalToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDateStatus(proximoDate) {
  const today = getLocalToday();
  const diffMs = new Date(`${proximoDate}T12:00:00`) - new Date(`${today}T12:00:00`);
  const diasRestantes = Math.round(diffMs / (1000 * 60 * 60 * 24));
  if (diasRestantes < 0) return { estado: 'vencido', dias_restantes: diasRestantes };
  if (diasRestantes <= 15) return { estado: 'proximo', dias_restantes: diasRestantes };
  return { estado: 'al_dia', dias_restantes: diasRestantes };
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
  const b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (b64.length % 4)) % 4;
  const binary = atob(b64 + '='.repeat(pad));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function compressDeflateRaw(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function decompressDeflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function deriveRoomHash(syncCode) {
  const norm = String(syncCode || '').trim().toUpperCase();
  const data = new TextEncoder().encode(`finca-room:${norm}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveAesKey(syncCode, salt) {
  const norm = String(syncCode || '').trim().toUpperCase();
  const saltKey = Array.from(salt, (b) => b.toString(16).padStart(2, '0')).join('');
  const cacheKey = `${norm}:${saltKey}`;
  if (aesKeyCache.has(cacheKey)) {
    return aesKeyCache.get(cacheKey);
  }
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(norm),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const derived = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  if (aesKeyCache.size > 40) aesKeyCache.clear();
  aesKeyCache.set(cacheKey, derived);
  return derived;
}

export async function packPayload(obj, syncCode) {
  const plainBytes = new TextEncoder().encode(JSON.stringify(obj));
  const compressed = await compressDeflateRaw(plainBytes);
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveAesKey(syncCode, salt);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, compressed);
  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(SALT_BYTES + IV_BYTES + cipherBytes.length);
  combined.set(salt, 0);
  combined.set(iv, SALT_BYTES);
  combined.set(cipherBytes, SALT_BYTES + IV_BYTES);
  return bytesToBase64Url(combined);
}

export async function unpackPayload(encodedStr, syncCode) {
  const combined = base64UrlToBytes(encodedStr);
  const salt = combined.subarray(0, SALT_BYTES);
  const iv = combined.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const cipherBytes = combined.subarray(SALT_BYTES + IV_BYTES);
  const key = await deriveAesKey(syncCode, salt);
  const compressedBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
  const plainBytes = await decompressDeflateRaw(new Uint8Array(compressedBuf));
  return JSON.parse(new TextDecoder().decode(plainBytes));
}

export function getOrCreateDeviceId() {
  try {
    let id = localStorage.getItem('fc_device_id');
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem('fc_device_id', id);
    }
    return id;
  } catch {
    return 'dev-local';
  }
}

export function loadLocalSyncConfig() {
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        deviceId: getOrCreateDeviceId(),
        deviceName: 'Celular',
        ...parsed,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return {
    syncCode: DEFAULT_SYNC_CODE,
    enabled: true,
    lastSyncAt: null,
    deviceId: getOrCreateDeviceId(),
    deviceName: 'Celular',
    supabaseUrl: DEFAULT_SUPABASE_URL,
    supabaseKey: DEFAULT_SUPABASE_KEY,
  };
}

export function saveLocalSyncConfig(cfg) {
  const merged = { ...loadLocalSyncConfig(), ...cfg };
  localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(merged));
  return merged;
}

export function loadOfflineSnapshot() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore parse errors
  }
  return {
    trabajadores: [],
    lotes: [],
    recolecciones: [],
    ventas_cafe: [],
    movimientos_dinero: [],
    abonados: [],
    abonos_pagos: [],
  };
}

export function saveOfflineSnapshot(snap) {
  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snap));
}

export function getOfflineQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore parse errors
  }
  return [];
}

function saveOfflineQueue(queue) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export function enqueueOfflineOp(op) {
  const queue = getOfflineQueue();
  queue.push({ ...op, queuedAt: new Date().toISOString() });
  saveOfflineQueue(queue);
  applyOpToLocalSnapshot(op);
  return queue.length;
}

function nextLocalTempId(list) {
  const min = list.reduce((m, r) => Math.min(m, Number(r.id) || 0), 0);
  return min <= 0 ? min - 1 : -1;
}

function addOfflineLoteName(snap, rawName) {
  const nombre = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!nombre) return;
  if (!Array.isArray(snap.lotes)) snap.lotes = [];
  const exists = snap.lotes.some(
    (l) => String(l.nombre || '').trim().toLowerCase() === nombre.toLowerCase()
  );
  if (!exists) {
    snap.lotes.push({ id: nextLocalTempId(snap.lotes), nombre });
    snap.lotes.sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'));
  }
}

export function applyOpToLocalSnapshot(op) {
  const snap = loadOfflineSnapshot();
  const { entity, action, payload, id } = op;

  if (entity === 'lotes') {
    if (action === 'create') {
      addOfflineLoteName(snap, payload?.nombre);
    } else if (action === 'delete') {
      snap.lotes = (snap.lotes || []).filter((l) => String(l.id) !== String(id));
    }
  } else if (entity === 'trabajadores') {
    if (action === 'create') {
      snap.trabajadores.push({
        id: nextLocalTempId(snap.trabajadores),
        nombre: payload.nombre,
        telefono: payload.telefono || '',
        tarifa_kg: Number(payload.tarifa_kg) || 850,
        activo: 1,
      });
    } else if (action === 'delete') {
      snap.trabajadores = snap.trabajadores.map((t) =>
        String(t.id) === String(id) ? { ...t, activo: 0 } : t
      );
    }
  } else if (entity === 'recolecciones') {
    if (action === 'create') {
      const trab = snap.trabajadores.find((t) => String(t.id) === String(payload.trabajador_id));
      const kilos = Number(payload.kilos) || 0;
      const tarifa = Number(payload.tarifa_kg) || Number(trab?.tarifa_kg) || 850;
      const total = Math.round(kilos * tarifa);
      const newId = nextLocalTempId(snap.recolecciones);
      addOfflineLoteName(snap, payload.lote);
      snap.recolecciones.unshift({
        id: newId,
        fecha: payload.fecha,
        trabajador_id: Number(payload.trabajador_id),
        trabajador_nombre: trab?.nombre || 'Trabajador',
        lote: payload.lote || 'General',
        kilos,
        tarifa_kg: tarifa,
        total_pagar: total,
        pagado: payload.pagado ? 1 : 0,
        notas: payload.notas || '',
      });
      if (payload.pagado) {
        snap.movimientos_dinero.unshift({
          id: nextLocalTempId(snap.movimientos_dinero),
          fecha: payload.fecha,
          tipo: 'egreso',
          categoria: 'Pago a trabajadores',
          concepto: `Pago recolección ${kilos} kg (${payload.lote || 'General'})`,
          monto: total,
          metodo: payload.metodo_pago || 'Efectivo',
          tercero: trab?.nombre || '',
          referencia_tipo: 'recoleccion',
          referencia_id: newId,
        });
      }
    } else if (action === 'delete') {
      snap.recolecciones = snap.recolecciones.filter((r) => String(r.id) !== String(id));
    }
  } else if (entity === 'ventas') {
    if (action === 'create') {
      const kilos = Number(payload.kilos) || 0;
      const precio = Number(payload.precio_kg) || 0;
      const total = Math.round(kilos * precio);
      const newId = nextLocalTempId(snap.ventas_cafe);
      snap.ventas_cafe.unshift({
        id: newId,
        fecha: payload.fecha,
        tipo_cafe: payload.tipo_cafe,
        kilos,
        precio_kg: precio,
        total,
        modalidad: payload.modalidad,
        comprador: payload.comprador || '',
        metodo_pago: payload.metodo_pago || 'Efectivo',
        estado_pago: payload.estado_pago === 'Pendiente' ? 'Pendiente' : 'Pagado',
        notas: payload.notas || '',
      });
      if (payload.registrar_ingreso !== false && payload.estado_pago !== 'Pendiente') {
        snap.movimientos_dinero.unshift({
          id: nextLocalTempId(snap.movimientos_dinero),
          fecha: payload.fecha,
          tipo: 'ingreso',
          categoria: 'Venta de café',
          concepto: `Venta ${kilos} kg ${payload.tipo_cafe} (${payload.modalidad})`,
          monto: total,
          metodo: payload.metodo_pago || 'Efectivo',
          tercero: payload.comprador || payload.modalidad,
          referencia_tipo: 'venta',
          referencia_id: newId,
        });
      }
    } else if (action === 'delete') {
      snap.ventas_cafe = snap.ventas_cafe.filter((v) => String(v.id) !== String(id));
    }
  } else if (entity === 'movimientos') {
    if (action === 'create') {
      snap.movimientos_dinero.unshift({
        id: nextLocalTempId(snap.movimientos_dinero),
        fecha: payload.fecha,
        tipo: payload.tipo,
        categoria: payload.categoria,
        concepto: payload.concepto,
        monto: Number(payload.monto) || 0,
        metodo: payload.metodo || 'Efectivo',
        tercero: payload.tercero || '',
        referencia_tipo: 'manual',
      });
    } else if (action === 'delete') {
      snap.movimientos_dinero = snap.movimientos_dinero.filter((m) => String(m.id) !== String(id));
    }
  } else if (entity === 'abonados') {
    if (action === 'create') {
      addOfflineLoteName(snap, payload.lote);
      snap.abonados.unshift({
        id: nextLocalTempId(snap.abonados),
        ...payload,
        costo: Number(payload.costo) || 0,
      });
    } else if (action === 'delete') {
      snap.abonados = snap.abonados.filter((a) => String(a.id) !== String(id));
    }
  } else if (entity === 'abonos_pagos') {
    if (action === 'create') {
      const total = Number(payload.monto_total) || 0;
      const abonado = Number(payload.monto_abonado) || 0;
      snap.abonos_pagos.unshift({
        id: nextLocalTempId(snap.abonos_pagos),
        ...payload,
        monto_total: total,
        monto_abonado: abonado,
        saldo_pendiente: Math.max(0, Math.round(total - abonado)),
      });
    } else if (action === 'delete') {
      snap.abonos_pagos = snap.abonos_pagos.filter((a) => String(a.id) !== String(id));
    }
  }

  saveOfflineSnapshot(snap);
}

export function computeOfflineResumen(desde = '', hasta = '') {
  const snap = loadOfflineSnapshot();
  const inRange = (f) => (!desde || f >= desde) && (!hasta || f <= hasta);

  const recs = (snap.recolecciones || []).filter((r) => inRange(r.fecha));
  const vents = (snap.ventas_cafe || []).filter((v) => inRange(v.fecha));
  const movs = (snap.movimientos_dinero || []).filter((m) => inRange(m.fecha));

  const cafeRec = recs.reduce((s, r) => s + (Number(r.kilos) || 0), 0);
  const nomina = recs.reduce((s, r) => s + (Number(r.total_pagar) || 0), 0);
  const nominaPend = recs
    .filter((r) => !r.pagado)
    .reduce((s, r) => s + (Number(r.total_pagar) || 0), 0);

  const byTrab = {};
  for (const r of recs) {
    if (!byTrab[r.trabajador_id]) {
      byTrab[r.trabajador_id] = {
        id: r.trabajador_id,
        nombre: r.trabajador_nombre || 'Trabajador',
        total_kilos: 0,
        total_ganado: 0,
      };
    }
    byTrab[r.trabajador_id].total_kilos += Number(r.kilos) || 0;
    byTrab[r.trabajador_id].total_ganado += Number(r.total_pagar) || 0;
  }

  const byMod = {};
  for (const v of vents) {
    if (!byMod[v.modalidad]) {
      byMod[v.modalidad] = { modalidad: v.modalidad, kilos: 0, total: 0 };
    }
    byMod[v.modalidad].kilos += Number(v.kilos) || 0;
    byMod[v.modalidad].total += Number(v.total) || 0;
  }

  const totalIngresos = movs
    .filter((m) => m.tipo === 'ingreso')
    .reduce((s, m) => s + (Number(m.monto) || 0), 0);
  const totalEgresos = movs
    .filter((m) => m.tipo === 'egreso')
    .reduce((s, m) => s + (Number(m.monto) || 0), 0);

  const latestByLot = {};
  for (const a of snap.abonados || []) {
    const key = String(a.lote || '').trim().toLowerCase();
    const prev = latestByLot[key];
    if (
      !prev ||
      a.fecha_abono > prev.fecha_abono ||
      (a.fecha_abono === prev.fecha_abono && Number(a.id) > Number(prev.id))
    ) {
      latestByLot[key] = a;
    }
  }

  const alertasAbonado = Object.values(latestByLot)
    .map((a) => ({ ...a, ...getDateStatus(a.proximo_abono) }))
    .sort((a, b) => a.proximo_abono.localeCompare(b.proximo_abono));

  const abonosPagosProximos = (snap.abonos_pagos || [])
    .filter((a) => Number(a.saldo_pendiente) > 0)
    .map((a) => ({ ...a, ...getDateStatus(a.proximo_abono) }))
    .sort((a, b) => a.proximo_abono.localeCompare(b.proximo_abono));

  return {
    kpis: {
      cafe_recogido_kg: cafeRec,
      nomina_recoleccion: nomina,
      nomina_pendiente: nominaPend,
      cafe_vendido_kg: vents.reduce((s, v) => s + (Number(v.kilos) || 0), 0),
      ventas_total: vents.reduce((s, v) => s + (Number(v.total) || 0), 0),
      total_ingresos: totalIngresos,
      total_egresos: totalEgresos,
      saldo_neto: totalIngresos - totalEgresos,
      saldo_abonos_pendiente: abonosPagosProximos.reduce((s, a) => s + (Number(a.saldo_pendiente) || 0), 0),
    },
    cafe_por_trabajador: Object.values(byTrab).sort((a, b) => b.total_kilos - a.total_kilos),
    ventas_por_modalidad: Object.values(byMod).sort((a, b) => b.total - a.total),
    alertas_abonado: alertasAbonado,
    abonos_pagos_proximos: abonosPagosProximos,
  };
}

export function getOfflineTrabajadoresWithTotals() {
  const snap = loadOfflineSnapshot();
  return (snap.trabajadores || [])
    .filter((t) => t.activo !== 0)
    .map((t) => {
      const recs = (snap.recolecciones || []).filter((r) => String(r.trabajador_id) === String(t.id));
      return {
        ...t,
        total_kilos: recs.reduce((s, r) => s + (Number(r.kilos) || 0), 0),
        total_ganado: recs.reduce((s, r) => s + (Number(r.total_pagar) || 0), 0),
        saldo_pendiente: recs
          .filter((r) => !r.pagado)
          .reduce((s, r) => s + (Number(r.total_pagar) || 0), 0),
      };
    });
}

export async function syncMobileWithSupabase(syncCodeOverride = '') {
  const cfg = loadLocalSyncConfig();
  const syncCode = String(syncCodeOverride || cfg.syncCode || '').trim().toUpperCase();
  if (!syncCode || syncCode.length < 4) {
    throw new Error('Ingresa el código de tu finca (el mismo que aparece en el PC) en Ajustes.');
  }
  const supabaseUrl = cfg.supabaseUrl || DEFAULT_SUPABASE_URL;
  const supabaseKey = cfg.supabaseKey || DEFAULT_SUPABASE_KEY;
  if (!supabaseKey || supabaseKey.startsWith('__')) {
    throw new Error('Clave pública de Supabase no configurada.');
  }

  const roomHash = await deriveRoomHash(syncCode);
  const restBase = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/finca_sync_relay`;
  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    'x-finca-room': roomHash,
    'Content-Type': 'application/json',
  };

  // 1. Subir cola offline pendiente del celular -> PC (o latido cada 30s para mostrar que está en línea)
  const queue = getOfflineQueue();
  let pushedCount = 0;
  const lastHb = Number(localStorage.getItem('fc_last_hb_ts') || 0);
  const needsHeartbeat = Date.now() - lastHb > 30000;
  if (queue.length > 0 || needsHeartbeat) {
    const packed = await packPayload(
      {
        ops: queue,
        deviceId: cfg.deviceId || getOrCreateDeviceId(),
        deviceName: String(cfg.deviceName || 'Celular').trim().slice(0, 60) || 'Celular',
        sentAt: new Date().toISOString(),
      },
      syncCode
    );
    const pushRes = await fetch(restBase, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        room_hash: roomHash,
        sender: 'mobile',
        target: 'pc',
        payload_enc: packed,
      }),
    });
    if (!pushRes.ok) {
      throw new Error(`No se pudieron subir los cambios (${pushRes.status}).`);
    }
    pushedCount = queue.length;
    if (queue.length > 0) saveOfflineQueue([]);
    localStorage.setItem('fc_last_hb_ts', String(Date.now()));
  }

  // 2. Descargar último snapshot del PC SOLO si no hay cambios locales pendientes por subir
  let pulledSnapshot = false;
  if (getOfflineQueue().length === 0) {
    const pullRes = await fetch(
      `${restBase}?room_hash=eq.${roomHash}&target=eq.mobile&select=id,payload_enc,created_at&order=created_at.desc&limit=1`,
      { method: 'GET', headers }
    );
    if (!pullRes.ok) {
      throw new Error(`No se pudieron descargar datos de la finca (${pullRes.status}).`);
    }
    const rows = await pullRes.json();

    if (rows.length > 0) {
      const latest = rows[0];
      const lastApplied = localStorage.getItem('fc_last_snap_id');
      if (latest.id !== lastApplied) {
        const snap = await unpackPayload(latest.payload_enc, syncCode);
        saveOfflineSnapshot(snap);
        localStorage.setItem('fc_last_snap_id', String(latest.id));
        pulledSnapshot = true;
      }
    }
  }

  const lastSyncAt = new Date().toISOString();
  saveLocalSyncConfig({ syncCode, lastSyncAt, supabaseUrl, supabaseKey });

  return {
    ok: true,
    pushedCount,
    pulledSnapshot,
    lastSyncAt,
  };
}


// ============================================================================
// MODO PC NATIVO PARA TAURI (actúa como servidor principal sin Node.js)
// Recibe cambios de todos los celulares (target=pc) y publica el snapshot (target=mobile)
// ============================================================================
const DEVICES_KEY = 'fc_connected_devices_v1';

export function getLocalConnectedDevices() {
  try {
    const raw = localStorage.getItem(DEVICES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list)
      ? list.sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')))
      : [];
  } catch {
    return [];
  }
}

export function recordLocalConnectedDevice(info) {
  const deviceId = String(info?.deviceId || '').trim().slice(0, 80);
  if (!deviceId) return;
  const deviceName = String(info?.deviceName || 'Celular').trim().slice(0, 60) || 'Celular';
  const lastSeen = info?.lastSeen || new Date().toISOString();
  const next = getLocalConnectedDevices().filter((d) => d.deviceId !== deviceId);
  next.unshift({ deviceId, deviceName, lastSeen });
  localStorage.setItem(DEVICES_KEY, JSON.stringify(next.slice(0, 30)));
}

export function removeLocalConnectedDevice(deviceId) {
  const id = String(deviceId || '').trim();
  const next = getLocalConnectedDevices().filter((d) => d.deviceId !== id);
  localStorage.setItem(DEVICES_KEY, JSON.stringify(next));
  return next;
}

export async function syncPcLocalWithSupabase(syncCodeOverride = '') {
  const cfg = loadLocalSyncConfig();
  const syncCode = String(syncCodeOverride || cfg.syncCode || '').trim().toUpperCase();
  if (!syncCode || syncCode.length < 4) {
    throw new Error('Ingresa el código de tu finca en Ajustes.');
  }
  const supabaseUrl = cfg.supabaseUrl || DEFAULT_SUPABASE_URL;
  const supabaseKey = cfg.supabaseKey || DEFAULT_SUPABASE_KEY;

  const roomHash = await deriveRoomHash(syncCode);
  const restBase = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/finca_sync_relay`;
  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    'x-finca-room': roomHash,
    'Content-Type': 'application/json',
  };

  // 1. Descargar todos los cambios pendientes enviados desde los celulares (target=pc)
  const pullRes = await fetch(
    `${restBase}?room_hash=eq.${roomHash}&target=eq.pc&select=id,payload_enc,created_at&order=created_at.asc`,
    { method: 'GET', headers }
  );
  if (!pullRes.ok) {
    throw new Error(`No se pudo consultar la nube (${pullRes.status}).`);
  }
  const incoming = await pullRes.json();
  let pulledCount = 0;

  for (const row of incoming) {
    try {
      const decoded = await unpackPayload(row.payload_enc, syncCode);
      if (decoded?.deviceId) {
        recordLocalConnectedDevice({
          deviceId: decoded.deviceId,
          deviceName: decoded.deviceName || 'Celular',
          lastSeen: new Date().toISOString(),
        });
      }
      const ops = Array.isArray(decoded?.ops) ? decoded.ops : [];
      for (const op of ops) {
        applyOpToLocalSnapshot(op);
        pulledCount += 1;
      }
      // Eliminar únicamente después de aplicar correctamente en el PC
      await fetch(`${restBase}?id=eq.${encodeURIComponent(row.id)}`, {
        method: 'DELETE',
        headers,
      });
    } catch {
      // Si un mensaje no corresponde al código o está corrupto, omitir sin bloquear los demás
    }
  }

  // 2. Publicar snapshot actualizado del PC para todos los celulares (solo si hubo cambios o cada 20s)
  const snap = loadOfflineSnapshot();
  const snapSig = JSON.stringify(snap);
  const lastSig = localStorage.getItem('fc_last_pc_snap_sig') || '';
  const lastPushTs = Number(localStorage.getItem('fc_last_pc_push_ts') || 0);
  const shouldPush = pulledCount > 0 || snapSig !== lastSig || Date.now() - lastPushTs > 20000;

  if (shouldPush) {
    const packed = await packPayload(
      {
        v: 1,
        updatedAt: new Date().toISOString(),
        ...snap,
      },
      syncCode
    );
    await fetch(`${restBase}?room_hash=eq.${roomHash}&sender=eq.pc&target=eq.mobile`, {
      method: 'DELETE',
      headers,
    });
    const pushRes = await fetch(restBase, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        room_hash: roomHash,
        sender: 'pc',
        target: 'mobile',
        payload_enc: packed,
      }),
    });
    if (!pushRes.ok) {
      throw new Error(`No se pudieron subir los datos (${pushRes.status}).`);
    }
    localStorage.setItem('fc_last_pc_snap_sig', snapSig);
    localStorage.setItem('fc_last_pc_push_ts', String(Date.now()));
  }

  const lastSyncAt = new Date().toISOString();
  saveLocalSyncConfig({ syncCode, lastSyncAt, supabaseUrl, supabaseKey });

  return {
    ok: true,
    pulledCount,
    pushed: shouldPush,
    lastSyncAt,
  };
}
