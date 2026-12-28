const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const express = require('express');
const { addDays } = require('./secure-db');
const {
  isValidDate,
  cleanText,
  positiveNumber,
  positiveIntId,
  ValidationError,
} = require('./validators');
const {
  getLocalToday,
  isLoopbackRequest,
  hostHeaderGuard,
  securityHeaders,
  sameOriginCors,
  hashPassword,
  verifyPassword,
  createAuthMiddleware,
} = require('./security');
const {
  SUPABASE_URL,
  DEFAULT_SUPABASE_KEY,
  normalizeSyncCode,
  generateSyncCode,
  syncPcWithSupabase,
  getConnectedDevices,
  removeConnectedDevice,
} = require('./supabase-relay');

function getLanUrls(port) {
  if (!port) return [];
  const nets = os.networkInterfaces();
  const urls = [];
  for (const list of Object.values(nets)) {
    if (!Array.isArray(list)) continue;
    for (const net of list) {
      const family = typeof net.family === 'string' ? net.family : net.family === 4 ? 'IPv4' : '';
      if (family === 'IPv4' && !net.internal && net.address) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

function dateFilterClause(column, desde, hasta, params) {
  if (desde && !isValidDate(desde)) throw new ValidationError('Fecha "desde" inválida.');
  if (hasta && !isValidDate(hasta)) throw new ValidationError('Fecha "hasta" inválida.');
  if (desde && hasta && desde > hasta) {
    throw new ValidationError('La fecha "Desde" no puede ser mayor que "Hasta".');
  }
  const clauses = [];
  if (desde) {
    clauses.push(`${column} >= ?`);
    params.push(desde);
  }
  if (hasta) {
    clauses.push(`${column} <= ?`);
    params.push(hasta);
  }
  return clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
}

function getDateStatus(proximoDate) {
  const today = getLocalToday();
  const diffMs = new Date(`${proximoDate}T12:00:00`) - new Date(`${today}T12:00:00`);
  const diasRestantes = Math.round(diffMs / (1000 * 60 * 60 * 24));
  if (diasRestantes < 0) {
    return { estado: 'vencido', dias_restantes: diasRestantes };
  }
  if (diasRestantes <= 15) {
    return { estado: 'proximo', dias_restantes: diasRestantes };
  }
  return { estado: 'al_dia', dias_restantes: diasRestantes };
}

function assertDate(val, field = 'fecha') {
  if (!isValidDate(val)) {
    throw new ValidationError(`La "${field}" debe tener formato YYYY-MM-DD válido.`);
  }
  return val;
}

function createExpressApp(db, { distDir, appMeta } = {}) {
  const app = express();
  const auth = createAuthMiddleware(db);

  app.disable('x-powered-by');
  app.use(hostHeaderGuard);
  app.use(securityHeaders);
  app.use(sameOriginCors);
  app.use(express.json({ limit: '100kb' }));
  app.use(auth.requireAuthAndCsrf);

  app.get('/api/app-info', (req, res) => {
    const isLocal = isLoopbackRequest(req);
    const isElectronUa = /Electron/i.test(req.headers['user-agent'] || '');
    const session = auth.getSession(req);
    const activePort =
      (typeof appMeta?.getPort === 'function' ? appMeta.getPort() : null) ||
      req.socket?.localPort ||
      null;

    res.json({
      version: appMeta?.version || '1.0.0',
      isDesktop: Boolean(appMeta?.isDesktop) && isLocal && isElectronUa,
      isLocalHost: isLocal,
      mobileAccessEnabled: auth.isMobileAccessEnabled(),
      lanUrls: isLocal || Boolean(session) ? getLanUrls(activePort) : [],
    });
  });

  // Descarga directa del APK para el código QR en el celular (sin pedir sesión)
  app.get('/descargar/Finca-Cafetera.apk', (req, res) => {
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'Finca-Cafetera.apk') : null,
      path.join(__dirname, 'mobile', 'Finca-Cafetera.apk'),
      path.join(__dirname, '..', 'release', 'Finca-Cafetera-1.0.0.apk'),
      path.join(__dirname, '..', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
    ].filter(Boolean);
    const apkFile = candidates.find((p) => fs.existsSync(p));
    if (!apkFile) {
      return res.status(404).send('El instalador del celular aún no está disponible.');
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="Finca-Cafetera.apk"');
    return res.sendFile(apkFile);
  });

  app.post('/api/mobile-access', (req, res) => {
    if (!isLoopbackRequest(req)) {
      return res.status(403).json({
        error: 'El acceso Wi-Fi solo puede activarse o pausarse desde el computador principal.',
      });
    }
    const enabled = Boolean(req.body?.enabled);
    db.run(
      "INSERT INTO configuracion (clave, valor) VALUES ('acceso_movil', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
      enabled ? '1' : '0'
    );
    return res.json({ ok: true, mobileAccessEnabled: enabled });
  });

  function getSyncSettings() {
    const enabledRow = db.get("SELECT valor FROM configuracion WHERE clave = 'sync_enabled'");
    const enabled = enabledRow ? enabledRow.valor !== '0' : true;
    const codeRow = db.get("SELECT valor FROM configuracion WHERE clave = 'sync_code'");
    let syncCode = codeRow?.valor || '';
    if (!syncCode && enabled) {
      syncCode = generateSyncCode();
      db.run(
        "INSERT INTO configuracion (clave, valor) VALUES ('sync_code', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
        syncCode
      );
    }
    const lastRow = db.get("SELECT valor FROM configuracion WHERE clave = 'sync_last_at'");
    return {
      syncCode,
      enabled,
      lastSyncAt: lastRow?.valor || null,
      supabaseUrl: SUPABASE_URL,
      supabaseKey: DEFAULT_SUPABASE_KEY,
    };
  }

  let syncTimer = null;
  function scheduleBackgroundSync() {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      try {
        const s = getSyncSettings();
        if (s.enabled && s.syncCode && !s.supabaseKey.startsWith('__')) {
          syncPcWithSupabase(db, s).catch(() => {});
        }
      } catch {
        // Offline / sin conexión: seguirá trabajando local
      }
    }, 5000);
  }

  app.get('/api/sync/config', (req, res) => {
    res.json(getSyncSettings());
  });

  app.get('/api/sync/devices', (req, res) => {
    res.json({ devices: getConnectedDevices(db) });
  });

  app.delete('/api/sync/devices/:deviceId', (req, res) => {
    const devices = removeConnectedDevice(db, req.params.deviceId);
    res.json({ ok: true, devices });
  });

  app.post('/api/sync/config', (req, res) => {
    const current = getSyncSettings();
    const nextCode =
      req.body?.syncCode !== undefined
        ? normalizeSyncCode(req.body.syncCode)
        : current.syncCode;
    const nextEnabled =
      req.body?.enabled !== undefined ? Boolean(req.body.enabled) : current.enabled;
    if (nextCode === '' && nextEnabled === false) {
      db.run("DELETE FROM configuracion WHERE clave IN ('sync_code', 'sync_last_at')");
      db.run(
        "INSERT INTO configuracion (clave, valor) VALUES ('sync_enabled', '0') ON CONFLICT(clave) DO UPDATE SET valor = '0'"
      );
      return res.json({
        syncCode: '',
        enabled: false,
        lastSyncAt: null,
        supabaseUrl: SUPABASE_URL,
        supabaseKey: DEFAULT_SUPABASE_KEY,
      });
    }
    if (nextCode.length < 4 || nextCode.length > 40) {
      throw new ValidationError('El código de finca debe tener entre 4 y 40 caracteres.');
    }
    db.run(
      "INSERT INTO configuracion (clave, valor) VALUES ('sync_code', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
      nextCode
    );
    db.run(
      "INSERT INTO configuracion (clave, valor) VALUES ('sync_enabled', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
      nextEnabled ? '1' : '0'
    );
    return res.json(getSyncSettings());
  });

  app.post('/api/sync/now', async (req, res) => {
    const current = getSyncSettings();
    const syncCode = req.body?.syncCode
      ? normalizeSyncCode(req.body.syncCode)
      : current.syncCode;
    try {
      const result = await syncPcWithSupabase(db, {
        ...current,
        syncCode,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  app.post('/api/check-updates', async (req, res) => {
    if (!appMeta?.checkForUpdates || !isLoopbackRequest(req)) {
      return res.json({
        status: 'web',
        message: 'Las actualizaciones automáticas se gestionan en la app de escritorio (.exe).',
      });
    }
    try {
      const result = await appMeta.checkForUpdates(true);
      res.json(result);
    } catch (err) {
      res.json({ status: 'error', message: err.message });
    }
  });

  // --- AUTENTICACIÓN Y SEGURIDAD ---
  app.get('/api/auth/status', (req, res) => {
    const lockEnabled = auth.isLockEnabled();
    const session = auth.getSession(req);
    res.json({
      lockEnabled,
      isLocalHost: isLoopbackRequest(req),
      authenticated: !lockEnabled || Boolean(session),
      csrfToken: session?.csrfToken || null,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const rate = auth.checkLoginRateLimit(req);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Demasiados intentos fallidos. Espera ${rate.retrySec} segundos antes de intentar de nuevo.`,
      });
    }

    const password = String(req.body?.password ?? '');
    const row = db.get("SELECT valor FROM configuracion WHERE clave = 'pin_hash'");
    if (!row || !row.valor) {
      if (!isLoopbackRequest(req)) {
        return res.status(403).json({
          error: 'Primero crea la contraseña de acceso desde el computador principal.',
        });
      }
      return res.json({ ok: true, authenticated: true });
    }
    if (!verifyPassword(password, row.valor)) {
      auth.recordLoginFailure(req);
      return res.status(401).json({ error: 'Contraseña incorrecta.' });
    }
    auth.clearLoginFailures(req);
    const { fullToken, csrfToken } = auth.createSession();
    res.setHeader(
      'Set-Cookie',
      `fc_session=${encodeURIComponent(fullToken)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`
    );
    return res.json({ ok: true, csrfToken });
  });

  app.post('/api/auth/set-pin', (req, res) => {
    if (!isLoopbackRequest(req)) {
      return res.status(403).json({
        error: 'Por seguridad, la contraseña solo puede cambiarse desde el computador principal.',
      });
    }

    const currentRow = db.get("SELECT valor FROM configuracion WHERE clave = 'pin_hash'");
    if (req.body?.disable === true) {
      if (!currentRow || !currentRow.valor) {
        return res.json({ ok: true, lockEnabled: false, csrfToken: null });
      }
      const currentPassword = String(req.body?.currentPassword ?? '');
      if (!verifyPassword(currentPassword, currentRow.valor)) {
        return res.status(401).json({ error: 'La contraseña actual es incorrecta.' });
      }
      db.run("DELETE FROM configuracion WHERE clave = 'pin_hash'");
      auth.destroyAllSessions();
      res.setHeader('Set-Cookie', 'fc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return res.json({ ok: true, lockEnabled: false, csrfToken: null });
    }

    if (currentRow && currentRow.valor) {
      const currentPassword = String(req.body?.currentPassword ?? '');
      if (!verifyPassword(currentPassword, currentRow.valor)) {
        return res.status(401).json({ error: 'La contraseña actual es incorrecta.' });
      }
    }

    const rawPassword = String(req.body?.password ?? '');
    if (rawPassword !== rawPassword.trim()) {
      throw new ValidationError('La contraseña no debe comenzar ni terminar con espacios.');
    }
    if (rawPassword.length < 4 || rawPassword.length > 64) {
      throw new ValidationError('La contraseña debe tener entre 4 y 64 caracteres.');
    }

    const hashed = hashPassword(rawPassword);
    db.run(
      "INSERT INTO configuracion (clave, valor) VALUES ('pin_hash', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
      hashed
    );
    auth.destroyAllSessions();
    const { fullToken, csrfToken } = auth.createSession();
    res.setHeader(
      'Set-Cookie',
      `fc_session=${encodeURIComponent(fullToken)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`
    );
    return res.json({ ok: true, lockEnabled: true, csrfToken });
  });

  app.post('/api/auth/logout', (req, res) => {
    const session = auth.getSession(req);
    if (session) auth.destroySession(session.token);
    res.setHeader('Set-Cookie', 'fc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    res.json({ ok: true });
  });

  // Auto-subida cifrada en segundo plano al cambiar datos en el PC (si hay internet)
  app.use((req, res, next) => {
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      req.path.startsWith('/api/') &&
      !req.path.startsWith('/api/auth/') &&
      !req.path.startsWith('/api/sync/') &&
      req.path !== '/api/check-updates'
    ) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          scheduleBackgroundSync();
        }
      });
    }
    next();
  });

  // --- RESUMEN GENERAL ---
  app.get('/api/resumen', (req, res) => {
    const { desde, hasta } = req.query;
    const recParams = [];
    const recWhere = dateFilterClause('r.fecha', desde, hasta, recParams);

    const recTotals = db.get(
      `SELECT COALESCE(SUM(r.kilos), 0) AS total_kilos,
              COALESCE(SUM(r.total_pagar), 0) AS total_pagar,
              COALESCE(SUM(CASE WHEN r.pagado = 0 THEN r.total_pagar ELSE 0 END), 0) AS pendiente_pagar
       FROM recolecciones r ${recWhere}`,
      ...recParams
    );

    const cafePorTrabajador = db.all(
      `SELECT t.id, t.nombre, t.tarifa_kg,
              COALESCE(SUM(r.kilos), 0) AS total_kilos,
              COALESCE(SUM(r.total_pagar), 0) AS total_ganado,
              COALESCE(SUM(CASE WHEN r.pagado = 0 THEN r.total_pagar ELSE 0 END), 0) AS saldo_pendiente,
              COUNT(r.id) AS registros
       FROM trabajadores t
       INNER JOIN recolecciones r ON r.trabajador_id = t.id
         ${desde ? 'AND r.fecha >= ?' : ''}
         ${hasta ? 'AND r.fecha <= ?' : ''}
       GROUP BY t.id
       HAVING total_kilos > 0
       ORDER BY total_kilos DESC`,
      ...(desde ? [desde] : []),
      ...(hasta ? [hasta] : [])
    );

    const venParams = [];
    const venWhere = dateFilterClause('fecha', desde, hasta, venParams);

    const ventasTotals = db.get(
      `SELECT COALESCE(SUM(kilos), 0) AS total_kilos,
              COALESCE(SUM(total), 0) AS total_dinero,
              COUNT(*) AS cantidad_ventas
       FROM ventas_cafe ${venWhere}`,
      ...venParams
    );

    const ventasPorModalidad = db.all(
      `SELECT modalidad,
              COALESCE(SUM(kilos), 0) AS kilos,
              COALESCE(SUM(total), 0) AS total,
              COUNT(*) AS cantidad
       FROM ventas_cafe ${venWhere}
       GROUP BY modalidad
       ORDER BY total DESC`,
      ...venParams
    );

    const movParams = [];
    const movWhere = dateFilterClause('fecha', desde, hasta, movParams);

    const movTotals = db.get(
      `SELECT COALESCE(SUM(CASE WHEN tipo = 'ingreso' THEN monto ELSE 0 END), 0) AS total_ingresos,
              COALESCE(SUM(CASE WHEN tipo = 'egreso' THEN monto ELSE 0 END), 0) AS total_egresos
       FROM movimientos_dinero ${movWhere}`,
      ...movParams
    );

    const ingresosPorMetodo = db.all(
      `SELECT metodo, COALESCE(SUM(monto), 0) AS total, COUNT(*) AS cantidad
       FROM movimientos_dinero
       ${movWhere ? `${movWhere} AND tipo = 'ingreso'` : `WHERE tipo = 'ingreso'`}
       GROUP BY metodo
       ORDER BY total DESC`,
      ...movParams
    );

    const egresosPorCategoria = db.all(
      `SELECT categoria, COALESCE(SUM(monto), 0) AS total, COUNT(*) AS cantidad
       FROM movimientos_dinero
       ${movWhere ? `${movWhere} AND tipo = 'egreso'` : `WHERE tipo = 'egreso'`}
       GROUP BY categoria
       ORDER BY total DESC`,
      ...movParams
    );

    const ultimosAbonados = db
      .all(
        `SELECT id, lote, fecha_abono, producto, cantidad, costo, frecuencia_dias, proximo_abono, notas, created_at
         FROM (
           SELECT a.*,
                  ROW_NUMBER() OVER (
                    PARTITION BY LOWER(TRIM(a.lote))
                    ORDER BY a.fecha_abono DESC, a.id DESC
                  ) AS rn
           FROM abonados a
         ) ranked
         WHERE rn = 1
         ORDER BY proximo_abono ASC`
      )
      .map((item) => ({ ...item, ...getDateStatus(item.proximo_abono) }));

    const abonosPagos = db
      .all('SELECT * FROM abonos_pagos WHERE saldo_pendiente > 0 ORDER BY proximo_abono ASC')
      .map((item) => ({ ...item, ...getDateStatus(item.proximo_abono) }));

    const saldoAbonosPendiente = abonosPagos.reduce((acc, a) => acc + (Number(a.saldo_pendiente) || 0), 0);

    res.json({
      kpis: {
        cafe_recogido_kg: recTotals.total_kilos,
        nomina_recoleccion: recTotals.total_pagar,
        nomina_pendiente: recTotals.pendiente_pagar,
        cafe_vendido_kg: ventasTotals.total_kilos,
        ventas_total: ventasTotals.total_dinero,
        total_ingresos: movTotals.total_ingresos,
        total_egresos: movTotals.total_egresos,
        saldo_neto: movTotals.total_ingresos - movTotals.total_egresos,
        saldo_abonos_pendiente: saldoAbonosPendiente,
      },
      cafe_por_trabajador: cafePorTrabajador,
      ventas_por_modalidad: ventasPorModalidad,
      ingresos_por_metodo: ingresosPorMetodo,
      egresos_por_categoria: egresosPorCategoria,
      alertas_abonado: ultimosAbonados,
      abonos_pagos_proximos: abonosPagos,
    });
  });

  function saveLoteName(rawName) {
    const clean = String(rawName || '').trim().replace(/\s+/g, ' ');
    if (!clean || clean.toLowerCase() === 'general') return;
    db.run('INSERT OR IGNORE INTO lotes (nombre) VALUES (?)', clean);
  }

  // --- LOTES / SECTORES GUARDADOS ---
  app.get('/api/lotes', (req, res) => {
    // Incorporar automáticamente lotes históricos existentes en recolecciones o abonados
    const existing = db.all('SELECT id, nombre FROM lotes ORDER BY nombre ASC');
    const seen = new Set(existing.map((r) => r.nombre.trim().replace(/\s+/g, ' ').toLowerCase()));
    const fromRec = db.all("SELECT DISTINCT lote AS nombre FROM recolecciones WHERE TRIM(lote) != ''");
    const fromAbo = db.all("SELECT DISTINCT lote AS nombre FROM abonados WHERE TRIM(lote) != ''");
    let added = false;
    for (const r of [...fromRec, ...fromAbo]) {
      const name = String(r.nombre || '').trim().replace(/\s+/g, ' ');
      if (name && !seen.has(name.toLowerCase()) && name.toLowerCase() !== 'general') {
        db.run('INSERT OR IGNORE INTO lotes (nombre) VALUES (?)', name);
        seen.add(name.toLowerCase());
        added = true;
      }
    }
    const rows = added ? db.all('SELECT id, nombre FROM lotes ORDER BY nombre ASC') : existing;
    res.json(rows);
  });

  app.post('/api/lotes', (req, res) => {
    const raw = cleanText(req.body?.nombre, { required: true, max: 80, field: 'lote / sector' });
    const nombre = raw.replace(/\s+/g, ' ');
    db.run('INSERT OR IGNORE INTO lotes (nombre) VALUES (?)', nombre);
    res.status(201).json(db.get('SELECT id, nombre FROM lotes WHERE LOWER(nombre) = LOWER(?)', nombre));
  });

  app.delete('/api/lotes/:id', (req, res) => {
    db.run('DELETE FROM lotes WHERE id = ?', positiveIntId(req.params.id));
    res.json({ ok: true });
  });

  // --- TRABAJADORES ---
  app.get('/api/trabajadores', (req, res) => {
    const rows = db.all(
      `SELECT t.*,
              COALESCE(SUM(r.kilos), 0) AS total_kilos,
              COALESCE(SUM(r.total_pagar), 0) AS total_ganado,
              COALESCE(SUM(CASE WHEN r.pagado = 0 THEN r.total_pagar ELSE 0 END), 0) AS saldo_pendiente
       FROM trabajadores t
       LEFT JOIN recolecciones r ON r.trabajador_id = t.id
       WHERE t.activo = 1
       GROUP BY t.id
       ORDER BY t.nombre ASC`
    );
    res.json(rows);
  });

  app.post('/api/trabajadores', (req, res) => {
    const nombre = cleanText(req.body?.nombre, { required: true, max: 100, field: 'nombre' });
    const telefono = cleanText(req.body?.telefono, { max: 30, field: 'teléfono' });
    const tarifa_kg = positiveNumber(req.body?.tarifa_kg ?? 850, { field: 'tarifa por kilo' });

    const result = db.run(
      'INSERT INTO trabajadores (nombre, telefono, tarifa_kg) VALUES (?, ?, ?)',
      nombre,
      telefono,
      tarifa_kg
    );
    res.status(201).json(db.get('SELECT * FROM trabajadores WHERE id = ?', result.lastInsertRowid));
  });

  app.put('/api/trabajadores/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM trabajadores WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Trabajador no encontrado.' });

    const nombre = cleanText(req.body?.nombre, { required: true, max: 100, field: 'nombre' });
    const telefono = cleanText(req.body?.telefono, { max: 30, field: 'teléfono' });
    const tarifa_kg = positiveNumber(req.body?.tarifa_kg, { field: 'tarifa por kilo' });

    db.transaction(() => {
      db.run(
        'UPDATE trabajadores SET nombre = ?, telefono = ?, tarifa_kg = ? WHERE id = ?',
        nombre,
        telefono,
        tarifa_kg,
        id
      );
      if (existing.nombre !== nombre) {
        db.run(
          "UPDATE movimientos_dinero SET tercero = ? WHERE referencia_tipo = 'recoleccion' AND referencia_id IN (SELECT id FROM recolecciones WHERE trabajador_id = ?)",
          nombre,
          id
        );
      }
    });
    return res.json(db.get('SELECT * FROM trabajadores WHERE id = ?', id));
  });

  app.delete('/api/trabajadores/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM trabajadores WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Trabajador no encontrado.' });

    const pending = db.get(
      'SELECT COUNT(*) AS count FROM recolecciones WHERE trabajador_id = ? AND pagado = 0',
      id
    );
    if (pending && pending.count > 0) {
      throw new ValidationError(
        'Este trabajador tiene recolecciones pendientes por pagar. Márcalas como pagadas antes de retirarlo.'
      );
    }

    db.run('UPDATE trabajadores SET activo = 0 WHERE id = ?', id);
    return res.json({ ok: true });
  });

  // --- RECOLECCIONES ---
  app.get('/api/recolecciones', (req, res) => {
    const { trabajador_id, desde, hasta } = req.query;
    if (desde && hasta && desde > hasta) {
      throw new ValidationError('La fecha "Desde" no puede ser mayor que "Hasta".');
    }
    const clauses = [];
    const params = [];
    if (trabajador_id) {
      clauses.push('r.trabajador_id = ?');
      params.push(positiveIntId(trabajador_id, 'trabajador'));
    }
    if (desde) {
      clauses.push('r.fecha >= ?');
      params.push(assertDate(desde, 'desde'));
    }
    if (hasta) {
      clauses.push('r.fecha <= ?');
      params.push(assertDate(hasta, 'hasta'));
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.all(
      `SELECT r.*, t.nombre AS trabajador_nombre, t.activo AS trabajador_activo
       FROM recolecciones r
       JOIN trabajadores t ON t.id = r.trabajador_id
       ${where}
       ORDER BY r.fecha DESC, r.id DESC`,
      ...params
    );
    res.json(rows);
  });

  app.post('/api/recolecciones', (req, res) => {
    const fecha = assertDate(req.body?.fecha, 'fecha');
    const trabajador_id = positiveIntId(req.body?.trabajador_id, 'trabajador');
    const lote = cleanText(req.body?.lote, { max: 80, field: 'lote' }) || 'General';
    const kilos = positiveNumber(req.body?.kilos, { field: 'kilos' });
    const notas = cleanText(req.body?.notas, { max: 250, field: 'notas' });
    const pagado = Boolean(req.body?.pagado);
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50, field: 'método de pago' }) || 'Efectivo';

    const trabajador = db.get('SELECT * FROM trabajadores WHERE id = ? AND activo = 1', trabajador_id);
    if (!trabajador) throw new ValidationError('Trabajador no encontrado.');

    const tarifa = req.body?.tarifa_kg
      ? positiveNumber(req.body.tarifa_kg, { field: 'tarifa por kilo' })
      : Number(trabajador.tarifa_kg);
    const totalPagar = Math.round(kilos * tarifa);
    const pagadoInt = pagado ? 1 : 0;

    const insertedId = db.transaction(() => {
      saveLoteName(lote);
      const result = db.run(
        'INSERT INTO recolecciones (fecha, trabajador_id, lote, kilos, tarifa_kg, total_pagar, pagado, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        fecha,
        trabajador_id,
        lote,
        kilos,
        tarifa,
        totalPagar,
        pagadoInt,
        notas
      );

      if (pagadoInt === 1) {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          fecha,
          'egreso',
          'Pago a trabajadores',
          `Pago recolección ${kilos} kg (${lote})`,
          totalPagar,
          metodo_pago,
          trabajador.nombre,
          'recoleccion',
          result.lastInsertRowid,
          notas
        );
      }
      return result.lastInsertRowid;
    });

    res.status(201).json(
      db.get(
        `SELECT r.*, t.nombre AS trabajador_nombre
         FROM recolecciones r JOIN trabajadores t ON t.id = r.trabajador_id
         WHERE r.id = ?`,
        insertedId
      )
    );
  });

  app.put('/api/recolecciones/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM recolecciones WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Recolección no encontrada.' });

    const fecha = assertDate(req.body?.fecha, 'fecha');
    const trabajador_id = positiveIntId(req.body?.trabajador_id, 'trabajador');
    const trabajador = db.get('SELECT * FROM trabajadores WHERE id = ?', trabajador_id);
    if (!trabajador) throw new ValidationError('Trabajador no encontrado.');

    const lote = cleanText(req.body?.lote, { max: 80, field: 'lote' }) || 'General';
    const kilos = positiveNumber(req.body?.kilos, { field: 'kilos' });
    const tarifa = positiveNumber(req.body?.tarifa_kg, { field: 'tarifa por kilo' });
    const notas = cleanText(req.body?.notas, { max: 250, field: 'notas' });
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50, field: 'método de pago' }) || 'Efectivo';
    const pagadoInt = req.body?.pagado !== undefined ? (req.body.pagado ? 1 : 0) : existing.pagado;
    const totalPagar = Math.round(kilos * tarifa);

    db.transaction(() => {
      saveLoteName(lote);
      db.run(
        'UPDATE recolecciones SET fecha = ?, trabajador_id = ?, lote = ?, kilos = ?, tarifa_kg = ?, total_pagar = ?, pagado = ?, notas = ? WHERE id = ?',
        fecha,
        trabajador_id,
        lote,
        kilos,
        tarifa,
        totalPagar,
        pagadoInt,
        notas,
        id
      );

      const linkedMov = db.get(
        "SELECT id FROM movimientos_dinero WHERE referencia_tipo = 'recoleccion' AND referencia_id = ?",
        id
      );
      if (pagadoInt === 1) {
        if (linkedMov) {
          db.run(
            'UPDATE movimientos_dinero SET fecha = ?, concepto = ?, monto = ?, tercero = ?, notas = ? WHERE id = ?',
            fecha,
            `Pago recolección ${kilos} kg (${lote})`,
            totalPagar,
            trabajador.nombre,
            notas,
            linkedMov.id
          );
        } else {
          db.run(
            'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            fecha,
            'egreso',
            'Pago a trabajadores',
            `Pago recolección ${kilos} kg (${lote})`,
            totalPagar,
            metodo_pago,
            trabajador.nombre,
            'recoleccion',
            id,
            notas
          );
        }
      } else if (linkedMov) {
        db.run('DELETE FROM movimientos_dinero WHERE id = ?', linkedMov.id);
      }
    });

    return res.json(
      db.get(
        `SELECT r.*, t.nombre AS trabajador_nombre
         FROM recolecciones r JOIN trabajadores t ON t.id = r.trabajador_id
         WHERE r.id = ?`,
        id
      )
    );
  });

  app.patch('/api/recolecciones/:id/pagar', (req, res) => {
    const id = positiveIntId(req.params.id);
    const metodo = cleanText(req.body?.metodo, { max: 50 }) || 'Efectivo';
    const registrar_egreso = req.body?.registrar_egreso !== false;
    const rec = db.get(
      `SELECT r.*, t.nombre AS trabajador_nombre
       FROM recolecciones r JOIN trabajadores t ON t.id = r.trabajador_id
       WHERE r.id = ?`,
      id
    );

    if (!rec) return res.status(404).json({ error: 'Registro no encontrado.' });
    if (rec.pagado === 1) return res.json(rec);

    db.transaction(() => {
      db.run('UPDATE recolecciones SET pagado = 1 WHERE id = ?', id);

      if (registrar_egreso) {
        const hoy = getLocalToday();
        const linkedMov = db.get(
          "SELECT id FROM movimientos_dinero WHERE referencia_tipo = 'recoleccion' AND referencia_id = ?",
          id
        );
        if (!linkedMov) {
          db.run(
            'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            hoy,
            'egreso',
            'Pago a trabajadores',
            `Pago recolección ${rec.kilos} kg (${rec.lote})`,
            rec.total_pagar,
            metodo,
            rec.trabajador_nombre,
            'recoleccion',
            rec.id,
            `Recolección del ${rec.fecha}`
          );
        }
      }
    });

    return res.json(
      db.get(
        `SELECT r.*, t.nombre AS trabajador_nombre
         FROM recolecciones r JOIN trabajadores t ON t.id = r.trabajador_id
         WHERE r.id = ?`,
        id
      )
    );
  });

  app.delete('/api/recolecciones/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT id FROM recolecciones WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Recolección no encontrada.' });

    db.transaction(() => {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'recoleccion' AND referencia_id = ?", id);
      db.run('DELETE FROM recolecciones WHERE id = ?', id);
    });
    return res.json({ ok: true });
  });

  // --- VENTAS DE CAFÉ ---
  app.get('/api/ventas', (req, res) => {
    const { desde, hasta } = req.query;
    const params = [];
    const where = dateFilterClause('fecha', desde, hasta, params);
    res.json(db.all(`SELECT * FROM ventas_cafe ${where} ORDER BY fecha DESC, id DESC`, ...params));
  });

  app.post('/api/ventas', (req, res) => {
    const fecha = assertDate(req.body?.fecha, 'fecha');
    const tipo_cafe = cleanText(req.body?.tipo_cafe, { required: true, max: 60, field: 'tipo de café' });
    const kilos = positiveNumber(req.body?.kilos, { field: 'kilos' });
    const precio_kg = positiveNumber(req.body?.precio_kg, { field: 'precio por kilo' });
    const modalidad = cleanText(req.body?.modalidad, { required: true, max: 80, field: 'modalidad' });
    const comprador = cleanText(req.body?.comprador, { max: 100, field: 'comprador' });
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50 }) || 'Efectivo';
    const estado_pago = req.body?.estado_pago === 'Pendiente' ? 'Pendiente' : 'Pagado';
    const registrar_ingreso = req.body?.registrar_ingreso !== false;
    const notas = cleanText(req.body?.notas, { max: 250, field: 'notas' });

    const total = Math.round(kilos * precio_kg);
    const insertedId = db.transaction(() => {
      const result = db.run(
        'INSERT INTO ventas_cafe (fecha, tipo_cafe, kilos, precio_kg, total, modalidad, comprador, metodo_pago, estado_pago, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        fecha,
        tipo_cafe,
        kilos,
        precio_kg,
        total,
        modalidad,
        comprador,
        metodo_pago,
        estado_pago,
        notas
      );

      if (registrar_ingreso && estado_pago === 'Pagado') {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          fecha,
          'ingreso',
          'Venta de café',
          `Venta ${kilos} kg ${tipo_cafe} (${modalidad})`,
          total,
          metodo_pago,
          comprador || modalidad,
          'venta',
          result.lastInsertRowid,
          notas
        );
      }
      return result.lastInsertRowid;
    });

    res.status(201).json(db.get('SELECT * FROM ventas_cafe WHERE id = ?', insertedId));
  });

  app.put('/api/ventas/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM ventas_cafe WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Venta no encontrada.' });

    const fecha = assertDate(req.body?.fecha, 'fecha');
    const tipo_cafe = cleanText(req.body?.tipo_cafe, { required: true, max: 60, field: 'tipo de café' });
    const kilos = positiveNumber(req.body?.kilos, { field: 'kilos' });
    const precio_kg = positiveNumber(req.body?.precio_kg, { field: 'precio por kilo' });
    const modalidad = cleanText(req.body?.modalidad, { required: true, max: 80, field: 'modalidad' });
    const comprador = cleanText(req.body?.comprador, { max: 100, field: 'comprador' });
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50 }) || 'Efectivo';
    const estado_pago = req.body?.estado_pago === 'Pendiente' ? 'Pendiente' : 'Pagado';
    const notas = cleanText(req.body?.notas, { max: 250, field: 'notas' });

    const total = Math.round(kilos * precio_kg);
    db.transaction(() => {
      db.run(
        'UPDATE ventas_cafe SET fecha = ?, tipo_cafe = ?, kilos = ?, precio_kg = ?, total = ?, modalidad = ?, comprador = ?, metodo_pago = ?, estado_pago = ?, notas = ? WHERE id = ?',
        fecha,
        tipo_cafe,
        kilos,
        precio_kg,
        total,
        modalidad,
        comprador,
        metodo_pago,
        estado_pago,
        notas,
        id
      );

      const linkedMov = db.get(
        "SELECT id FROM movimientos_dinero WHERE referencia_tipo = 'venta' AND referencia_id = ?",
        id
      );
      if (estado_pago === 'Pagado') {
        if (linkedMov) {
          db.run(
            'UPDATE movimientos_dinero SET fecha = ?, concepto = ?, monto = ?, metodo = ?, tercero = ?, notas = ? WHERE id = ?',
            fecha,
            `Venta ${kilos} kg ${tipo_cafe} (${modalidad})`,
            total,
            metodo_pago,
            comprador || modalidad,
            notas,
            linkedMov.id
          );
        } else if (existing.estado_pago === 'Pendiente') {
          db.run(
            'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            fecha,
            'ingreso',
            'Venta de café',
            `Venta ${kilos} kg ${tipo_cafe} (${modalidad})`,
            total,
            metodo_pago,
            comprador || modalidad,
            'venta',
            id,
            notas
          );
        }
      } else if (linkedMov) {
        db.run('DELETE FROM movimientos_dinero WHERE id = ?', linkedMov.id);
      }
    });

    return res.json(db.get('SELECT * FROM ventas_cafe WHERE id = ?', id));
  });

  app.delete('/api/ventas/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT id FROM ventas_cafe WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Venta no encontrada.' });

    db.transaction(() => {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'venta' AND referencia_id = ?", id);
      db.run('DELETE FROM ventas_cafe WHERE id = ?', id);
    });
    return res.json({ ok: true });
  });

  // --- MOVIMIENTOS DE DINERO ---
  app.get('/api/movimientos', (req, res) => {
    const { tipo, desde, hasta } = req.query;
    if (desde && hasta && desde > hasta) {
      throw new ValidationError('La fecha "Desde" no puede ser mayor que "Hasta".');
    }
    const clauses = [];
    const params = [];
    if (tipo === 'ingreso' || tipo === 'egreso') {
      clauses.push('tipo = ?');
      params.push(tipo);
    }
    if (desde) {
      clauses.push('fecha >= ?');
      params.push(assertDate(desde, 'desde'));
    }
    if (hasta) {
      clauses.push('fecha <= ?');
      params.push(assertDate(hasta, 'hasta'));
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    res.json(db.all(`SELECT * FROM movimientos_dinero ${where} ORDER BY fecha DESC, id DESC`, ...params));
  });

  app.post('/api/movimientos', (req, res) => {
    const fecha = assertDate(req.body?.fecha, 'fecha');
    const tipo = req.body?.tipo;
    if (!['ingreso', 'egreso'].includes(tipo)) {
      throw new ValidationError('El tipo de movimiento debe ser ingreso o egreso.');
    }
    const categoria = cleanText(req.body?.categoria, { required: true, max: 80, field: 'categoría' });
    const concepto = cleanText(req.body?.concepto, { required: true, max: 160, field: 'concepto' });
    const monto = positiveNumber(req.body?.monto, { field: 'monto' });
    const metodo = cleanText(req.body?.metodo, { max: 50 }) || 'Efectivo';
    const tercero = cleanText(req.body?.tercero, { max: 100 });
    const notas = cleanText(req.body?.notas, { max: 250 });

    const result = db.run(
      'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      fecha,
      tipo,
      categoria,
      concepto,
      monto,
      metodo,
      tercero,
      'manual',
      notas
    );
    res.status(201).json(db.get('SELECT * FROM movimientos_dinero WHERE id = ?', result.lastInsertRowid));
  });

  app.put('/api/movimientos/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM movimientos_dinero WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Movimiento no encontrado.' });

    const fecha = assertDate(req.body?.fecha, 'fecha');
    const tipo = req.body?.tipo;
    if (!['ingreso', 'egreso'].includes(tipo)) {
      throw new ValidationError('El tipo de movimiento debe ser ingreso o egreso.');
    }
    const categoria = cleanText(req.body?.categoria, { required: true, max: 80, field: 'categoría' });
    const concepto = cleanText(req.body?.concepto, { required: true, max: 160, field: 'concepto' });
    const monto = positiveNumber(req.body?.monto, { field: 'monto' });
    const metodo = cleanText(req.body?.metodo, { max: 50 }) || 'Efectivo';
    const tercero = cleanText(req.body?.tercero, { max: 100 });
    const notas = cleanText(req.body?.notas, { max: 250 });

    db.run(
      'UPDATE movimientos_dinero SET fecha = ?, tipo = ?, categoria = ?, concepto = ?, monto = ?, metodo = ?, tercero = ?, notas = ? WHERE id = ?',
      fecha,
      tipo,
      categoria,
      concepto,
      monto,
      metodo,
      tercero,
      notas,
      id
    );
    return res.json(db.get('SELECT * FROM movimientos_dinero WHERE id = ?', id));
  });

  app.delete('/api/movimientos/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM movimientos_dinero WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Movimiento no encontrado.' });

    db.transaction(() => {
      if (existing.referencia_tipo === 'recoleccion' && existing.referencia_id) {
        db.run('UPDATE recolecciones SET pagado = 0 WHERE id = ?', existing.referencia_id);
      }
      db.run('DELETE FROM movimientos_dinero WHERE id = ?', id);
    });
    return res.json({ ok: true });
  });

  // --- CONTROL DE ABONADOS (FERTILIZACIÓN DE LOTES) ---
  app.get('/api/abonados', (req, res) => {
    const rows = db
      .all('SELECT * FROM abonados ORDER BY fecha_abono DESC, id DESC')
      .map((item) => ({ ...item, ...getDateStatus(item.proximo_abono) }));
    res.json(rows);
  });

  app.post('/api/abonados', (req, res) => {
    const lote = cleanText(req.body?.lote, { required: true, max: 80, field: 'lote' });
    const fecha_abono = assertDate(req.body?.fecha_abono, 'fecha de abonado');
    const producto = cleanText(req.body?.producto, { required: true, max: 100, field: 'producto' });
    const cantidad = cleanText(req.body?.cantidad, { max: 80, field: 'cantidad' });
    const costo = positiveNumber(req.body?.costo || 0, { allowZero: true, field: 'costo' });
    const freq = Math.round(positiveNumber(req.body?.frecuencia_dias || 90, { field: 'frecuencia en días', max: 3650 }));
    const nextDate = req.body?.proximo_abono
      ? assertDate(req.body.proximo_abono, 'próximo abonado')
      : addDays(fecha_abono, freq);
    const registrar_egreso = Boolean(req.body?.registrar_egreso);
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50 }) || 'Efectivo';
    const notas = cleanText(req.body?.notas, { max: 250 });

    const insertedId = db.transaction(() => {
      saveLoteName(lote);
      const result = db.run(
        'INSERT INTO abonados (lote, fecha_abono, producto, cantidad, costo, frecuencia_dias, proximo_abono, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        lote,
        fecha_abono,
        producto,
        cantidad,
        costo,
        freq,
        nextDate,
        notas
      );

      if (registrar_egreso && costo > 0) {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          fecha_abono,
          'egreso',
          'Compra de insumos / Abonos',
          `Abonado ${lote} - ${producto}`,
          costo,
          metodo_pago,
          'Insumos agrícolas',
          'abonado',
          result.lastInsertRowid,
          notas
        );
      }
      return result.lastInsertRowid;
    });

    const created = db.get('SELECT * FROM abonados WHERE id = ?', insertedId);
    res.status(201).json({ ...created, ...getDateStatus(created.proximo_abono) });
  });

  app.put('/api/abonados/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM abonados WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Registro de fertilización no encontrado.' });

    const lote = cleanText(req.body?.lote, { required: true, max: 80, field: 'lote' });
    const fecha_abono = assertDate(req.body?.fecha_abono, 'fecha de abonado');
    const producto = cleanText(req.body?.producto, { required: true, max: 100, field: 'producto' });
    const cantidad = cleanText(req.body?.cantidad, { max: 80 });
    const costo = positiveNumber(req.body?.costo || 0, { allowZero: true, field: 'costo' });
    const freq = Math.round(positiveNumber(req.body?.frecuencia_dias || 90, { field: 'frecuencia en días', max: 3650 }));
    const nextDate = assertDate(req.body?.proximo_abono, 'próximo abonado');
    const notas = cleanText(req.body?.notas, { max: 250 });

    db.transaction(() => {
      saveLoteName(lote);
      db.run(
        'UPDATE abonados SET lote = ?, fecha_abono = ?, producto = ?, cantidad = ?, costo = ?, frecuencia_dias = ?, proximo_abono = ?, notas = ? WHERE id = ?',
        lote,
        fecha_abono,
        producto,
        cantidad,
        costo,
        freq,
        nextDate,
        notas,
        id
      );

      const linkedMov = db.get(
        "SELECT id FROM movimientos_dinero WHERE referencia_tipo = 'abonado' AND referencia_id = ?",
        id
      );
      if (linkedMov) {
        if (costo > 0) {
          db.run(
            'UPDATE movimientos_dinero SET fecha = ?, concepto = ?, monto = ?, notas = ? WHERE id = ?',
            fecha_abono,
            `Abonado ${lote} - ${producto}`,
            costo,
            notas,
            linkedMov.id
          );
        } else {
          db.run('DELETE FROM movimientos_dinero WHERE id = ?', linkedMov.id);
        }
      }
    });

    const updated = db.get('SELECT * FROM abonados WHERE id = ?', id);
    return res.json({ ...updated, ...getDateStatus(updated.proximo_abono) });
  });

  app.delete('/api/abonados/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT id FROM abonados WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Registro no encontrado.' });

    db.transaction(() => {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'abonado' AND referencia_id = ?", id);
      db.run('DELETE FROM abonados WHERE id = ?', id);
    });
    return res.json({ ok: true });
  });

  // --- ABONOS Y FECHAS DE PAGO ---
  app.get('/api/abonos-pagos', (req, res) => {
    const rows = db
      .all('SELECT * FROM abonos_pagos ORDER BY fecha_abono DESC, id DESC')
      .map((item) => ({ ...item, ...getDateStatus(item.proximo_abono) }));
    res.json(rows);
  });

  app.post('/api/abonos-pagos', (req, res) => {
    const fecha_abono = assertDate(req.body?.fecha_abono, 'fecha del abono');
    const beneficiario = cleanText(req.body?.beneficiario, { required: true, max: 100, field: 'a quién corresponde' });
    const concepto = cleanText(req.body?.concepto, { required: true, max: 160, field: 'concepto' });
    const monto_total = positiveNumber(req.body?.monto_total, { field: 'monto total' });
    const monto_abonado = positiveNumber(req.body?.monto_abonado ?? 0, {
      allowZero: true,
      field: 'monto abonado',
    });
    if (monto_abonado > monto_total) {
      throw new ValidationError('El monto abonado no puede superar el monto total.');
    }
    const saldo_pendiente = Math.max(0, Math.round(monto_total - monto_abonado));
    const proximo_abono = assertDate(req.body?.proximo_abono, 'fecha del próximo abono');
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50 }) || 'Efectivo';
    const notas = cleanText(req.body?.notas, { max: 250 });

    const insertedId = db.transaction(() => {
      const result = db.run(
        'INSERT INTO abonos_pagos (fecha_abono, beneficiario, concepto, monto_total, monto_abonado, saldo_pendiente, proximo_abono, metodo_pago, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        fecha_abono,
        beneficiario,
        concepto,
        monto_total,
        monto_abonado,
        saldo_pendiente,
        proximo_abono,
        metodo_pago,
        notas
      );

      if (req.body?.registrar_egreso && monto_abonado > 0) {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          fecha_abono,
          'egreso',
          'Abonos y adelantos',
          `Abono: ${concepto}`,
          monto_abonado,
          metodo_pago,
          beneficiario,
          'abono_pago',
          result.lastInsertRowid,
          notas
        );
      }
      return result.lastInsertRowid;
    });

    const created = db.get('SELECT * FROM abonos_pagos WHERE id = ?', insertedId);
    res.status(201).json({ ...created, ...getDateStatus(created.proximo_abono) });
  });

  app.post('/api/abonos-pagos/:id/abonar', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM abonos_pagos WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Cuenta por pagar no encontrada.' });
    if (existing.saldo_pendiente <= 0) {
      throw new ValidationError('Esta cuenta ya se encuentra completamente saldada.');
    }

    const monto_cuota = positiveNumber(req.body?.monto_cuota, { field: 'monto de la cuota' });
    if (monto_cuota > existing.saldo_pendiente) {
      throw new ValidationError('El abono no puede superar el saldo pendiente.');
    }
    const fecha_pago = req.body?.fecha_abono
      ? assertDate(req.body.fecha_abono, 'fecha del abono')
      : getLocalToday();
    const proximo_abono = req.body?.proximo_abono
      ? assertDate(req.body.proximo_abono, 'fecha del próximo pago')
      : addDays(fecha_pago, 15);
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50 }) || existing.metodo_pago || 'Efectivo';
    const registrar_egreso = req.body?.registrar_egreso !== false;

    const nuevoAbonado = Math.round((Number(existing.monto_abonado) || 0) + monto_cuota);
    const nuevoSaldo = Math.max(0, Math.round((Number(existing.monto_total) || 0) - nuevoAbonado));

    db.transaction(() => {
      db.run(
        'UPDATE abonos_pagos SET fecha_abono = ?, monto_abonado = ?, saldo_pendiente = ?, proximo_abono = ?, metodo_pago = ? WHERE id = ?',
        fecha_pago,
        nuevoAbonado,
        nuevoSaldo,
        proximo_abono,
        metodo_pago,
        id
      );

      if (registrar_egreso) {
        db.run(
          'INSERT INTO movimientos_dinero (fecha, tipo, categoria, concepto, monto, metodo, tercero, referencia_tipo, referencia_id, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          fecha_pago,
          'egreso',
          'Abonos y adelantos',
          `Cuota abono: ${existing.concepto}`,
          monto_cuota,
          metodo_pago,
          existing.beneficiario,
          'abono_pago',
          id,
          existing.notas || ''
        );
      }
    });

    const updated = db.get('SELECT * FROM abonos_pagos WHERE id = ?', id);
    return res.json({ ...updated, ...getDateStatus(updated.proximo_abono) });
  });

  app.put('/api/abonos-pagos/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT * FROM abonos_pagos WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Abono no encontrado.' });

    const fecha_abono = assertDate(req.body?.fecha_abono, 'fecha del abono');
    const beneficiario = cleanText(req.body?.beneficiario, { required: true, max: 100, field: 'a quién corresponde' });
    const concepto = cleanText(req.body?.concepto, { required: true, max: 160, field: 'concepto' });
    const monto_total = positiveNumber(req.body?.monto_total, { field: 'monto total' });
    const monto_abonado = positiveNumber(req.body?.monto_abonado ?? 0, {
      allowZero: true,
      field: 'monto abonado',
    });
    if (monto_abonado > monto_total) {
      throw new ValidationError('El monto abonado no puede superar el monto total.');
    }
    const saldo_pendiente = Math.max(0, Math.round(monto_total - monto_abonado));
    const proximo_abono = assertDate(req.body?.proximo_abono, 'fecha del próximo abono');
    const metodo_pago = cleanText(req.body?.metodo_pago, { max: 50 }) || 'Efectivo';
    const notas = cleanText(req.body?.notas, { max: 250 });

    db.transaction(() => {
      db.run(
        'UPDATE abonos_pagos SET fecha_abono = ?, beneficiario = ?, concepto = ?, monto_total = ?, monto_abonado = ?, saldo_pendiente = ?, proximo_abono = ?, metodo_pago = ?, notas = ? WHERE id = ?',
        fecha_abono,
        beneficiario,
        concepto,
        monto_total,
        monto_abonado,
        saldo_pendiente,
        proximo_abono,
        metodo_pago,
        notas,
        id
      );

      const linkedMovs = db.all(
        "SELECT id FROM movimientos_dinero WHERE referencia_tipo = 'abono_pago' AND referencia_id = ?",
        id
      );
      if (linkedMovs.length === 1) {
        if (monto_abonado > 0) {
          db.run(
            'UPDATE movimientos_dinero SET fecha = ?, concepto = ?, monto = ?, metodo = ?, tercero = ?, notas = ? WHERE id = ?',
            fecha_abono,
            `Abono: ${concepto}`,
            monto_abonado,
            metodo_pago,
            beneficiario,
            notas,
            linkedMovs[0].id
          );
        } else {
          db.run('DELETE FROM movimientos_dinero WHERE id = ?', linkedMovs[0].id);
        }
      }
    });

    const updated = db.get('SELECT * FROM abonos_pagos WHERE id = ?', id);
    return res.json({ ...updated, ...getDateStatus(updated.proximo_abono) });
  });

  app.delete('/api/abonos-pagos/:id', (req, res) => {
    const id = positiveIntId(req.params.id);
    const existing = db.get('SELECT id FROM abonos_pagos WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'Abono no encontrado.' });

    db.transaction(() => {
      db.run("DELETE FROM movimientos_dinero WHERE referencia_tipo = 'abono_pago' AND referencia_id = ?", id);
      db.run('DELETE FROM abonos_pagos WHERE id = ?', id);
    });
    return res.json({ ok: true });
  });

  app.use((err, req, res, next) => {
    if (err instanceof ValidationError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
      return res.status(413).json({ error: 'La solicitud excede el tamaño máximo permitido.' });
    }
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Formato JSON inválido.' });
    }
    return res.status(500).json({ error: 'Error interno del servidor.' });
  });

  if (distDir && fs.existsSync(distDir)) {
    const MIME_TYPES = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
    };

    const distRoot = path.resolve(distDir);

    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      const relPath = req.path === '/' ? 'index.html' : req.path.replace(/^\/+/, '');
      let target = path.resolve(distRoot, relPath);
      if (!target.startsWith(distRoot + path.sep) && target !== distRoot) {
        target = path.join(distRoot, 'index.html');
      }
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        target = path.join(distRoot, 'index.html');
      }
      const ext = path.extname(target).toLowerCase();
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.send(fs.readFileSync(target));
    });
  }

  return app;
}

module.exports = { createExpressApp };
