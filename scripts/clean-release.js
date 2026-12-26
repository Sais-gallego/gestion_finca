const fs = require('node:fs');
const path = require('node:path');

const releaseDir = path.join(__dirname, '..', 'release');
const tempTargets = ['win-unpacked', '.icon-ico', 'builder-debug.yml'];

for (const target of tempTargets) {
  const fullPath = path.join(releaseDir, target);
  if (fs.existsSync(fullPath)) {
    fs.rmSync(fullPath, { recursive: true, force: true });
    console.log(`Temporal eliminado: release/${target}`);
  }
}
