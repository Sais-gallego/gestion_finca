// Motor offline-first + puente cifrado y comprimido hacia Supabase (Tauri PC Hub + Android/iPhone)
// Compatible byte a byte con server/supabase-relay.js (DEFLATE raw + PBKDF2-SHA256 + AES-256-GCM + Base64URL)

const SNAPSHOT_KEY = 'fc_offline_snapshot_v1';
const QUEUE_KEY = 'fc_offline_queue_v1';
const SYNC_CFG_KEY = 'fc_sync_cfg_v1';
const DEVICES_KEY = 'fc_connected_devices_v1';
const APPLIED_OPS_KEY = 'fc_applied_op_ids_v1';

const VAULT_KEYS = [
  SNAPSHOT_KEY,
  QUEUE_KEY,
  SYNC_CFG_KEY,
  DEVICES_KEY,
  APPLIED_OPS_KEY,
  'fc_device_id',
  'fc_last_snap_id',
  'fc_last_pc_snap_sig',
  'fc_last_pc_push_ts',
  'fc_last_hb_ts',
];

let tauriVaultCache = null;
let tauriVaultFlushTimer = null;

function isTauriVaultRuntime() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function')
  );
}

function scheduleVaultFlush() {
  if (!isTauriVaultRuntime() || !tauriVaultCache) return;
  if (tauriVaultFlushTimer) clearTimeout(tauriVaultFlushTimer);
  tauriVaultFlushTimer = setTimeout(() => {
    tauriVaultFlushTimer = null;
    try {
      const payload = JSON.stringify(tauriVaultCache);
      window.__TAURI_INTERNALS__.invoke('save_vault', { data: payload }).catch(() => {});
    } catch {
      // Ignore serialization error
    }
  }, 50);
}

