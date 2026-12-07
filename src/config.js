'use strict';
/**
 * تحميل الإعدادات من متغيرات البيئة + ملف .env
 * (بدون مكتبات خارجية — محلل بسيط)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function loadEnvFile(file) {
  try {
    if (!fs.existsSync(file)) return;
    const text = fs.readFileSync(file, 'utf8');
    text.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const eq = trimmed.indexOf('=');
      if (eq === -1) return;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    });
  } catch (e) {
    console.warn('تعذّر قراءة ملف .env:', e.message);
  }
}

loadEnvFile(path.join(ROOT, '.env'));

const config = {
  root: ROOT,
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: (process.env.NODE_ENV || '').toLowerCase() === 'production',

  dbPath: process.env.DB_PATH
    ? path.resolve(ROOT, process.env.DB_PATH)
    : path.join(ROOT, 'data', 'portal.db'),

  allowedOrigins: String(process.env.ALLOWED_ORIGINS || 'https://ebank2027.github.io')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),

  // السماح بأي مصدر — للتطوير فقط، لا يُستخدم في الإنتاج
  allowAnyOrigin: String(process.env.ALLOW_ANY_ORIGIN || '0') === '1',

  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS || 30),
  trustProxy: String(process.env.TRUST_PROXY || '0') === '1',

  // حساب مسؤول يُنشأ تلقائيًا عند أول تشغيل
  seedStaffUsername: String(process.env.SEED_STAFF_USERNAME || '').trim(),
  seedStaffPassword: String(process.env.SEED_STAFF_PASSWORD || ''),

  // حدود الحماية
  rateLimit: {
    windowMs: Number(process.env.RL_WINDOW_MS || 15 * 60 * 1000),
    loginMax: Number(process.env.RL_LOGIN_MAX || 10),
    registerMax: Number(process.env.RL_REGISTER_MAX || 5),
    orderMax: Number(process.env.RL_ORDER_MAX || 30)
  },
  maxBodyBytes: Number(process.env.MAX_BODY_BYTES || 32 * 1024)
};

module.exports = config;
