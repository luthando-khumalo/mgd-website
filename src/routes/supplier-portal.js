'use strict';
/**
 * Supplier portal (/portal/supplier).
 * A supplier's application is their account. They sign in straight after registering,
 * but can only quote once MDG has approved them. The compliance vault keeps their
 * documents with issue and expiry dates; current documents are attached to every quote.
 */
const express = require('express');
const db = require('../db');
const config = require('../config');
const fmt = require('../lib/format');
const uploads = require('../lib/uploads');
const compliance = require('../lib/compliance');
const auth = require('../lib/portal-auth');
const portalMail = require('../lib/portal-mail');
const { validate } = require('../lib/validate');
const { verifyCsrf } = require('../lib/security');

const router = express.Router();
const BASE = '/portal/supplier';

const STATUS_TEXT = {
  received: { label: 'Waiting for approval', tone: 'warn', text: 'We\'ve received your application and will review your documents. You can add the rest of your compliance documents while you wait.' },
  under_review: { label: 'Under review', tone: 'warn', text: 'We\'re checking your documents. You\'ll get an email as soon as you\'re approved to quote.' },
  approved: { label: 'Approved supplier', tone: 'ok', text: 'You can quote online on any open request for quotation.' },
  declined: { label: 'Not approved', tone: 'bad', text: 'Your application wasn\'t approved. Contact us if you\'d like to discuss it or reapply with updated documents.' },
};

/* ---------------- Helpers ---------------- */

function currentSupplier(req) {
  if (!req.session || !req.session.supplierId) return null;
  return db.get().prepare("SELECT * FROM suppliers WHERE id = ? AND password_hash != ''").get(req.session.supplierId) || null;
}

function requireSupplier(req, res, next) {
  const supplier = currentSupplier(req);
  if (!supplier) {
    const nextUrl = req.method === 'GET' ? `?next=${encodeURIComponent(req.originalUrl)}` : '';
    return res.redirect(`${BASE}/login${nextUrl}`);
  }
  req.supplier = supplier;
  res.locals.supplier = supplier;
  next();
}

function page(req, res, view, data = {}) {
  res.locals.portal = 'supplier';
  res.page(`portal/${view}`, { noindex: true, description: '', statusText: STATUS_TEXT, ...data });
}

function flash(req, message, kind = 'success') {
  req.session.flash = { message, kind };
}

/** Sign-in destinations for suppliers: the portal, or a quote form they were sent from. */
function safeNext(value) {
  return auth.safeNext(value, BASE) || auth.safeNext(value, '/opportunities/');
}

function findByEmail(email) {
  return db.get().prepare("SELECT * FROM suppliers WHERE email = ? COLLATE NOCASE AND password_hash != '' ORDER BY created_at DESC LIMIT 1").get(String(email || '').trim()) || null;
}

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

/* ---------------- Sign in, out, reset ---------------- */

function loginPage(req, res, data = {}) {
  page(req, res, 'login', { title: 'Supplier portal sign in', portalName: 'Supplier portal', action: `${BASE}/login`, forgot: `${BASE}/forgot`, email: '', error: '', next: '', ...data });
}

router.get('/login', (req, res) => {
  if (currentSupplier(req)) return res.redirect(safeNext(req.query.next) || BASE);
  loginPage(req, res, { next: safeNext(req.query.next) });
});

router.post('/login', auth.loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().slice(0, 200);
    const supplier = findByEmail(email);
    const ok = await auth.checkPassword(req.body.password, supplier && supplier.password_hash);
    if (!ok) {
      res.status(401);
      return loginPage(req, res, { email, next: safeNext(req.body.next), error: 'That email and password don\'t match a supplier account.' });
    }
    await auth.signIn(req, 'supplierId', supplier.id);
    db.get().prepare("UPDATE suppliers SET last_login_at = datetime('now') WHERE id = ?").run(supplier.id);
    res.redirect(303, safeNext(req.body.next) || BASE);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', verifyCsrf, (req, res) => {
  delete req.session.supplierId;
  req.session.save(() => res.redirect(303, `${BASE}/login?signed_out=1`));
});

