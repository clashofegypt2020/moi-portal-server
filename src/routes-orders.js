'use strict';
/**
 * مسارات الطلبات:
 *  - للعميل: إنشاء طلب + عرض طلباتي + تفاصيل طلبي
 *  - للموظف: كل الطلبات + تغيير الحالة + ملاحظة الموظف
 */
const express = require('express');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const v = require('./validation');
const { makeLimiter, clientIp, sendError, sendOk } = require('./middleware');

const router = express.Router();
const orderLimiter = makeLimiter('order', config.rateLimit.orderMax);

/* ---------- وسائط الحماية ---------- */
function requireAuth(req, res, next) {
  const user = auth.userFromToken(auth.tokenFromRequest(req));
  if (!user) return sendError(res, 401, 'جلسة غير صالحة — سجّل الدخول مرة أخرى');
  req.user = user;
  next();
}

function requireStaff(req, res, next) {
  if (!req.user || (req.user.role !== 'staff' && req.user.role !== 'admin')) {
    return sendError(res, 403, 'ليس لديك صلاحية لعرض هذا المحتوى');
  }
  next();
}

/* ---------- توليد رقم طلب فريد ---------- */
function nextRequestNo(database) {
  const year = new Date().getFullYear();
  const prefix = `REQ-${year}-`;
  const row = database
    .prepare(
      "SELECT request_no FROM requests WHERE request_no LIKE ? ORDER BY request_no DESC LIMIT 1"
    )
    .get(`${prefix}%`);

  let seq = 1;
  if (row) {
    const m = /(\d+)$/.exec(row.request_no);
    if (m) seq = Number(m[1]) + 1;
  }
  return prefix + String(seq).padStart(4, '0');
}

