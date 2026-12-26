const crypto = require('node:crypto');

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self';"
  );
  next();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      cookies[k] = decodeURIComponent(v);
    }
  }
  return cookies;
}

function createAuthMiddleware(db) {
  const sessionSecret = crypto.randomBytes(32);
  const activeSessions = new Map();

  function isLockEnabled() {
    const row = db.get("SELECT valor FROM configuracion WHERE clave = 'pin_hash'");
    return Boolean(row && row.valor);
  }

  function createSession() {
    const token = crypto.randomBytes(32).toString('hex');
    const csrfToken = crypto.randomBytes(24).toString('hex');
    const sig = crypto.createHmac('sha256', sessionSecret).update(token).digest('hex');
    const fullToken = `${token}.${sig}`;
    activeSessions.set(fullToken, {
      csrfToken,
      expiresAt: Date.now() + 1000 * 60 * 60 * 12,
    });
    return { fullToken, csrfToken };
  }

  function getSession(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies.fc_session;
    if (!token) return null;
    const session = activeSessions.get(token);
    if (!session || session.expiresAt < Date.now()) {
      activeSessions.delete(token);
      return null;
    }
    return { token, ...session };
  }

  function requireAuthAndCsrf(req, res, next) {
    if (!req.path.startsWith('/api')) return next();
    if (
      req.path === '/api/auth/status' ||
      req.path === '/api/auth/login' ||
      req.path === '/api/app-info'
    ) {
      return next();
    }
    if (!isLockEnabled()) return next();

    const session = getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const csrfHeader = req.headers['x-csrf-token'];
      if (!csrfHeader || csrfHeader !== session.csrfToken) {
        return res.status(403).json({ error: 'Token CSRF inválido o ausente.' });
      }
    }
    return next();
  }

  return {
    isLockEnabled,
    createSession,
    getSession,
    destroySession: (token) => activeSessions.delete(token),
    requireAuthAndCsrf,
  };
}

module.exports = {
  securityHeaders,
  hashPassword,
  verifyPassword,
  createAuthMiddleware,
};
