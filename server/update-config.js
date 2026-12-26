const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Key derived at runtime inside the packaged ASAR binary (not stored in plain text)
const SALT = 'FincaCafetera-Update-2026';
const KEY = crypto.scryptSync('SaisGallego-GestionFinca-Key', SALT, 32);

function encryptUpdateConfig(configObj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const plain = Buffer.from(JSON.stringify(configObj), 'utf8');
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('FCUPD1', 'ascii'), iv, tag, enc]);
}

function decryptUpdateConfig(encBuf) {
  if (encBuf.subarray(0, 6).toString('ascii') !== 'FCUPD1') {
    throw new Error('Configuración de actualización inválida.');
  }
  const iv = encBuf.subarray(6, 18);
  const tag = encBuf.subarray(18, 34);
  const data = encBuf.subarray(34);
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
}

function loadUpdateConfig(configPath) {
  if (!fs.existsSync(configPath)) return null;
  const buf = fs.readFileSync(configPath);
  return decryptUpdateConfig(buf);
}

module.exports = {
  encryptUpdateConfig,
  decryptUpdateConfig,
  loadUpdateConfig,
};