/* ---------- تحويل صف إلى شكل الواجهة ---------- */
function shapeOrder(row) {
  return {
    id: row.id,
    requestNo: row.request_no,
    username: row.username || '',
    accountName: row.name || '',
    companyType: row.company_type,
    operation: row.operation,
    companyNameAr: row.company_name_ar,
    companyNameEn: row.company_name_en,
    amount: row.amount,
    currency: row.currency,
    recipient: row.recipient,
    idNumber: row.id_number,
    idType: row.id_type,
    notes: row.notes,
    status: row.status,
    staffNote: row.staff_note || '',
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

const ORDER_SELECT = `
  SELECT r.*, u.username, u.name
  FROM requests r
  JOIN users u ON u.id = r.user_id
`;

/* ================= العميل ================= */

/* إنشاء طلب جديد */
router.post('/', requireAuth, orderLimiter, (req, res) => {
  try {
    const body = req.body || {};

    const companyType = v.COMPANY_TYPES.includes(String(body.companyType || '').trim())
      ? String(body.companyType).trim()
      : '';
    if (!companyType) return sendError(res, 400, 'اختر نوع الشركة');

    const operation = v.OPERATIONS.includes(String(body.operation || '').trim())
      ? String(body.operation).trim()
      : '';
    if (!operation) return sendError(res, 400, 'اختر الإجراء المطلوب');

    const nameAr = v.validateName(body.companyNameAr, 2);
    if (!nameAr.ok) return sendError(res, 400, 'اسم الشركة بالعربية مطلوب');

    const nameEn = v.validateName(body.companyNameEn, 2);
    if (!nameEn.ok) return sendError(res, 400, 'اسم الشركة بالإنجليزية مطلوب');

    const amount = v.validateAmount(body.amount);
    if (!amount.ok) return sendError(res, 400, amount.error);

    const recipient = v.validateName(body.recipient, 3);
    if (!recipient.ok) return sendError(res, 400, 'اسم المستلم مطلوب');

    // نوع الهوية يُحدَّد تلقائيًا: حرف = جواز، أرقام = قومي
    const rawId = String(body.idNumber == null ? '' : body.idNumber).trim();
    if (!rawId) return sendError(res, 400, 'الرقم القومي أو رقم الجواز مطلوب');
    const normalizedId = v.toAsciiDigits(rawId);
    const idCheck = v.validateIdField(rawId, /[A-Za-z\u0600-\u06FF]/.test(normalizedId));
    if (!idCheck.ok) return sendError(res, 400, idCheck.error);

    const notes = String(body.notes == null ? '' : body.notes).trim().slice(0, 1000);

    const database = db.get();
    const now = Date.now();
    const requestNo = nextRequestNo(database);

    database
      .prepare(
        `INSERT INTO requests
         (request_no, user_id, company_type, operation, company_name_ar, company_name_en,
          amount, currency, recipient, id_number, id_type, notes, status, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'EGP', ?, ?, ?, ?, 'pending', 'web', ?, ?)`
      )
      .run(
        requestNo,
        req.user.id,
        companyType,
        operation,
        nameAr.value,
        nameEn.value,
        amount.value,
        recipient.value,
        idCheck.value,
        idCheck.type,
        notes,
        now,
        now
      );

    db.audit({
      actor: req.user.username,
      action: 'create_request',
      target: requestNo,
      detail: companyType,
      ip: clientIp(req)
    });

    const row = database.prepare(`${ORDER_SELECT} WHERE r.request_no = ?`).get(requestNo);
    return sendOk(res, { requestNo, order: shapeOrder(row) });
  } catch (e) {
    console.error('create request error:', e);
    return sendError(res, 500, 'تعذّر تسجيل الطلب');
  }
});

/* طلباتي */
router.get('/mine', requireAuth, (req, res) => {
  try {
    const database = db.get();
    const rows = database
      .prepare(`${ORDER_SELECT} WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 500`)
      .all(req.user.id);
    return sendOk(res, { data: rows.map(shapeOrder) });
  } catch (e) {
    console.error('my requests error:', e);
    return sendError(res, 500, 'تعذّر جلب الطلبات');
  }
});

/* تفاصيل طلب معيّن (لصاحبه فقط) */
router.get('/mine/:requestNo', requireAuth, (req, res) => {
  const database = db.get();
  const row = database
    .prepare(`${ORDER_SELECT} WHERE r.request_no = ? AND r.user_id = ?`)
    .get(req.params.requestNo, req.user.id);
  if (!row) return sendError(res, 404, 'الطلب غير موجود');
  return sendOk(res, { order: shapeOrder(row) });
});

/* ================= الموظف ================= */

/* كل الطلبات (مع فلاتر) */
router.get('/all', requireAuth, requireStaff, (req, res) => {
  try {
    const database = db.get();
    const where = [];
    const params = [];

    if (req.query.status && v.STATUSES.includes(req.query.status)) {
      where.push('r.status = ?');
      params.push(req.query.status);
    }
    if (req.query.source) {
      where.push('r.source = ?');
      params.push(String(req.query.source));
    }
    if (req.query.since) {
      const since = Number(req.query.since);
      if (Number.isFinite(since)) {
        where.push('r.created_at >= ?');
        params.push(since);
      }
    }
    if (req.query.q) {
      where.push(
        '(r.request_no LIKE ? OR r.company_name_ar LIKE ? OR r.company_name_en LIKE ? OR r.recipient LIKE ? OR u.username LIKE ? OR r.id_number LIKE ?)'
      );
      const like = `%${String(req.query.q)}%`;
      params.push(like, like, like, like, like, like);
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 5000);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const rows = database
      .prepare(`${ORDER_SELECT}${whereSql} ORDER BY r.created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);

    const total = database
      .prepare(`SELECT COUNT(*) AS c FROM requests r JOIN users u ON u.id = r.user_id${whereSql}`)
      .get(...params).c;

    // ملخص الحالات
    const summary = database
      .prepare(
        `SELECT
           SUM(CASE WHEN status='pending'   THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status='issued'    THEN 1 ELSE 0 END) AS issued,
           SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled,
           COUNT(*) AS total
         FROM requests`
      )
      .get();

    return sendOk(res, {
      data: rows.map(shapeOrder),
      total,
      summary: {
        pending: summary.pending || 0,
        issued: summary.issued || 0,
        cancelled: summary.cancelled || 0,
        total: summary.total || 0
      }
    });
  } catch (e) {
    console.error('all requests error:', e);
    return sendError(res, 500, 'تعذّر جلب الطلبات');
  }
});

/* تغيير حالة طلب (موظف) */
router.patch('/:requestNo/status', requireAuth, requireStaff, (req, res) => {
  try {
    const status = String((req.body || {}).status || '');
    if (!v.STATUSES.includes(status)) {
      return sendError(res, 400, 'حالة غير صالحة');
    }
    const staffNote = String((req.body || {}).staffNote || '').trim().slice(0, 500);

    const database = db.get();
    const row = database
      .prepare('SELECT id, status FROM requests WHERE request_no = ?')
      .get(req.params.requestNo);
    if (!row) return sendError(res, 404, 'الطلب غير موجود');

    database
      .prepare('UPDATE requests SET status = ?, staff_note = ?, updated_at = ? WHERE id = ?')
      .run(status, staffNote, Date.now(), row.id);

    db.audit({
      actor: req.user.username,
      action: 'change_status',
      target: req.params.requestNo,
      detail: `${row.status} -> ${status}`,
      ip: clientIp(req)
    });

    const updated = database.prepare(`${ORDER_SELECT} WHERE r.id = ?`).get(row.id);
    return sendOk(res, { order: shapeOrder(updated) });
  } catch (e) {
    console.error('change status error:', e);
    return sendError(res, 500, 'تعذّر تغيير الحالة');
  }
});

module.exports = router;
