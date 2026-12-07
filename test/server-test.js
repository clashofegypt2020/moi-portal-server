'use strict';
/**
 * اختبار شامل لخادم بوابة طلبات العملاء
 * التشغيل: npm test
 * (يشغّل الخادم على منفذ عشوائي ويختبره عبر HTTP حقيقي)
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

// قاعدة بيانات مؤقتة للاختبار
const TMP_DB = path.join(os.tmpdir(), `moi-portal-test-${Date.now()}.db`);
process.env.DB_PATH = TMP_DB;
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'https://ebank2027.github.io,http://localhost:5173';
process.env.SEED_STAFF_USERNAME = 'staff';
process.env.SEED_STAFF_PASSWORD = 'StaffPass123';

const config = require('../src/config');
const db = require('../src/db');
const { start } = require('../server');

const results = [];
function rec(name, pass, detail) {
  results.push({ name, pass, detail: detail === undefined ? '' : String(detail) });
}

let BASE = '';
let token = '';
let staffToken = '';

async function api(method, urlPath, { body, token: tok } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (tok) headers['Authorization'] = 'Bearer ' + tok;
  const res = await fetch(BASE + urlPath, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return { status: res.status, data, headers: res.headers };
}

function cleanup() {
  try { db.close(); } catch (e) {}
  [TMP_DB, TMP_DB + '-wal', TMP_DB + '-shm'].forEach((f) => {
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (e) {}
  });
}

(async () => {
  const server = start();
  await new Promise((r) => server.on('listening', r));
  BASE = 'http://127.0.0.1:' + server.address().port;

  try {
    /* ========== 1. الصحة و CORS ========== */
    const health = await api('GET', '/api/health');
    rec('الصحة: 200 + db=true', health.status === 200 && health.data.db === true, JSON.stringify(health.data));

    const corsRes = await fetch(BASE + '/api/health', {
      headers: { Origin: 'https://ebank2027.github.io' }
    });
    rec('CORS: المصدر المسموح يُقبل',
      corsRes.headers.get('access-control-allow-origin') === 'https://ebank2027.github.io',
      corsRes.headers.get('access-control-allow-origin'));

    const corsBad = await fetch(BASE + '/api/health', {
      headers: { Origin: 'https://evil.example.com' }
    });
    rec('CORS: المصدر الممنوع يُرفض',
      !corsRes.headers.get('access-control-allow-origin') || corsBad.headers.get('access-control-allow-origin') === null,
      String(corsBad.headers.get('access-control-allow-origin')));

    const sec = await api('GET', '/api/health');
    rec('هيدرات الأمان موجودة',
      sec.headers.get('x-content-type-options') === 'nosniff' &&
      sec.headers.get('x-frame-options') === 'DENY',
      sec.headers.get('x-content-type-options'));

    /* ========== 2. التحقق من المدخلات ========== */
    const idTests = [
      ['صحيح 14', '29005150123457', true],
      ['13 رقم', '2900515012345', false],
      ['15 رقم', '290051501234577', false],
      ['أرقام عربية', '\u0662\u0669\u0660\u0660\u0665\u0661\u0665\u0660\u0661\u0662\u0663\u0664\u0665\u0667', true],
      ['متعدد /', '29005150123457/29105150123457', true],
      ['متعدد -', '29005150123457-29105150123457', true],
      ['جواز A1234567', 'A1234567', true],
      ['جواز مسافات', 'AB 12 34', true],
      ['جواز شرطة', 'P-123-456', true],
      ['فارغ', '', false],
      ['شهر 99', '29999150123457', false],
      ['-century خطأ', '19005150123457'.slice(0, 14), false]
    ];
    const v = require('../src/validation');
    idTests.forEach(([label, val, expect]) => {
      // نفس منطق الخادم: تطبيع الأرقام العربية أولًا ثم فحص الحروف
      const hasLetter = /[A-Za-z\u0600-\u06FF]/.test(v.toAsciiDigits(val));
      const r = v.validateIdField(val, hasLetter);
      rec('تحقق الهوية: ' + label, r.ok === expect, `ok=${r.ok} type=${r.type || ''}`);
    });

    /* ========== 3. التسجيل ========== */
    const r1 = await api('POST', '/api/register', {
      body: { name: 'محمد أحمد علي', username: 'mohamed_test', phone: '01012345678', password: 'Secret123' }
    });
    rec('تسجيل: نجاح', r1.status === 200 && r1.data.success === true, JSON.stringify(r1.data));
    rec('تسجيل: يعيد توكن', !!(r1.data.token && r1.data.token.length === 64), r1.data.token && r1.data.token.length);
    rec('تسجيل: يعيد بيانات المستخدم', r1.data.user && r1.data.user.username === 'mohamed_test', JSON.stringify(r1.data.user));
    token = r1.data.token || '';

    const r2 = await api('POST', '/api/register', {
      body: { name: 'آخر', username: 'mohamed_test', password: 'Secret123' }
    });
    rec('تسجيل: رفض المكرر (409)', r2.status === 409, r2.status);

    const r3 = await api('POST', '/api/register', {
      body: { name: 'ب', username: 'ab', password: '123' }
    });
    rec('تسجيل: رفض يوزر قصير (400)', r3.status === 400, r3.status);

    const r4 = await api('POST', '/api/register', {
      body: { name: 'شخص', username: 'valid_user', password: '123' }
    });
    rec('تسجيل: رفض باسورد قصير (400)', r4.status === 400, r4.status);

    /* ========== 4. الدخول ========== */
    const l1 = await api('POST', '/api/login', {
      body: { username: 'mohamed_test', password: 'Secret123' }
    });
    rec('دخول: نجاح', l1.status === 200 && l1.data.success === true, l1.status);

    const l2 = await api('POST', '/api/login', {
      body: { username: 'mohamed_test', password: 'WrongPass' }
    });
    rec('دخول: رفض باسورد خاطئ (401)', l2.status === 401, l2.status);

    const l3 = await api('POST', '/api/login', {
      body: { username: 'ghost_user', password: 'Secret123' }
    });
    rec('دخول: رفض يوزر غير موجود (401)', l3.status === 401, l3.status);

    const l4 = await api('POST', '/api/login', { body: { username: 'mohamed_test' } });
    rec('دخول: رفض بدون باسورد (400)', l4.status === 400, l4.status);

    const me = await api('GET', '/api/me', { token });
    rec('me: بياناتي', me.status === 200 && me.data.user.username === 'mohamed_test', JSON.stringify(me.data));

    const meBad = await api('GET', '/api/me', { token: 'x'.repeat(64) });
    rec('me: توكن خاطئ يُرفض', meBad.status === 401, meBad.status);

    /* ========== 5. إنشاء الطلبات ========== */
    const o1 = await api('POST', '/api/orders', {
      token,
      body: {
        companyType: 'شركة مساهمة مصرية',
        operation: 'تأسيس',
        companyNameAr: 'شركة النور للتجارة والتوريدات',
        companyNameEn: 'Al Nour Trading & Supplies Co.',
        amount: '250000',
        recipient: 'أحمد محمود السيد',
        idNumber: '29005150123457',
        notes: 'يرجى الإسراع'
      }
    });
    rec('طلب: إنشاء ناجح', o1.status === 200 && o1.data.success === true, JSON.stringify(o1.data));
    rec('طلب: رقم الطلب بالتنسيق', /^REQ-\d{4}-\d{4}$/.test(o1.data.requestNo || ''), o1.data.requestNo);
    rec('طلب: المبلغ رقم صحيح', o1.data.order && o1.data.order.amount === 250000, o1.data.order && o1.data.order.amount);
    rec('طلب: نوع الهوية national', o1.data.order && o1.data.order.idType === 'national', o1.data.order && o1.data.order.idType);
    rec('طلب: الحالة pending', o1.data.order && o1.data.order.status === 'pending', o1.data.order && o1.data.order.status);
    rec('طلب: المصدر web', o1.data.order && o1.data.order.source === 'web', o1.data.order && o1.data.order.source);

    const o2 = await api('POST', '/api/orders', {
      token,
      body: {
        companyType: 'شركة ذات مسئولية محدودة',
        operation: 'زيادة رأس مال',
        companyNameAr: 'شركة الدلتا للصناعات الغذائية',
        companyNameEn: 'Delta Food Industries LLC',
        amount: '1,500,000',
        recipient: 'سامي علي حسن',
        idNumber: 'A12345678'
      }
    });
    rec('طلب: جواز قُبل', o2.status === 200, JSON.stringify(o2.data));
    rec('طلب: نوع passport', o2.data.order && o2.data.order.idType === 'passport', o2.data.order && o2.data.order.idType);
    rec('طلب: القيمة كما هي', o2.data.order && o2.data.order.idNumber === 'A12345678', o2.data.order && o2.data.order.idNumber);
    rec('طلب: فاصلة آلاف مقبولة', o2.data.order && o2.data.order.amount === 1500000, o2.data.order && o2.data.order.amount);

    // أخطاء الطلب
    const o3 = await api('POST', '/api/orders', { token, body: {} });
    rec('طلب: رفض الحقول الفارغة (400)', o3.status === 400, o3.status);

    const o4 = await api('POST', '/api/orders', {
      token,
      body: { companyType: 'شركة وهمية', operation: 'تأسيس', companyNameAr: 'x', companyNameEn: 'x', amount: 1, recipient: 'abc', idNumber: 'A12345678' }
    });
    rec('طلب: رفض نوع شركة غير معروف (400)', o4.status === 400, o4.status);

    const o5 = await api('POST', '/api/orders', {
      token,
      body: { companyType: 'شركة مساهمة مصرية', operation: 'تأسيس', companyNameAr: 'شركة', companyNameEn: 'Co', amount: -5, recipient: 'abc', idNumber: 'A12345678' }
    });
    rec('طلب: رفض مبلغ سالب (400)', o5.status === 400, o5.status);

    const o6 = await api('POST', '/api/orders', { token: 'bad', body: { companyType: 'شركة مساهمة مصرية', operation: 'تأسيس', companyNameAr: 'شركة', companyNameEn: 'Co', amount: 1, recipient: 'abc', idNumber: 'A12345678' } });
    rec('طلب: بدون توكن يُرفض (401)', o6.status === 401, o6.status);

    /* ========== 6. طلباتي ========== */
    const mine = await api('GET', '/api/orders/mine', { token });
    rec('طلباتي: العدد صحيح', mine.status === 200 && mine.data.data.length === 2, mine.data.data && mine.data.data.length);

    /* ========== 7. العزل بين الحسابات ========== */
    await api('POST', '/api/register', { body: { name: 'مستخدم آخر', username: 'other_user', password: 'Other123' } });
    const otherLogin = await api('POST', '/api/login', { body: { username: 'other_user', password: 'Other123' } });
    const otherToken = otherLogin.data.token;
    const otherMine = await api('GET', '/api/orders/mine', { token: otherToken });
    rec('عزل: حساب آخر لا يرى طلباتي', otherMine.data.data.length === 0, otherMine.data.data.length);

    const stealDetail = await api('GET', '/api/orders/mine/' + o1.data.requestNo, { token: otherToken });
    rec('عزل: لا يقرأ تفاصيل طلب غيره', stealDetail.status === 404, stealDetail.status);

    /* ========== 8. صلاحيات الموظف ========== */
    const staffLogin = await api('POST', '/api/login', { body: { username: 'staff', password: 'StaffPass123' } });
    staffToken = staffLogin.data.token || '';
    rec('موظف: الدخول بنجاح', staffLogin.status === 200, staffLogin.status);
    rec('موظف: له صلاحية', staffLogin.data.user && staffLogin.data.user.role === 'admin', staffLogin.data.user && staffLogin.data.user.role);

    const all = await api('GET', '/api/orders/all', { token: staffToken });
    rec('موظف: يرى كل الطلبات', all.status === 200 && all.data.data.length === 2, all.data.data && all.data.data.length);
    rec('موظف: ملخص الحالات', all.data.summary && all.data.summary.pending === 2, JSON.stringify(all.data.summary));

    const custAll = await api('GET', '/api/orders/all', { token });
    rec('عميل: لا يصل لـ /all (403)', custAll.status === 403, custAll.status);

    const st1 = await api('PATCH', '/api/orders/' + o1.data.requestNo + '/status', {
      token: staffToken,
      body: { status: 'issued', staffNote: 'تم الإصدار' }
    });
    rec('موظف: تغيير الحالة', st1.status === 200 && st1.data.order.status === 'issued', st1.data.order && st1.data.order.status);

    const st2 = await api('PATCH', '/api/orders/' + o1.data.requestNo + '/status', {
      token: staffToken,
      body: { status: 'nonsense' }
    });
    rec('موظف: رفض حالة غير صالحة (400)', st2.status === 400, st2.status);

    const custPatch = await api('PATCH', '/api/orders/' + o1.data.requestNo + '/status', {
      token,
      body: { status: 'issued' }
    });
    rec('عميل: لا يغيّر الحالة (403)', custPatch.status === 403, custPatch.status);

    /* ========== 9. الفلاتر ========== */
    const filt = await api('GET', '/api/orders/all?status=issued', { token: staffToken });
    rec('فلتر: حالة issued', filt.data.data.length === 1, filt.data.data.length);

    const search = await api('GET', '/api/orders/all?q=' + encodeURIComponent('النور'), { token: staffToken });
    rec('فلتر: بحث بالاسم', search.data.data.length === 1, search.data.data.length);

    const searchNo = await api('GET', '/api/orders/all?q=' + o1.data.requestNo, { token: staffToken });
    rec('فلتر: بحث برقم الطلب', searchNo.data.data.length === 1, searchNo.data.data.length);

    /* ========== 10. الخروج ========== */
    const out = await api('POST', '/api/logout', { token });
    rec('خروج: نجاح', out.status === 200, out.status);
    const meAfter = await api('GET', '/api/me', { token });
    rec('خروج: التوكن بطل', meAfter.status === 401, meAfter.status);

    /* ========== 11. الـ JSON التالف والـ 404 ========== */
    const badJson = await fetch(BASE + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json'
    });
    rec('JSON تالف يُرفض', badJson.status === 400, badJson.status);

    const notFound = await api('GET', '/api/nonexistent');
    rec('404 للمسار غير الموجود', notFound.status === 404, notFound.status);

    /* ========== 12. حد المحاولات ========== */
    let limited = false;
    for (let i = 0; i < 15; i++) {
      const r = await api('POST', '/api/login', { body: { username: 'ratelimit', password: 'xxxxxx' } });
      if (r.status === 429) { limited = true; break; }
    }
    rec('حد محاولات الدخول مفعّل', limited);

    /* ========== 13. سجل التدقيق ========== */
    const auditCount = db.get().prepare('SELECT COUNT(*) AS c FROM audit_log').get().c;
    rec('سجل التدقيق يسجل العمليات', auditCount > 0, auditCount);

  } catch (e) {
    rec('EXCEPTION', false, e.message + '\n' + (e.stack || ''));
  }

  const passed = results.filter((r) => r.pass).length;
  console.log('\n' + '='.repeat(56));
  results.forEach((r) => {
    console.log(`${r.pass ? '✅' : '❌'} ${r.name}${r.detail ? '  → ' + r.detail : ''}`);
  });
  console.log('='.repeat(56));
  console.log(`النتيجة: ${passed}/${results.length}`);

  server.close();
  cleanup();
  process.exit(passed === results.length ? 0 : 1);
})();
