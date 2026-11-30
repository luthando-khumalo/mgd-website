'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const fmt = require('../lib/format');
const uploads = require('../lib/uploads');
const { validate } = require('../lib/validate');
const { verifyCsrf } = require('../lib/security');
const { ENQUIRY_TYPES, SUPPLIER_CATEGORIES, BBBEE_LEVELS, DOCUMENTS } = require('./forms');
const { CATEGORY_LABELS } = require('./public');
const strivora = require('../lib/strivora');
const mailer = require('../lib/mailer');
const company = require('../content/company');
const compliance = require('../lib/compliance');
const portalMail = require('../lib/portal-mail');
const bidPack = require('../lib/bid-pack');

const router = express.Router();

// Used to keep sign-in timing constant when the email doesn't exist
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-password', 12);

const ENQUIRY_STATUS = { new: 'New', in_progress: 'In progress', closed: 'Closed' };
const SUPPLIER_STATUS = { received: 'Received', under_review: 'Under review', approved: 'Approved', declined: 'Declined' };

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function ensureBootstrapAdmin() {
  const d = db.get();
  const { n } = d.prepare('SELECT COUNT(*) AS n FROM admin_users').get();
  const { email, password } = config.bootstrapAdmin;
  if (n === 0 && email && password) {
    if (password.length < 12) {
      console.warn('[admin] ADMIN_PASSWORD must be at least 12 characters. No admin user was created.');
      return;
    }
    d.prepare('INSERT INTO admin_users (email, name, password_hash) VALUES (?, ?, ?)').run(email, 'Administrator', bcrypt.hashSync(password, 12));
    console.log(`[admin] Created admin user ${email}. Remove ADMIN_PASSWORD from the environment now.`);
  }
}

function requireAdmin(req, res, next) {
  if (req.session && req.session.adminId) {
    const user = db.get().prepare('SELECT id, email, name FROM admin_users WHERE id = ?').get(req.session.adminId);
    if (user) {
      res.locals.admin = user;
      return next();
    }
  }
  const nextUrl = req.method === 'GET' ? `?next=${encodeURIComponent(req.originalUrl)}` : '';
  res.redirect(`/admin/login${nextUrl}`);
}

function page(res, view, data = {}) {
  res.locals.ENQUIRY_STATUS = ENQUIRY_STATUS;
  res.locals.SUPPLIER_STATUS = SUPPLIER_STATUS;
  res.page(`admin/${view}`, { noindex: true, description: '', ...data }, 'admin/layout');
}

function flash(req, message, kind = 'success') {
  req.session.flash = { message, kind };
}

function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'project';
}

function uniqueSlug(base, id = 0) {
  let slug = base;
  let i = 2;
  while (db.get().prepare('SELECT 1 FROM projects WHERE slug = ? AND id != ?').get(slug, id)) slug = `${base}-${i++}`;
  return slug;
}

function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function sendCsv(res, filename, rows, columns) {
  const header = columns.map(([, label]) => csvCell(label)).join(',');
  const body = rows.map((r) => columns.map(([key]) => csvCell(typeof key === 'function' ? key(r) : r[key])).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('﻿' + header + '\r\n' + body + '\r\n');
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res, next) => {
    const err = new Error('Too many sign-in attempts. Wait 15 minutes and try again.');
    err.status = 429;
    err.expose = true;
    next(err);
  },
});

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

/* ------------------------------------------------------------------ */
/* Authentication                                                      */
/* ------------------------------------------------------------------ */

router.get('/login', (req, res) => {
  if (req.session.adminId) return res.redirect('/admin');
  const { n } = db.get().prepare('SELECT COUNT(*) AS n FROM admin_users').get();
  page(res, 'login', { title: 'Sign in', error: '', email: '', next: req.query.next || '', noUsers: n === 0 });
});

router.post('/login', loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().slice(0, 200);
    const password = String(req.body.password || '').slice(0, 200);
    const user = db.get().prepare('SELECT * FROM admin_users WHERE email = ?').get(email);
    // Compare against a dummy hash when the user doesn't exist, so timing doesn't reveal valid emails
    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) {
      res.status(401);
      return page(res, 'login', { title: 'Sign in', error: 'That email and password don\'t match an admin account.', email, next: req.body.next || '', noUsers: false });
    }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.adminId = user.id;
      req.session.adminEmail = user.email;
      db.get().prepare("UPDATE admin_users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
      const dest = typeof req.body.next === 'string' && /^\/admin(\/|$)/.test(req.body.next) ? req.body.next : '/admin';
      req.session.save(() => res.redirect(303, dest));
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', verifyCsrf, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('mdg.sid');
    res.redirect(303, '/admin/login');
  });
});

