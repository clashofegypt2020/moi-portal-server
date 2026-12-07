'use strict';
/**
 * المصادقة — تشفير كلمات المرور بـ scrypt + جلسات آمنة (Token عشوائي مُجزّأ)
 * نفس الفلسفة المستخدمة في البرنامج المكتبي.
 */
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');

// إعدادات scrypt (آمنة ومعقولة)
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

/** تشفير كلمة المرور → "scrypt$salt$hash" */
function hashPassword(password) {
  const pw = String(password);
  if (pw.length < 6) throw new Error('كلمة المرور يجب ألا تقل عن 6 أحرف');
  if (pw.length > 200) throw new Error('كلمة المرور طويلة جدًا');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, SCRYPT_PARAMS.keylen, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/** مقارنة كلمة مرور مع الهاش المخزّن (بمُقارنة آمنة زمنيًا) */
function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length, SCRYPT_PARAMS);
    return crypto.timingSafeEqual(expected, actual);
  } catch (e) {
    return false;
  }
}

/** إنشاء جلسة دخول — يُخزَّن هاش التوكن فقط (لا التوكن الخام) */
function createSession(userId, meta = {}) {
  const token = crypto.randomBytes(32).toString('hex'); // 64 حرفًا
  const now = Date.now();
  const ttl = config.sessionTtlDays * 24 * 60 * 60 * 1000;
  const tokenHash = hashToken(token);

  db.get()
    .prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(tokenHash, userId, now, now + ttl, String(meta.userAgent || '').slice(0, 300), String(meta.ip || '').slice(0, 100));

  return { token, expiresAt: now + ttl };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** إلغاء الجلسة (خروج) */
function destroySession(token) {
  if (!token) return false;
  const res = db.get().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  return res.changes > 0;
}

/** إلغاء كل جلسات مستخدم */
function destroyAllSessions(userId) {
  const res = db.get().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return res.changes;
}

/** تنظيف الجلسات المنتهية */
function purgeExpiredSessions() {
  try {
    const res = db.get().prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    return res.changes;
  } catch (e) {
    return 0;
  }
}

/** استرجاع المستخدم من التوكن، أو null */
function userFromToken(token) {
  if (!token || typeof token !== 'string' || token.length < 32) return null;
  const row = db
    .get()
    .prepare(
      `SELECT u.id, u.username, u.name, u.phone, u.role, u.is_active, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashToken(token));

  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.get().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    return null;
  }
  if (!row.is_active) return null;

  return {
    id: row.id,
    username: row.username,
    name: row.name,
    phone: row.phone,
    role: row.role
  };
}

/** استخراج التوكن من هيدر Authorization */
function tokenFromRequest(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  if (req.query && typeof req.query.token === 'string') return req.query.token;
  return null;
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  destroyAllSessions,
  purgeExpiredSessions,
  userFromToken,
  tokenFromRequest
};