function vsGet(key) {
  if (isTauriVaultRuntime() && tauriVaultCache) {
    return Object.prototype.hasOwnProperty.call(tauriVaultCache, key) ? tauriVaultCache[key] : null;
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function vsSet(key, value) {
  const str = String(value);
  if (isTauriVaultRuntime()) {
    if (!tauriVaultCache) tauriVaultCache = {};
    tauriVaultCache[key] = str;
    scheduleVaultFlush();
    return;
  }
  try {
    localStorage.setItem(key, str);
  } catch {
    // Ignore quota errors
  }
}

function vsRemove(key) {
  if (isTauriVaultRuntime()) {
    if (tauriVaultCache) {
      delete tauriVaultCache[key];
      scheduleVaultFlush();
    }
    return;
  }
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

// Carga la bóveda cifrada nativa (Windows DPAPI) antes de renderizar en Tauri.
// Si existen datos previos en localStorage, los migra al archivo cifrado y borra los textos planos.
export async function hydrateNativeVault() {
  if (!isTauriVaultRuntime()) return false;
  let loaded = {};
  let hasVaultFile = false;
  try {
    const raw = await window.__TAURI_INTERNALS__.invoke('load_vault');
    if (raw && typeof raw === 'string') {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        loaded = parsed;
        hasVaultFile = true;
      }
    }
  } catch {
    loaded = {};
  }

  let migrated = false;
  for (const k of VAULT_KEYS) {
    try {
      const legacy = localStorage.getItem(k);
      if (legacy !== null) {
        if (!hasVaultFile || !Object.prototype.hasOwnProperty.call(loaded, k)) {
          loaded[k] = legacy;
        }
        localStorage.removeItem(k);
        migrated = true;
      }
    } catch {
      // Ignore storage errors
    }
  }

  tauriVaultCache = loaded;
  if (migrated) {
    try {
      await window.__TAURI_INTERNALS__.invoke('save_vault', { data: JSON.stringify(tauriVaultCache) });
    } catch {
      // Ignore save error
    }
  }
  return true;
}

const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const MAX_DECOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB

export const DEFAULT_SUPABASE_URL = 'https://xvvjvhghwunrbxymxjlw.supabase.co';
export const DEFAULT_SUPABASE_KEY = 'sb_publishable_dW1zcnUGk4WLIwgAgyLOIQ_3hGTGxxq';
export const DEFAULT_SYNC_CODE = '';

const aesKeyCache = new Map();

export function genLocalId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getLocalToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDateStatus(proximoDate) {
  if (!proximoDate) return { estado: 'al_dia', dias_restantes: 30 };
  const today = getLocalToday();
  const diffMs = new Date(`${proximoDate}T12:00:00`) - new Date(`${today}T12:00:00`);
  const diasRestantes = Math.round(diffMs / (1000 * 60 * 60 * 24));
  if (Number.isNaN(diasRestantes)) return { estado: 'al_dia', dias_restantes: 30 };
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
  const b64 = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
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
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});

  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DECOMPRESSED_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('Paquete demasiado grande.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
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
  if (combined.byteLength <= SALT_BYTES + IV_BYTES + 16) {
    throw new Error('Paquete inválido.');
  }
  const salt = combined.subarray(0, SALT_BYTES);
  const iv = combined.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const cipherBytes = combined.subarray(SALT_BYTES + IV_BYTES);
  const key = await deriveAesKey(syncCode, salt);
  const compressedBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
  const plainBytes = await decompressDeflateRaw(new Uint8Array(compressedBuf));
  return JSON.parse(new TextDecoder().decode(plainBytes));
}

export function resetHeartbeatCache() {
  vsRemove('fc_last_hb_ts');
}

export function getOrCreateDeviceId() {
  try {
    let id = vsGet('fc_device_id');
    if (!id) {
      id = genLocalId();
      vsSet('fc_device_id', id);
    }
    return id;
  } catch {
    return 'dev-local';
  }
}

export function loadLocalSyncConfig() {
  try {
    const raw = vsGet(SYNC_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        syncCode: DEFAULT_SYNC_CODE,
        enabled: true,
        lastSyncAt: null,
        deviceId: getOrCreateDeviceId(),
        deviceName: 'Celular',
        supabaseUrl: DEFAULT_SUPABASE_URL,
        supabaseKey: DEFAULT_SUPABASE_KEY,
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
  const prev = loadLocalSyncConfig();
  const nextCode =
    cfg.syncCode !== undefined ? String(cfg.syncCode || '').trim().toUpperCase() : String(prev.syncCode || '').trim().toUpperCase();
  const prevCode = String(prev.syncCode || '').trim().toUpperCase();
  const codeChanged = cfg.syncCode !== undefined && nextCode !== prevCode;

  const merged = {
    ...prev,
    ...cfg,
    syncCode: nextCode,
    ...(codeChanged && !nextCode ? { lastSyncAt: null } : {}),
  };
  vsSet(SYNC_CFG_KEY, JSON.stringify(merged));

  if (codeChanged) {
    vsRemove('fc_last_snap_id');
    vsRemove('fc_last_pc_snap_sig');
    vsRemove('fc_last_pc_push_ts');
    vsRemove('fc_last_hb_ts');
    vsRemove(APPLIED_OPS_KEY);
  }
  return merged;
}

export async function verifyRoomAccess(syncCode) {
  const norm = String(syncCode || '').trim().toUpperCase();
  if (!norm || norm.length < 4) {
    throw new Error('Ingresa el código único de acceso de la finca.');
  }
  const cfg = loadLocalSyncConfig();
  const supabaseUrl = cfg.supabaseUrl || DEFAULT_SUPABASE_URL;
  const supabaseKey = cfg.supabaseKey || DEFAULT_SUPABASE_KEY;
  const roomHash = await deriveRoomHash(norm);
  const res = await fetch(
    `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/finca_rooms?room_hash=eq.${roomHash}&select=room_hash,active&limit=1`,
    {
      method: 'GET',
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        'x-finca-room': roomHash,
      },
    }
  );
  if (!res.ok) {
    throw new Error(`No se pudo verificar el código con la base de datos (${res.status}).`);
  }
  const rows = await res.json().catch(() => []);
  if (!Array.isArray(rows) || rows.length === 0 || rows[0]?.active === false) {
    throw new Error('Código de acceso inválido. Ingresa el código único registrado en la base de datos.');
  }
  return { ok: true, roomHash };
}

function mergeSnapshots(baseSnap, extraSnap) {
  const keys = [
    'trabajadores',
    'recolecciones',
    'ventas_cafe',
    'movimientos_dinero',
    'abonados',
    'abonos_pagos',
  ];
  const merged = {
    lotes: [],
    trabajadores: [],
    recolecciones: [],
    ventas_cafe: [],
    movimientos_dinero: [],
    abonados: [],
    abonos_pagos: [],
  };

  const loteMap = new Map();
  for (const l of [...(baseSnap?.lotes || []), ...(extraSnap?.lotes || [])]) {
    const name = String(l?.nombre || '').trim();
    if (!name) continue;
    const k = name.toLowerCase();
    if (!loteMap.has(k)) {
      loteMap.set(k, { id: l.id || genLocalId(), nombre: name });
    }
  }
  merged.lotes = Array.from(loteMap.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  for (const k of keys) {
    const byId = new Map();
    for (const item of baseSnap?.[k] || []) {
      if (item && item.id != null) byId.set(String(item.id), item);
    }
    for (const item of extraSnap?.[k] || []) {
      if (item && item.id != null && !byId.has(String(item.id))) {
        byId.set(String(item.id), item);
      }
    }
    merged[k] = Array.from(byId.values());
  }
  return merged;
}

export function loadOfflineSnapshot() {
  try {
    const raw = vsGet(SNAPSHOT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        lotes: [],
        trabajadores: [],
        recolecciones: [],
        ventas_cafe: [],
        movimientos_dinero: [],
        abonados: [],
        abonos_pagos: [],
        ...parsed,
      };
    }
  } catch {
    // Ignore parse errors
  }
  return {
    lotes: [],
    trabajadores: [],
    recolecciones: [],
    ventas_cafe: [],
    movimientos_dinero: [],
    abonados: [],
    abonos_pagos: [],
  };
}

export function isSnapshotEmpty(snap) {
  if (!snap || typeof snap !== 'object') return true;
  return (
    (!snap.lotes || snap.lotes.length === 0) &&
    (!snap.trabajadores || snap.trabajadores.length === 0) &&
    (!snap.recolecciones || snap.recolecciones.length === 0) &&
    (!snap.ventas_cafe || snap.ventas_cafe.length === 0) &&
    (!snap.movimientos_dinero || snap.movimientos_dinero.length === 0) &&
    (!snap.abonados || snap.abonados.length === 0) &&
    (!snap.abonos_pagos || snap.abonos_pagos.length === 0)
  );
}

export function saveOfflineSnapshot(snap) {
  vsSet(SNAPSHOT_KEY, JSON.stringify(snap));
}

export function getOfflineQueue() {
  try {
    const raw = vsGet(QUEUE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore parse errors
  }
  return [];
}

function saveOfflineQueue(queue) {
  vsSet(QUEUE_KEY, JSON.stringify(queue));
}

export function prepareOfflineOp(op) {
  const prepared = {
    ...op,
    opId: op.opId || genLocalId(),
    queuedAt: op.queuedAt || new Date().toISOString(),
  };
  if (prepared.action === 'create' && prepared.payload && typeof prepared.payload === 'object') {
    prepared.payload = {
      ...prepared.payload,
      id: prepared.payload.id || genLocalId(),
      created_at: prepared.payload.created_at || prepared.queuedAt,
    };
  }
  return prepared;
}

export function enqueueOfflineOp(op) {
  const prepared = prepareOfflineOp(op);
  applyOpToLocalSnapshot(prepared, { isLocalInteractive: true });
  const queue = getOfflineQueue();
  queue.push(prepared);
  saveOfflineQueue(queue);
  return queue.length;
}

function addOfflineLoteName(snap, rawName) {
  const nombre = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!nombre || nombre.toLowerCase() === 'general') return;
  if (!Array.isArray(snap.lotes)) snap.lotes = [];
  const exists = snap.lotes.some(
    (l) => String(l.nombre || '').trim().toLowerCase() === nombre.toLowerCase()
  );
  if (!exists) {
    snap.lotes.push({ id: genLocalId(), nombre });
    snap.lotes.sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'));
  }
}

export function applyOpToLocalSnapshot(rawOp, { isLocalInteractive = false } = {}) {
  const op = prepareOfflineOp(rawOp);
  const snap = loadOfflineSnapshot();
  const { entity, action, payload, id } = op;

  if (entity === 'lotes') {
    if (action === 'create') {
      addOfflineLoteName(snap, payload?.nombre);
    } else if (action === 'delete') {
      snap.lotes = (snap.lotes || []).filter((l) => String(l.id) !== String(id));
    }
  } else if (entity === 'trabajadores') {
    if (action === 'create' && payload) {
      const newId = payload.id || genLocalId();
      if ((snap.trabajadores || []).some((t) => String(t.id) === String(newId))) return op;
      snap.trabajadores.push({
        id: newId,
        nombre: String(payload.nombre || '').trim(),
        telefono: payload.telefono || '',
        tarifa_kg: Number(payload.tarifa_kg) || 850,
        activo: 1,
        created_at: payload.created_at || new Date().toISOString(),
      });
    } else if (action === 'update' && payload) {
      const nuevoNombre = String(payload.nombre || '').trim();
      snap.trabajadores = (snap.trabajadores || []).map((t) =>
        String(t.id) === String(id)
          ? {
              ...t,
              nombre: nuevoNombre || t.nombre,
              telefono: payload.telefono !== undefined ? payload.telefono : t.telefono,
              tarifa_kg: Number(payload.tarifa_kg) || t.tarifa_kg || 850,
            }
          : t
      );
      if (nuevoNombre) {
        const recIds = new Set();
        snap.recolecciones = (snap.recolecciones || []).map((r) => {
          if (String(r.trabajador_id) === String(id)) {
            recIds.add(String(r.id));
            return { ...r, trabajador_nombre: nuevoNombre };
          }
          return r;
        });
        snap.movimientos_dinero = (snap.movimientos_dinero || []).map((m) =>
          m.referencia_tipo === 'recoleccion' && recIds.has(String(m.referencia_id))
            ? { ...m, tercero: nuevoNombre }
            : m
        );
      }
    } else if (action === 'delete') {
      const hasPending = (snap.recolecciones || []).some(
        (r) => String(r.trabajador_id) === String(id) && !r.pagado
      );
      if (hasPending) {
        if (isLocalInteractive) {
          throw new Error(
            'Este trabajador tiene recolecciones pendientes por pagar. Márcalas como pagadas antes de retirarlo.'
          );
        }
        return;
      }
      snap.trabajadores = (snap.trabajadores || []).map((t) =>
        String(t.id) === String(id) ? { ...t, activo: 0 } : t
      );
    }
  } else if (entity === 'recolecciones') {
    if (action === 'create' && payload) {
      const newId = payload.id || genLocalId();
      if ((snap.recolecciones || []).some((r) => String(r.id) === String(newId))) return op;
      const trab = (snap.trabajadores || []).find((t) => String(t.id) === String(payload.trabajador_id));
      const kilos = Number(payload.kilos) || 0;
      const tarifa = Number(payload.tarifa_kg) || Number(trab?.tarifa_kg) || 850;
      const total = Math.round(kilos * tarifa);
      const lote = payload.lote || 'General';
      addOfflineLoteName(snap, lote);
      snap.recolecciones.unshift({
        id: newId,
        fecha: payload.fecha,
        trabajador_id: trab ? trab.id : payload.trabajador_id,
        trabajador_nombre: trab?.nombre || 'Trabajador',
        lote,
        kilos,
        tarifa_kg: tarifa,
        total_pagar: total,
        pagado: payload.pagado ? 1 : 0,
        notas: payload.notas || '',
        created_at: payload.created_at || new Date().toISOString(),
      });
      if (payload.pagado) {
        snap.movimientos_dinero.unshift({
          id: genLocalId(),
          fecha: payload.fecha,
          tipo: 'egreso',
          categoria: 'Pago a trabajadores',
          concepto: `Pago recolección ${kilos} kg (${lote})`,
          monto: total,
          metodo: payload.metodo_pago || 'Efectivo',
          tercero: trab?.nombre || '',
          referencia_tipo: 'recoleccion',
          referencia_id: newId,
          notas: payload.notas || '',
        });
      }
    } else if (action === 'update' && payload) {
      const existing = (snap.recolecciones || []).find((r) => String(r.id) === String(id));
      if (existing) {
        const trab = (snap.trabajadores || []).find((t) => String(t.id) === String(payload.trabajador_id));
        const kilos = Number(payload.kilos) || 0;
        const tarifa = Number(payload.tarifa_kg) || Number(trab?.tarifa_kg) || Number(existing.tarifa_kg) || 850;
        const total = Math.round(kilos * tarifa);
        const lote = payload.lote || 'General';
        const pagado = payload.pagado !== undefined ? (payload.pagado ? 1 : 0) : existing.pagado;
        const notas = payload.notas !== undefined ? payload.notas : existing.notas || '';
        const trabNombre = trab?.nombre || existing.trabajador_nombre || 'Trabajador';
        addOfflineLoteName(snap, lote);

        snap.recolecciones = snap.recolecciones.map((r) =>
          String(r.id) === String(id)
            ? {
                ...r,
                fecha: payload.fecha,
                trabajador_id: trab ? trab.id : payload.trabajador_id,
                trabajador_nombre: trabNombre,
                lote,
                kilos,
                tarifa_kg: tarifa,
                total_pagar: total,
                pagado,
                notas,
              }
            : r
        );

        const hasLinked = (snap.movimientos_dinero || []).some(
          (m) => m.referencia_tipo === 'recoleccion' && String(m.referencia_id) === String(id)
        );
        if (pagado === 1) {
          if (hasLinked) {
            snap.movimientos_dinero = snap.movimientos_dinero.map((m) =>
              m.referencia_tipo === 'recoleccion' && String(m.referencia_id) === String(id)
                ? {
                    ...m,
                    fecha: payload.fecha,
                    concepto: `Pago recolección ${kilos} kg (${lote})`,
                    monto: total,
                    tercero: trabNombre,
                    notas,
                  }
                : m
            );
          } else {
            snap.movimientos_dinero.unshift({
              id: genLocalId(),
              fecha: payload.fecha,
              tipo: 'egreso',
              categoria: 'Pago a trabajadores',
              concepto: `Pago recolección ${kilos} kg (${lote})`,
              monto: total,
              metodo: payload.metodo_pago || 'Efectivo',
              tercero: trabNombre,
              referencia_tipo: 'recoleccion',
              referencia_id: existing.id,
              notas,
            });
          }
        } else if (hasLinked) {
          snap.movimientos_dinero = snap.movimientos_dinero.filter(
            (m) => !(m.referencia_tipo === 'recoleccion' && String(m.referencia_id) === String(id))
          );
        }
      }
    } else if (action === 'pagar') {
      const rec = (snap.recolecciones || []).find((r) => String(r.id) === String(id));
      if (rec && !rec.pagado) {
        rec.pagado = 1;
        if (payload?.registrar_egreso !== false) {
          const exists = (snap.movimientos_dinero || []).some(
            (m) => m.referencia_tipo === 'recoleccion' && String(m.referencia_id) === String(rec.id)
          );
          if (!exists) {
            snap.movimientos_dinero.unshift({
              id: genLocalId(),
              fecha: payload?.fecha || getLocalToday(),
              tipo: 'egreso',
              categoria: 'Pago a trabajadores',
              concepto: `Pago recolección ${rec.kilos} kg (${rec.lote || 'General'})`,
              monto: Number(rec.total_pagar) || 0,
              metodo: payload?.metodo || 'Efectivo',
              tercero: rec.trabajador_nombre || '',
              referencia_tipo: 'recoleccion',
              referencia_id: rec.id,
              notas: `Recolección del ${rec.fecha}`,
            });
          }
        }
      }
    } else if (action === 'delete') {
      snap.recolecciones = (snap.recolecciones || []).filter((r) => String(r.id) !== String(id));
      snap.movimientos_dinero = (snap.movimientos_dinero || []).filter(
        (m) => !(m.referencia_tipo === 'recoleccion' && String(m.referencia_id) === String(id))
      );
    }
  } else if (entity === 'ventas') {
    if (action === 'create' && payload) {
      const newId = payload.id || genLocalId();
      if ((snap.ventas_cafe || []).some((v) => String(v.id) === String(newId))) return op;
      const kilos = Number(payload.kilos) || 0;
      const precio = Number(payload.precio_kg) || 0;
      const total = Math.round(kilos * precio);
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
        created_at: payload.created_at || new Date().toISOString(),
      });
      if (payload.registrar_ingreso !== false && payload.estado_pago !== 'Pendiente') {
        snap.movimientos_dinero.unshift({
          id: genLocalId(),
          fecha: payload.fecha,
          tipo: 'ingreso',
          categoria: 'Venta de café',
          concepto: `Venta ${kilos} kg ${payload.tipo_cafe} (${payload.modalidad})`,
          monto: total,
          metodo: payload.metodo_pago || 'Efectivo',
          tercero: payload.comprador || payload.modalidad,
          referencia_tipo: 'venta',
          referencia_id: newId,
          notas: payload.notas || '',
        });
      }
    } else if (action === 'update' && payload) {
      const existing = (snap.ventas_cafe || []).find((v) => String(v.id) === String(id));
      if (existing) {
        const kilos = Number(payload.kilos) || 0;
        const precio = Number(payload.precio_kg) || 0;
        const total = Math.round(kilos * precio);
        const estado_pago = payload.estado_pago === 'Pendiente' ? 'Pendiente' : 'Pagado';
        const metodo_pago = payload.metodo_pago || 'Efectivo';
        const comprador = payload.comprador || '';
        const notas = payload.notas || '';
        const wasPendiente = existing.estado_pago === 'Pendiente';

        snap.ventas_cafe = snap.ventas_cafe.map((v) =>
          String(v.id) === String(id)
            ? {
                ...v,
                fecha: payload.fecha,
                tipo_cafe: payload.tipo_cafe,
                kilos,
                precio_kg: precio,
                total,
                modalidad: payload.modalidad,
                comprador,
                metodo_pago,
                estado_pago,
                notas,
              }
            : v
        );

        const hasLinked = (snap.movimientos_dinero || []).some(
          (m) => m.referencia_tipo === 'venta' && String(m.referencia_id) === String(id)
        );
        if (estado_pago === 'Pagado') {
          if (hasLinked) {
            snap.movimientos_dinero = snap.movimientos_dinero.map((m) =>
              m.referencia_tipo === 'venta' && String(m.referencia_id) === String(id)
                ? {
                    ...m,
                    fecha: payload.fecha,
                    concepto: `Venta ${kilos} kg ${payload.tipo_cafe} (${payload.modalidad})`,
                    monto: total,
                    metodo: metodo_pago,
                    tercero: comprador || payload.modalidad,
                    notas,
                  }
                : m
            );
          } else if (wasPendiente) {
            snap.movimientos_dinero.unshift({
              id: genLocalId(),
              fecha: payload.fecha,
              tipo: 'ingreso',
              categoria: 'Venta de café',
              concepto: `Venta ${kilos} kg ${payload.tipo_cafe} (${payload.modalidad})`,
              monto: total,
              metodo: metodo_pago,
              tercero: comprador || payload.modalidad,
              referencia_tipo: 'venta',
              referencia_id: existing.id,
              notas,
            });
          }
        } else if (hasLinked) {
          snap.movimientos_dinero = snap.movimientos_dinero.filter(
            (m) => !(m.referencia_tipo === 'venta' && String(m.referencia_id) === String(id))
          );
        }
      }
    } else if (action === 'delete') {
      snap.ventas_cafe = (snap.ventas_cafe || []).filter((v) => String(v.id) !== String(id));
      snap.movimientos_dinero = (snap.movimientos_dinero || []).filter(
        (m) => !(m.referencia_tipo === 'venta' && String(m.referencia_id) === String(id))
      );
    }
  } else if (entity === 'movimientos') {
    if (action === 'create' && payload) {
      const newId = payload.id || genLocalId();
      if ((snap.movimientos_dinero || []).some((m) => String(m.id) === String(newId))) return op;
      snap.movimientos_dinero.unshift({
        id: newId,
        fecha: payload.fecha,
        tipo: payload.tipo,
        categoria: payload.categoria,
        concepto: payload.concepto,
        monto: Number(payload.monto) || 0,
        metodo: payload.metodo || 'Efectivo',
        tercero: payload.tercero || '',
        referencia_tipo: 'manual',
        notas: payload.notas || '',
        created_at: payload.created_at || new Date().toISOString(),
      });
    } else if (action === 'update' && payload) {
      snap.movimientos_dinero = (snap.movimientos_dinero || []).map((m) =>
        String(m.id) === String(id)
          ? {
              ...m,
              fecha: payload.fecha,
              tipo: payload.tipo,
              categoria: payload.categoria,
              concepto: payload.concepto,
              monto: Number(payload.monto) || 0,
              metodo: payload.metodo || 'Efectivo',
              tercero: payload.tercero || '',
              notas: payload.notas || '',
            }
          : m
      );
    } else if (action === 'delete') {
      const target = (snap.movimientos_dinero || []).find((m) => String(m.id) === String(id));
      if (target?.referencia_tipo === 'recoleccion' && target.referencia_id != null) {
        snap.recolecciones = (snap.recolecciones || []).map((r) =>
          String(r.id) === String(target.referencia_id) ? { ...r, pagado: 0 } : r
        );
      }
      snap.movimientos_dinero = (snap.movimientos_dinero || []).filter((m) => String(m.id) !== String(id));
    }
  } else if (entity === 'abonados') {
    if (action === 'create' && payload) {
      const newId = payload.id || genLocalId();
      if ((snap.abonados || []).some((a) => String(a.id) === String(newId))) return op;
      addOfflineLoteName(snap, payload.lote);
      const costo = Number(payload.costo) || 0;
      snap.abonados.unshift({
        id: newId,
        lote: payload.lote,
        fecha_abono: payload.fecha_abono,
        producto: payload.producto,
        cantidad: payload.cantidad || '',
        costo,
        frecuencia_dias: Number(payload.frecuencia_dias) || 90,
        proximo_abono: payload.proximo_abono,
        notas: payload.notas || '',
        created_at: payload.created_at || new Date().toISOString(),
      });
      if (payload.registrar_egreso && costo > 0) {
        snap.movimientos_dinero.unshift({
          id: genLocalId(),
          fecha: payload.fecha_abono,
          tipo: 'egreso',
          categoria: 'Compra de insumos / Abonos',
          concepto: `Abonado ${payload.lote} - ${payload.producto}`,
          monto: costo,
          metodo: payload.metodo_pago || 'Efectivo',
          tercero: 'Insumos agrícolas',
          referencia_tipo: 'abonado',
          referencia_id: newId,
          notas: payload.notas || '',
        });
      }
    } else if (action === 'update' && payload) {
      addOfflineLoteName(snap, payload.lote);
      const costo = Number(payload.costo) || 0;
      const frecuencia_dias = Number(payload.frecuencia_dias) || 90;
      snap.abonados = (snap.abonados || []).map((a) =>
        String(a.id) === String(id)
          ? {
              ...a,
              lote: payload.lote,
              fecha_abono: payload.fecha_abono,
              producto: payload.producto,
              cantidad: payload.cantidad || '',
              costo,
              frecuencia_dias,
              proximo_abono: payload.proximo_abono,
              notas: payload.notas || '',
            }
          : a
      );
      if (costo > 0) {
        snap.movimientos_dinero = (snap.movimientos_dinero || []).map((m) =>
          m.referencia_tipo === 'abonado' && String(m.referencia_id) === String(id)
            ? {
                ...m,
                fecha: payload.fecha_abono,
                concepto: `Abonado ${payload.lote} - ${payload.producto}`,
                monto: costo,
                notas: payload.notas || '',
              }
            : m
        );
      } else {
        snap.movimientos_dinero = (snap.movimientos_dinero || []).filter(
          (m) => !(m.referencia_tipo === 'abonado' && String(m.referencia_id) === String(id))
        );
      }
    } else if (action === 'delete') {
      snap.abonados = (snap.abonados || []).filter((a) => String(a.id) !== String(id));
      snap.movimientos_dinero = (snap.movimientos_dinero || []).filter(
        (m) => !(m.referencia_tipo === 'abonado' && String(m.referencia_id) === String(id))
      );
    }
  } else if (entity === 'abonos_pagos') {
    if (action === 'create' && payload) {
      const newId = payload.id || genLocalId();
      if ((snap.abonos_pagos || []).some((a) => String(a.id) === String(newId))) return op;
      const total = Number(payload.monto_total) || 0;
      const abonado = Number(payload.monto_abonado) || 0;
      snap.abonos_pagos.unshift({
        id: newId,
        fecha_abono: payload.fecha_abono,
        beneficiario: payload.beneficiario,
        concepto: payload.concepto,
        monto_total: total,
        monto_abonado: abonado,
        saldo_pendiente: Math.max(0, Math.round(total - abonado)),
        proximo_abono: payload.proximo_abono,
        metodo_pago: payload.metodo_pago || 'Efectivo',
        notas: payload.notas || '',
        created_at: payload.created_at || new Date().toISOString(),
      });
      if (payload.registrar_egreso && abonado > 0) {
        snap.movimientos_dinero.unshift({
          id: genLocalId(),
          fecha: payload.fecha_abono,
          tipo: 'egreso',
          categoria: 'Abonos y adelantos',
          concepto: `Abono: ${payload.concepto}`,
          monto: abonado,
          metodo: payload.metodo_pago || 'Efectivo',
          tercero: payload.beneficiario || '',
          referencia_tipo: 'abono_pago',
          referencia_id: newId,
          notas: payload.notas || '',
        });
      }
    } else if (action === 'update' && payload) {
      const total = Number(payload.monto_total) || 0;
      const abonado = Number(payload.monto_abonado) || 0;
      const saldo_pendiente = Math.max(0, Math.round(total - abonado));
      snap.abonos_pagos = (snap.abonos_pagos || []).map((a) =>
        String(a.id) === String(id)
          ? {
              ...a,
              fecha_abono: payload.fecha_abono,
              beneficiario: payload.beneficiario,
              concepto: payload.concepto,
              monto_total: total,
              monto_abonado: abonado,
              saldo_pendiente,
              proximo_abono: payload.proximo_abono,
              metodo_pago: payload.metodo_pago || 'Efectivo',
              notas: payload.notas || '',
            }
          : a
      );
      const linked = (snap.movimientos_dinero || []).filter(
        (m) => m.referencia_tipo === 'abono_pago' && String(m.referencia_id) === String(id)
      );
      if (linked.length === 1) {
        if (abonado > 0) {
          snap.movimientos_dinero = snap.movimientos_dinero.map((m) =>
            m.referencia_tipo === 'abono_pago' && String(m.referencia_id) === String(id)
              ? {
                  ...m,
                  fecha: payload.fecha_abono,
                  concepto: `Abono: ${payload.concepto}`,
                  monto: abonado,
                  metodo: payload.metodo_pago || 'Efectivo',
                  tercero: payload.beneficiario || '',
                  notas: payload.notas || '',
                }
              : m
          );
        } else {
          snap.movimientos_dinero = snap.movimientos_dinero.filter(
            (m) => !(m.referencia_tipo === 'abono_pago' && String(m.referencia_id) === String(id))
          );
        }
      }
    } else if (action === 'cuota' && payload) {
      const existing = (snap.abonos_pagos || []).find((a) => String(a.id) === String(id));
      const cuotaOpTag = op.opId ? `cuota-${op.opId}` : null;
      if (
        cuotaOpTag &&
        (existing?._lastCuotaOp === cuotaOpTag ||
          (snap.movimientos_dinero || []).some((m) => String(m.id) === cuotaOpTag))
      ) {
        return op;
      }
      if (existing && Number(existing.saldo_pendiente) > 0) {
        const cuota = Math.min(Number(existing.saldo_pendiente), Math.max(0, Number(payload.monto_cuota) || 0));
        const fecha_pago = payload.fecha_abono || getLocalToday();
        const nuevoAbonado = Math.round((Number(existing.monto_abonado) || 0) + cuota);
        const nuevoSaldo = Math.max(0, Math.round((Number(existing.monto_total) || 0) - nuevoAbonado));
        const metodo_pago = payload.metodo_pago || existing.metodo_pago || 'Efectivo';

        snap.abonos_pagos = snap.abonos_pagos.map((a) =>
          String(a.id) === String(id)
            ? {
                ...a,
                fecha_abono: fecha_pago,
                monto_abonado: nuevoAbonado,
                saldo_pendiente: nuevoSaldo,
                proximo_abono: payload.proximo_abono || a.proximo_abono,
                metodo_pago,
                ...(cuotaOpTag ? { _lastCuotaOp: cuotaOpTag } : {}),
              }
            : a
        );
        if (payload.registrar_egreso !== false && cuota > 0) {
          snap.movimientos_dinero.unshift({
            id: cuotaOpTag || genLocalId(),
            fecha: fecha_pago,
            tipo: 'egreso',
            categoria: 'Abonos y adelantos',
            concepto: `Cuota abono: ${existing.concepto}`,
            monto: cuota,
            metodo: metodo_pago,
            tercero: existing.beneficiario || '',
            referencia_tipo: 'abono_pago',
            referencia_id: existing.id,
            notas: existing.notas || '',
          });
        }
      }
    } else if (action === 'delete') {
      snap.abonos_pagos = (snap.abonos_pagos || []).filter((a) => String(a.id) !== String(id));
      snap.movimientos_dinero = (snap.movimientos_dinero || []).filter(
        (m) => !(m.referencia_tipo === 'abono_pago' && String(m.referencia_id) === String(id))
      );
    }
  }

  saveOfflineSnapshot(snap);
  return op;
}