router.use(requireAdmin);

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

router.get('/', (req, res) => {
  const d = db.get();
  const counts = {
    newEnquiries: d.prepare("SELECT COUNT(*) n FROM enquiries WHERE status = 'new'").get().n,
    openEnquiries: d.prepare("SELECT COUNT(*) n FROM enquiries WHERE status != 'closed'").get().n,
    pendingSuppliers: d.prepare("SELECT COUNT(*) n FROM suppliers WHERE status IN ('received','under_review')").get().n,
    approvedSuppliers: d.prepare("SELECT COUNT(*) n FROM suppliers WHERE status = 'approved'").get().n,
    projects: d.prepare('SELECT COUNT(*) n FROM projects WHERE published = 1').get().n,
    openOpportunities: d.prepare('SELECT closes_at FROM opportunities WHERE published = 1').all().filter((o) => !fmt.isPast(o.closes_at)).length,
  };
  const enquiries = d.prepare('SELECT * FROM enquiries ORDER BY created_at DESC LIMIT 6').all();
  const suppliers = d.prepare('SELECT * FROM suppliers ORDER BY created_at DESC LIMIT 6').all();
  page(res, 'dashboard', { title: 'Overview', counts, enquiries, suppliers, ENQUIRY_TYPES });
});

/* ------------------------------------------------------------------ */
/* Enquiries                                                           */
/* ------------------------------------------------------------------ */

router.get('/enquiries', (req, res) => {
  const status = Object.keys(ENQUIRY_STATUS).includes(req.query.status) ? req.query.status : '';
  const q = String(req.query.q || '').trim().slice(0, 100);
  let sql = 'SELECT * FROM enquiries WHERE 1=1';
  const params = [];
  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (q) { sql += ' AND (name LIKE ? OR company LIKE ? OR email LIKE ? OR reference LIKE ? OR message LIKE ?)'; params.push(...Array(5).fill(`%${q}%`)); }
  sql += ' ORDER BY created_at DESC LIMIT 500';
  const rows = db.get().prepare(sql).all(...params);
  page(res, 'enquiries', { title: 'Enquiries', rows, status, q, ENQUIRY_TYPES });
});

router.get('/enquiries.csv', (req, res) => {
  const rows = db.get().prepare('SELECT * FROM enquiries ORDER BY created_at DESC').all();
  sendCsv(res, `mdg-enquiries-${new Date().toISOString().slice(0, 10)}.csv`, rows, [
    ['reference', 'Reference'], [(r) => fmt.dateTime(r.created_at), 'Received'], [(r) => ENQUIRY_TYPES[r.type], 'Type'],
    ['name', 'Name'], ['company', 'Organisation'], ['email', 'Email'], ['phone', 'Phone'], ['location', 'Location'],
    ['opportunity_ref', 'Opportunity'], ['message', 'Message'], [(r) => ENQUIRY_STATUS[r.status], 'Status'], ['notes', 'Internal notes'],
  ]);
});

router.get('/enquiries/:id', (req, res, next) => {
  const e = db.get().prepare('SELECT * FROM enquiries WHERE id = ?').get(req.params.id);
  if (!e) return next();
  page(res, 'enquiry', { title: e.reference, e, ENQUIRY_TYPES });
});

router.post('/enquiries/:id', verifyCsrf, (req, res, next) => {
  const e = db.get().prepare('SELECT id FROM enquiries WHERE id = ?').get(req.params.id);
  if (!e) return next();
  const status = Object.keys(ENQUIRY_STATUS).includes(req.body.status) ? req.body.status : 'new';
  const notes = String(req.body.notes || '').slice(0, 5000);
  db.get().prepare("UPDATE enquiries SET status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?").run(status, notes, e.id);
  flash(req, 'Enquiry updated.');
  res.redirect(303, `/admin/enquiries/${e.id}`);
});

router.post('/enquiries/:id/delete', verifyCsrf, (req, res, next) => {
  const info = db.get().prepare('DELETE FROM enquiries WHERE id = ?').run(req.params.id);
  if (!info.changes) return next();
  flash(req, 'Enquiry deleted permanently.');
  res.redirect(303, '/admin/enquiries');
});

/* ------------------------------------------------------------------ */
/* Suppliers                                                           */
/* ------------------------------------------------------------------ */

function supplierView(s) {
  let cats = [];
  try { cats = JSON.parse(s.categories); } catch { /* ignore */ }
  return { ...s, categoryList: cats.map((c) => SUPPLIER_CATEGORIES[c] || c), bbbeeLabel: BBBEE_LEVELS[s.bbbee_level] || '' };
}

