const crypto = require('node:crypto');
const os = require('node:os');

function getLocalToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isLoopbackAddress(addr = '') {
  return (
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === '::ffff:127.0.0.1' ||
    addr.startsWith('127.')
  );
}

function isLoopbackRequest(req) {
  const remote = req.socket?.remoteAddress || req.ip || '';
  return isLoopbackAddress(remote);
}

function getAllowedHostnames() {
  const allowed = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!Array.isArray(list)) continue;
    for (const net of list) {
      if (net && net.address) {
        allowed.add(net.address.toLowerCase());
      }
    }
  }
  return allowed;
}

function extractHostname(hostHeader = '') {
  if (!hostHeader) return '';
  const trimmed = String(hostHeader).trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    return closeIdx > 0 ? trimmed.slice(0, closeIdx + 1) : trimmed;
  }
  return trimmed.split(':')[0];
}

function hostHeaderGuard(req, res, next) {
  const hostHeader = req.headers.host;
  if (!hostHeader) return next();
  const hostname = extractHostname(hostHeader);
  const allowed = getAllowedHostnames();
  if (!allowed.has(hostname)) {
    return res.status(403).json({ error: 'Host no autorizado.' });
  }
  return next();
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://xvvjvhghwunrbxymxjlw.supabase.co; manifest-src 'self'; worker-src 'self';"
  );
  next();
}

function sameOriginCors(req, res, next) {
  const origin = req.headers.origin;
  if (!origin) return next();

  let allowed = false;
  try {
    const originUrl = new URL(origin);
    const reqHost = req.headers.host || '';
    const allowedHosts = getAllowedHostnames();
    if (
      originUrl.host === reqHost &&
      allowedHosts.has(originUrl.hostname.toLowerCase())
    ) {
      allowed = true;
    } else if (
      isLoopbackRequest(req) &&
      (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1')
    ) {
      allowed = true;
    }
  } catch {
    allowed = false;
  }

  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
    res.setHeader('Vary', 'Origin');
  }

  if (req.method === 'OPTIONS') {
    return res.status(allowed ? 204 : 403).end();
  }
  return next();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex || keyHex.length % 2 !== 0) return false;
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
      try {
        cookies[k] = decodeURIComponent(v);
      } catch {
        cookies[k] = v;
      }
    }
  }
  return cookies;
}

function createAuthMiddleware(db) {
  const sessionSecret = crypto.randomBytes(32);
  const activeSessions = new Map();
  const loginAttempts = new Map();

  const LOGIN_WINDOW_MS = 5 * 60 * 1000;
  const MAX_LOGIN_ATTEMPTS = 6;

  function pruneExpired() {
    const now = Date.now();
    for (const [token, s] of activeSessions.entries()) {
      if (s.expiresAt < now) activeSessions.delete(token);
    }
    for (const [ip, entry] of loginAttempts.entries()) {
      if (entry.resetAt < now) loginAttempts.delete(ip);
    }
  }

  function isLockEnabled() {
    const row = db.get("SELECT valor FROM configuracion WHERE clave = 'pin_hash'");
    return Boolean(row && row.valor);
  }

  function isMobileAccessEnabled() {
    const row = db.get("SELECT valor FROM configuracion WHERE clave = 'acceso_movil'");
    if (!row) return true;
    return row.valor !== '0';
  }

  function checkLoginRateLimit(req) {
    pruneExpired();
    const key = req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = loginAttempts.get(key);
    if (!entry || entry.resetAt < now) return { allowed: true };
    if (entry.count >= MAX_LOGIN_ATTEMPTS) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      return { allowed: false, retrySec };
    }
    return { allowed: true };
  }

  function recordLoginFailure(req) {
    const key = req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = loginAttempts.get(key);
    if (!entry || entry.resetAt < now) {
      loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }

  function clearLoginFailures(req) {
    const key = req.socket?.remoteAddress || 'unknown';
    loginAttempts.delete(key);
  }

  function createSession() {
    pruneExpired();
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

  function verifyTokenSignature(fullToken) {
    if (typeof fullToken !== 'string') return false;
    const dotIdx = fullToken.indexOf('.');
    if (dotIdx <= 0) return false;
    const raw = fullToken.slice(0, dotIdx);
    const sigHex = fullToken.slice(dotIdx + 1);
    const expectedHex = crypto.createHmac('sha256', sessionSecret).update(raw).digest('hex');
    if (sigHex.length !== expectedHex.length) return false;
    return crypto.timingSafeEqual(Buffer.from(sigHex, 'utf8'), Buffer.from(expectedHex, 'utf8'));
  }

  function getSession(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies.fc_session;
    if (!token || !verifyTokenSignature(token)) return null;
    const session = activeSessions.get(token);
    if (!session || session.expiresAt < Date.now()) {
      activeSessions.delete(token);
      return null;
    }
    return { token, ...session };
  }

  function requireAuthAndCsrf(req, res, next) {
    const isLocal = isLoopbackRequest(req);

    // Permitir siempre cerrar sesión sin bloquear por token expirado
    if (req.path === '/api/auth/logout') {
      return next();
    }

    // Si el acceso móvil en red Wi-Fi está desactivado, bloquear clientes no locales
    if (!isLocal && !isMobileAccessEnabled()) {
      if (req.path.startsWith('/api')) {
        return res.status(403).json({
          code: 'MOBILE_PAUSED',
          error: 'El acceso desde celular por Wi-Fi está pausado en el computador principal.',
        });
      }
      return res
        .status(403)
        .type('text/plain; charset=utf-8')
        .send('Acceso móvil Wi-Fi pausado en Finca Cafetera.');
    }

    if (!req.path.startsWith('/api')) return next();

    // Permitir consultar estado básico y configuración pública de sincronización
    if (req.path === '/api/auth/status' || req.path === '/api/app-info') {
      return next();
    }

    const lockEnabled = isLockEnabled();

    if (req.path === '/api/auth/login') {
      return next();
    }

    if (!lockEnabled) return next();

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
    isMobileAccessEnabled,
    checkLoginRateLimit,
    recordLoginFailure,
    clearLoginFailures,
    createSession,
    getSession,
    destroySession: (token) => activeSessions.delete(token),
    destroyAllSessions: () => activeSessions.clear(),
    requireAuthAndCsrf,
  };
}

module.exports = {
  getLocalToday,
  isLoopbackRequest,
  hostHeaderGuard,
  securityHeaders,
  sameOriginCors,
  hashPassword,
  verifyPassword,
  createAuthMiddleware,
};