export function getOfflineAbonadosWithStatus() {
  const snap = loadOfflineSnapshot();
  return (snap.abonados || []).map((a) => ({
    ...a,
    ...getDateStatus(a.proximo_abono),
  }));
}

export function getOfflineAbonosPagosWithStatus() {
  const snap = loadOfflineSnapshot();
  return (snap.abonos_pagos || []).map((a) => ({
    ...a,
    ...getDateStatus(a.proximo_abono),
  }));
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
    const key = String(r.trabajador_id);
    if (!byTrab[key]) {
      byTrab[key] = {
        id: r.trabajador_id,
        nombre: r.trabajador_nombre || 'Trabajador',
        total_kilos: 0,
        total_ganado: 0,
      };
    }
    byTrab[key].total_kilos += Number(r.kilos) || 0;
    byTrab[key].total_ganado += Number(r.total_pagar) || 0;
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
      (a.fecha_abono === prev.fecha_abono && String(a.created_at || '') >= String(prev.created_at || ''))
    ) {
      latestByLot[key] = a;
    }
  }

  const alertasAbonado = Object.values(latestByLot)
    .map((a) => ({ ...a, ...getDateStatus(a.proximo_abono) }))
    .sort((a, b) => String(a.proximo_abono || '').localeCompare(String(b.proximo_abono || '')));

  const abonosPagosProximos = (snap.abonos_pagos || [])
    .filter((a) => Number(a.saldo_pendiente) > 0)
    .map((a) => ({ ...a, ...getDateStatus(a.proximo_abono) }))
    .sort((a, b) => String(a.proximo_abono || '').localeCompare(String(b.proximo_abono || '')));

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

