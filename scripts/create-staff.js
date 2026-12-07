'use strict';
/**
 * إنشاء/تعديل حساب موظف (للبرنامج المكتبي لسحب الطلبات)
 * الاستخدام:  node scripts/create-staff.js <username> <password> [name]
 * مثال:      node scripts/create-staff.js staff Ahmed@123 "موظف النظام"
 */
const readline = require('readline');
const db = require('../src/db');
const auth = require('../src/auth');

const args = process.argv.slice(2);

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}

(async () => {
  const username = args[0] || (await ask('اسم المستخدم: '));
  const password = args[1] || (await ask('كلمة المرور: '));
  const name = args[2] || 'موظف النظام';

  if (!username || !password) {
    console.error('✗ اسم المستخدم وكلمة المرور مطلوبان');
    process.exit(1);
  }
  if (password.length < 6) {
    console.error('✗ كلمة المرور يجب ألا تقل عن 6 أحرف');
    process.exit(1);
  }

  try {
    db.init();
    const database = db.get();
    const now = Date.now();
    const hash = auth.hashPassword(password);

    const existing = database.prepare('SELECT id FROM users WHERE username = ?').get(username);

    if (existing) {
      database
        .prepare('UPDATE users SET password_hash = ?, name = ?, role = ?, is_active = 1, updated_at = ? WHERE id = ?')
        .run(hash, name, 'staff', now, existing.id);
      console.log(`✓ تم تحديث حساب الموظف "${username}" وتفعيله`);
    } else {
      database
        .prepare(
          `INSERT INTO users (username, name, phone, password_hash, role, created_at, updated_at)
           VALUES (?, ?, '', ?, 'staff', ?, ?)`
        )
        .run(username, name, hash, now, now);
      console.log(`✓ تم إنشاء حساب الموظف "${username}"`);
    }

    console.log('\nبيانات الدخول للبرنامج المكتبي:');
    console.log(`  اسم المستخدم: ${username}`);
    console.log('  كلمة المرور : ' + '*'.repeat(password.length));
    db.close();
    process.exit(0);
  } catch (e) {
    console.error('✗ خطأ:', e.message);
    process.exit(1);
  }
})();
