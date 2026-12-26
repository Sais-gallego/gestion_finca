const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const rootDir = path.join(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const argVersion = process.argv[2];
const parts = pkg.version.split('.').map(Number);
const nextVersion =
  argVersion && /^\d+\.\d+\.\d+$/.test(argVersion)
    ? argVersion
    : `${parts[0]}.${parts[1]}.${(parts[2] || 0) + 1}`;

pkg.version = nextVersion;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

function run(cmd) {
  console.log(`> ${cmd}`);
  execSync(cmd, { cwd: rootDir, stdio: 'inherit' });
}

run('git add -A');
run(`git commit -m "Actualizacion v${nextVersion}"`);
run(`git tag v${nextVersion}`);
run('git push origin main --tags');

console.log(`\nListo: version v${nextVersion} enviada a GitHub. En unos minutos estara disponible para todos los PCs.`);
