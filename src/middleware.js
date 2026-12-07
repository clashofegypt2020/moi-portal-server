'use strict';
/**
 * وسائط الحماية: CORS + حد محاولات الدخول + هيدرات الأمان + تسجيل
 */
const config = require('./config');

/* ---------- CORS ---------- */
function buildCors() {
  const allowed = new Set(config.allowedOrigins);
  return function cors(req, res, next) {
    const origin = req.headers.origin;

    if (origin) {
      const clean = String(origin).replace(/\/+$/, '');
      if (allowed.has(clean)) {
        res.setHeader('Access-Control-Allow-Origin', clean);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
      } else if (config.allowAnyOrigin) {
        // فعّل فقط عبر ALLOW_ANY_ORIGIN=1 (لا يُستخدم في الإنتاج)
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      // غير المسموح به → لا نُعيّن الهيدر = المتصفح يرفض الرد
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '600');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  };
}

/* ---------- هيدرات الأمان ---------- */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (config.isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

/* ---------- حد محاولات (In-Memory) ---------- */
const buckets = new Map();

function clientIp(req) {
  if (config.trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function makeLimiter(bucketName, max, windowMs = config.rateLimit.windowMs) {
  return function limiter(req, res, next) {
    const now = Date.now();
    const ip = clientIp(req);
    const key = `${bucketName}:${ip}`;

    let entry = buckets.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (entry.count > max) {
      const retrySec = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({
        success: false,
        error: `عدد كبير من المحاولات — حاول مرة أخرى بعد ${retrySec} ثانية`
      });
    }
    next();
  };
}

/** تنظيف دوري من الذاكرة */
function startBucketCleanup() {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of buckets) {
      if (now >= v.resetAt) buckets.delete(k);
    }
  }, 60 * 1000);
  if (timer.unref) timer.unref();
  return timer;
}

/* ---------- تسجيل الطلبات ---------- */
function requestLogger(req, res, next) {
  const started = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - started;
    if (config.isProduction && res.statusCode < 400) return;
    console.log(
      `${new Date().toISOString()} ${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms)`
    );
  });
  next();
}

/* ---------- تغليف الردود ---------- */
function sendError(res, status, message) {
  return res.status(status).json({ success: false, error: message });
}

function sendOk(res, data = {}) {
  return res.json(Object.assign({ success: true }, data));
}

module.exports = {
  buildCors,
  securityHeaders,
  makeLimiter,
  startBucketCleanup,
  clientIp,
  requestLogger,
  sendError,
  sendOk
};
