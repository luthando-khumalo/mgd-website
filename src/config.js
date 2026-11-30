'use strict';
const path = require('node:path');
require('dotenv').config({ quiet: true });

const ROOT = path.resolve(__dirname, '..');
const env = process.env.NODE_ENV || 'development';
const isProd = env === 'production';

function bool(v, fallback = false) {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

const sessionSecret = process.env.SESSION_SECRET || (isProd ? '' : 'dev-only-secret-change-me');
if (isProd && (!sessionSecret || sessionSecret.length < 32)) {
  throw new Error('SESSION_SECRET must be set to a random string of at least 32 characters in production.');
}

const dataDir = path.resolve(ROOT, process.env.DATA_DIR || 'data');

module.exports = {
  ROOT,
  env,
  isProd,
  isTest: env === 'test',
  port: Number(process.env.PORT) || 3000,
  siteUrl: (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, ''),
  trustProxy: bool(process.env.TRUST_PROXY, isProd),
  sessionSecret,
  dataDir,
  dbFile: process.env.DB_FILE === ':memory:' ? ':memory:' : path.join(dataDir, process.env.DB_FILE || 'mdg.sqlite'),
  uploadDir: path.join(dataDir, 'uploads'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 5,
  mail: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: bool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || 'MDG Website <no-reply@makhuluseni.co.za>',
    notify: process.env.NOTIFY_EMAIL || 'siyandak@makhuluseni.co.za',
    sendAcknowledgements: bool(process.env.SEND_ACKNOWLEDGEMENTS, false),
  },
  bidMaxMb: Number(process.env.BID_MAX_MB) || 25,
  // Strivora evaluates supplier quotes. In development it defaults to Strivora's demo mode on port 3100.
  strivora: {
    url: (process.env.STRIVORA_URL || (isProd ? '' : 'http://localhost:3100')).replace(/\/$/, ''),
    apiKey: process.env.STRIVORA_API_KEY || (isProd ? '' : 'stv_demo_mdg_website_connection'),
    timeoutMs: Number(process.env.STRIVORA_TIMEOUT_MS) || 15000,
  },
  bootstrapAdmin: {
    email: process.env.ADMIN_EMAIL || '',
    password: process.env.ADMIN_PASSWORD || '',
  },
};