router.get('/forgot', (req, res) => page(req, res, 'forgot', { title: 'Reset your password', portalName: 'Supplier portal', action: `${BASE}/forgot`, back: `${BASE}/login`, sent: false, email: '' }));

router.post('/forgot', auth.emailLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().slice(0, 200);
    const supplier = findByEmail(email);
    if (supplier) {
      const token = auth.createToken('reset', 'supplier', supplier.id);
      portalMail.passwordReset({ to: supplier.email, name: supplier.contact_name, token, portal: 'supplier' }).catch(() => {});
    }
    // Same answer either way, so the form can't be used to find out who has an account
    page(req, res, 'forgot', { title: 'Check your email', portalName: 'Supplier portal', action: `${BASE}/forgot`, back: `${BASE}/login`, sent: true, email });
  } catch (err) {
    next(err);
  }
});

function setPasswordPage(req, res, token, data = {}) {
  page(req, res, 'set-password', { title: 'Choose a new password', portalName: 'Supplier portal', action: `${BASE}/set-password/${token}`, invite: false, error: '', valid: true, ...data });
}

router.get('/set-password/:token', (req, res) => {
  const t = auth.findToken(req.params.token, 'supplier');
  if (!t) res.status(410);
  setPasswordPage(req, res, req.params.token, { valid: Boolean(t) });
});

router.post('/set-password/:token', auth.loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const t = auth.findToken(req.params.token, 'supplier');
    if (!t) {
      res.status(410);
      return setPasswordPage(req, res, req.params.token, { valid: false });
    }
    const supplier = db.get().prepare('SELECT * FROM suppliers WHERE id = ?').get(t.account_id);
    const error = auth.passwordError(req.body.password, req.body.confirm, { email: supplier.email });
    if (error) {
      res.status(422);
      return setPasswordPage(req, res, req.params.token, { error });
    }
    db.get().prepare('UPDATE suppliers SET password_hash = ? WHERE id = ?').run(auth.hashPassword(req.body.password), supplier.id);
    auth.useToken(t.id);
    await auth.signIn(req, 'supplierId', supplier.id);
    flash(req, 'Your new password is saved and you\'re signed in.');
    res.redirect(303, BASE);
  } catch (err) {
    next(err);
  }
});

/* ---------------- Signed in ---------------- */

router.use(requireSupplier);

router.get('/', (req, res) => {
  const d = db.get();
  const s = req.supplier;
  const v = compliance.vault(s.id);
  const quotes = d.prepare(`SELECT q.*, o.reference AS opp_reference, o.title AS opp_title, o.closes_at, o.awarded_quote_id
    FROM quotes q JOIN opportunities o ON o.id = q.opportunity_id
    WHERE q.supplier_id = ? AND q.status = 'received' ORDER BY q.created_at DESC LIMIT 5`).all(s.id);
  const quotedIds = new Set(d.prepare("SELECT opportunity_id FROM quotes WHERE supplier_id = ? AND status = 'received'").all(s.id).map((r) => r.opportunity_id));
  const open = d.prepare('SELECT * FROM opportunities WHERE published = 1 AND accepts_online != 0 ORDER BY closes_at').all()
    .filter((o) => !fmt.isPast(o.closes_at))
    .map((o) => ({ ...o, quoted: quotedIds.has(o.id), daysLeft: fmt.daysUntil(o.closes_at) }));
  page(req, res, 'supplier/dashboard', { title: 'Supplier portal', v, quotes, open, tab: 'overview' });
});

/* Compliance vault */

const dateField = (label) => ({ label, max: 10, pattern: /^\d{4}-\d{2}-\d{2}$/, patternMessage: `Enter the ${label.toLowerCase()} as a date.` });

function documentsPage(req, res, { errors = {}, values = {}, openKind = '', status = 200 } = {}) {
  const v = compliance.vault(req.supplier.id);
  const history = db.get().prepare('SELECT * FROM supplier_documents WHERE supplier_id = ? AND replaced_at IS NOT NULL ORDER BY replaced_at DESC LIMIT 20').all(req.supplier.id);
  res.status(status);
  page(req, res, 'supplier/documents', { title: 'Compliance documents', v, history, errors, values, openKind, maxMb: config.maxUploadMb, tab: 'documents', today: compliance.todayIso() });
}

