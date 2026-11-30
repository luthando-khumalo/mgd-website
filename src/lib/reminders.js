'use strict';
/**
 * Compliance reminders. For each supplier with a portal account, emails once when a
 * document is 30 days from expiring, again at 7 days, and once when it has expired.
 * `supplier_documents.reminded` records the last reminder sent, so running this more
 * than once a day never sends duplicates. A new upload or a changed date starts again.
 */
const db = require('../db');
const compliance = require('./compliance');
const portalMail = require('./portal-mail');

const STEPS = ['30', '7', 'expired'];

function stepFor(daysLeft) {
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 7) return '7';
  if (daysLeft <= compliance.WARN_DAYS) return '30';
  return '';
}

/** @returns {Promise<{ suppliers: number, documents: number }>} */
async function run(now = new Date()) {
  const d = db.get();
  const suppliers = d.prepare("SELECT * FROM suppliers WHERE password_hash != '' AND status != 'declined'").all();
  let emailed = 0;
  let documents = 0;
  for (const s of suppliers) {
    const v = compliance.vault(s.id, now);
    const due = v.items.filter((i) => {
      if (!i.doc || !i.until) return false;
      const step = stepFor(i.daysLeft);
      return step && STEPS.indexOf(step) > STEPS.indexOf(i.doc.reminded || '');
    });
    if (!due.length) continue;
    await portalMail.complianceReminder(s, due.map(compliance.describe));
    const mark = d.prepare('UPDATE supplier_documents SET reminded = ? WHERE id = ?');
    d.transaction(() => due.forEach((i) => mark.run(stepFor(i.daysLeft), i.doc.id)))();
    emailed += 1;
    documents += due.length;
  }
  return { suppliers: emailed, documents };
}

/** Runs now and then every 24 hours, inside the web server. Off in tests. */
function schedule() {
  const tick = () => run().then((r) => {
    if (r.suppliers) console.log(`[reminders] Emailed ${r.suppliers} ${r.suppliers === 1 ? 'supplier' : 'suppliers'} about ${r.documents} ${r.documents === 1 ? 'document' : 'documents'}.`);
  }).catch((err) => console.error('[reminders]', err.message));
  setTimeout(tick, 15000).unref();
  setInterval(tick, 24 * 60 * 60 * 1000).unref();
}

module.exports = { run, schedule, stepFor };