router.get('/suppliers', (req, res) => {
  const status = Object.keys(SUPPLIER_STATUS).includes(req.query.status) ? req.query.status : '';
  const category = Object.keys(SUPPLIER_CATEGORIES).includes(req.query.category) ? req.query.category : '';
  const q = String(req.query.q || '').trim().slice(0, 100);
  let sql = 'SELECT s.*, (SELECT COUNT(*) FROM supplier_documents d WHERE d.supplier_id = s.id) AS doc_count FROM suppliers s WHERE 1=1';
  const params = [];
  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (category) { sql += ' AND categories LIKE ?'; params.push(`%"${category}"%`); }
  if (q) { sql += ' AND (company_name LIKE ? OR trading_name LIKE ? OR contact_name LIKE ? OR email LIKE ? OR reference LIKE ?)'; params.push(...Array(5).fill(`%${q}%`)); }
  sql += ' ORDER BY created_at DESC LIMIT 500';
  const rows = db.get().prepare(sql).all(...params).map(supplierView);
  page(res, 'suppliers', { title: 'Supplier applications', rows, status, category, q, SUPPLIER_CATEGORIES });
});

router.get('/suppliers.csv', (req, res) => {
  const rows = db.get().prepare('SELECT * FROM suppliers ORDER BY created_at DESC').all().map(supplierView);
  sendCsv(res, `mdg-suppliers-${new Date().toISOString().slice(0, 10)}.csv`, rows, [
    ['reference', 'Reference'], [(r) => fmt.dateTime(r.created_at), 'Received'], ['company_name', 'Company'], ['trading_name', 'Trading as'],
    ['registration_number', 'Registration no.'], ['csd_number', 'CSD no.'], ['vat_number', 'VAT no.'], ['bbbeeLabel', 'B-BBEE'],
    ['cidb_grading', 'CIDB'], [(r) => r.categoryList.join('; '), 'Categories'], ['areas', 'Areas'], ['contact_name', 'Contact'],
    ['contact_role', 'Role'], ['email', 'Email'], ['phone', 'Phone'], [(r) => SUPPLIER_STATUS[r.status], 'Status'], ['admin_notes', 'Internal notes'],
  ]);
});

router.get('/suppliers/:id', (req, res, next) => {
  const s = db.get().prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  if (!s) return next();
  const olderDocs = db.get().prepare('SELECT id FROM supplier_documents WHERE supplier_id = ? AND replaced_at IS NOT NULL').all(s.id);
  page(res, 'supplier', { title: s.company_name, s: supplierView(s), vault: compliance.vault(s.id), olderDocs });
});

router.post('/suppliers/:id', verifyCsrf, (req, res, next) => {
  const s = db.get().prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  if (!s) return next();
  const status = Object.keys(SUPPLIER_STATUS).includes(req.body.status) ? req.body.status : 'received';
  const notes = String(req.body.admin_notes || '').slice(0, 5000);
  const approvedNow = status === 'approved' && s.status !== 'approved';
  db.get().prepare(`UPDATE suppliers SET status = ?, admin_notes = ?, updated_at = datetime('now')${approvedNow ? ", approved_at = datetime('now')" : ''} WHERE id = ?`).run(status, notes, s.id);
  // Suppliers with a portal account hear straight away that they can quote
  if (approvedNow && s.password_hash) portalMail.supplierApproved(s).catch(() => {});
  flash(req, approvedNow && s.password_hash ? `${s.company_name} is approved, and we've emailed ${s.email}.` : 'Application updated.');
  res.redirect(303, `/admin/suppliers/${s.id}`);
});

router.post('/suppliers/:id/delete', verifyCsrf, (req, res, next) => {
  const d = db.get();
  const s = d.prepare('SELECT id FROM suppliers WHERE id = ?').get(req.params.id);
  if (!s) return next();
  const docs = d.prepare('SELECT stored_name FROM supplier_documents WHERE supplier_id = ?').all(s.id);
  d.prepare('DELETE FROM suppliers WHERE id = ?').run(s.id);
  docs.forEach((doc) => uploads.remove(doc.stored_name, 'private'));
  flash(req, 'Application and its documents deleted permanently.');
  res.redirect(303, '/admin/suppliers');
});

router.get('/documents/:id', (req, res, next) => {
  const doc = db.get().prepare('SELECT * FROM supplier_documents WHERE id = ?').get(req.params.id);
  if (!doc) return next();
  const file = uploads.resolve(doc.stored_name, 'private');
  if (!file) return next();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.download(file, doc.original_name);
});

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

