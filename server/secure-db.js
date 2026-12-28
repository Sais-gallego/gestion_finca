const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const initSqlJs = require('sql.js');

function addDays(dateStr, days) {
  const date = new Date(`${dateStr}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Number(days));
  return date.toISOString().slice(0, 10);
}

function windowsDpapiProtect(plainBuf) {
  const b64 = plainBuf.toString('base64');
  const script =
    "Add-Type -AssemblyName System.Security; " +
    "$in = [Console]::In.ReadToEnd().Trim(); " +
    "$b = [Convert]::FromBase64String($in); " +
    "$ent = [Text.Encoding]::UTF8.GetBytes('FincaCafetera.DPAPI.v1'); " +
    "$e = [System.Security.Cryptography.ProtectedData]::Protect($b, $ent, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); " +
    "[Convert]::ToBase64String($e)";
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
    { input: b64, encoding: 'utf8', windowsHide: true }
  ).trim();
  return Buffer.from(out, 'base64');
}

function windowsDpapiUnprotect(encBuf) {
  const b64 = encBuf.toString('base64');
  const scriptWithEntropy =
    "Add-Type -AssemblyName System.Security; " +
    "$in = [Console]::In.ReadToEnd().Trim(); " +
    "$e = [Convert]::FromBase64String($in); " +
    "$ent = [Text.Encoding]::UTF8.GetBytes('FincaCafetera.DPAPI.v1'); " +
    "try { $b = [System.Security.Cryptography.ProtectedData]::Unprotect($e, $ent, [System.Security.Cryptography.DataProtectionScope]::CurrentUser) } " +
    "catch { $b = [System.Security.Cryptography.ProtectedData]::Unprotect($e, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser) }; " +
    "[Convert]::ToBase64String($b)";
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', scriptWithEntropy],
    { input: b64, encoding: 'utf8', windowsHide: true }
  ).trim();
  return Buffer.from(out, 'base64');
}

function getOrCreateMasterKey(dataDir) {
  const keyFile = path.join(dataDir, 'finca.key.dpapi');
  if (fs.existsSync(keyFile)) {
    if (process.platform === 'win32') {
      const encryptedBuf = fs.readFileSync(keyFile);
      try {
        return windowsDpapiUnprotect(encryptedBuf);
      } catch {
        throw new Error('Este archivo solo puede abrirse en el PC donde fue creado.');
      }
    }
    const hex = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
    throw new Error('Este archivo solo puede abrirse en el PC donde fue creado.');
  }

  const rawKey = crypto.randomBytes(32);
  if (process.platform === 'win32') {
    const encryptedBuf = windowsDpapiProtect(rawKey);
    fs.writeFileSync(keyFile, encryptedBuf);
  } else {
    fs.writeFileSync(keyFile, rawKey.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  }
  return rawKey;
}

function encryptBuffer(plainBuf, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('FCENC1', 'ascii'), iv, tag, encrypted]);
}

function decryptBuffer(encBuf, key) {
  const magic = encBuf.subarray(0, 6).toString('ascii');
  if (magic !== 'FCENC1') {
    throw new Error('Formato de archivo cifrado inválido o dañado.');
  }
  const iv = encBuf.subarray(6, 18);
  const tag = encBuf.subarray(18, 34);
  const ciphertext = encBuf.subarray(34);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

async function createSecureDb({ dataDir, wasmPath = null }) {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const SQL = await initSqlJs(
    wasmPath
      ? { wasmBinary: fs.readFileSync(wasmPath) }
      : undefined
  );

  const encFile = path.join(dataDir, 'finca.enc');
  const key = getOrCreateMasterKey(dataDir);

  let db;
  if (fs.existsSync(encFile)) {
    const encData = fs.readFileSync(encFile);
    const plainBytes = decryptBuffer(encData, key);
    db = new SQL.Database(plainBytes);
  } else {
    db = new SQL.Database();
  }

  let inTransaction = false;

  function persist() {
    const exported = Buffer.from(db.export());
    const encrypted = encryptBuffer(exported, key);
    const tmpFile = `${encFile}.tmp`;
    fs.writeFileSync(tmpFile, encrypted);
    try {
      fs.renameSync(tmpFile, encFile);
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        fs.copyFileSync(tmpFile, encFile);
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // Ignore cleanup race
        }
      } else {
        throw err;
      }
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS trabajadores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL,
      telefono TEXT DEFAULT '',
      tarifa_kg REAL NOT NULL DEFAULT 800,
      activo INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recolecciones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha TEXT NOT NULL,
      trabajador_id INTEGER NOT NULL,
      lote TEXT NOT NULL DEFAULT 'General',
      kilos REAL NOT NULL,
      tarifa_kg REAL NOT NULL,
      total_pagar REAL NOT NULL,
      pagado INTEGER NOT NULL DEFAULT 0,
      notas TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ventas_cafe (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha TEXT NOT NULL,
      tipo_cafe TEXT NOT NULL,
      kilos REAL NOT NULL,
      precio_kg REAL NOT NULL,
      total REAL NOT NULL,
      modalidad TEXT NOT NULL,
      comprador TEXT DEFAULT '',
      metodo_pago TEXT NOT NULL DEFAULT 'Efectivo',
      estado_pago TEXT NOT NULL DEFAULT 'Pagado',
      notas TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS movimientos_dinero (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha TEXT NOT NULL,
      tipo TEXT NOT NULL CHECK (tipo IN ('ingreso', 'egreso')),
      categoria TEXT NOT NULL,
      concepto TEXT NOT NULL,
      monto REAL NOT NULL,
      metodo TEXT NOT NULL DEFAULT 'Efectivo',
      tercero TEXT DEFAULT '',
      referencia_tipo TEXT DEFAULT '',
      referencia_id INTEGER DEFAULT NULL,
      notas TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS abonados (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lote TEXT NOT NULL,
      fecha_abono TEXT NOT NULL,
      producto TEXT NOT NULL,
      cantidad TEXT DEFAULT '',
      costo REAL NOT NULL DEFAULT 0,
      frecuencia_dias INTEGER NOT NULL DEFAULT 90,
      proximo_abono TEXT NOT NULL,
      notas TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS abonos_pagos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha_abono TEXT NOT NULL,
      beneficiario TEXT NOT NULL,
      concepto TEXT NOT NULL,
      monto_total REAL NOT NULL,
      monto_abonado REAL NOT NULL,
      saldo_pendiente REAL NOT NULL,
      proximo_abono TEXT NOT NULL,
      metodo_pago TEXT NOT NULL DEFAULT 'Efectivo',
      notas TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS configuracion (
      clave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lotes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  function all(sql, ...params) {
    const stmt = db.prepare(sql);
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  function get(sql, ...params) {
    const rows = all(sql, ...params);
    return rows[0];
  }

  function run(sql, ...params) {
    db.run(sql, params);
    const idRes = db.exec('SELECT last_insert_rowid() AS id');
    const lastInsertRowid = idRes?.[0]?.values?.[0]?.[0] ?? null;
    if (!inTransaction) {
      persist();
    }
    return { lastInsertRowid };
  }

  function transaction(fn) {
    if (inTransaction) {
      return fn();
    }
    inTransaction = true;
    db.exec('BEGIN TRANSACTION');
    try {
      const result = fn();
      db.exec('COMMIT');
      inTransaction = false;
      persist();
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback errors
      }
      inTransaction = false;
      throw err;
    }
  }

  if (!fs.existsSync(encFile)) {
    persist();
  }

  // Migración única: desactivar la contraseña forzada heredada de versiones anteriores
  // para que la app entre directo (la clave de instalación 1237 solo se pide en el instalador).
  const clearedRow = get("SELECT valor FROM configuracion WHERE clave = 'pin_default_cleared_v2'");
  if (!clearedRow) {
    db.run("DELETE FROM configuracion WHERE clave = 'pin_hash'");
    db.run("INSERT INTO configuracion (clave, valor) VALUES ('pin_default_cleared_v2', '1')");
    persist();
  }

  return {
    all,
    get,
    run,
    transaction,
    persist,
    encFile,
    keyFile: path.join(dataDir, 'finca.key.dpapi'),
  };
}

module.exports = {
  createSecureDb,
  addDays,
};
