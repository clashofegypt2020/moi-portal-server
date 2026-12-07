'use strict';
/**
 * مسارات الحسابات: تسجيل / دخول / خروج / بياناتي
 */
const express = require('express');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const v = require('./validation');
const { makeLimiter, clientIp, sendError, sendOk } = require('./middleware');

const router = express.Router();

const loginLimiter = makeLimiter('login', config.rateLimit.loginMax);
const registerLimiter = makeLimiter('register', config.rateLimit.registerMax);

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    phone: u.phone || '',
    role: u.role
  };
}

/* ---------- تسجيل حساب جديد ---------- */
router.post('/register', registerLimiter, async (req, res) => {
  try {
    const body = req.body || {};

    const name = v.validateName(body.name, 3);
    if (!name.ok) return sendError(res, 400, name.error);

    const username = v.validateUsername(body.username);
    if (!username.ok) return sendError(res, 400, username.error);

    const phone = v.validatePhone(body.phone);
    if (!phone.ok) return sendError(res, 400, phone.error);

    const password = v.validatePassword(body.password);
    if (!password.ok) return sendError(res, 400, password.error);

    const database = db.get();

    const exists = database
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(username.value);
    if (exists) return sendError(res, 409, 'اسم المستخدم مستخدم بالفعل');

    const now = Date.now();
    const passwordHash = auth.hashPassword(password.value);

    const info = database
      .prepare(
        `INSERT INTO users (username, name, phone, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'customer', ?, ?)`
      )
      .run(username.value, name.value, phone.value, passwordHash, now, now);

    const userId = Number(info.lastInsertRowid);
    const session = auth.createSession(userId, {
      ip: clientIp(req),
      userAgent: req.headers['user-agent']
    });

    db.audit({
      actor: username.value,
      action: 'register',
      target: username.value,
      ip: clientIp(req)
    });

    return sendOk(res, {
      token: session.token,
      expiresAt: session.expiresAt,
      user: publicUser({
        id: userId,
        username: username.value,
        name: name.value,
        phone: phone.value,
        role: 'customer'
      })
    });
  } catch (e) {
    console.error('register error:', e);
    return sendError(res, 500, 'حدث خطأ أثناء إنشاء الحساب');
  }
});

/* ---------- تسجيل الدخول ---------- */
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const username = v.validateUsername(body.username);
    if (!username.ok) return sendError(res, 400, 'بيانات الدخول غير صحيحة');

    const password = String(body.password == null ? '' : body.password);
    if (!password) return sendError(res, 400, 'بيانات الدخول غير صحيحة');

    const database = db.get();
    const user = database.prepare('SELECT * FROM users WHERE username = ?').get(username.value);

    if (!user || !user.is_active) {
      return sendError(res, 401, 'بيانات الدخول غير صحيحة');
    }

    const ok = auth.verifyPassword(password, user.password_hash);
    if (!ok) {
      db.audit({
        actor: username.value,
        action: 'login_failed',
        target: username.value,
        ip: clientIp(req)
      });
      return sendError(res, 401, 'بيانات الدخول غير صحيحة');
    }

    const now = Date.now();
    database
      .prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, user.id);

    // تنظيف الجلسات المنتهية بشكل دوري
    if (Math.random() < 0.05) auth.purgeExpiredSessions();

    const session = auth.createSession(user.id, {
      ip: clientIp(req),
      userAgent: req.headers['user-agent']
    });

    db.audit({
      actor: user.username,
      action: 'login',
      target: user.username,
      ip: clientIp(req)
    });

    return sendOk(res, {
      token: session.token,
      expiresAt: session.expiresAt,
      user: publicUser(user)
    });
  } catch (e) {
    console.error('login error:', e);
    return sendError(res, 500, 'حدث خطأ أثناء تسجيل الدخول');
  }
});

/* ---------- تسجيل الخروج ---------- */
router.post('/logout', (req, res) => {
  const token = auth.tokenFromRequest(req);
  if (token) auth.destroySession(token);
  return sendOk(res, {});
});

/* ---------- بياناتي ---------- */
router.get('/me', (req, res) => {
  const user = auth.userFromToken(auth.tokenFromRequest(req));
  if (!user) return sendError(res, 401, 'جلسة غير صالحة — سجّل الدخول مرة أخرى');
  return sendOk(res, { user: publicUser(user) });
});

module.exports = router;
