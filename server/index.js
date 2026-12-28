const path = require('node:path');
const { createSecureDb } = require('./secure-db');
const { createExpressApp } = require('./app');

const PORT = Number(process.env.PORT) || 3001;

async function start() {
  const db = await createSecureDb({
    dataDir: path.join(__dirname, '..', 'data'),
  });
  let serverRef = null;
  const app = createExpressApp(db, {
    distDir: path.join(__dirname, '..', 'dist'),
    appMeta: {
      version: '1.0.0',
      isDesktop: false,
      getPort: () => (serverRef && serverRef.address() ? serverRef.address().port : PORT),
    },
  });
  serverRef = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor Finca Cafetera escuchando en http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Error iniciando servidor:', err);
  process.exit(1);
});
