const fs = require('node:fs');
const path = require('node:path');
const { encryptUpdateConfig } = require('../server/update-config');

const owner = process.argv[2] || 'Sais-gallego';
const repo = process.argv[3] || 'finca-cafetera-app';
const token = process.argv[4] || '';

const outDir = path.join(__dirname, '..', 'config');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'update.enc');

const payload = {
  provider: 'github',
  owner,
  repo,
  ...(token ? { token } : {}),
};

fs.writeFileSync(outFile, encryptUpdateConfig(payload));
console.log(`Configuración de actualizaciones cifrada guardada en: config/update.enc (${owner}/${repo})`);
