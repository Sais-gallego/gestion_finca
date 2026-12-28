const crypto = require('node:crypto');
const zlib = require('node:zlib');

const SUPABASE_URL = 'https://xvvjvhghwunrbxymxjlw.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_dW1zcnUGk4WLIwgAgyLOIQ_3hGTGxxq';
const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function normalizeSyncCode(code) {
  return String(code || '').trim().toUpperCase();
}

function generateSyncCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `FINCA-${suffix}`;
}

function deriveRoomHash(syncCode) {
  const norm = normalizeSyncCode(syncCode);
  return crypto.createHash('sha256').update(`finca-room:${norm}`, 'utf8').digest('hex');
}

function deriveAesKey(syncCode, salt) {
  const norm = normalizeSyncCode(syncCode);
  return crypto.pbkdf2Sync(norm, salt, PBKDF2_ITERATIONS, 32, 'sha256');
}

function toBase64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (b64.length % 4)) % 4;
  return Buffer.from(b64 + '='.repeat(pad), 'base64');
}

function packPayload(obj, syncCode) {
  const jsonBuf = Buffer.from(JSON.stringify(obj), 'utf8');
  const compressed = zlib.deflateRawSync(jsonBuf);
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const key = deriveAesKey(syncCode, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Layout matches Web Crypto AES-GCM natively: salt(16) | iv(12) | ciphertext | tag(16)
  return toBase64Url(Buffer.concat([salt, iv, ciphertext, tag]));
}

function unpackPayload(encodedStr, syncCode) {
  const buf = fromBase64Url(encodedStr);
  if (buf.length <= SALT_BYTES + IV_BYTES + TAG_BYTES) {
    throw new Error('Paquete cifrado inválido o incompleto.');
  }
  const salt = buf.subarray(0, SALT_BYTES);
  const iv = buf.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const tag = buf.subarray(buf.length - TAG_BYTES);
  const ciphertext = buf.subarray(SALT_BYTES + IV_BYTES, buf.length - TAG_BYTES);
  const key = deriveAesKey(syncCode, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const jsonBuf = zlib.inflateRawSync(compressed);
  return JSON.parse(jsonBuf.toString('utf8'));
}

function getRelayHeaders(supabaseKey, roomHash, extra = {}) {
  return {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    'x-finca-room': roomHash,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function applyMobileOp(db, op) {
  const { entity, action, payload, id } = op || {};
  if (!entity || !action) return;

  if (entity === 'trabajadores') {
    if (action === 'create' && payload) {
      db.run(
        'INSERT INTO trabajadores (nombre, telefono, tarifa_kg) VALUES (?, ?, ?)',
        String(payload.nombre || '').trim(),
        String(payload.telefono || '').trim(),
        Number(payload.tarifa_kg) || 850
      );
    } else if (action === 'update' && id && payload) {
      db.run(
        'UPDATE trabajadores SET nombre = ?, telefono = ?, tarifa_kg = ? WHERE id = ?',
        String(payload.nombre || '').trim(),
        String(payload.telefono || '').trim(),
        Number(payload.tarifa_kg) || 850,
        Number(id)
      );
    } else if (action === 'delete' && id) {
      const pending = db.get(
        'SELECT COUNT(*) AS count FROM recolecciones WHERE trabajador_id = ? AND pagado = 0',
        Number(id)
      );
      if (!pending || pending.count === 0) {
        db.run('UPDATE trabajadores SET activo = 0 WHERE id = ?', Number(id));
      }
    }
    return;
  }

  if (entity === 'recolecciones') {
    if (action === 'create' && payload) {
      const trabId = Number(payload.trabajador_id);
      const trab = db.get('SELECT * FROM trabajadores WHERE id = ?', trabId);
      const kilos = Number(payload.kilos) || 0;
      const tarifa = Number(payload.tarifa_kg) || Number(trab?.tarifa_kg) || 850;
      const total = Math.round(kilos * tarifa);
      const pagadoInt = payload.pagado ? 1 : 0;
      const res = db.run(
        'INSERT INTO recolecciones (fecha, trabajador_id, lote, kilos, tarifa_kg, total_pagar, pagado, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        payload.fecha,
        trabId,
        payload.lote || 'General',
        kilos,
        tarifa,
        total,
        pagadoInt,
        payload.notas || ''
      );
      if (pagadoInt === 1) {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          payload.fecha,
          'egreso',
          'Pago a trabajadores',
          `Pago recolección ${kilos} kg (${payload.lote || 'General'})`,
          total,
          payload.metodo_pago || 'Efectivo',
          trab?.nombre || '',
          'recoleccion',
          res.lastInsertRowid,
          payload.notas || ''
        );
      }
    } else if (action === 'pagar' && id) {
      const rec = db.get(
        'SELECT r.*, t.nombre AS trabajador_nombre FROM recolecciones r JOIN trabajadores t ON t.id = r.trabajador_id WHERE r.id = ?',
        Number(id)
      );
      if (rec && rec.pagado === 0) {
        db.run('UPDATE recolecciones SET pagado = 1 WHERE id = ?', Number(id));
        const linked = db.get(
          "SELECT id FROM movimientos_dinero WHERE referencia_tipo = 'recoleccion' AND referencia_id = ?",
          Number(id)
        );
        if (!linked && payload?.registrar_egreso !== false) {
          db.run(
            'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            payload?.fecha || new Date().toISOString().slice(0, 10),
            'egreso',
            'Pago a trabajadores',
            `Pago recolección ${rec.kilos} kg (${rec.lote})`,
            rec.total_pagar,
            payload?.metodo || 'Efectivo',
            rec.trabajador_nombre,
            'recoleccion',
            rec.id,
            `Recolección del ${rec.fecha}`
          );
        }
      }
    } else if (action === 'delete' && id) {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'recoleccion' AND referencia_id = ?", Number(id));
      db.run('DELETE FROM recolecciones WHERE id = ?', Number(id));
    }
    return;
  }

  if (entity === 'ventas') {
    if (action === 'create' && payload) {
      const kilos = Number(payload.kilos) || 0;
      const precio = Number(payload.precio_kg) || 0;
      const total = Math.round(kilos * precio);
      const estado = payload.estado_pago === 'Pendiente' ? 'Pendiente' : 'Pagado';
      const res = db.run(
        'INSERT INTO ventas_cafe (fecha, tipo_cafe, kilos, precio_kg, total, modalidad, comprador, metodo_pago, estado_pago, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        payload.fecha,
        payload.tipo_cafe,
        kilos,
        precio,
        total,
        payload.modalidad,
        payload.comprador || '',
        payload.metodo_pago || 'Efectivo',
        estado,
        payload.notas || ''
      );
      if (payload.registrar_ingreso !== false && estado === 'Pagado') {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          payload.fecha,
          'ingreso',
          'Venta de café',
          `Venta ${kilos} kg ${payload.tipo_cafe} (${payload.modalidad})`,
          total,
          payload.metodo_pago || 'Efectivo',
          payload.comprador || payload.modalidad,
          'venta',
          res.lastInsertRowid,
          payload.notas || ''
        );
      }
    } else if (action === 'delete' && id) {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'venta' AND referencia_id = ?", Number(id));
      db.run('DELETE FROM ventas_cafe WHERE id = ?', Number(id));
    }
    return;
  }

  if (entity === 'movimientos') {
    if (action === 'create' && payload) {
      db.run(
        'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        payload.fecha,
        payload.tipo,
        payload.categoria,
        payload.concepto,
        Number(payload.monto) || 0,
        payload.metodo || 'Efectivo',
        payload.tercero || '',
        'manual',
        payload.notas || ''
      );
    } else if (action === 'delete' && id) {
      db.run('DELETE FROM movimientos_dinero WHERE id = ?', Number(id));
    }
    return;
  }

  if (entity === 'abonados') {
    if (action === 'create' && payload) {
      const costo = Number(payload.costo) || 0;
      const res = db.run(
        'INSERT INTO abonados (lote, fecha_abono, producto, cantidad, costo, frecuencia_dias, proximo_abono, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        payload.lote,
        payload.fecha_abono,
        payload.producto,
        payload.cantidad || '',
        costo,
        Number(payload.frecuencia_dias) || 90,
        payload.proximo_abono,
        payload.notas || ''
      );
      if (payload.registrar_egreso && costo > 0) {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          payload.fecha_abono,
          'egreso',
          'Compra de insumos / Abonos',
          `Abonado ${payload.lote} - ${payload.producto}`,
          costo,
          payload.metodo_pago || 'Efectivo',
          'Insumos agrícolas',
          'abonado',
          res.lastInsertRowid,
          payload.notas || ''
        );
      }
    } else if (action === 'delete' && id) {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'abonado' AND referencia_id = ?", Number(id));
      db.run('DELETE FROM abonados WHERE id = ?', Number(id));
    }
    return;
  }

  if (entity === 'abonos_pagos') {
    if (action === 'create' && payload) {
      const total = Number(payload.monto_total) || 0;
      const abonado = Number(payload.monto_abonado) || 0;
      const saldo = Math.max(0, Math.round(total - abonado));
      const res = db.run(
        'INSERT INTO abonos_pagos (fecha_abono, beneficiario, concepto, monto_total, monto_abonado, saldo_pendiente, proximo_abono, metodo_pago, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        payload.fecha_abono,
        payload.beneficiario,
        payload.concepto,
        total,
        abonado,
        saldo,
        payload.proximo_abono,
        payload.metodo_pago || 'Efectivo',
        payload.notas || ''
      );
      if (payload.registrar_egreso && abonado > 0) {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          payload.fecha_abono,
          'egreso',
          'Abonos y adelantos',
          `Abono: ${payload.concepto}`,
          abonado,
          payload.metodo_pago || 'Efectivo',
          payload.beneficiario,
          'abono_pago',
          res.lastInsertRowid,
          payload.notas || ''
        );
      }
    } else if (action === 'delete' && id) {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'abono_pago' AND referencia_id = ?", Number(id));
      db.run('DELETE FROM abonos_pagos WHERE id = ?', Number(id));
    }
  }
}