const projectSchema = {
  title: { label: 'Title', required: true, max: 160 },
  slug: { label: 'URL slug', max: 80, pattern: /^[a-z0-9-]+$/, patternMessage: 'Use lower-case letters, numbers and hyphens only.' },
  category: { label: 'Category', required: true, oneOf: Object.keys(CATEGORY_LABELS) },
  location: { label: 'Location', max: 160 },
  client: { label: 'Client', max: 160 },
  year: { label: 'Year', max: 20 },
  status: { label: 'Status', required: true, oneOf: ['completed', 'in_progress'] },
  summary: { label: 'Summary', required: true, max: 300 },
  scope: { label: 'Scope', max: 3000 },
  body: { label: 'Description', max: 10000 },
  plan_variant: { label: 'Drawing', oneOf: ['1', '2', '3', '4', '5', '6'] },
  image_alt: { label: 'Photo description', max: 200 },
  sort_order: { label: 'Sort order', max: 6, pattern: /^-?\d+$/, patternMessage: 'Enter a whole number.' },
  featured: { label: 'Featured', type: 'checkbox' },
  published: { label: 'Published', type: 'checkbox' },
};

router.get('/projects', (req, res) => {
  const rows = db.get().prepare('SELECT * FROM projects ORDER BY sort_order ASC, id DESC').all();
  page(res, 'projects', { title: 'Projects', rows, CATEGORY_LABELS });
});

router.get('/projects/new', (req, res) => {
  page(res, 'project-form', { title: 'New project', p: { status: 'completed', category: 'municipal', plan_variant: 1, published: 1, sort_order: 0 }, errors: {}, CATEGORY_LABELS });
});

router.get('/projects/:id/edit', (req, res, next) => {
  const p = db.get().prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!p) return next();
  page(res, 'project-form', { title: `Edit ${p.title}`, p, errors: {}, CATEGORY_LABELS });
});

function saveProject(req, res, next, id) {
  try {
    const d = db.get();
    const existing = id ? d.prepare('SELECT * FROM projects WHERE id = ?').get(id) : null;
    if (id && !existing) return next();
    const { values, errors } = validate(req.body, projectSchema);
    if (req.uploadError) errors.image = req.uploadError;
    const { file, error } = uploads.checkFile(req, 'image', ['jpg', 'png', 'webp'], { label: 'Photo' });
    if (error) errors.image = error;
    if (file && !values.image_alt) errors.image_alt = 'Describe the photo for people who can\'t see it.';
    if (Object.keys(errors).length) {
      res.status(422);
      return page(res, 'project-form', { title: id ? `Edit ${existing.title}` : 'New project', p: { ...existing, ...values, id }, errors, CATEGORY_LABELS });
    }
    const slug = uniqueSlug(values.slug || slugify(values.title), id || 0);
    let image = existing ? existing.image : '';
    if (file) {
      image = uploads.store(file, 'public');
      if (existing && existing.image) uploads.remove(existing.image, 'public');
    }
    if (req.body.remove_image && !file && existing && existing.image) {
      uploads.remove(existing.image, 'public');
      image = '';
    }
    const row = {
      ...values,
      slug,
      image,
      plan_variant: Number(values.plan_variant || 1),
      sort_order: Number(values.sort_order || 0),
      featured: values.featured ? 1 : 0,
      published: values.published ? 1 : 0,
    };
    if (id) {
      d.prepare(`UPDATE projects SET title=@title, slug=@slug, category=@category, location=@location, client=@client, year=@year, status=@status,
        summary=@summary, scope=@scope, body=@body, plan_variant=@plan_variant, image=@image, image_alt=@image_alt, featured=@featured,
        published=@published, sort_order=@sort_order, updated_at=datetime('now') WHERE id=@id`).run({ ...row, id });
      flash(req, 'Project saved.');
    } else {
      d.prepare(`INSERT INTO projects (title, slug, category, location, client, year, status, summary, scope, body, plan_variant, image, image_alt, featured, published, sort_order)
        VALUES (@title, @slug, @category, @location, @client, @year, @status, @summary, @scope, @body, @plan_variant, @image, @image_alt, @featured, @published, @sort_order)`).run(row);
      flash(req, 'Project created.');
    }
    res.redirect(303, '/admin/projects');
  } catch (err) {
    next(err);
  }
}

router.post('/projects', uploads.handleUpload(['image']), verifyCsrf, (req, res, next) => saveProject(req, res, next, null));
router.post('/projects/:id', uploads.handleUpload(['image']), verifyCsrf, (req, res, next) => saveProject(req, res, next, Number(req.params.id)));

router.post('/projects/:id/delete', verifyCsrf, (req, res, next) => {
  const p = db.get().prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!p) return next();
  db.get().prepare('DELETE FROM projects WHERE id = ?').run(p.id);
  if (p.image) uploads.remove(p.image, 'public');
  flash(req, `"${p.title}" deleted.`);
  res.redirect(303, '/admin/projects');
});

