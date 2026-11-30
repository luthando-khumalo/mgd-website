'use strict';
const crypto = require('node:crypto');
const config = require('../config');

/**
 * CSRF protection (synchroniser token pattern).
 * A random token is stored in the session and rendered into every form as `_csrf`.
 * Mutating requests must echo it back. Compared in constant time.
 */
function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  return req.session.csrf;
}

function verifyCsrf(req, res, next) {
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token') || '';
  const expected = req.session && req.session.csrf;
  const ok = expected && sent && sent.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (ok) return next();
  const err = new Error('Your session expired before the form was sent. Reload the page and try again.');
  err.status = 403;
  err.expose = true;
  return next(err);
}

/** Hash IPs before storing them, so the database never holds raw addresses (POPIA minimisation). */
function hashIp(ip) {
  return crypto.createHmac('sha256', config.sessionSecret).update(String(ip || '')).digest('hex').slice(0, 24);
}

/** Honeypot: a field hidden from people and assistive tech. Bots tend to fill it in. */
function isBot(body) {
  return Boolean(body && body.website && String(body.website).trim());
}

module.exports = { csrfToken, verifyCsrf, hashIp, isBot };