function getConnectedDevices(db) {
  try {
    const row = db.get("SELECT valor FROM configuracion WHERE clave = 'connected_devices'");
    const list = row?.valor ? JSON.parse(row.valor) : [];
    return Array.isArray(list)
      ? list.sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')))
      : [];
  } catch {
    return [];
  }
}

function recordConnectedDevice(db, info) {
  const deviceId = String(info?.deviceId || '').trim().slice(0, 80);
  if (!deviceId) return;
  const deviceName = String(info?.deviceName || 'Celular').trim().slice(0, 60) || 'Celular';
  const lastSeen = info?.lastSeen || new Date().toISOString();
  const list = getConnectedDevices(db).filter((d) => d.deviceId !== deviceId);
  list.unshift({ deviceId, deviceName, lastSeen });
  const trimmed = list.slice(0, 30);
  db.run(
    "INSERT INTO configuracion (clave, valor) VALUES ('connected_devices', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
    JSON.stringify(trimmed)
  );
}

function removeConnectedDevice(db, deviceId) {
  const id = String(deviceId || '').trim();
  const next = getConnectedDevices(db).filter((d) => d.deviceId !== id);
  db.run(
    "INSERT INTO configuracion (clave, valor) VALUES ('connected_devices', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
    JSON.stringify(next)
  );
  return next;
}

