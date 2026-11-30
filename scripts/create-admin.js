'use strict';
/**
 * Create or reset an admin user.
 *   npm run admin:create
 * Prompts for an email and a password (input hidden). Passwords must be 12+ characters.
 */
const readline = require('node:readline');
const bcrypt = require('bcryptjs');
const db = require('../src/db');

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = function write(s) {
        if (s.includes(question)) rl.output.write(s);
        else rl.output.write('*');
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

(async () => {
  db.open();
  const email = await ask('Admin email: ');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('That is not a valid email address.');
    process.exit(1);
  }
  const name = await ask('Name (optional): ');
  const password = await ask('Password (12+ characters): ', { hidden: true });
  if (password.length < 12) {
    console.error('Password must be at least 12 characters.');
    process.exit(1);
  }
  const confirm = await ask('Confirm password: ', { hidden: true });
  if (password !== confirm) {
    console.error('Passwords do not match.');
    process.exit(1);
  }
  const hash = bcrypt.hashSync(password, 12);
  db.get().prepare(`INSERT INTO admin_users (email, name, password_hash) VALUES (?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, name = excluded.name`).run(email, name, hash);
  console.log(`Admin user ${email} is ready. Sign in at /admin/login.`);
  db.close();
})();