// ============================================================================
// SINCRONIZACIÓN CLIENTE CELULAR (Android / iPhone)
// ============================================================================
export async function syncMobileWithSupabase(syncCodeOverride = '') {
  const cfg = loadLocalSyncConfig();
  const syncCode = String(syncCodeOverride || cfg.syncCode || '').trim().toUpperCase();
  if (!syncCode || syncCode.length < 4) {
    throw new Error('Ingresa el código de verificación de tu finca en Ajustes.');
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

  // 1. Subir cola offline pendiente del celular -> PC (o latido cada 45s para mostrar que está en línea)
  const queueSnapshot = getOfflineQueue().map((op) => prepareOfflineOp(op));
  let pushedCount = 0;
  const lastHb = Number(vsGet('fc_last_hb_ts') || 0);
  const needsHeartbeat = Date.now() - lastHb > 45000;

  if (queueSnapshot.length > 0 || needsHeartbeat) {
    const packed = await packPayload(
      {
        ops: queueSnapshot,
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
      if (pushRes.status === 409 || pushRes.status === 401 || pushRes.status === 403) {
        throw new Error('Código de acceso inválido. Ingresa el código único registrado en la base de datos.');
      }
      throw new Error(`No se pudieron subir los cambios (${pushRes.status}).`);
    }
    pushedCount = queueSnapshot.length;
    if (pushedCount > 0) {
      const sentIds = new Set(queueSnapshot.map((o) => o.opId));
      const remaining = getOfflineQueue().filter((o) => !sentIds.has(o.opId));
      saveOfflineQueue(remaining);
    }
    vsSet('fc_last_hb_ts', String(Date.now()));
  }

  // 2. Hidratar último snapshot del PC y reproducir cambios pendientes en cola de celulares (incluso si el PC está apagado)
  let pulledSnapshot = false;
  const [pullRes, pendingPcRes] = await Promise.all([
    fetch(
      `${restBase}?room_hash=eq.${roomHash}&target=eq.mobile&select=id,payload_enc,created_at&order=created_at.desc&limit=1`,
      { method: 'GET', headers }
    ),
    fetch(
      `${restBase}?room_hash=eq.${roomHash}&target=eq.pc&select=id,payload_enc,created_at&order=created_at.asc`,
      { method: 'GET', headers }
    ),
  ]);

  if (!pullRes.ok) {
    throw new Error(`No se pudieron descargar datos de la finca (${pullRes.status}).`);
  }
  const rows = await pullRes.json();
  const pendingPcRows = pendingPcRes.ok ? await pendingPcRes.json().catch(() => []) : [];
  const appliedList = loadAppliedOpIds();
  const appliedSet = new Set(appliedList);

  if (rows.length > 0) {
    const latest = rows[0];
    const lastApplied = vsGet('fc_last_snap_id');
    if (String(latest.id) !== String(lastApplied || '')) {
      const snap = await unpackPayload(latest.payload_enc, syncCode);
      saveOfflineSnapshot(snap);
      vsSet('fc_last_snap_id', String(latest.id));
      pulledSnapshot = true;

      // Reproducir cualquier cambio en tránsito (target=pc) o cola local sobre la nueva base
      for (const row of Array.isArray(pendingPcRows) ? pendingPcRows : []) {
        try {
          const decoded = await unpackPayload(row.payload_enc, syncCode);
          for (const op of Array.isArray(decoded?.ops) ? decoded.ops : []) {
            applyOpToLocalSnapshot(op, { isLocalInteractive: false });
            if (op?.opId && !appliedSet.has(`op:${op.opId}`)) {
              appliedSet.add(`op:${op.opId}`);
              appliedList.push(`op:${op.opId}`);
            }
          }
          if (!appliedSet.has(`row:${row.id}`)) {
            appliedSet.add(`row:${row.id}`);
            appliedList.push(`row:${row.id}`);
          }
        } catch {
          // Ignorar paquete ilegible
        }
      }
      for (const localOp of getOfflineQueue()) {
        applyOpToLocalSnapshot(localOp, { isLocalInteractive: false });
      }
      saveAppliedOpIds(appliedList);
    }
  }

  // Si no hubo snapshot nuevo del PC (ej. PC apagado), sincronizar cambios entre celulares en tiempo real
  if (!pulledSnapshot && Array.isArray(pendingPcRows) && pendingPcRows.length > 0) {
    let changedFromPeers = false;
    for (const row of pendingPcRows) {
      const rowKey = `row:${row.id}`;
      if (appliedSet.has(rowKey)) continue;
      try {
        const decoded = await unpackPayload(row.payload_enc, syncCode);
        for (const op of Array.isArray(decoded?.ops) ? decoded.ops : []) {
          const opKey = op?.opId ? `op:${op.opId}` : null;
          if (opKey && appliedSet.has(opKey)) continue;
          applyOpToLocalSnapshot(op, { isLocalInteractive: false });
          changedFromPeers = true;
          if (opKey) {
            appliedSet.add(opKey);
            appliedList.push(opKey);
          }
        }
        appliedSet.add(rowKey);
        appliedList.push(rowKey);
      } catch {
        // Ignorar paquete ilegible
      }
    }
    if (changedFromPeers) {
      pulledSnapshot = true;
    }
    saveAppliedOpIds(appliedList);
  }

  const lastSyncAt = new Date().toISOString();
  if (pushedCount > 0 || pulledSnapshot || !cfg.lastSyncAt) {
    saveLocalSyncConfig({ syncCode, lastSyncAt, supabaseUrl, supabaseKey });
  }

  return {
    ok: true,
    pushedCount,
    pulledSnapshot,
    lastSyncAt,
  };
}

// ============================================================================
// MODO PC NATIVO PARA TAURI (actúa como servidor principal sin Node.js)
// ============================================================================
export function getLocalConnectedDevices() {
  try {
    const raw = vsGet(DEVICES_KEY);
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
  vsSet(DEVICES_KEY, JSON.stringify(next.slice(0, 30)));
}

export function removeLocalConnectedDevice(deviceId) {
  const id = String(deviceId || '').trim();
  const next = getLocalConnectedDevices().filter((d) => d.deviceId !== id);
  vsSet(DEVICES_KEY, JSON.stringify(next));
  return next;
}

function loadAppliedOpIds() {
  try {
    const raw = vsGet(APPLIED_OPS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveAppliedOpIds(ids) {
  vsSet(APPLIED_OPS_KEY, JSON.stringify(ids.slice(-500)));
}

export async function syncPcLocalWithSupabase(syncCodeOverride = '') {
  const cfg = loadLocalSyncConfig();
  const syncCode = String(syncCodeOverride || cfg.syncCode || '').trim().toUpperCase();
  if (!syncCode || syncCode.length < 4) {
    throw new Error('Ingresa el código de verificación de tu finca en Ajustes.');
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

  // 0. HIDRATACIÓN SEGURA: si este PC está recién instalado/vacío y nunca ha publicado en esta sala,
  //    recuperar primero cualquier snapshot existente en target=mobile para NUNCA sobrescribir la nube con vacío.
  const initialSnap = loadOfflineSnapshot();
  const lastSigBefore = vsGet('fc_last_pc_snap_sig') || '';
  let cloudHasMobileSnap = false;

  if (!lastSigBefore) {
    const existingRes = await fetch(
      `${restBase}?room_hash=eq.${roomHash}&target=eq.mobile&select=id,payload_enc,created_at&order=created_at.desc&limit=1`,
      { method: 'GET', headers }
    );
    if (existingRes.ok) {
      const existingRows = await existingRes.json().catch(() => []);
      if (Array.isArray(existingRows) && existingRows.length > 0) {
        cloudHasMobileSnap = true;
        try {
          const cloudSnap = await unpackPayload(existingRows[0].payload_enc, syncCode);
          if (isSnapshotEmpty(initialSnap)) {
            saveOfflineSnapshot(cloudSnap);
            vsSet('fc_last_pc_snap_sig', JSON.stringify(loadOfflineSnapshot()));
          } else {
            const combined = mergeSnapshots(cloudSnap, initialSnap);
            saveOfflineSnapshot(combined);
          }
        } catch {
          // Ignorar si no se pudo descifrar
        }
      }
    }
  }

  // 1. Descargar e integrar de forma idempotente los cambios pendientes enviados desde los celulares (target=pc)
  const pullRes = await fetch(
    `${restBase}?room_hash=eq.${roomHash}&target=eq.pc&select=id,payload_enc,created_at&order=created_at.asc`,
    { method: 'GET', headers }
  );
  if (!pullRes.ok) {
    throw new Error(`No se pudo consultar la nube (${pullRes.status}).`);
  }
  const incoming = await pullRes.json();
  let pulledCount = 0;
  const appliedList = loadAppliedOpIds();
  const appliedSet = new Set(appliedList);

  for (const row of incoming) {
    const rowKey = `row:${row.id}`;
    let decoded = null;
    try {
      decoded = await unpackPayload(row.payload_enc, syncCode);
    } catch {
      // Paquete inválido o de otro código; limpiarlo para que no bloquee la cola
      await fetch(`${restBase}?id=eq.${encodeURIComponent(row.id)}`, { method: 'DELETE', headers }).catch(() => {});
      continue;
    }

    if (decoded?.deviceId) {
      recordLocalConnectedDevice({
        deviceId: decoded.deviceId,
        deviceName: decoded.deviceName || 'Celular',
        lastSeen: new Date().toISOString(),
      });
    }

    if (!appliedSet.has(rowKey)) {
      const ops = Array.isArray(decoded?.ops) ? decoded.ops : [];
      for (const op of ops) {
        const opKey = op?.opId ? `op:${op.opId}` : null;
        if (opKey && appliedSet.has(opKey)) continue;
        applyOpToLocalSnapshot(op, { isLocalInteractive: false });
        pulledCount += 1;
        if (opKey) {
          appliedSet.add(opKey);
          appliedList.push(opKey);
        }
      }
      appliedSet.add(rowKey);
      appliedList.push(rowKey);
      saveAppliedOpIds(appliedList);
    }

    await fetch(`${restBase}?id=eq.${encodeURIComponent(row.id)}`, {
      method: 'DELETE',
      headers,
    });
  }

  // 2. Publicar snapshot actualizado SOLO cuando hubo cambios reales (ahorra tráfico en reposo)
  //    y de forma ATÓMICA: POST primero, DELETE de anteriores después.
  const snap = loadOfflineSnapshot();
  const snapSig = JSON.stringify(snap);
  const currentLastSig = vsGet('fc_last_pc_snap_sig') || '';
  const shouldPush = pulledCount > 0 || snapSig !== currentLastSig || (!currentLastSig && !cloudHasMobileSnap && !isSnapshotEmpty(snap));

  if (shouldPush) {
    const packed = await packPayload(
      {
        v: 1,
        hubDeviceId: cfg.deviceId || getOrCreateDeviceId(),
        updatedAt: new Date().toISOString(),
        ...snap,
      },
      syncCode
    );

    const pushRes = await fetch(restBase, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        room_hash: roomHash,
        sender: 'pc',
        target: 'mobile',
        payload_enc: packed,
      }),
    });
    if (!pushRes.ok) {
      if (pushRes.status === 409 || pushRes.status === 401 || pushRes.status === 403) {
        throw new Error('Código de acceso inválido. Ingresa el código único registrado en la base de datos.');
      }
      throw new Error(`No se pudieron subir los datos (${pushRes.status}).`);
    }
    const inserted = await pushRes.json().catch(() => []);
    const newId = Array.isArray(inserted) && inserted[0]?.id ? inserted[0].id : null;

    if (newId) {
      await fetch(
        `${restBase}?room_hash=eq.${roomHash}&sender=eq.pc&target=eq.mobile&id=neq.${encodeURIComponent(newId)}`,
        { method: 'DELETE', headers }
      ).catch(() => {});
    }

    vsSet('fc_last_pc_snap_sig', snapSig);
    vsSet('fc_last_pc_push_ts', String(Date.now()));
  }

  const lastSyncAt = new Date().toISOString();
  if (pulledCount > 0 || shouldPush || !cfg.lastSyncAt) {
    saveLocalSyncConfig({ syncCode, lastSyncAt, supabaseUrl, supabaseKey });
  }

  return {
    ok: true,
    pulledCount,
    pushed: shouldPush,
    lastSyncAt,
  };
}
