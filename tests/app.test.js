'use strict';
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

// Isolated environment for the test run
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mgd-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TMP;
process.env.DB_FILE = 'test.sqlite';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-for-tests-1234';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const db = require('../src/db');
const mailer = require('../src/lib/mailer');

const app = createApp();
after(() => {
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const csrfFrom = (html) => {
  const m = html.match(/name="_csrf" value="([^"]+)"/);
  assert.ok(m, 'form should contain a CSRF token');
  return m[1];
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

test('public pages render', async () => {
  const pages = ['/', '/about', '/services', '/services/roads-and-civil-works', '/services/procurement-and-contracts',
    '/services/supplier-development', '/services/site-and-materials-logistics', '/projects', '/projects?type=municipal',
    '/projects/emolweni-access-road-upgrade', '/suppliers', '/suppliers/register', '/opportunities', '/contact', '/privacy'];
  for (const p of pages) {
    const res = await request(app).get(p);
    assert.equal(res.status, 200, `${p} should return 200`);
    assert.match(res.text, /<main id="main"/, `${p} should use the layout`);
    assert.match(res.text, /<title>[^<]+<\/title>/);
  }
});

test('every page has exactly one h1 and a meta description', async () => {
  for (const p of ['/', '/about', '/services', '/projects', '/suppliers', '/contact']) {
    const res = await request(app).get(p);
    assert.equal((res.text.match(/<h1[\s>]/g) || []).length, 1, `${p} should have one h1`);
    assert.match(res.text, /<meta name="description" content="[^"]{40,}"/, `${p} should have a description`);
  }
});

test('unknown pages return a branded 404', async () => {
  const res = await request(app).get('/does-not-exist');
  assert.equal(res.status, 404);
  assert.match(res.text, /This road doesn(&#39;|')t go through/);
});

test('security headers are set', async () => {
  const res = await request(app).get('/');
  assert.match(res.headers['content-security-policy'], /default-src 'self'/);
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-powered-by'], undefined);
});

test('robots.txt and sitemap.xml', async () => {
  const robots = await request(app).get('/robots.txt');
  assert.match(robots.text, /Disallow: \/admin/);
  const sm = await request(app).get('/sitemap.xml');
  assert.equal(sm.status, 200);
  assert.match(sm.text, /\/projects\/emolweni-access-road-upgrade/);
});

test('contact form rejects a missing CSRF token', async () => {
  const res = await request(app).post('/contact').type('form').send({ name: 'A', email: 'a@b.co.za', message: 'Hello there team', type: 'quote', consent: 'yes' });
  assert.equal(res.status, 403);
});

test('contact form shows errors for invalid input', async () => {
  const agent = request.agent(app);
  const form = await agent.get('/contact');
  const res = await agent.post('/contact').type('form').send({ _csrf: csrfFrom(form.text), name: '', email: 'not-an-email', message: 'short', type: 'quote' });
  assert.equal(res.status, 422);
  assert.match(res.text, /There are problems with \d answers/);
  assert.match(res.text, /Enter your name\./);
  assert.match(res.text, /Enter an email address in the format/);
  assert.match(res.text, /Tick the box/);
});

test('contact form stores a valid enquiry, notifies and confirms with a reference', async () => {
  const agent = request.agent(app);
  const form = await agent.get('/contact?type=opportunity&ref=MDG-RFQ-2026-014');
  assert.match(form.text, /value="MDG-RFQ-2026-014"/);
  const before = mailer.outbox.length;
  const res = await agent.post('/contact').type('form').send({
    _csrf: csrfFrom(form.text), type: 'quote', name: 'Thandi Mkhize', company: 'Ridge Estates', email: 'thandi@example.co.za',
    phone: '082 555 1234', location: 'Hillcrest', message: 'We need 400 m of estate road resurfaced in March.', consent: 'yes',
  });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/contact/thanks');
  const thanks = await agent.get('/contact/thanks');
  assert.match(thanks.text, /MDG-Q-\d{4}-\d{4}/);
  const row = db.get().prepare("SELECT * FROM enquiries WHERE email = 'thandi@example.co.za'").get();
  assert.ok(row);
  assert.equal(row.status, 'new');
  assert.notEqual(row.ip_hash, '');
  assert.ok(mailer.outbox.length > before, 'a notification should be queued');
});

test('honeypot submissions are dropped silently', async () => {
  const agent = request.agent(app);
  const form = await agent.get('/contact');
  const res = await agent.post('/contact').type('form').send({
    _csrf: csrfFrom(form.text), type: 'general', name: 'Bot', email: 'bot@spam.example', message: 'Buy cheap things now please', consent: 'yes', website: 'http://spam.example',
  });
  assert.equal(res.status, 303);
  assert.equal(db.get().prepare("SELECT COUNT(*) n FROM enquiries WHERE email = 'bot@spam.example'").get().n, 0);
});

async function supplierPost(agent, fields, files) {
  const form = await agent.get('/suppliers/register');
  let req = agent.post('/suppliers/register').field('_csrf', csrfFrom(form.text));
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((x) => { req = req.field(k, x); });
    else req = req.field(k, v);
  }
  for (const [k, [buf, name]] of Object.entries(files)) req = req.attach(k, buf, name);
  return req;
}

const supplierFields = {
  company_name: 'Umgeni Aggregates (Pty) Ltd', registration_number: '2019/123456/07', csd_number: 'maaa0123456',
  categories: ['materials', 'transport'], contact_name: 'Sipho Dlamini', email: 'sipho@umgeni.example', phone: '073 000 1111', consent: 'yes',
  password: 'a long portal password', confirm: 'a long portal password',
};

test('supplier registration stores the application and private documents', async () => {
  const agent = request.agent(app);
  const res = await supplierPost(agent, supplierFields, { doc_registration: [PDF, 'cipc.pdf'], doc_tax: [PDF, 'tax pin.pdf'] });
  assert.equal(res.status, 303);
  const s = db.get().prepare("SELECT * FROM suppliers WHERE email = 'sipho@umgeni.example'").get();
  assert.ok(s);
  assert.equal(s.csd_number, 'MAAA0123456');
  assert.deepEqual(JSON.parse(s.categories), ['materials', 'transport']);
  const docs = db.get().prepare('SELECT * FROM supplier_documents WHERE supplier_id = ?').all(s.id);
  assert.equal(docs.length, 2);
  assert.ok(fs.existsSync(path.join(TMP, 'uploads', 'private', docs[0].stored_name)));
  // Private documents are not reachable publicly
  const pub = await request(app).get(`/media/${docs[0].stored_name}`);
  assert.equal(pub.status, 404);
  const thanks = await agent.get('/suppliers/register/thanks');
  assert.match(thanks.text, /MDG-S-\d{4}-\d{4}/);
  // The application is also a portal account, and the supplier is signed straight in
  assert.ok(s.password_hash && s.password_hash !== 'a long portal password', 'the password is stored hashed');
  const portal = await agent.get('/portal/supplier');
  assert.equal(portal.status, 200);
  assert.match(portal.text, /Waiting for approval/);
  // A second application with the same email is turned away
  const dup = await supplierPost(request.agent(app), { ...supplierFields, registration_number: '2019/123457/07' }, { doc_registration: [PDF, 'cipc.pdf'], doc_tax: [PDF, 'tax.pdf'] });
  assert.equal(dup.status, 422);
  assert.match(dup.text, /already a supplier account for this email/);
});

test('supplier registration needs matching passwords of at least 10 characters', async () => {
  const short = await supplierPost(request.agent(app), { ...supplierFields, email: 'pw1@umgeni.example', password: 'short', confirm: 'short' }, { doc_registration: [PDF, 'a.pdf'], doc_tax: [PDF, 'b.pdf'] });
  assert.equal(short.status, 422);
  assert.match(short.text, /Use at least 10 characters/);
  const mismatch = await supplierPost(request.agent(app), { ...supplierFields, email: 'pw2@umgeni.example', confirm: 'something else entirely' }, { doc_registration: [PDF, 'a.pdf'], doc_tax: [PDF, 'b.pdf'] });
  assert.equal(mismatch.status, 422);
  assert.match(mismatch.text, /don(&#39;|')t match/);
});

test('supplier registration rejects files that are not really PDFs or images', async () => {
  const agent = request.agent(app);
  const fake = Buffer.from('MZ this is an executable pretending to be a pdf');
  const res = await supplierPost(agent, { ...supplierFields, email: 'fake@umgeni.example' }, { doc_registration: [fake, 'cipc.pdf'], doc_tax: [PDF, 'tax.pdf'] });
  assert.equal(res.status, 422);
  assert.match(res.text, /must be a PDF, JPG or PNG file/);
  assert.match(res.text, /Attach your documents again/);
  assert.equal(db.get().prepare("SELECT COUNT(*) n FROM suppliers WHERE email = 'fake@umgeni.example'").get().n, 0);
});

test('supplier registration validates the CIPC number format', async () => {
  const agent = request.agent(app);
  const res = await supplierPost(agent, { ...supplierFields, registration_number: '12345' }, { doc_registration: [PDF, 'a.pdf'], doc_tax: [PDF, 'b.pdf'] });
  assert.equal(res.status, 422);
  assert.match(res.text, /format 2020\/123456\/07/);
});

/* ---------------- Admin ---------------- */

const ADMIN = { email: 'admin@makhuluseni.co.za', password: 'correct horse battery staple' };
db.get().prepare('INSERT INTO admin_users (email, name, password_hash) VALUES (?, ?, ?)').run(ADMIN.email, 'Admin', bcrypt.hashSync(ADMIN.password, 4));

async function signIn() {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login');
  const res = await agent.post('/admin/login').type('form').send({ _csrf: csrfFrom(page.text), email: ADMIN.email, password: ADMIN.password });
  assert.equal(res.status, 303);
  return agent;
}

test('admin pages require sign-in', async () => {
  for (const p of ['/admin', '/admin/enquiries', '/admin/suppliers', '/admin/projects', '/admin/opportunities', '/admin/documents/1', '/admin/enquiries.csv']) {
    const res = await request(app).get(p);
    assert.equal(res.status, 302, `${p} should redirect`);
    assert.match(res.headers.location, /^\/admin\/login/);
  }
});

test('admin sign-in rejects a wrong password', async () => {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login');
  const res = await agent.post('/admin/login').type('form').send({ _csrf: csrfFrom(page.text), email: ADMIN.email, password: 'wrong password!!' });
  assert.equal(res.status, 401);
  assert.match(res.text, /don(&#39;|')t match/);
});

test('admin can review enquiries and suppliers, download documents and export CSV', async () => {
  const agent = await signIn();
  const dash = await agent.get('/admin');
  assert.equal(dash.status, 200);
  assert.match(dash.text, /New enquiries/);

  const e = db.get().prepare('SELECT id FROM enquiries LIMIT 1').get();
  const detail = await agent.get(`/admin/enquiries/${e.id}`);
  assert.equal(detail.status, 200);
  const upd = await agent.post(`/admin/enquiries/${e.id}`).type('form').send({ _csrf: csrfFrom(detail.text), status: 'in_progress', notes: 'Site visit booked' });
  assert.equal(upd.status, 303);
  assert.equal(db.get().prepare('SELECT status FROM enquiries WHERE id = ?').get(e.id).status, 'in_progress');

  const doc = db.get().prepare('SELECT id FROM supplier_documents LIMIT 1').get();
  const dl = await agent.get(`/admin/documents/${doc.id}`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers['content-disposition'], /attachment/);

  // CSV neutralises spreadsheet formulas
  db.get().prepare("INSERT INTO enquiries (reference, type, name, email, message) VALUES ('MDG-Q-TEST', 'general', '=HYPERLINK(\"x\")', 'x@y.co.za', 'test message')").run();
  const csv = await agent.get('/admin/enquiries.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.text, /'=HYPERLINK/);
});

test('admin can publish an opportunity that appears publicly and closes automatically', async () => {
  const agent = await signIn();
  const form = await agent.get('/admin/opportunities/new');
  const res = await agent.post('/admin/opportunities').field('_csrf', csrfFrom(form.text))
    .field('reference', 'MDG-RFQ-2099-001').field('title', 'Supply of road-marking paint').field('summary', 'Paint for road marking on an estate road.')
    .field('closes_at', '2099-01-15T11:00').field('submit_to', 'siyandak@makhuluseni.co.za').field('published', '1')
    .attach('document', PDF, 'rfq.pdf');
  assert.equal(res.status, 303);
  const list = await request(app).get('/opportunities');
  assert.match(list.text, /Supply of road-marking paint/);
  const page = await request(app).get('/opportunities/MDG-RFQ-2099-001');
  assert.equal(page.status, 200);
  assert.match(page.text, /Download RFQ document/);

  db.get().prepare("INSERT INTO opportunities (reference, title, summary, closes_at) VALUES ('MDG-RFQ-2000-001', 'Old request', 'Closed long ago', '2000-01-01T10:00')").run();
  const list2 = await request(app).get('/opportunities');
  assert.match(list2.text, /Recently closed[\s\S]*Old request/);
});

test('admin can add a project and it appears on the site', async () => {
  const agent = await signIn();
  const form = await agent.get('/admin/projects/new');
  const res = await agent.post('/admin/projects').field('_csrf', csrfFrom(form.text))
    .field('title', 'Hillcrest Stormwater Upgrade').field('summary', 'New kerb inlets and pipe drainage on a busy collector road.')
    .field('category', 'municipal').field('status', 'completed').field('plan_variant', '2').field('sort_order', '5').field('published', '1');
  assert.equal(res.status, 303);
  const page = await request(app).get('/projects/hillcrest-stormwater-upgrade');
  assert.equal(page.status, 200);
  assert.match(page.text, /Illustrative drawing/);
});

test('sign-out ends the admin session', async () => {
  const agent = await signIn();
  const dash = await agent.get('/admin');
  const out = await agent.post('/admin/logout').type('form').send({ _csrf: csrfFrom(dash.text) });
  assert.equal(out.status, 303);
  const again = await agent.get('/admin');
  assert.equal(again.status, 302);
});

test('home page has the photo slideshow, logo watermark and service strip; photos are served', async () => {
  const res = await request(app).get('/');
  assert.match(res.text, /aria-roledescription="carousel"/);
  assert.equal((res.text.match(/aria-roledescription="slide"/g) || []).length, 3);
  assert.match(res.text, /class="brand-watermark hero-watermark"/);
  assert.match(res.text, /class="marquee"/);
  // the duplicate marquee list is hidden from assistive tech
  assert.match(res.text, /<ul class="marquee-list" aria-hidden="true">/);
  for (const name of ['asphalt-paving-960', 'crack-sealing-480', 'gabion-wall-1280']) {
    const img = await request(app).get(`/img/site/${name}.webp`);
    assert.equal(img.status, 200, `${name} should be served`);
    assert.equal(img.headers['content-type'], 'image/webp');
  }
});

test('about and roads pages show the gallery with a lightbox', async () => {
  for (const p of ['/about', '/services/roads-and-civil-works']) {
    const res = await request(app).get(p);
    assert.match(res.text, /data-gallery/);
    assert.match(res.text, /<dialog class="lightbox" closedby="any"/);
    assert.match(res.text, /View larger: Gabion retaining wall/);
  }
});