router.get('/documents', (req, res) => documentsPage(req, res, { openKind: compliance.BY_KIND[req.query.add] ? req.query.add : '' }));

router.post('/documents', uploads.handleUpload(['file']), verifyCsrf, (req, res, next) => {
  try {
    const type = compliance.BY_KIND[req.body.kind];
    if (!type) {
      const err = new Error('Choose which document you are uploading.');
      err.status = 400;
      err.expose = true;
      return next(err);
    }
    const schema = {};
    if (type.validity === 'expires') schema.expires_on = { ...dateField('Expiry date'), required: true, requiredMessage: 'Enter the expiry date shown on the document.' };
    if (type.validity === 'issued') schema.issued_on = { ...dateField('Date issued'), required: true, requiredMessage: 'Enter the date the document was issued.' };
    const { values, errors } = validate(req.body, schema);
    const today = compliance.todayIso();
    if (values.issued_on && values.issued_on > today) errors.issued_on = 'The issue date can\'t be in the future.';
    if (values.expires_on && values.expires_on < today) errors.expires_on = 'This document has already expired. Upload a current one.';
    let file;
    if (req.uploadError) errors.file = req.uploadError;
    else {
      const checked = uploads.checkFile(req, 'file', ['pdf', 'jpg', 'png'], { required: true, label: type.label });
      if (checked.error) errors.file = checked.error;
      file = checked.file;
    }
    if (Object.keys(errors).length) return documentsPage(req, res, { errors, values, openKind: type.kind, status: 422 });

    const d = db.get();
    const stored = uploads.store(file, 'private');
    try {
      d.transaction(() => {
        // The previous version stays on file: it may be part of a quote that has already closed
        d.prepare("UPDATE supplier_documents SET replaced_at = datetime('now') WHERE supplier_id = ? AND kind = ? AND replaced_at IS NULL").run(req.supplier.id, type.kind);
        d.prepare(`INSERT INTO supplier_documents (supplier_id, kind, original_name, stored_name, mime, size, issued_on, expires_on)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(req.supplier.id, type.kind, uploads.safeOriginalName(file.originalname), stored, file.mime, file.size, values.issued_on || '', values.expires_on || '');
        d.prepare("UPDATE suppliers SET updated_at = datetime('now') WHERE id = ?").run(req.supplier.id);
      })();
    } catch (err) {
      uploads.remove(stored, 'private');
      throw err;
    }
    flash(req, `${type.label} uploaded.`);
    res.redirect(303, `${BASE}/documents#doc-${type.kind}`);
  } catch (err) {
    next(err);
  }
});

/** Add or correct the dates on a document already on file (for example one uploaded with the application). */
router.post('/documents/:id/dates', verifyCsrf, (req, res, next) => {
  const doc = db.get().prepare('SELECT * FROM supplier_documents WHERE id = ? AND supplier_id = ? AND replaced_at IS NULL').get(req.params.id, req.supplier.id);
  if (!doc) return next();
  const type = compliance.BY_KIND[doc.kind];
  if (!type || type.validity === 'none') return next();
  const field = type.validity === 'expires' ? 'expires_on' : 'issued_on';
  const label = type.validity === 'expires' ? 'Expiry date' : 'Date issued';
  const { values, errors } = validate(req.body, { [field]: { ...dateField(label), required: true, requiredMessage: `Enter the ${label.toLowerCase()}.` } });
  if (values.issued_on && values.issued_on > compliance.todayIso()) errors.issued_on = 'The issue date can\'t be in the future.';
  if (Object.keys(errors).length) {
    return documentsPage(req, res, { errors: { [`date_${doc.id}`]: errors[field] }, values: { [`date_${doc.id}`]: req.body[field] }, openKind: doc.kind, status: 422 });
  }
  // A changed date means the reminder schedule starts again for this document
  db.get().prepare(`UPDATE supplier_documents SET ${field} = ?, reminded = '' WHERE id = ?`).run(values[field], doc.id);
  flash(req, `Date saved for ${type.short}.`);
  res.redirect(303, `${BASE}/documents#doc-${type.kind}`);
});

router.get('/documents/:id/file', (req, res, next) => {
  const doc = db.get().prepare('SELECT * FROM supplier_documents WHERE id = ? AND supplier_id = ?').get(req.params.id, req.supplier.id);
  if (!doc) return next();
  const p = uploads.resolve(doc.stored_name, 'private');
  if (!p) return next();
  res.setHeader('Content-Type', doc.mime);
  res.setHeader('Content-Disposition', `inline; filename="${doc.original_name.replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(p);
});

/* Quotes */

router.get('/quotes', (req, res) => {
  const quotes = db.get().prepare(`SELECT q.*, o.reference AS opp_reference, o.title AS opp_title, o.closes_at, o.awarded_quote_id, o.awarded_at
    FROM quotes q JOIN opportunities o ON o.id = q.opportunity_id
    WHERE q.supplier_id = ? ORDER BY q.created_at DESC`).all(req.supplier.id);
  page(req, res, 'supplier/quotes', { title: 'Your quotes', quotes, tab: 'quotes' });
});

router.get('/quotes/:id/file', (req, res, next) => {
  const q = db.get().prepare('SELECT * FROM quotes WHERE id = ? AND supplier_id = ?').get(req.params.id, req.supplier.id);
  if (!q) return next();
  const p = uploads.resolve(q.stored_name, 'private');
  if (!p) return next();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${q.original_name.replace(/"/g, '')}"`);
  res.sendFile(p);
});

/* Account */

const { SUPPLIER_CATEGORIES } = require('./forms');

const accountSchema = {
  contact_name: { label: 'Contact person', required: true, max: 120, requiredMessage: 'Enter the name of the person we should contact.' },
  contact_role: { label: 'Role', max: 120 },
  phone: { label: 'Phone number', required: true, type: 'phone', max: 30, requiredMessage: 'Enter a phone number.' },
  categories: { label: 'Category', type: 'array', required: true, oneOf: Object.keys(SUPPLIER_CATEGORIES), requiredMessage: 'Choose at least one thing you supply.' },
  areas: { label: 'Areas you serve', max: 300 },
};

function accountPage(req, res, { values, errors = {}, pwError = '', status = 200 } = {}) {
  const s = req.supplier;
  res.status(status);
  page(req, res, 'supplier/account', {
    title: 'Account',
    values: values || { contact_name: s.contact_name, contact_role: s.contact_role, phone: s.phone, areas: s.areas, categories: JSON.parse(s.categories || '[]') },
    errors,
    pwError,
    categories: SUPPLIER_CATEGORIES,
    tab: 'account',
  });
}

router.get('/account', (req, res) => accountPage(req, res));

router.post('/account', verifyCsrf, (req, res) => {
  const { values, errors } = validate(req.body, accountSchema);
  if (Object.keys(errors).length) return accountPage(req, res, { values, errors, status: 422 });
  db.get().prepare(`UPDATE suppliers SET contact_name = @contact_name, contact_role = @contact_role, phone = @phone, areas = @areas,
    categories = @categories, updated_at = datetime('now') WHERE id = @id`).run({ ...values, categories: JSON.stringify(values.categories), id: req.supplier.id });
  flash(req, 'Your details are saved.');
  res.redirect(303, `${BASE}/account`);
});

router.post('/account/password', auth.loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const ok = await auth.checkPassword(req.body.current, req.supplier.password_hash);
    if (!ok) return accountPage(req, res, { pwError: 'Your current password isn\'t right.', status: 422 });
    const error = auth.passwordError(req.body.password, req.body.confirm, { email: req.supplier.email });
    if (error) return accountPage(req, res, { pwError: error, status: 422 });
    db.get().prepare('UPDATE suppliers SET password_hash = ? WHERE id = ?').run(auth.hashPassword(req.body.password), req.supplier.id);
    await auth.signIn(req, 'supplierId', req.supplier.id);
    flash(req, 'Your password is changed.');
    res.redirect(303, `${BASE}/account`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.currentSupplier = currentSupplier;
module.exports.STATUS_TEXT = STATUS_TEXT;