function buildPcSnapshot(db) {
  return {
    v: 1,
    updatedAt: new Date().toISOString(),
    lotes: db.all('SELECT id, nombre FROM lotes ORDER BY nombre ASC'),
    trabajadores: db.all('SELECT * FROM trabajadores ORDER BY nombre ASC'),
    recolecciones: db.all(
      'SELECT r.*, t.nombre AS trabajador_nombre, t.activo AS trabajador_activo FROM recolecciones r JOIN trabajadores t ON t.id = r.trabajador_id ORDER BY r.fecha DESC, r.id DESC'
    ),
    ventas_cafe: db.all('SELECT * FROM ventas_cafe ORDER BY fecha DESC, id DESC'),
    movimientos_dinero: db.all('SELECT * FROM movimientos_dinero ORDER BY fecha DESC, id DESC'),
    abonados: db.all('SELECT * FROM abonados ORDER BY fecha_abono DESC, id DESC'),
    abonos_pagos: db.all('SELECT * FROM abonos_pagos ORDER BY fecha_abono DESC, id DESC'),
  };
}

async function syncPcWithSupabase(
  db,
  { syncCode, supabaseUrl = SUPABASE_URL, supabaseKey = DEFAULT_SUPABASE_KEY }
) {
  const normCode = normalizeSyncCode(syncCode);
  if (!normCode || normCode.length < 4) {
    throw new Error('Configura un código de sincronización válido (mínimo 4 caracteres).');
  }
  if (!supabaseKey || supabaseKey.startsWith('__')) {
    throw new Error('Clave pública de Supabase no configurada.');
  }

  const roomHash = deriveRoomHash(normCode);
  const restBase = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/finca_sync_relay`;
  const headers = getRelayHeaders(supabaseKey, roomHash);

  // 1. Descargar cambios pendientes enviados desde el celular (target=pc)
  const pullRes = await fetch(
    `${restBase}?room_hash=eq.${roomHash}&target=eq.pc&select=id,payload_enc,created_at&order=created_at.asc`,
    { method: 'GET', headers }
  );
  if (!pullRes.ok) {
    const txt = await pullRes.text().catch(() => '');
    throw new Error(`No se pudo consultar Supabase (${pullRes.status}): ${txt.slice(0, 120)}`);
  }
  const incoming = await pullRes.json();
  let pulledCount = 0;

  for (const row of incoming) {
    const decoded = unpackPayload(row.payload_enc, normCode);
    if (decoded?.deviceId) {
      recordConnectedDevice(db, {
        deviceId: decoded.deviceId,
        deviceName: decoded.deviceName || 'Celular',
        lastSeen: new Date().toISOString(),
      });
    }
    const ops = Array.isArray(decoded?.ops) ? decoded.ops : [];
    if (ops.length > 0) {
      db.transaction(() => {
        for (const op of ops) {
          applyMobileOp(db, op);
        }
      });
      pulledCount += ops.length;
    }
    // Eliminar de Supabase SOLO después de guardar correctamente en el PC
    await fetch(`${restBase}?id=eq.${encodeURIComponent(row.id)}`, {
      method: 'DELETE',
      headers,
    });
  }

  // 2. Comprimir y cifrar snapshot actual del PC y dejarlo listo para que el celular lo descargue
  const snapshot = buildPcSnapshot(db);
  const packed = packPayload(snapshot, normCode);

  // Reemplazar snapshot anterior aún no descargado para mantener Supabase limpio y liviano
  await fetch(`${restBase}?room_hash=eq.${roomHash}&sender=eq.pc&target=eq.mobile`, {
    method: 'DELETE',
    headers,
  });

  const pushRes = await fetch(restBase, {
    method: 'POST',
    headers: getRelayHeaders(supabaseKey, roomHash, { Prefer: 'return=minimal' }),
    body: JSON.stringify({
      room_hash: roomHash,
      sender: 'pc',
      target: 'mobile',
      payload_enc: packed,
    }),
  });
  if (!pushRes.ok) {
    const txt = await pushRes.text().catch(() => '');
    throw new Error(`Error subiendo datos cifrados a Supabase (${pushRes.status}): ${txt.slice(0, 120)}`);
  }

  const lastSyncAt = new Date().toISOString();
  db.run(
    "INSERT INTO configuracion (clave, valor) VALUES ('sync_last_at', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
    lastSyncAt
  );

  return {
    ok: true,
    pulledCount,
    pushedChars: packed.length,
    lastSyncAt,
  };
}

module.exports = {
  SUPABASE_URL,
  DEFAULT_SUPABASE_KEY,
  normalizeSyncCode,
  generateSyncCode,
  deriveRoomHash,
  packPayload,
  unpackPayload,
  buildPcSnapshot,
  syncPcWithSupabase,
  getConnectedDevices,
  removeConnectedDevice,
};
