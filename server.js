'use strict';
/**
 * خادم بوابة طلبات العملاء — وزارة الاستثمار
 * تشغيل:  npm start
 * اختبار: npm test
 */
const path = require('path');
const fs = require('fs');
const express = require('express');

const config = require('./src/config');
const db = require('./src/db');
const auth = require('./src/auth');
const {
  buildCors,
  securityHeaders,
  startBucketCleanup,
  requestLogger,
  sendError,
  sendOk
} = require('./src/middleware');

const app = express();

/* ---------- الإعدادات العامة ---------- */
if (config.trustProxy) app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(securityHeaders);
app.use(buildCors());
app.use(requestLogger);
app.use(express.json({ limit: config.maxBodyBytes }));

/* ---------- منع JSON تالف ---------- */
app.use((err, req, res, next) => {
  if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
    return sendError(res, err.type === 'entity.too.large' ? 413 : 400, 'بيانات غير صالحة');
  }
  return next(err);
});

/* ---------- فحص صحة الخدمة ---------- */
app.get('/api/health', (req, res) => {
  let dbOk = false;
  try {
    db.get().prepare('SELECT 1 AS x').get();
    dbOk = true;
  } catch (e) {
    dbOk = false;
  }
  return sendOk(res, {
    service: 'moi-portal-server',
    version: '1.0.0',
    db: dbOk,
    time: new Date().toISOString()
  });
});

/* ---------- المسارات ---------- */
app.use('/api', require('./src/routes-auth'));
app.use('/api/orders', require('./src/routes-orders'));

/* ---------- 404 ---------- */
app.use('/api', (req, res) => sendError(res, 404, 'المسار غير موجود'));

/* ---------- معالج الأخطاء العام ---------- */
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  return sendError(res, 500, 'خطأ داخلي في الخادم');
});

/* ---------- إنشاء حساب مسؤول (للبرنامج المكتبي) ---------- */
function seedStaff() {
  if (!config.seedStaffUsername || !config.seedStaffPassword) return;
  try {
    const database = db.get();
    const exists = database
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(config.seedStaffUsername);
    if (exists) return;

    const now = Date.now();
    database
      .prepare(
        `INSERT INTO users (username, name, phone, password_hash, role, created_at, updated_at)
         VALUES (?, ?, '', ?, 'admin', ?, ?)`
      )
      .run(
        config.seedStaffUsername,
        'موظف النظام',
        auth.hashPassword(config.seedStaffPassword),
        now,
        now
      );
    console.log(`✓ تم إنشاء حساب المسؤول: ${config.seedStaffUsername}`);
  } catch (e) {
    console.warn('تعذّر إنشاء حساب المسؤول:', e.message);
  }
}

/* ---------- تشغيل ---------- */
function start() {
  db.init();
  seedStaff();
  startBucketCleanup();

  const server = app.listen(config.port, config.host, () => {
    console.log('='.repeat(56));
    console.log('  خادم بوابة طلبات العملاء — وزارة الاستثمار');
    console.log('='.repeat(56));
    console.log(`  المنفذ      : ${config.port}`);
    console.log(`  وضع التشغيل : ${config.nodeEnv}`);
    console.log(`  قاعدة البيانات: ${config.dbPath}`);
    console.log(`  مصادر مسموحة : ${config.allowedOrigins.join(', ') || '(بدون)'}`);
    console.log(`  الروابط:`);
    console.log(`    • الصحة     : http://localhost:${config.port}/api/health`);
    console.log(`    • تسجيل     : POST /api/register`);
    console.log(`    • دخول     : POST /api/login`);
    console.log(`    • الطلبات  : GET  /api/orders/mine`);
    console.log(`    • للمسؤول   : GET  /api/orders/all`);
    console.log('='.repeat(56));
  });

  const shutdown = () => {
    console.log('\nإيقاف الخادم...');
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

if (require.main === module) {
  start();
}

module.exports = { app, start };