/* ------------------------------------------------------------------ */
/* Opportunities (RFQs and tenders)                                    */
/* ------------------------------------------------------------------ */

const opportunitySchema = {
  reference: { label: 'Reference', required: true, max: 40, pattern: /^[A-Za-z0-9][A-Za-z0-9\-/ ]*$/, patternMessage: 'Use letters, numbers, hyphens and slashes only.' },
  title: { label: 'Title', required: true, max: 160 },
  category: { label: 'Category', max: 80 },
  summary: { label: 'Summary', required: true, max: 300 },
  description: { label: 'Description', max: 10000 },
  requirements: { label: 'Requirements', max: 3000 },
  briefing: { label: 'Briefing', max: 500 },
  submit_to: { label: 'Submit responses to', type: 'email', max: 200 },
  closes_at: { label: 'Closing date and time', required: true, pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, patternMessage: 'Choose a closing date and time.' },
  estimate: { label: 'Estimated value', max: 20, pattern: /^\s*R?\s*\d[\d\s,]*(\.\d{1,2})?\s*$/, patternMessage: 'Enter the estimate in rand, for example 220 000.' },
  accepts_online: { label: 'Accept quotes online', type: 'checkbox' },
  published: { label: 'Published', type: 'checkbox' },
};

router.get('/opportunities', (req, res) => {
  const rows = db.get().prepare(`SELECT o.*, (SELECT COUNT(*) FROM quotes q WHERE q.opportunity_id = o.id AND q.status = 'received') AS quote_count
    FROM opportunities o ORDER BY closes_at DESC`).all()
    .map((o) => ({ ...o, closed: fmt.isPast(o.closes_at), evaluation: parseSnapshot(o) }));
  page(res, 'opportunities', { title: 'Opportunities', rows });
});

router.get('/opportunities/new', (req, res) => {
  const year = new Date().getFullYear();
  page(res, 'opportunity-form', { title: 'New opportunity', o: { reference: `MDG-RFQ-${year}-`, published: 1, accepts_online: 1, submit_to: require('../content/company').email }, errors: {} });
});

router.get('/opportunities/:id/edit', (req, res, next) => {
  const o = db.get().prepare('SELECT * FROM opportunities WHERE id = ?').get(req.params.id);
  if (!o) return next();
  page(res, 'opportunity-form', { title: `Edit ${o.reference}`, o, errors: {} });
});

function saveOpportunity(req, res, next, id) {
  try {
    const d = db.get();
    const existing = id ? d.prepare('SELECT * FROM opportunities WHERE id = ?').get(id) : null;
    if (id && !existing) return next();
    const { values, errors } = validate(req.body, opportunitySchema);
    if (!errors.reference && d.prepare('SELECT 1 FROM opportunities WHERE reference = ? AND id != ?').get(values.reference, id || 0)) {
      errors.reference = 'Another opportunity already uses this reference.';
    }
    if (req.uploadError) errors.document = req.uploadError;
    const { file, error } = uploads.checkFile(req, 'document', ['pdf'], { label: 'RFQ document' });
    if (error) errors.document = error;
    if (Object.keys(errors).length) {
      res.status(422);
      return page(res, 'opportunity-form', { title: id ? `Edit ${existing.reference}` : 'New opportunity', o: { ...existing, ...values, id }, errors });
    }
    let document = existing ? existing.document : '';
    let documentName = existing ? existing.document_name : '';
    if (file) {
      document = uploads.store(file, 'public');
      documentName = uploads.safeOriginalName(file.originalname);
      if (existing && existing.document) uploads.remove(existing.document, 'public');
    }
    if (req.body.remove_document && !file && existing && existing.document) {
      uploads.remove(existing.document, 'public');
      document = '';
      documentName = '';
    }
    const estimate = values.estimate ? Number(String(values.estimate).replace(/[^\d.]/g, '')) : null;
    const row = { ...values, estimate, accepts_online: values.accepts_online ? 1 : 0, document, document_name: documentName, published: values.published ? 1 : 0 };
    if (id) {
      d.prepare(`UPDATE opportunities SET reference=@reference, title=@title, category=@category, summary=@summary, description=@description,
        requirements=@requirements, briefing=@briefing, submit_to=@submit_to, closes_at=@closes_at, document=@document, document_name=@document_name,
        estimate=@estimate, accepts_online=@accepts_online, published=@published, updated_at=datetime('now') WHERE id=@id`).run({ ...row, id });
      flash(req, 'Opportunity saved.');
    } else {
      d.prepare(`INSERT INTO opportunities (reference, title, category, summary, description, requirements, briefing, submit_to, closes_at, document, document_name, estimate, accepts_online, published)
        VALUES (@reference, @title, @category, @summary, @description, @requirements, @briefing, @submit_to, @closes_at, @document, @document_name, @estimate, @accepts_online, @published)`).run(row);
      flash(req, 'Opportunity published.');
    }
    res.redirect(303, '/admin/opportunities');
  } catch (err) {
    next(err);
  }
}

