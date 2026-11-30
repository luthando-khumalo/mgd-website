'use strict';
/**
 * Shared sign-in pieces for the client and supplier portals:
 * password rules, one-time links (invitations and resets) and rate limits.
 * Tokens are random, sent only by email, and stored as SHA-256 hashes.
 */
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');

const MIN_PASSWORD = 10;
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-password', 10);
const HOURS = { invite: 24 * 7, reset: 2 };

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

/** Error message for a new password, or '' when it's acceptable. */
function passwordError(password, confirm, { email = '' } = {}) {
  const p = String(password || '');
  if (!p) return 'Enter a password.';
  if (p.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (p.length > 200) return 'Use 200 characters or fewer.';
  if (email && p.toLowerCase().includes(String(email).toLowerCase().split('@')[0]) && p.length < 16) return 'Choose a password that doesn\'t contain your email address.';
  if (confirm !== undefined && p !== String(confirm || '')) return 'The two passwords don\'t match.';
  return '';
}

function hashPassword(password) {
  return bcrypt.hashSync(String(password), config.isTest ? 4 : 12);
}

/** Compares in constant time whether or not the account exists. */
async function checkPassword(password, hash) {
  const ok = await bcrypt.compare(String(password || '').slice(0, 200), hash || DUMMY_HASH);
  return Boolean(hash) && ok;
}

/** Creates a one-time link token. Earlier unused tokens of the same kind for the account stop working. */
function createToken(kind, accountType, accountId) {
  const raw = crypto.randomBytes(32).toString('base64url');
  const d = db.get();
  d.prepare("UPDATE portal_tokens SET used_at = datetime('now') WHERE account_type = ? AND account_id = ? AND kind = ? AND used_at IS NULL")
    .run(accountType, accountId, kind);
  d.prepare(`INSERT INTO portal_tokens (kind, account_type, account_id, token_hash, expires_at)
    VALUES (?, ?, ?, ?, datetime('now', ?))`).run(kind, accountType, accountId, hashToken(raw), `+${HOURS[kind]} hours`);
  return raw;
}

/** The token's row if it is valid for this portal, otherwise null. */
function findToken(raw, accountType) {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 100) return null;
  return db.get().prepare(`SELECT * FROM portal_tokens WHERE token_hash = ? AND account_type = ?
    AND used_at IS NULL AND expires_at > datetime('now')`).get(hashToken(raw), accountType) || null;
}

function useToken(id) {
  db.get().prepare("UPDATE portal_tokens SET used_at = datetime('now') WHERE id = ?").run(id);
}

function limiter(limit, message) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.isTest ? 1000 : limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res, next) => {
      const err = new Error(message);
      err.status = 429;
      err.expose = true;
      next(err);
    },
  });
}

const loginLimiter = limiter(10, 'Too many sign-in attempts. Wait 15 minutes and try again.');
const emailLimiter = limiter(5, 'Too many requests for a sign-in link. Wait 15 minutes and try again.');

/** Signs an account into the session, replacing the session so an old ID can't be reused. */
function signIn(req, key, id) {
  return new Promise((resolve, reject) => {
    const keep = {};
    for (const k of ['adminId', 'adminEmail', 'clientUserId', 'supplierId']) if (req.session[k]) keep[k] = req.session[k];
    req.session.regenerate((err) => {
      if (err) return reject(err);
      Object.assign(req.session, keep, { [key]: id });
      req.session.save((err2) => (err2 ? reject(err2) : resolve()));
    });
  });
}

/** Only same-site paths inside the given portal are allowed as a destination after sign-in. */
function safeNext(value, prefix) {
  return typeof value === 'string' && value.startsWith(prefix) && !value.startsWith('//') && !/[\r\n\\]/.test(value) ? value : '';
}

module.exports = { MIN_PASSWORD, passwordError, hashPassword, checkPassword, createToken, findToken, useToken, loginLimiter, emailLimiter, signIn, safeNext, hashToken };
