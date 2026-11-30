'use strict';
const config = require('./src/config');
const { createApp } = require('./src/app');
const db = require('./src/db');

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(`MDG website running at http://localhost:${config.port} (${config.env})`);
});

// Compliance document reminders for suppliers, once a day. Set REMINDERS=off to run them elsewhere (npm run reminders).
if (process.env.REMINDERS !== 'off') require('./src/lib/reminders').schedule();

function shutdown(signal) {
  console.log(`${signal} received, shutting down.`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
