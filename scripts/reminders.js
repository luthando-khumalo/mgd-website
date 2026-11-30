'use strict';
/** Sends compliance reminders now. The web server also does this once a day. */
const reminders = require('../src/lib/reminders');
const db = require('../src/db');

reminders.run().then((r) => {
  console.log(`Reminders sent to ${r.suppliers} ${r.suppliers === 1 ? 'supplier' : 'suppliers'} about ${r.documents} ${r.documents === 1 ? 'document' : 'documents'}.`);
  db.close();
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
