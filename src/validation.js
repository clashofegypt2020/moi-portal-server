'use strict';
/**
 * التحقق من المدخلات — نفس منطق صفحة البوابة بالضبط
 * (الرقم القومي: 14 رقمًا، يقبل أكثر من رقم مفصول بـ / أو -)
 * (الجواز: حر تمامًا — الشرط الوحيد أنه غير فارغ)
 */

function toAsciiDigits(str) {
  return String(str == null ? '' : str)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

const MULTI_SEP = /[\/\-،,\s]+/;

function validateOneNationalId(raw) {
  const v = toAsciiDigits(raw).trim();
  if (!v) return { ok: false, error: 'الرقم القومي مطلوب' };
  if (!/^\d+$/.test(v)) return { ok: false, error: 'الرقم القومي يجب أن يكون أرقامًا فقط' };
  if (v.length !== 14) {
    return { ok: false, error: `الرقم القومي يجب أن يكون 14 رقمًا (المُدخل ${v.length})` };
  }
  const cent = v[0];
  if (cent !== '2' && cent !== '3') {
    return { ok: false, error: 'الرقم القومي غير صحيح — خانة القرن يجب أن تكون 2 أو 3' };
  }
  const m = Number(v.substr(3, 2));
  const d = Number(v.substr(5, 2));
  if (m < 1 || m > 12) return { ok: false, error: 'شهر الميلاد غير صحيح' };
  if (d < 1 || d > 31) return { ok: false, error: 'يوم الميلاد غير صحيح' };
  return { ok: true, value: v };
}

function validateNationalIdInput(raw) {
  const cleaned = toAsciiDigits(raw).trim();
  if (!cleaned) return { ok: false, error: 'الرقم القومي مطلوب' };
  const parts = cleaned.split(MULTI_SEP).filter((p) => p.length > 0);
  if (!parts.length) return { ok: false, error: 'الرقم القومي مطلوب' };
  const values = [];
  for (let i = 0; i < parts.length; i++) {
    const r = validateOneNationalId(parts[i]);
    if (!r.ok) {
      return {
        ok: false,
        error: (parts.length > 1 ? `الرقم ${i + 1}: ` : '') + r.error
      };
    }
    values.push(r.value);
  }
  return { ok: true, value: values.join('/'), count: values.length };
}

/** التحقق من حقل الهوية (قومي أو جواز) */
function validateIdField(raw, isPassport) {
  // نطبّع الأرقام العربية أولًا حتى لا تُعتبر حروفًا
  const original = String(raw == null ? '' : raw).trim();
  const v = toAsciiDigits(original);
  if (!v) return { ok: false, error: 'الرقم القومي أو رقم الجواز مطلوب' };

  if (isPassport) {
    if (v.length < 3) return { ok: false, error: 'رقم الجواز قصير جدًا' };
    if (v.length > 60) return { ok: false, error: 'رقم الجواز طويل جدًا' };
    return { ok: true, value: original, type: 'passport' };
  }

  const hasLetter = /[A-Za-z\u0600-\u06FF]/.test(v);
  if (hasLetter) {
    if (v.length < 3) return { ok: false, error: 'رقم الجواز قصير جدًا' };
    if (v.length > 60) return { ok: false, error: 'رقم الجواز طويل جدًا' };
    return { ok: true, value: original, type: 'passport' };
  }

  const r = validateNationalIdInput(v);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, value: r.value, type: 'national', count: r.count };
}

function validateAmount(raw) {
  const n = Number(toAsciiDigits(raw).replace(/[,٬\s]/g, ''));
  if (!isFinite(n)) return { ok: false, error: 'أدخل مبلغًا صحيحًا' };
  if (n <= 0) return { ok: false, error: 'المبلغ يجب أن يكون أكبر من صفر' };
  if (n > 1_000_000_000) return { ok: false, error: 'المبلغ كبير جدًا' };
  return { ok: true, value: n };
}

function validateUsername(raw) {
  const u = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!u) return { ok: false, error: 'اسم المستخدم مطلوب' };
  if (!/^[a-z0-9._-]{4,24}$/.test(u)) {
    return { ok: false, error: 'اسم المستخدم: 4–24 حرفًا إنجليزيًا/أرقام فقط' };
  }
  return { ok: true, value: u };
}

function validatePhone(raw) {
  const p = String(raw == null ? '' : raw).trim();
  if (!p) return { ok: true, value: '' }; // اختياري
  if (!/^[0-9+\s-]{7,20}$/.test(toAsciiDigits(p))) {
    return { ok: false, error: 'رقم هاتف غير صالح' };
  }
  return { ok: true, value: p };
}

function validatePassword(raw) {
  const p = String(raw == null ? '' : raw);
  if (p.length < 6) return { ok: false, error: 'كلمة المرور 6 أحرف على الأقل' };
  if (p.length > 200) return { ok: false, error: 'كلمة المرور طويلة جدًا' };
  return { ok: true, value: p };
}

function validateName(raw, min = 3) {
  const n = String(raw == null ? '' : raw).trim();
  if (n.length < min) return { ok: false, error: `الاسم مطلوب (${min} أحرف على الأقل)` };
  if (n.length > 120) return { ok: false, error: 'الاسم طويل جدًا' };
  return { ok: true, value: n };
}

/** فحص أنواع الشهادات/الشركات المسموح بها */
const COMPANY_TYPES = [
  'شركة مساهمة مصرية',
  'شركة شخص واحد محدود المسئولية',
  'شركة ذات مسئولية محدودة'
];

const OPERATIONS = [
  'تأسيس',
  'استكمال رأس مال',
  'زيادة رأس مال',
  'استكمال زيادة رأس مال'
];

const STATUSES = ['pending', 'issued', 'cancelled'];

module.exports = {
  toAsciiDigits,
  validateOneNationalId,
  validateNationalIdInput,
  validateIdField,
  validateAmount,
  validateUsername,
  validatePhone,
  validatePassword,
  validateName,
  COMPANY_TYPES,
  OPERATIONS,
  STATUSES
};