router.post('/opportunities', uploads.handleUpload(['document']), verifyCsrf, (req, res, next) => saveOpportunity(req, res, next, null));
router.post('/opportunities/:id', uploads.handleUpload(['document']), verifyCsrf, (req, res, next) => saveOpportunity(req, res, next, Number(req.params.id)));

router.post('/opportunities/:id/delete', verifyCsrf, (req, res, next) => {
  const o = db.get().prepare('SELECT * FROM opportunities WHERE id = ?').get(req.params.id);
  if (!o) return next();
  db.get().prepare('DELETE FROM opportunities WHERE id = ?').run(o.id);
  if (o.document) uploads.remove(o.document, 'public');
  flash(req, `${o.reference} deleted.`);
  res.redirect(303, '/admin/opportunities');
});


/* ------------------------------------------------------------------ */
/* Quotes and evaluation with Strivora                                 */
/* ------------------------------------------------------------------ */

const EVAL_STATUS = { draft: 'Being evaluated', in_review: 'Awaiting sign-off', signed_off: 'Signed off' };

function parseSnapshot(o) {
  if (!o || !o.strivora_snapshot) return null;
  try { return JSON.parse(o.strivora_snapshot); } catch { return null; }
}

function loadOpportunity(id) {
  return db.get().prepare('SELECT * FROM opportunities WHERE id = ?').get(id);
}

