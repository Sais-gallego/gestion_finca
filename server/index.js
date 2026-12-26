const path = require('node:path');
const { createSecureDb } = require('./secure-db');
const { createExpressApp } = require('./app');

const PORT = process.env.PORT || 3001;

async function start() {
  const db = await createSecureDb({
    dataDir: path.join(__dirname, '..', 'data'),
  });
  const app = createExpressApp(db, {
    distDir: path.join(__dirname, '..', 'dist'),
  });
  app.listen(PORT, () => {
    console.log(`Servidor Finca Cafetera escuchando en http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Error iniciando servidor:', err);
  process.exit(1);
});