/** Fetches the latest evaluation from Strivora and stores it. Returns { snapshot, error }. */
async function syncEvaluation(opp) {
  if (!opp.strivora_evaluation_id) return { snapshot: null, error: '' };
  try {
    const snapshot = await strivora.getEvaluation(opp.strivora_evaluation_id);
    db.get().prepare("UPDATE opportunities SET strivora_snapshot = ?, strivora_url = ?, strivora_synced_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(snapshot), snapshot.url || opp.strivora_url, opp.id);
    return { snapshot, error: '' };
  } catch (err) {
    if (err.status === 404) {
      // Strivora no longer has this evaluation (for example its demo mode was restarted). Start again cleanly.
      db.get().transaction(() => {
        db.get().prepare("UPDATE opportunities SET strivora_evaluation_id = '', strivora_url = '', strivora_snapshot = '', strivora_synced_at = '' WHERE id = ?").run(opp.id);
        db.get().prepare("UPDATE quotes SET strivora_bid_id = '', strivora_error = '' WHERE opportunity_id = ?").run(opp.id);
      })();
      return { snapshot: null, error: 'Strivora no longer has this evaluation (its demo mode resets when restarted). Send the quotes again.' };
    }
    return { snapshot: parseSnapshot(opp), error: err.message };
  }
}

router.get('/opportunities/:id/quotes', async (req, res, next) => {
  try {
    let opp = loadOpportunity(req.params.id);
    if (!opp) return next();
    const closed = fmt.isPast(opp.closes_at);
    let sync = { snapshot: parseSnapshot(opp), error: '' };
    // Results that are still moving are refreshed on every visit; signed-off results are final.
    if (closed && opp.strivora_evaluation_id && !(sync.snapshot && sync.snapshot.final)) {
      sync = await syncEvaluation(opp);
      opp = loadOpportunity(opp.id);
    }
    const quotes = db.get().prepare('SELECT * FROM quotes WHERE opportunity_id = ? ORDER BY created_at ASC').all(opp.id);
    const snap = sync.snapshot;
    const byRef = new Map();
    if (snap) {
      for (const b of snap.bids || []) byRef.set(b.external_ref, { ...(byRef.get(b.external_ref) || {}), bid: b });
      for (const r of (snap.results && snap.results.ranking) || []) byRef.set(r.external_ref, { ...(byRef.get(r.external_ref) || {}), result: r });
    }
    const received = quotes.filter((q) => q.status === 'received');
    const unsent = received.filter((q) => !q.strivora_bid_id);
    const topRanked = snap && snap.results ? (snap.results.ranking || []).find((r) => r.rank === 1 && r.eligible) : null;
    page(res, 'opportunity-quotes', {
      title: `Quotes for ${opp.reference}`,
      opp,
      closed,
      closesLabel: fmt.dateTime(opp.closes_at),
      quotes,
      received,
      unsent,
      snap,
      syncError: sync.error,
      byRef,
      topRef: topRanked ? topRanked.external_ref : '',
      EVAL_STATUS,
      strivoraReady: strivora.isConfigured(),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/opportunities/:id/quotes/send', verifyCsrf, async (req, res, next) => {
  try {
    const opp = loadOpportunity(req.params.id);
    if (!opp) return next();
    if (!fmt.isPast(opp.closes_at)) {
      flash(req, 'Quotes stay sealed until the closing time. You can send them for evaluation after it closes.', 'error');
      return res.redirect(303, `/admin/opportunities/${opp.id}/quotes`);
    }
    let evaluationId = opp.strivora_evaluation_id;
    if (!evaluationId) {
      const created = await strivora.createEvaluation(opp);
      evaluationId = created.id;
      db.get().prepare('UPDATE opportunities SET strivora_evaluation_id = ?, strivora_url = ? WHERE id = ?').run(created.id, created.url || '', opp.id);
    }
    const pending = db.get().prepare("SELECT * FROM quotes WHERE opportunity_id = ? AND status = 'received' AND strivora_bid_id = ''").all(opp.id);
    let sent = 0;
    const failed = [];
    const incomplete = [];
    for (const q of pending) {
      const pdf = uploads.read(q.stored_name, 'private');
      if (!pdf) {
        failed.push(`${q.company_name}: the document is missing`);
        continue;
      }
      try {
        // One bid pack per quote: the quote first, then the supplier's compliance documents on file at closing
        const pack = await bidPack.build(pdf, q, opp).catch(() => ({ buffer: pdf, included: [], skipped: [] }));
        if (pack.skipped.length) incomplete.push(`${q.company_name} (${pack.skipped.join(', ')})`);
        const r = await strivora.sendQuote(evaluationId, q, pack.buffer);
        db.get().prepare("UPDATE quotes SET strivora_bid_id = ?, strivora_error = '' WHERE id = ?").run(r.id, q.id);
        sent += 1;
      } catch (err) {
        db.get().prepare('UPDATE quotes SET strivora_error = ? WHERE id = ?').run(err.message.slice(0, 300), q.id);
        failed.push(`${q.company_name}: ${err.message}`);
      }
    }
    const note = incomplete.length ? ` Some compliance documents couldn't be attached, so ask for them if the evaluation needs them: ${incomplete.join('; ')}.` : '';
    if (failed.length) flash(req, `Sent ${sent} of ${pending.length}. Not sent: ${failed.join('; ')}.${note}`, 'error');
    else flash(req, `Sent ${sent} ${sent === 1 ? 'quote' : 'quotes'} to Strivora with the suppliers' compliance documents. Each is read in about a minute; refresh to see progress.${note}`);
    res.redirect(303, `/admin/opportunities/${opp.id}/quotes`);
  } catch (err) {
    if (err instanceof strivora.StrivoraError) {
      flash(req, err.message, 'error');
      return res.redirect(303, `/admin/opportunities/${req.params.id}/quotes`);
    }
    next(err);
  }
});

router.post('/opportunities/:id/quotes/refresh', verifyCsrf, async (req, res, next) => {
  const opp = loadOpportunity(req.params.id);
  if (!opp) return next();
  const { error } = await syncEvaluation(opp);
  flash(req, error || 'Results updated from Strivora.', error ? 'error' : 'success');
  res.redirect(303, `/admin/opportunities/${opp.id}/quotes`);
});

router.get('/opportunities/:id/report', async (req, res, next) => {
  try {
    const opp = loadOpportunity(req.params.id);
    if (!opp || !opp.strivora_evaluation_id) return next();
    const r = await strivora.getReport(opp.strivora_evaluation_id);
    res.setHeader('Content-Type', r.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Content-Disposition', r.headers.get('content-disposition') || `attachment; filename="Evaluation_${opp.reference}.docx"`);
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    if (err instanceof strivora.StrivoraError) {
      flash(req, err.message, 'error');
      return res.redirect(303, `/admin/opportunities/${req.params.id}/quotes`);
    }
    next(err);
  }
});

router.get('/quotes/:id/document', (req, res, next) => {
  const q = db.get().prepare('SELECT q.*, o.closes_at FROM quotes q JOIN opportunities o ON o.id = q.opportunity_id WHERE q.id = ?').get(req.params.id);
  if (!q) return next();
  if (!fmt.isPast(q.closes_at)) {
    const err = new Error('Quotes stay sealed until the closing time.');
    err.status = 403;
    err.expose = true;
    return next(err);
  }
  const file = uploads.resolve(q.stored_name, 'private');
  if (!file) return next();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.download(file, `${q.reference}_${uploads.safeOriginalName(q.company_name)}.pdf`);
});

router.post('/opportunities/:id/award', verifyCsrf, async (req, res, next) => {
  try {
    const opp = loadOpportunity(req.params.id);
    if (!opp) return next();
    const snap = parseSnapshot(opp);
    const back = () => res.redirect(303, `/admin/opportunities/${opp.id}/quotes`);
    if (!snap || !snap.final) {
      flash(req, 'Record the award once the evaluation is signed off in Strivora.', 'error');
      return back();
    }
    if (opp.awarded_quote_id) {
      flash(req, 'An award has already been recorded for this opportunity.', 'error');
      return back();
    }
    const winner = db.get().prepare("SELECT * FROM quotes WHERE id = ? AND opportunity_id = ? AND status = 'received'").get(req.body.quote_id, opp.id);
    if (!winner) {
      flash(req, 'Choose the quote to award.', 'error');
      return back();
    }
    const ranking = (snap.results && snap.results.ranking) || [];
    const top = ranking.find((r) => r.rank === 1 && r.eligible);
    const note = String(req.body.award_note || '').trim().slice(0, 1000);
    if (top && top.external_ref !== winner.reference && !note) {
      flash(req, 'This quote is not ranked first. Give the reason for awarding it in the note, for the record.', 'error');
      return back();
    }
    const d = db.get();
    d.transaction(() => {
      d.prepare("UPDATE quotes SET outcome = CASE WHEN id = ? THEN 'awarded' ELSE 'unsuccessful' END WHERE opportunity_id = ? AND status = 'received'").run(winner.id, opp.id);
      d.prepare("UPDATE opportunities SET awarded_quote_id = ?, awarded_at = datetime('now'), award_note = ? WHERE id = ?").run(winner.id, note, opp.id);
    })();

    let notified = 0;
    if (req.body.notify) {
      const all = d.prepare("SELECT * FROM quotes WHERE opportunity_id = ? AND status = 'received'").all(opp.id);
      for (const q of all) {
        const won = q.id === winner.id;
        await mailer.send({
          to: q.email,
          subject: `${opp.reference}: outcome of your quote (${q.reference})`,
          text: won
            ? `Hello ${q.contact_name},\n\nWe're pleased to tell you that ${q.company_name}'s quote for ${opp.reference} ${opp.title} has been accepted. Our procurement team will contact you about the order.\n\n${company.legalName}\n${company.phone.display}`
            : `Hello ${q.contact_name},\n\nThank you for quoting on ${opp.reference} ${opp.title}. After evaluation, the work has been awarded to another supplier, so ${q.company_name}'s quote was not successful this time.\n\nIf you would like feedback on your quote, reply to this email.\n\n${company.legalName}\n${company.phone.display}`,
          replyTo: company.email,
        });
        notified += 1;
      }
    }
    flash(req, `Award recorded: ${winner.company_name}.${notified ? ` Outcome emails sent to ${notified} suppliers.` : ''}`);
    back();
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------ */
/* Account                                                             */
/* ------------------------------------------------------------------ */

router.get('/account', (req, res) => {
  page(res, 'account', { title: 'Your account', errors: {} });
});

router.post('/account/password', verifyCsrf, async (req, res, next) => {
  try {
    const user = db.get().prepare('SELECT * FROM admin_users WHERE id = ?').get(req.session.adminId);
    const current = String(req.body.current_password || '');
    const next1 = String(req.body.new_password || '');
    const next2 = String(req.body.confirm_password || '');
    const errors = {};
    if (!(await bcrypt.compare(current, user.password_hash))) errors.current_password = 'Your current password is incorrect.';
    if (next1.length < 12) errors.new_password = 'Use at least 12 characters.';
    else if (next1 !== next2) errors.confirm_password = 'The two new passwords don\'t match.';
    if (Object.keys(errors).length) {
      res.status(422);
      return page(res, 'account', { title: 'Your account', errors });
    }
    db.get().prepare('UPDATE admin_users SET password_hash = ? WHERE id = ?').run(await bcrypt.hash(next1, 12), user.id);
    // Sign out every other session for this user
    const sessions = db.get().prepare('SELECT sid, data FROM sessions').all();
    for (const s of sessions) {
      try {
        if (s.sid !== req.sessionID && JSON.parse(s.data).adminId === user.id) db.get().prepare('DELETE FROM sessions WHERE sid = ?').run(s.sid);
      } catch { /* ignore */ }
    }
    flash(req, 'Password changed. Other devices have been signed out.');
    res.redirect(303, '/admin/account');
  } catch (err) {
    next(err);
  }
});


/* Clients and the client portal (projects, updates, photos) */
router.use('/clients', require('./admin-clients'));

module.exports = router;
module.exports.ensureBootstrapAdmin = ensureBootstrapAdmin;
